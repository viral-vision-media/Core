import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchIpGeo,
  fetchTraceCountry,
  isPlausibleEpochMs,
  isValidTimeZone,
  parseCloudflareTrace,
  parseIpGeo,
  parseTimeApiIo,
  parseWorldTimeApi,
  selectConsensus,
  syncTime,
  TIME_SOURCES,
  zoneForCountry,
  type FetchLike,
  type MiniRequestInit,
  type TimeSample,
} from '../src/utils/timeSources';
import {
  clockStatusText,
  clockVersion,
  clearZone,
  currentZoneSource,
  detectZone,
  formatClockSkew,
  isNetworkSynced,
  netClockStatus,
  networkOffsetMs,
  networkSource,
  now,
  onClockChange,
  onZoneChange,
  parseStoredOffset,
  realNowMs,
  setZone,
  syncNetworkTime,
  toDeviceClockDate,
  toDeviceClockMs,
  todayKey,
  wall,
  wallHoursOf,
  zoneLabel,
  zoneOffsetMs,
} from '../src/utils/clock';

// ---------------------------------------------------------------------------
// Harness: a fake device clock, a fake localStorage and an in-memory "internet"
// ---------------------------------------------------------------------------

/** A device clock the tests move by hand; `Date.now` is pointed at it per test. */
const device = { ms: 0 };

/** Fake localStorage — installed before the first `initClock()` so stored corrections are read. */
const storage = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => (storage.has(key) ? storage.get(key) ?? null : null),
  setItem: (key: string, value: string) => {
    storage.set(key, String(value));
  },
  removeItem: (key: string) => {
    storage.delete(key);
  },
};

/** Points `Date.now` at the fake device clock for the duration of one test. */
function useDeviceClock(t: TestContext, ms: number): void {
  device.ms = ms;
  t.mock.method(Date, 'now', () => device.ms);
}

type Route = string | { status: number; body: string } | ((init?: MiniRequestInit) => Promise<string>);

/** A URL router acting as the network: every request takes `latencyMs` of device-clock time. */
function fakeFetch(routes: Record<string, Route>, latencyMs = 0): FetchLike {
  const headers = { get: () => null };
  return async (url, init) => {
    const key = Object.keys(routes).find((k) => url.startsWith(k));
    if (!key) throw new Error('network error');
    device.ms += latencyMs;
    const route = routes[key];
    if (typeof route === 'object') return { ok: route.status < 400, status: route.status, headers, text: async () => route.body };
    const body = typeof route === 'function' ? await route(init) : route;
    return { ok: true, status: 200, headers, text: async () => body };
  };
}

/** A request that never answers until the synchroniser gives up and aborts it. */
function hang(init?: MiniRequestInit): Promise<string> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => {
      const err = new Error('This operation was aborted');
      err.name = 'AbortError';
      reject(err);
    });
  });
}

/** Body of `https://timeapi.io/api/Time/current/zone?timeZone=UTC` stamped at `ms`. */
function timeApiBody(ms: number): string {
  const d = new Date(ms);
  return JSON.stringify({
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    seconds: d.getUTCSeconds(),
    milliSeconds: d.getUTCMilliseconds(),
    dateTime: d.toISOString(),
    timeZone: 'UTC',
  });
}

/** Body of `https://…/cdn-cgi/trace` stamped at `ms` (floored to the second), seen from `country`. */
function trace(ms: number, country = 'BD'): string {
  return `fl=975f43\nh=cloudflare.com\nip=1.2.3.4\nts=${Math.floor(ms / 1000)}.000\nvisit_scheme=https\ncolo=DAC\nhttp=http/2\nloc=${country}\ntls=TLSv1.3\n`;
}

/** A hand-built answer for `selectConsensus`. */
function sample(source: string, offsetMs: number, uncertaintyMs = 600): TimeSample {
  const deviceMs = Date.UTC(2027, 0, 2, 9);
  return { source, family: source === 'timeapi.io' ? 'timeapi' : 'cloudflare', serverMs: deviceMs + offsetMs, deviceMs, rttMs: 200, uncertaintyMs };
}

const DAY = 24 * 3600 * 1000;
const HOUR = 3600 * 1000;
/** A whole second: 2 Jan 2027 09:00:00 UTC. */
const BASE = Date.UTC(2027, 0, 2, 9);

/** Imports a pristine copy of the clock module (its stored state is read once, at first use). */
const freshClock = (caseId: string) => import(`../src/utils/clock.ts?case=${caseId}`);

async function resetClock(): Promise<void> {
  await syncNetworkTime(false);
  clearZone();
}

const intZoneHour = (zone: string, ms: number): number => Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hour12: false }).format(new Date(ms))) % 24;

// ---------------------------------------------------------------------------
// Parsing — one test per response format
// ---------------------------------------------------------------------------

describe('v10 time — parsing the time sources', () => {
  it('reads the Cloudflare trace: whole-second ts, loc and colo', () => {
    const parsed = parseCloudflareTrace(trace(BASE + 500));
    assert.equal(parsed.tsMs, BASE);
    assert.equal(parsed.loc, 'BD');
    assert.equal(parsed.colo, 'DAC');
    assert.equal(parsed.fields.h, 'cloudflare.com');
    assert.equal(parseCloudflareTrace('fl=abc\nh=x\n').tsMs, null, 'a trace without ts is not a time answer');
    assert.equal(parseCloudflareTrace('<html>Just a moment...</html>').tsMs, null, 'a bot challenge page is not a time answer');
    assert.equal(parseCloudflareTrace('ts=abc').tsMs, null);
    assert.equal(parseCloudflareTrace('').tsMs, null);
    assert.equal(parseCloudflareTrace('ts=1798883594\nloc=bangladesh').loc, null, 'loc must be an ISO code');
    assert.equal(parseCloudflareTrace('ts=1798883594.25').tsMs, 1798883594250, 'a stamp with fractions keeps them');
  });

  it('reads timeapi.io only when it confirmed the UTC zone', () => {
    const ms = Date.UTC(2027, 0, 2, 9, 54, 32, 803);
    assert.equal(parseTimeApiIo(timeApiBody(ms))?.ms, ms);
    assert.equal(parseTimeApiIo(timeApiBody(ms))?.resolutionMs, 1);
    const amsterdam = { ...JSON.parse(timeApiBody(ms)), timeZone: 'Europe/Amsterdam' };
    assert.equal(parseTimeApiIo(JSON.stringify(amsterdam)), null, 'fields of another zone must not be read as UTC');
    assert.equal(parseTimeApiIo('<html><head><title>502 Bad Gateway</title></head></html>'), null);
    assert.equal(parseTimeApiIo('{"year":2027}'), null, 'incomplete fields');
    assert.equal(parseTimeApiIo('not json'), null);
  });

  it('reads worldtimeapi.org from unixtime, else from utc_datetime', () => {
    const json = { unixtime: BASE / 1000, utc_datetime: '2027-01-02T09:00:00.500', timezone: 'Etc/UTC' };
    const fromUnix = parseWorldTimeApi(JSON.stringify(json));
    assert.equal(fromUnix?.ms, BASE);
    assert.equal(fromUnix?.resolutionMs, 1000);
    assert.equal(parseWorldTimeApi(JSON.stringify({ ...json, unixtime: null }))?.ms, BASE + 500);
    assert.equal(parseWorldTimeApi('{"timezone":"Etc/UTC"}'), null);
    assert.equal(parseWorldTimeApi('[]'), null);
  });

  it('validates a year the way the clock does: plausible is 2020–2100, nothing else', () => {
    assert.equal(isPlausibleEpochMs(BASE), true);
    assert.equal(isPlausibleEpochMs(Date.UTC(2020, 0, 1)), true);
    assert.equal(isPlausibleEpochMs(Date.UTC(2100, 11, 31)), true);
    assert.equal(isPlausibleEpochMs(Date.UTC(2019, 11, 31)), false);
    assert.equal(isPlausibleEpochMs(Date.UTC(2101, 0, 1)), false);
    assert.equal(isPlausibleEpochMs(0), false, 'a seconds-instead-of-ms answer lands in 1970');
    assert.equal(isPlausibleEpochMs(Number.NaN), false);
    assert.equal(isPlausibleEpochMs(Number.POSITIVE_INFINITY), false);
  });
});

// ---------------------------------------------------------------------------
// IP zone fallback
// ---------------------------------------------------------------------------

describe('v10 time — IP zone fallback', () => {
  it('parses the three IP-geolocation formats', () => {
    const ipwho = parseIpGeo('{"ip":"1.2.3.4","success":true,"country_code":"BD","latitude":23.8,"longitude":90.4,"timezone":{"id":"Asia/Dhaka","abbr":"BST"}}');
    assert.equal(ipwho.zone, 'Asia/Dhaka');
    assert.equal(ipwho.country, 'BD');
    assert.equal(ipwho.lat, 23.8);
    assert.equal(ipwho.lon, 90.4);

    const ipinfo = parseIpGeo('{"ip":"1.2.3.4","country":"BD","loc":"23.8103,90.4125","timezone":"Asia/Dhaka"}');
    assert.equal(ipinfo.zone, 'Asia/Dhaka');
    assert.equal(ipinfo.country, 'BD');
    assert.equal(ipinfo.lat, 23.8103);
    assert.equal(ipinfo.lon, 90.4125);

    const ipbase = parseIpGeo('{"country_code":"BD","latitude":23.8,"longitude":90.4,"time_zone":"Asia\\/Dhaka"}');
    assert.equal(ipbase.zone, 'Asia/Dhaka');
    assert.equal(ipbase.country, 'BD');

    const empty = { zone: null, lat: null, lon: null, country: null };
    assert.deepEqual(parseIpGeo('{"success":false,"message":"Something went wrong"}'), empty);
    assert.deepEqual(parseIpGeo('<html>Just a moment...</html>'), empty);
    assert.equal(parseIpGeo('{"country":"bangladesh","timezone":"Not/AZone"}').country, null);
  });

  it('maps a country to a zone only when the country has one zone', () => {
    assert.equal(zoneForCountry('BD'), 'Asia/Dhaka');
    assert.equal(zoneForCountry('bd'), 'Asia/Dhaka');
    assert.equal(zoneForCountry('IN'), 'Asia/Kolkata');
    assert.equal(zoneForCountry('JP'), 'Asia/Tokyo');
    assert.equal(zoneForCountry('CN'), 'Asia/Shanghai', 'the dominant zone of a multi-zone country');
    assert.equal(zoneForCountry('US'), null, 'several real zones: do not guess');
    assert.equal(zoneForCountry('RU'), null);
    assert.equal(zoneForCountry('AU'), null);
    assert.equal(zoneForCountry('ZZ'), null);
    assert.equal(zoneForCountry(null), null);
    for (const zone of ['Asia/Dhaka', 'America/New_York', 'Europe/London', 'Not/A_Zone', '', 'Asia']) {
      assert.equal(isValidTimeZone(zone), !['Not/A_Zone', '', 'Asia'].includes(zone), zone);
    }
  });

  it('takes the first IP-geolocation answer with a valid zone', async () => {
    const both = fakeFetch({
      'https://ipwho.is/': '{"success":false}',
      'https://ipinfo.io/json': '{"country":"BD","timezone":"Asia/Dhaka"}',
    });
    assert.equal((await fetchIpGeo({ fetch: both, now: () => BASE }))?.zone, 'Asia/Dhaka');
    const invalidZone = fakeFetch({
      'https://ipwho.is/': '{"country":"BD","timezone":{"id":"Not/AZone"}}',
      'https://ipinfo.io/json': '{"country":"BD","timezone":"Mars/Olympus"}',
    });
    assert.equal(await fetchIpGeo({ fetch: invalidZone, now: () => BASE }), null, 'an unknown zone name is no answer');
    assert.equal(await fetchIpGeo({ fetch: fakeFetch({ 'https://ipwho.is/': 'network error' }), now: () => BASE }), null);
  });

  it('reads the country from Cloudflare once and reuses the answer', async () => {
    const asked: string[] = [];
    const fetchSpy: FetchLike = async (url) => {
      asked.push(url);
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => trace(BASE, 'BD') };
    };
    assert.equal(await fetchTraceCountry({ fetch: fetchSpy, now: () => Date.now() }), 'BD');
    assert.deepEqual(asked, ['https://cloudflare.com/cdn-cgi/trace']);
    assert.equal(await fetchTraceCountry({ fetch: fetchSpy, now: () => Date.now() }), 'BD', 'the second call is answered from the cache');
    assert.equal(asked.length, 1);
  });
});

// ---------------------------------------------------------------------------
// Stored correction and plausibility — "any size, plausible year"
// ---------------------------------------------------------------------------

describe('v10 time — the stored correction', () => {
  it('accepts a stored correction of any size when the corrected year is plausible', () => {
    assert.equal(parseStoredOffset(String(90 * DAY), BASE), 90 * DAY, 'three months behind');
    assert.equal(parseStoredOffset(String(-2 * 365 * DAY), BASE), -2 * 365 * DAY, 'two years ahead');
    assert.equal(parseStoredOffset(String(50 * 365 * DAY), Date.UTC(2026, 0, 1)), 50 * 365 * DAY, 'a phone reset to 1976');
    assert.equal(parseStoredOffset('1e16', BASE), 0, 'beyond 2100');
    assert.equal(parseStoredOffset('NaN', BASE), 0);
    assert.equal(parseStoredOffset('abc', BASE), 0);
    assert.equal(parseStoredOffset('', BASE), 0);
    assert.equal(parseStoredOffset(null, BASE), 0);
    assert.equal(parseStoredOffset('0', BASE), 0);
  });

  it('now(), realNowMs() and wall() reflect a stored correction far beyond the old 24-hour limit', async (t) => {
    // The phone says 2 Jan 2027 09:00Z; it is really 4 May 2027 11:00Z — 122 days and 2 hours later.
    const offset = 122 * DAY + 2 * HOUR;
    storage.set('core_clock_net_offset_v1', String(offset));
    storage.set('core_clock_net_synced_v1', String(BASE - 60_000));
    storage.set('core_clock_zone_v1', 'Asia/Dhaka');
    storage.set('core_clock_zone_source_v1', 'ip');
    const clock = await freshClock('stored');
    useDeviceClock(t, BASE);
    clock.initClock();
    assert.equal(clock.networkOffsetMs(), offset);
    assert.equal(clock.realNowMs(), BASE + offset);
    assert.equal(clock.now().getTime(), BASE + offset);
    assert.equal(clock.now().toISOString(), '2027-05-04T11:00:00.000Z');
    assert.equal(clock.isNetworkSynced(), true);
    assert.equal(clock.wall().getHours(), intZoneHour('Asia/Dhaka', BASE + offset), 'wall() shows the Dhaka hour of the real instant');
    assert.equal(clock.wall().getHours(), 17);
    assert.equal(clock.wallHoursOf(new Date(BASE + offset)), 17);
    assert.equal(clock.todayKey(), '2027-05-04');
    assert.equal(clock.currentZoneSource(), 'ip', 'the stored zone source is restored');
    assert.match(clock.clockStatusText(), /^internet time from the last sync \(device clock off by 122 d 2 h\)$/);
    storage.delete('core_clock_net_offset_v1');
    storage.delete('core_clock_net_synced_v1');
    storage.delete('core_clock_zone_v1');
    storage.delete('core_clock_zone_source_v1');
  });

  it('ignores a stored correction without a sync stamp', async () => {
    storage.set('core_clock_net_offset_v1', String(5 * DAY));
    storage.set('core_clock_net_synced_v1', '0');
    const clock = await freshClock('stored-nostamp');
    assert.equal(clock.networkOffsetMs(), 0);
    assert.equal(clock.netClockStatus().corrected, false);
    assert.equal(clock.clockStatusText(), 'device time — not synced yet');
    storage.delete('core_clock_net_offset_v1');
    storage.delete('core_clock_net_synced_v1');
  });
});

// ---------------------------------------------------------------------------
// Measuring the offset
// ---------------------------------------------------------------------------

describe('v10 time — measuring the offset against the network', () => {
  it('places the server time at the midpoint of the request and accounts for latency', async (t) => {
    useDeviceClock(t, BASE + 123);
    const serverMs = BASE + HOUR;
    const res = await syncTime({ fetch: fakeFetch({ 'https://cloudflare.com/': trace(serverMs) }, 200), now: () => device.ms, corroborateMs: 0 });
    assert.equal(res.ok, true);
    assert.equal(res.source, 'cloudflare.com');
    assert.equal(res.agreement, 'single');
    assert.equal(res.accepted.length, 1);
    assert.equal(res.accepted[0].rttMs, 200);
    // Sent at BASE+123, received 200 ms later: the device midpoint is BASE+223. The whole-second
    // stamp is the floor of the server time, so the server read BASE+HOUR+500 at that moment.
    assert.equal(res.offsetMs, serverMs + 500 - (BASE + 123 + 100));
    assert.equal(res.accepted[0].uncertaintyMs, 100 + 500, 'half the round trip + half the stamp resolution');
  });

  it('sends a non-cached, abortable GET and busts intermediary caches', async (t) => {
    useDeviceClock(t, BASE);
    const seen: Array<{ url: string; init?: MiniRequestInit }> = [];
    const fetchSpy: FetchLike = async (url, init) => {
      seen.push({ url, init });
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => (url.includes('cloudflare') ? trace(BASE) : 'garbage') };
    };
    await syncTime({ fetch: fetchSpy, now: () => device.ms, corroborateMs: 0, sources: TIME_SOURCES.filter((s) => s.id === 'cloudflare.com' || s.id === 'timeapi.io') });
    assert.equal(seen.length, 2);
    assert.match(seen[0].url, /^https:\/\/cloudflare\.com\/cdn-cgi\/trace\?_=\d+$/);
    assert.match(seen[1].url, /^https:\/\/timeapi\.io\/api\/Time\/current\/zone\?timeZone=UTC&_=\d+$/);
    for (const call of seen) {
      assert.equal(call.init?.method, 'GET');
      assert.equal(call.init?.cache, 'no-store');
      assert.ok(call.init?.signal, 'every request can be aborted on timeout');
    }
  });

  it('asks wave 2 only when nothing in wave 1 answered', async (t) => {
    useDeviceClock(t, BASE);
    const res = await syncTime({
      fetch: fakeFetch({
        'https://cloudflare.com/': { status: 502, body: 'Bad Gateway' },
        'https://1.1.1.1/': 'fl=x\n', // no ts
        'https://timeapi.io/': { status: 403, body: 'forbidden' },
        'https://www.cloudflare.com/': trace(BASE + 2 * HOUR),
      }),
      now: () => device.ms,
      corroborateMs: 0,
    });
    assert.equal(res.ok, true);
    assert.equal(res.source, 'www.cloudflare.com');
    assert.deepEqual(
      res.rejected.map((r) => [r.source, r.reason]),
      [
        ['cloudflare.com', 'HTTP 502'],
        ['1.1.1.1', 'no timestamp in the answer'],
        ['timeapi.io', 'HTTP 403'],
        ['cloudflare-dns.com', 'network error'],
        ['worldtimeapi.org', 'network error'],
      ]
    );
  });

  it('gives up with the reasons when every source fails, times out or answers nonsense', async (t) => {
    useDeviceClock(t, BASE);
    const res = await syncTime({
      fetch: fakeFetch({
        'https://cloudflare.com/': hang, // never answers
        'https://1.1.1.1/': trace(Date.UTC(1999, 0, 1)), // implausible year
        'https://timeapi.io/': '<html>502</html>',
      }),
      now: () => device.ms,
      timeoutMs: 40,
      corroborateMs: 0,
    });
    assert.equal(res.ok, false);
    assert.equal(res.offsetMs, 0);
    assert.deepEqual(
      res.rejected.map((r) => [r.source, r.reason]),
      [
        ['cloudflare.com', 'timed out'],
        ['1.1.1.1', 'implausible answer (year 1999)'],
        ['timeapi.io', 'no timestamp in the answer'],
        ['www.cloudflare.com', 'network error'],
        ['cloudflare-dns.com', 'network error'],
        ['worldtimeapi.org', 'network error'],
      ]
    );
    assert.equal(res.error, 'no time source answered (cloudflare.com: timed out; 1.1.1.1: implausible answer (year 1999); timeapi.io: no timestamp in the answer; www.cloudflare.com: network error; cloudflare-dns.com: network error; worldtimeapi.org: network error)');
  });

  it('does not wait for a slow second opinion once the first source answered', async (t) => {
    useDeviceClock(t, BASE);
    const started = Date.now();
    const res = await syncTime({
      fetch: fakeFetch({ 'https://cloudflare.com/': trace(BASE + HOUR), 'https://1.1.1.1/': hang, 'https://timeapi.io/': hang }),
      now: () => device.ms,
      timeoutMs: 5000,
      corroborateMs: 30,
    });
    assert.equal(res.ok, true);
    assert.equal(res.source, 'cloudflare.com');
    assert.ok(Date.now() - started < 2000, 'a hanging second opinion must not cost the whole timeout');
  });
});

// ---------------------------------------------------------------------------
// Agreement between sources
// ---------------------------------------------------------------------------

describe('v10 time — agreement between sources', () => {
  it('rejects a source that disagrees with the majority by more than 2 minutes', () => {
    const consensus = selectConsensus([sample('cloudflare.com', 10_000), sample('1.1.1.1', 10_400), sample('timeapi.io', 10_000 + 3 * 60 * 1000, 50)]);
    assert.ok(consensus);
    assert.deepEqual(
      consensus.accepted.map((s) => s.source),
      ['cloudflare.com', '1.1.1.1']
    );
    assert.deepEqual(consensus.rejected, [{ source: 'timeapi.io', reason: 'disagrees with cloudflare.com by 180 s' }]);
    assert.equal(consensus.agreement, 'agree');
    assert.ok(Math.abs(consensus.offsetMs - 10_200) < 1, 'the mean of the two agreeing answers');
    assert.equal(consensus.best.source, 'cloudflare.com');
  });

  it('keeps answers that differ by less than the tolerance', () => {
    const consensus = selectConsensus([sample('cloudflare.com', 10_000), sample('timeapi.io', 10_000 + 119_000, 50)]);
    assert.ok(consensus);
    assert.equal(consensus.accepted.length, 2);
    assert.equal(consensus.rejected.length, 0);
    assert.equal(consensus.agreement, 'agree');
  });

  it('lets two independent families out-vote one host of a third family', () => {
    // cloudflare.com was hijacked (or served a stale cache): 1.1.1.1 and timeapi.io agree.
    const consensus = selectConsensus([sample('cloudflare.com', 10_000), sample('1.1.1.1', 10_000 + 10 * 60 * 1000), sample('timeapi.io', 10_000 + 10 * 60 * 1000 + 900, 50)]);
    assert.ok(consensus);
    assert.deepEqual(
      consensus.accepted.map((s) => s.source).sort(),
      ['1.1.1.1', 'timeapi.io']
    );
    assert.deepEqual(consensus.rejected.map((r) => r.source), ['cloudflare.com']);
    assert.equal(consensus.best.source, 'timeapi.io', 'the most precise accepted answer is the best estimate');
  });

  it('reports a single answer and a tie honestly', () => {
    const single = selectConsensus([sample('cloudflare.com', 10_000)]);
    assert.equal(single?.agreement, 'single');
    assert.equal(single?.accepted.length, 1);
    const tie = selectConsensus([sample('cloudflare.com', 10_000), sample('timeapi.io', 10_000 + 10 * 60 * 1000, 50)]);
    assert.equal(tie?.agreement, 'tie');
    assert.equal(tie?.accepted.length, 1, 'a 1-vs-1 tie cannot be settled by numbers');
    assert.equal(tie?.best.source, 'cloudflare.com', 'so the more trusted source (listed first) is used');
    assert.equal(tie?.offsetMs, 10_000);
    assert.equal(selectConsensus([]), null);
  });

  it('agrees across sources end to end and names the precise answer', async (t) => {
    useDeviceClock(t, BASE);
    const serverMs = BASE + HOUR;
    const res = await syncTime({
      fetch: fakeFetch({
        'https://cloudflare.com/': trace(serverMs),
        'https://1.1.1.1/': trace(serverMs), // same second
        'https://timeapi.io/': timeApiBody(serverMs + 400),
        'https://www.cloudflare.com/': trace(serverMs),
      }),
      now: () => device.ms,
      corroborateMs: 0,
    });
    assert.equal(res.ok, true);
    assert.equal(res.agreement, 'agree');
    assert.deepEqual(
      res.accepted.map((s) => s.source).sort(),
      ['1.1.1.1', 'cloudflare.com', 'timeapi.io']
    );
    assert.equal(res.rejected.length, 0);
    assert.equal(res.source, 'timeapi.io', 'the millisecond answer is the most precise');
    // Weighted towards the ms answer (server + 400 ms); the whole-second answers say +500 ms.
    assert.ok(res.offsetMs > HOUR + 400 && res.offsetMs < HOUR + 500, `offset ${res.offsetMs}`);
  });

  it('declares the source list sane: unique ids, https, two families in wave 1', () => {
    const ids = TIME_SOURCES.map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const source of TIME_SOURCES) {
      assert.match(source.url, /^https:\/\//);
      assert.ok(source.wave === 1 || source.wave === 2);
    }
    assert.ok(new Set(TIME_SOURCES.filter((s) => s.wave === 1).map((s) => s.family)).size >= 2);
    assert.equal(TIME_SOURCES[0].id, 'cloudflare.com');
  });
});

// ---------------------------------------------------------------------------
// syncNetworkTime: applying, persisting and announcing the correction
// ---------------------------------------------------------------------------

describe('v10 time — syncNetworkTime', () => {
  it('applies a large correction, persists it and tells every subscriber', async (t) => {
    await resetClock();
    // The phone reads BASE+400 when the request goes out and BASE+600 when the answer arrives
    // (200 ms round trip), so the device midpoint is BASE+500.
    useDeviceClock(t, BASE + 400);
    const events: string[] = [];
    const off = onClockChange((event) => events.push(event.kind));
    const legacy: string[] = [];
    const offLegacy = onZoneChange(() => legacy.push('told'));
    const before = clockVersion();

    // The phone is 2 h 13 m behind.
    const offset = 2 * HOUR + 13 * 60 * 1000;
    const applied = await syncNetworkTime(true, { fetch: fakeFetch({ 'https://cloudflare.com/': trace(BASE + offset) }, 200), now: () => device.ms, corroborateMs: 0 });
    off();
    offLegacy();

    assert.equal(applied, true);
    assert.equal(networkOffsetMs(), offset, 'offset = server stamp (+500 ms floor correction) − device midpoint');
    assert.equal(realNowMs(), BASE + 600 + offset);
    assert.equal(now().getTime(), BASE + 600 + offset);
    assert.equal(networkSource(), 'cloudflare.com');
    assert.equal(isNetworkSynced(), true);
    assert.equal(storage.get('core_clock_net_offset_v1'), String(offset));
    assert.equal(storage.get('core_clock_net_synced_v1'), String(BASE + 600));
    assert.equal(storage.get('core_clock_net_source_v1'), 'cloudflare.com');
    assert.deepEqual(events, ['net', 'net'], 'syncing, then synced');
    assert.deepEqual(legacy, ['told', 'told'], 'legacy zone subscribers are told too (the displayed time moved)');
    assert.equal(clockVersion(), before + 2);

    // Native alarms count on the device clock: real instants must be converted back.
    assert.equal(toDeviceClockMs(realNowMs()), BASE + 600);
    assert.equal(toDeviceClockDate(now()).getTime(), BASE + 600);

    const status = netClockStatus();
    assert.equal(status.state, 'synced');
    assert.equal(status.corrected, true);
    assert.equal(status.fresh, true);
    assert.equal(clockStatusText(status), 'internet time ✓ (device clock off by 2 h 13 m)');
  });

  it('announces "syncing" while running and "offline" when nothing answered, keeping the old correction', async (t) => {
    useDeviceClock(t, BASE + 400);
    assert.equal(netClockStatus().state, 'synced', 'the previous test left a correction in place');
    const running = syncNetworkTime(true, { fetch: fakeFetch({ 'https://cloudflare.com/': hang }), now: () => device.ms, timeoutMs: 40, corroborateMs: 0 });
    assert.equal(netClockStatus().state, 'syncing');
    assert.equal(clockStatusText(), 'syncing with internet time…');
    assert.equal(await running, false);
    const status = netClockStatus();
    assert.equal(status.state, 'offline');
    assert.equal(status.corrected, true, 'the last good correction stays in effect');
    assert.match(status.error ?? '', /^no time source answered \(cloudflare\.com: timed out/);
    assert.equal(networkOffsetMs(), 2 * HOUR + 13 * 60 * 1000);
    assert.equal(clockStatusText(), 'offline — using the last internet time (device clock off by 2 h 13 m)');
  });

  it('accepts a phone that is months or years wrong, and refuses an answer from the wrong century', async (t) => {
    useDeviceClock(t, BASE);
    // Really 4 May 2027 — 122 days later than the phone thinks.
    assert.equal(await syncNetworkTime(true, { fetch: fakeFetch({ 'https://cloudflare.com/': trace(BASE + 122 * DAY) }, 0), now: () => device.ms, corroborateMs: 0 }), true);
    assert.equal(networkOffsetMs(), 122 * DAY + 500);
    assert.equal(now().toISOString(), '2027-05-04T09:00:00.500Z');
    assert.equal(formatClockSkew(networkOffsetMs()), '122 d');
    assert.equal(clockStatusText(), 'internet time ✓ (device clock off by 122 d)');

    // Two years AHEAD (a wrong year setting) is corrected backwards.
    assert.equal(await syncNetworkTime(true, { fetch: fakeFetch({ 'https://cloudflare.com/': trace(BASE - 2 * 365 * DAY) }, 0), now: () => device.ms, corroborateMs: 0 }), true);
    assert.equal(networkOffsetMs(), -(2 * 365 * DAY) + 500);
    assert.equal(now().toISOString().slice(0, 10), '2025-01-02');

    // A source stuck in 1999 is refused; the last good correction stays.
    const before = networkOffsetMs();
    assert.equal(await syncNetworkTime(true, { fetch: fakeFetch({ 'https://cloudflare.com/': trace(Date.UTC(1999, 11, 31)) }, 0), now: () => device.ms, corroborateMs: 0 }), false);
    assert.equal(networkOffsetMs(), before);
    assert.equal(netClockStatus().state, 'offline');
    assert.match(netClockStatus().error ?? '', /cloudflare\.com: implausible answer \(year 1999\)/);
  });

  it('turning the correction off clears it and says so', async (t) => {
    useDeviceClock(t, BASE);
    assert.equal(await syncNetworkTime(true, { fetch: fakeFetch({ 'https://cloudflare.com/': trace(BASE + HOUR) }, 0), now: () => device.ms, corroborateMs: 0 }), true);
    assert.ok(networkOffsetMs() > 0);
    assert.equal(await syncNetworkTime(false), false);
    assert.equal(networkOffsetMs(), 0);
    assert.equal(realNowMs(), BASE);
    assert.equal(isNetworkSynced(), false);
    assert.equal(storage.get('core_clock_net_offset_v1'), '0');
    assert.equal(netClockStatus().state, 'disabled');
    assert.equal(clockStatusText(), 'network time off — device time');
    assert.equal(clockStatusText({ ...netClockStatus(), state: 'idle', corrected: false }), 'device time — not synced yet');
    assert.equal(clockStatusText({ ...netClockStatus(), state: 'offline', corrected: false }), 'offline — device time');
    assert.equal(clockStatusText({ ...netClockStatus(), state: 'synced', corrected: true, offsetMs: 300 }), 'internet time ✓ (device clock accurate)');
  });

  it('shares one request between concurrent callers', async (t) => {
    useDeviceClock(t, BASE);
    let calls = 0;
    const fetchSpy: FetchLike = async (url) => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => (url.includes('cloudflare.com') ? trace(BASE + HOUR) : 'garbage') };
    };
    const [a, b] = await Promise.all([
      syncNetworkTime(true, { fetch: fetchSpy, now: () => device.ms, corroborateMs: 0 }),
      syncNetworkTime(true, { fetch: fetchSpy, now: () => device.ms, corroborateMs: 0 }),
    ]);
    assert.deepEqual([a, b], [true, true]);
    assert.equal(calls, 3, 'one request per wave-1 source, not two');
    await resetClock();
  });

  it('formats the size of a clock error', () => {
    assert.equal(formatClockSkew(0), '0 s');
    assert.equal(formatClockSkew(45_000), '45 s');
    assert.equal(formatClockSkew(13 * 60 * 1000), '13 m');
    assert.equal(formatClockSkew(2 * HOUR + 13 * 60 * 1000), '2 h 13 m');
    assert.equal(formatClockSkew(2 * HOUR), '2 h');
    assert.equal(formatClockSkew(27 * HOUR), '1 d 3 h');
    assert.equal(formatClockSkew(48 * HOUR), '2 d');
    assert.equal(formatClockSkew(-(2 * HOUR + 13 * 60 * 1000)), '2 h 13 m', 'ahead or behind reads the same');
  });

  it('announces a zone change to the same subscribers', async () => {
    await resetClock();
    const kinds: string[] = [];
    const off = onClockChange((event) => kinds.push(event.kind));
    const before = clockVersion();
    setZone('Asia/Tokyo', 'gps');
    off();
    assert.deepEqual(kinds, ['zone']);
    assert.equal(clockVersion(), before + 1);
    assert.equal(currentZoneSource(), 'gps');
    assert.match(zoneLabel(), /from location$/);
    clearZone();
    assert.equal(currentZoneSource(), 'device');
    await resetClock();
  });
});

// ---------------------------------------------------------------------------
// detectZone: GPS → internet address → device
// ---------------------------------------------------------------------------

describe('v10 time — zone detection', () => {
  it("uses the internet address for the zone when GPS is unavailable (source 'ip')", async () => {
    await resetClock();
    // Node has no geolocation API: GPS is "unavailable", exactly like a denied permission.
    const byGeo = await detectZone(true, {
      fetch: fakeFetch({
        'https://ipwho.is/': '{"country_code":"BD","latitude":23.8,"longitude":90.4,"timezone":{"id":"Asia/Dhaka"}}',
        'https://ipinfo.io/json': '{"country":"BD","timezone":"Asia/Dhaka"}',
      }),
      now: () => Date.now(),
    });
    assert.equal(byGeo.source, 'ip');
    assert.equal(byGeo.zone, 'Asia/Dhaka');
    assert.equal(byGeo.ipMethod, 'geoip');
    assert.equal(byGeo.reason, 'unavailable');
    assert.equal(currentZoneSource(), 'ip');
    assert.match(zoneLabel(), /from internet address$/);
    assert.equal(zoneOffsetMs('Asia/Dhaka', now()), 6 * HOUR);

    // IP geolocation down → the country of the last Cloudflare trace answer.
    const down = fakeFetch({ 'https://ipwho.is/': '{"success":false}', 'https://ipinfo.io/json': '{"success":false}' });
    await syncTime({ fetch: fakeFetch({ 'https://cloudflare.com/': trace(BASE, 'BD') }), now: () => device.ms, corroborateMs: 0 });
    const byCountry = await freshClock('ip-country').then((m) => m.detectZone(true, { fetch: down, now: () => Date.now() }));
    assert.equal(byCountry.source, 'ip');
    assert.equal(byCountry.ipMethod, 'country');
    assert.equal(byCountry.zone, 'Asia/Dhaka');

    // The country has several zones → the device zone, honestly labelled.
    await syncTime({ fetch: fakeFetch({ 'https://cloudflare.com/': trace(BASE, 'US') }), now: () => device.ms, corroborateMs: 0 });
    const fallback = await freshClock('ip-none').then((m) => m.detectZone(true, { fetch: down, now: () => Date.now() }));
    assert.equal(fallback.source, 'device');
    assert.equal(fallback.ipMethod, undefined);

    // The user chose the device zone: the internet address is never asked.
    const asked: string[] = [];
    const spyFetch: FetchLike = async (url) => {
      asked.push(url);
      throw new Error('offline');
    };
    const manual = await detectZone(false, { fetch: spyFetch });
    assert.equal(manual.source, 'device');
    assert.equal(manual.reason, 'disabled');
    assert.deepEqual(asked, []);
    await resetClock();
  });
});
