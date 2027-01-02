/**
 * Core v10 — the network time sources a browser (or an Android WebView) can actually read.
 *
 * Why this module exists: the v5 synchroniser had one source (cloudflare.com/cdn-cgi/trace) and a
 * fallback that could never work. The browser only exposes response bodies and a few
 * "CORS-safelisted" headers; `Date` is NOT one of them, so `response.headers.get('date')` returns
 * null cross-origin unless the server lists it in `Access-Control-Expose-Headers`. Checked from
 * the sandbox with `curl -D - -H "Origin: …"`:
 *
 *   cloudflare.com / 1.1.1.1 / www.cloudflare.com / cloudflare-dns.com  /cdn-cgi/trace
 *       → 200, `Access-Control-Allow-Origin: *`, time in the body (`ts=`, whole seconds)  ✓
 *   timeapi.io  /api/Time/current/zone?timeZone=UTC
 *       → 200 with `Access-Control-Allow-Origin: *`, ms-precise JSON — but ~25-50 % of the
 *         calls answer 502, so it is only a second opinion                            ✓ (unreliable)
 *   worldtimeapi.org  /api/timezone/Etc/UTC
 *       → CORS-enabled JSON (`unixtime`), but unreachable (TLS failure) from the sandbox;
 *         kept as a last-resort source                                                    △
 *   api.github.com      → CORS ok, but `Access-Control-Expose-Headers` does not list `Date` ✗
 *   www.google.com      → no CORS header at all: the browser blocks the response            ✗
 *   ipapi.co/json/      → 403 bot challenge; worldclockapi.com → expired certificate        ✗
 *
 * So every source here puts the time in the BODY, each answer is validated (plausible year,
 * agreement with the other answers) and the clock offset is the agreement of the answers. All
 * network calls go through an injectable `fetch`-like function so the tests never touch the
 * network.
 *
 * For the time zone, when GPS is unavailable the app can ask an IP-geolocation service for an
 * IANA zone (ipwho.is and ipinfo.io both answer with `Access-Control-Allow-Origin: *`), and as a
 * last resort map the Cloudflare trace's `loc=<country>` to the zone of single-zone countries.
 */

export interface MiniResponse {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}

export interface MiniRequestInit {
  method?: 'GET' | 'HEAD';
  cache?: 'no-store';
  signal?: AbortSignal | null;
}

/** Structural subset of `fetch` — the global `fetch` is assignable, tests pass a fake. */
export type FetchLike = (url: string, init?: MiniRequestInit) => Promise<MiniResponse>;

export interface NetworkOptions {
  fetch?: FetchLike;
  /** Device clock in ms — `Date.now` by default. */
  now?: () => number;
  /** Per-request timeout. */
  timeoutMs?: number;
}

/** Per-request timeout (3.5 s: a slow mobile link still finishes a 300-byte answer). */
export const DEFAULT_SOURCE_TIMEOUT_MS = 3500;
/** Whole budget for one synchronisation attempt. */
export const DEFAULT_SYNC_DEADLINE_MS = 9000;
/** How long a second opinion is awaited after the first valid answer. */
export const DEFAULT_CORROBORATE_MS = 1000;
/** Answers further apart than this disagree (a wrong source must not drag the clock). */
export const CONSENSUS_TOLERANCE_MS = 2 * 60 * 1000;
export const MIN_PLAUSIBLE_YEAR = 2020;
export const MAX_PLAUSIBLE_YEAR = 2100;

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

export function epochYear(ms: number): number {
  return new Date(ms).getUTCFullYear();
}

/**
 * The only sanity check on a time answer: the year must be plausible. There is deliberately no
 * limit on how far the phone's clock may be off — a phone set to the wrong month, year or even
 * decade must still be corrected — only the RESULT of the correction has to make sense.
 */
export function isPlausibleEpochMs(ms: number): boolean {
  if (!Number.isFinite(ms)) return false;
  const year = epochYear(ms);
  return year >= MIN_PLAUSIBLE_YEAR && year <= MAX_PLAUSIBLE_YEAR;
}

const validZones = new Set<string>();
const invalidZones = new Set<string>();

/** True when `zone` is an IANA zone the runtime knows (checked through Intl, cached). */
export function isValidTimeZone(zone: string | null | undefined): zone is string {
  if (!zone || typeof zone !== 'string') return false;
  if (validZones.has(zone)) return true;
  if (invalidZones.has(zone)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    validZones.add(zone);
    return true;
  } catch {
    invalidZones.add(zone);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Parsers — pure functions, one per response format
// ---------------------------------------------------------------------------

/** A server time stamp: epoch ms and the resolution it was produced with. */
export interface TimeStamp {
  ms: number;
  /** 1000 for whole-second stamps (the stamp is the FLOOR of the true time), 1 for milliseconds. */
  resolutionMs: number;
}

export interface CloudflareTrace {
  fields: Record<string, string>;
  /** Epoch ms of the `ts=` field (null when absent or malformed). */
  tsMs: number | null;
  /** ISO country code of the caller's address (`loc=`), e.g. "BD". */
  loc: string | null;
  /** Cloudflare data centre code (`colo=`), e.g. "DAC". */
  colo: string | null;
}

/** Parses `https://…/cdn-cgi/trace` (`key=value` per line, `ts=` is epoch seconds). */
export function parseCloudflareTrace(body: string): CloudflareTrace {
  const fields: Record<string, string> = {};
  for (const line of String(body || '').split(/\r?\n/)) {
    const eq = line.indexOf('=');
    if (eq > 0) fields[line.slice(0, eq)] = line.slice(eq + 1).trim();
  }
  const ts = Number(fields.ts);
  const tsMs = Number.isFinite(ts) && ts > 0 ? Math.round(ts * 1000) : null;
  const loc = /^[A-Z]{2}$/.test(fields.loc || '') ? fields.loc : null;
  const colo = /^[A-Z]{3}$/.test(fields.colo || '') ? fields.colo : null;
  return { fields, tsMs, loc, colo };
}

function traceStamp(_res: MiniResponse, body: string): TimeStamp | null {
  const trace = parseCloudflareTrace(body);
  if (trace.tsMs === null) return null;
  // `ts=1798883594.000`: whole seconds (measured: the stamp is the floor of the server time), so the
  // true time is uniformly spread over the next second. A stamp with fractions is taken as is.
  const wholeSeconds = Number(trace.fields.ts) % 1 === 0;
  return { ms: trace.tsMs, resolutionMs: wholeSeconds ? 1000 : 1 };
}

function safeJson(body: string): Record<string, unknown> | null {
  try {
    const json: unknown = JSON.parse(body);
    return json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function int(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null;
}

/**
 * Parses `https://timeapi.io/api/Time/current/zone?timeZone=UTC`:
 * `{"year":2027,"month":1,"day":2,"hour":9,"minute":54,"seconds":32,"milliSeconds":803,"timeZone":"UTC"}`.
 * The fields are only meaningful when the server confirmed the UTC zone we asked for.
 */
export function parseTimeApiIo(body: string): TimeStamp | null {
  const json = safeJson(body);
  if (!json || json.timeZone !== 'UTC') return null;
  const y = int(json.year);
  const mo = int(json.month);
  const d = int(json.day);
  const h = int(json.hour);
  const mi = int(json.minute);
  const s = int(json.seconds);
  const ms = int(json.milliSeconds) ?? 0;
  if (y === null || mo === null || d === null || h === null || mi === null || s === null) return null;
  const time = Date.UTC(y, mo - 1, d, h, mi, s, Math.max(0, Math.min(999, ms)));
  return Number.isFinite(time) ? { ms: time, resolutionMs: 1 } : null;
}

/**
 * Parses `https://worldtimeapi.org/api/timezone/Etc/UTC`:
 * `{"unixtime":1798883672,"utc_datetime":"2027-01-02T09:54:32.803761","timezone":"Etc/UTC"}`.
 * `unixtime` is whole seconds; `utc_datetime` is used when it is missing.
 */
export function parseWorldTimeApi(body: string): TimeStamp | null {
  const json = safeJson(body);
  if (!json) return null;
  const unix = int(json.unixtime);
  if (unix !== null && unix > 0) return { ms: unix * 1000, resolutionMs: 1000 };
  if (typeof json.utc_datetime === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(json.utc_datetime)) {
    const ms = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(json.utc_datetime) ? json.utc_datetime : `${json.utc_datetime}Z`);
    return Number.isFinite(ms) ? { ms, resolutionMs: 1 } : null;
  }
  return null;
}

/** What an IP-geolocation answer tells us about the user's place. */
export interface IpGeo {
  zone: string | null;
  lat: number | null;
  lon: number | null;
  /** ISO country code, e.g. "BD". */
  country: string | null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Parses the IP-geolocation formats the app uses (all CORS-enabled):
 *   ipwho.is   `{"latitude":22.27,"longitude":114.17,"country_code":"HK","timezone":{"id":"Asia/Hong_Kong"}}`
 *   ipinfo.io  `{"country":"HK","loc":"22.2783,114.1747","timezone":"Asia/Hong_Kong"}`
 *   ipbase     `{"country_code":"HK","latitude":22.28,"longitude":114.15,"time_zone":"Asia\/Hong_Kong"}`
 */
export function parseIpGeo(body: string): IpGeo {
  const geo: IpGeo = { zone: null, lat: null, lon: null, country: null };
  const json = safeJson(body);
  if (!json) return geo;
  const tz = json.timezone;
  if (typeof tz === 'string') geo.zone = tz;
  else if (tz && typeof tz === 'object' && typeof (tz as Record<string, unknown>).id === 'string') geo.zone = (tz as Record<string, unknown>).id as string;
  else if (typeof json.time_zone === 'string') geo.zone = json.time_zone;
  geo.lat = num(json.latitude);
  geo.lon = num(json.longitude);
  if (geo.lat === null && typeof json.loc === 'string') {
    const [lat, lon] = json.loc.split(',').map(Number);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      geo.lat = lat;
      geo.lon = lon;
    }
  }
  const country = typeof json.country_code === 'string' ? json.country_code : typeof json.country === 'string' ? json.country : '';
  geo.country = /^[A-Z]{2}$/.test(country) ? country : null;
  return geo;
}

// ---------------------------------------------------------------------------
// Time sources
// ---------------------------------------------------------------------------

export interface TimeSource {
  /** Shown in the clock status, e.g. "cloudflare.com". */
  id: string;
  /**
   * Independent operators have their own clocks. Hosts of one operator share a family so two
   * Cloudflare answers never out-vote an independent service that disagrees with both.
   */
  family: string;
  url: string;
  /** Wave 1 is asked at once; wave 2 only when nothing in wave 1 answered. */
  wave: 1 | 2;
  /** Extracts the stamp from the response; null when the answer is not what we expect. */
  read(res: MiniResponse, body: string): TimeStamp | null;
  /** Optional hook for side information (the trace's `loc=` feeds the IP zone fallback). */
  observe?(body: string): void;
}

let lastTrace: { loc: string | null; colo: string | null; at: number } | null = null;

function rememberTrace(body: string): void {
  const trace = parseCloudflareTrace(body);
  if (trace.loc || trace.colo) lastTrace = { loc: trace.loc, colo: trace.colo, at: Date.now() };
}

function traceSource(id: string, host: string, wave: 1 | 2): TimeSource {
  return { id, family: 'cloudflare', url: `https://${host}/cdn-cgi/trace`, wave, read: traceStamp, observe: rememberTrace };
}

/**
 * Asked in order. Every URL was checked for `Access-Control-Allow-Origin` (see the top of the file).
 * `1.1.1.1` needs no DNS lookup; `www.cloudflare.com` / `cloudflare-dns.com` are separate hosts
 * of the same service; `timeapi.io` is the independent second opinion.
 */
export const TIME_SOURCES: TimeSource[] = [
  traceSource('cloudflare.com', 'cloudflare.com', 1),
  traceSource('1.1.1.1', '1.1.1.1', 1),
  {
    id: 'timeapi.io',
    family: 'timeapi',
    url: 'https://timeapi.io/api/Time/current/zone?timeZone=UTC',
    wave: 1,
    read: (_res, body) => parseTimeApiIo(body),
  },
  traceSource('www.cloudflare.com', 'www.cloudflare.com', 2),
  traceSource('cloudflare-dns.com', 'cloudflare-dns.com', 2),
  {
    id: 'worldtimeapi.org',
    family: 'worldtime',
    url: 'https://worldtimeapi.org/api/timezone/Etc/UTC',
    wave: 2,
    read: (_res, body) => parseWorldTimeApi(body),
  },
];

/** The `loc=` country of the most recent Cloudflare trace answer (null when there is none or it is old). */
export function lastTraceCountry(maxAgeMs = 10 * 60 * 1000, now: number = Date.now()): string | null {
  if (!lastTrace || !lastTrace.loc) return null;
  // Absolute on purpose: a device clock that moved backwards does not make the answer stale.
  return Math.abs(now - lastTrace.at) <= maxAgeMs ? lastTrace.loc : null;
}

// ---------------------------------------------------------------------------
// Country → zone (last-resort zone when neither GPS nor IP geolocation answered)
// ---------------------------------------------------------------------------

/**
 * ISO 3166-1 alpha-2 → IANA zone for every country that has exactly one zone (derived from the
 * IANA `zone.tab`), plus the dominant zone of a few countries with several zones where one zone
 * covers the overwhelming majority of people (China → Asia/Shanghai, Spain → Europe/Madrid, …).
 * Countries with several real zones (US, CA, RU, AU, BR, MX…) are absent on purpose: guessing
 * there would show the wrong hour, so the device zone is kept instead.
 */
export const COUNTRY_ZONES: Readonly<Record<string, string>> = Object.fromEntries(
  `
  AD:Europe/Andorra                  AE:Asia/Dubai                      AF:Asia/Kabul                      AG:America/Antigua                 AI:America/Anguilla
  AL:Europe/Tirane                   AM:Asia/Yerevan                    AO:Africa/Luanda                   AS:Pacific/Pago_Pago               AT:Europe/Vienna
  AW:America/Aruba                   AX:Europe/Mariehamn                AZ:Asia/Baku                       BA:Europe/Sarajevo                 BB:America/Barbados
  BD:Asia/Dhaka                      BE:Europe/Brussels                 BF:Africa/Ouagadougou              BG:Europe/Sofia                    BH:Asia/Bahrain
  BI:Africa/Bujumbura                BJ:Africa/Porto-Novo               BL:America/St_Barthelemy           BM:Atlantic/Bermuda                BN:Asia/Brunei
  BO:America/La_Paz                  BQ:America/Kralendijk              BS:America/Nassau                  BT:Asia/Thimphu                    BW:Africa/Gaborone
  BY:Europe/Minsk                    BZ:America/Belize                  CC:Indian/Cocos                    CF:Africa/Bangui                   CG:Africa/Brazzaville
  CH:Europe/Zurich                   CI:Africa/Abidjan                  CK:Pacific/Rarotonga               CM:Africa/Douala                   CO:America/Bogota
  CR:America/Costa_Rica              CU:America/Havana                  CV:Atlantic/Cape_Verde             CW:America/Curacao                 CX:Indian/Christmas
  CZ:Europe/Prague                   DJ:Africa/Djibouti                 DK:Europe/Copenhagen               DM:America/Dominica                DO:America/Santo_Domingo
  DZ:Africa/Algiers                  EE:Europe/Tallinn                  EG:Africa/Cairo                    EH:Africa/El_Aaiun                 ER:Africa/Asmara
  ET:Africa/Addis_Ababa              FI:Europe/Helsinki                 FJ:Pacific/Fiji                    FK:Atlantic/Stanley                FO:Atlantic/Faroe
  FR:Europe/Paris                    GA:Africa/Libreville               GB:Europe/London                   GD:America/Grenada                 GE:Asia/Tbilisi
  GF:America/Cayenne                 GG:Europe/Guernsey                 GH:Africa/Accra                    GI:Europe/Gibraltar                GM:Africa/Banjul
  GN:Africa/Conakry                  GP:America/Guadeloupe              GQ:Africa/Malabo                   GR:Europe/Athens                   GS:Atlantic/South_Georgia
  GT:America/Guatemala               GU:Pacific/Guam                    GW:Africa/Bissau                   GY:America/Guyana                  HK:Asia/Hong_Kong
  HN:America/Tegucigalpa             HR:Europe/Zagreb                   HT:America/Port-au-Prince          HU:Europe/Budapest                 IE:Europe/Dublin
  IL:Asia/Jerusalem                  IM:Europe/Isle_of_Man              IN:Asia/Kolkata                    IO:Indian/Chagos                   IQ:Asia/Baghdad
  IR:Asia/Tehran                     IS:Atlantic/Reykjavik              IT:Europe/Rome                     JE:Europe/Jersey                   JM:America/Jamaica
  JO:Asia/Amman                      JP:Asia/Tokyo                      KE:Africa/Nairobi                  KG:Asia/Bishkek                    KH:Asia/Phnom_Penh
  KM:Indian/Comoro                   KN:America/St_Kitts                KP:Asia/Pyongyang                  KR:Asia/Seoul                      KW:Asia/Kuwait
  KY:America/Cayman                  LA:Asia/Vientiane                  LB:Asia/Beirut                     LC:America/St_Lucia                LI:Europe/Vaduz
  LK:Asia/Colombo                    LR:Africa/Monrovia                 LS:Africa/Maseru                   LT:Europe/Vilnius                  LU:Europe/Luxembourg
  LV:Europe/Riga                     LY:Africa/Tripoli                  MA:Africa/Casablanca               MC:Europe/Monaco                   MD:Europe/Chisinau
  ME:Europe/Podgorica                MF:America/Marigot                 MG:Indian/Antananarivo             MK:Europe/Skopje                   ML:Africa/Bamako
  MM:Asia/Yangon                     MO:Asia/Macau                      MP:Pacific/Saipan                  MQ:America/Martinique              MR:Africa/Nouakchott
  MS:America/Montserrat              MT:Europe/Malta                    MU:Indian/Mauritius                MV:Indian/Maldives                 MW:Africa/Blantyre
  MZ:Africa/Maputo                   NA:Africa/Windhoek                 NC:Pacific/Noumea                  NE:Africa/Niamey                   NF:Pacific/Norfolk
  NG:Africa/Lagos                    NI:America/Managua                 NL:Europe/Amsterdam                NO:Europe/Oslo                     NP:Asia/Kathmandu
  NR:Pacific/Nauru                   NU:Pacific/Niue                    OM:Asia/Muscat                     PA:America/Panama                  PE:America/Lima
  PH:Asia/Manila                     PK:Asia/Karachi                    PL:Europe/Warsaw                   PM:America/Miquelon                PN:Pacific/Pitcairn
  PR:America/Puerto_Rico             PW:Pacific/Palau                   PY:America/Asuncion                QA:Asia/Qatar                      RE:Indian/Reunion
  RO:Europe/Bucharest                RS:Europe/Belgrade                 RW:Africa/Kigali                   SA:Asia/Riyadh                     SB:Pacific/Guadalcanal
  SC:Indian/Mahe                     SD:Africa/Khartoum                 SE:Europe/Stockholm                SG:Asia/Singapore                  SH:Atlantic/St_Helena
  SI:Europe/Ljubljana                SJ:Arctic/Longyearbyen             SK:Europe/Bratislava               SL:Africa/Freetown                 SM:Europe/San_Marino
  SN:Africa/Dakar                    SO:Africa/Mogadishu                SR:America/Paramaribo              SS:Africa/Juba                     ST:Africa/Sao_Tome
  SV:America/El_Salvador             SX:America/Lower_Princes           SY:Asia/Damascus                   SZ:Africa/Mbabane                  TC:America/Grand_Turk
  TD:Africa/Ndjamena                 TF:Indian/Kerguelen                TG:Africa/Lome                     TH:Asia/Bangkok                    TJ:Asia/Dushanbe
  TK:Pacific/Fakaofo                 TL:Asia/Dili                       TM:Asia/Ashgabat                   TN:Africa/Tunis                    TO:Pacific/Tongatapu
  TR:Europe/Istanbul                 TT:America/Port_of_Spain           TV:Pacific/Funafuti                TW:Asia/Taipei                     TZ:Africa/Dar_es_Salaam
  UG:Africa/Kampala                  UY:America/Montevideo              VA:Europe/Vatican                  VC:America/St_Vincent              VE:America/Caracas
  VG:America/Tortola                 VI:America/St_Thomas               VN:Asia/Ho_Chi_Minh                VU:Pacific/Efate                   WF:Pacific/Wallis
  WS:Pacific/Apia                    YE:Asia/Aden                       YT:Indian/Mayotte                  ZA:Africa/Johannesburg             ZM:Africa/Lusaka
  ZW:Africa/Harare                   AR:America/Argentina/Buenos_Aires  CD:Africa/Kinshasa                 CL:America/Santiago                CN:Asia/Shanghai
  CY:Asia/Nicosia                    DE:Europe/Berlin                   EC:America/Guayaquil               ES:Europe/Madrid                   FM:Pacific/Chuuk
  GL:America/Nuuk                    ID:Asia/Jakarta                    KI:Pacific/Tarawa                  KZ:Asia/Almaty                     MH:Pacific/Majuro
  MN:Asia/Ulaanbaatar                MY:Asia/Kuala_Lumpur               NZ:Pacific/Auckland                PG:Pacific/Port_Moresby            PS:Asia/Gaza
  PT:Europe/Lisbon                   UA:Europe/Kyiv                     UZ:Asia/Tashkent
  `
    .split(/\s+/)
    .filter(Boolean)
    .map((entry) => {
      const i = entry.indexOf(':');
      return [entry.slice(0, i), entry.slice(i + 1)];
    })
);

/** Zone for an ISO country code, or null when the country is unknown or has several zones. */
export function zoneForCountry(code: string | null | undefined): string | null {
  if (!code) return null;
  const zone = COUNTRY_ZONES[code.toUpperCase()];
  return isValidTimeZone(zone) ? zone : null;
}

// ---------------------------------------------------------------------------
// IP geolocation
// ---------------------------------------------------------------------------

export const IP_GEO_SOURCES: Array<{ id: string; url: string }> = [
  { id: 'ipwho.is', url: 'https://ipwho.is/' },
  { id: 'ipinfo.io', url: 'https://ipinfo.io/json' },
];

async function getText(url: string, opts: NetworkOptions): Promise<string> {
  const fetchLike = opts.fetch ?? defaultFetch();
  if (!fetchLike) throw new Error('no fetch');
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), opts.timeoutMs ?? DEFAULT_SOURCE_TIMEOUT_MS) : null;
  try {
    const res = await fetchLike(url, { method: 'GET', cache: 'no-store', signal: ctrl?.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function defaultFetch(): FetchLike | null {
  if (typeof fetch !== 'function') return null;
  return (url, init) => fetch(url, init);
}

/**
 * Asks the IP-geolocation services at once and returns the first answer that names a valid IANA
 * zone. Null when none answered (offline, blocked, rate-limited).
 */
export async function fetchIpGeo(opts: NetworkOptions = {}): Promise<IpGeo | null> {
  if (!opts.fetch && typeof fetch !== 'function') return null;
  const answers = await Promise.all(
    IP_GEO_SOURCES.map(async (source) => {
      try {
        const geo = parseIpGeo(await getText(source.url, opts));
        return isValidTimeZone(geo.zone) ? geo : null;
      } catch {
        return null;
      }
    })
  );
  return answers.find(Boolean) ?? null;
}

/**
 * The country of the user's internet address from Cloudflare's trace (`loc=BD`). Reuses the answer
 * of the time synchronisation when it is recent; otherwise asks once.
 */
export async function fetchTraceCountry(opts: NetworkOptions = {}): Promise<string | null> {
  if (!opts.fetch && typeof fetch !== 'function') return null;
  const now = opts.now ?? Date.now;
  const cached = lastTraceCountry(10 * 60 * 1000, now());
  if (cached) return cached;
  try {
    const body = await getText('https://cloudflare.com/cdn-cgi/trace', opts);
    rememberTrace(body);
    return parseCloudflareTrace(body).loc;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Measuring and agreeing on the clock offset
// ---------------------------------------------------------------------------

/** One validated answer: what the server's clock read, and what the device clock read at that moment. */
export interface TimeSample {
  source: string;
  family: string;
  /** Best estimate of the server clock (epoch ms) when the answer was produced. */
  serverMs: number;
  /** Device clock at the midpoint of the request (best estimate of the device clock when the answer was produced). */
  deviceMs: number;
  rttMs: number;
  /** Half-width of the uncertainty of `serverMs - deviceMs` (latency + stamp resolution). */
  uncertaintyMs: number;
}

export interface RejectedSource {
  source: string;
  reason: string;
}

export interface Consensus {
  accepted: TimeSample[];
  rejected: Array<{ source: string; reason: string }>;
  /** Weighted mean of `serverMs - deviceMs` over the accepted answers (real − device). */
  offsetMs: number;
  /** Combined uncertainty of the offset. */
  uncertaintyMs: number;
  /** The accepted answer with the smallest uncertainty (within the winning group). */
  best: TimeSample;
  /**
   * `single`: only one answer; `agree`: several answers agree; `tie`: two answers disagree and
   * nothing breaks it — the source listed first in `TIME_SOURCES` (the trust order) is used.
   */
  agreement: 'single' | 'agree' | 'tie';
}

/**
 * Groups answers into clusters of answers that agree (within `toleranceMs`) and picks the cluster
 * with the most independent families, then the most answers, then the higher-priority source.
 * A source that disagrees with that majority is rejected.
 */
export function selectConsensus(samples: TimeSample[], toleranceMs = CONSENSUS_TOLERANCE_MS): Consensus | null {
  if (!samples.length) return null;
  const ordered = samples.slice().sort((a, b) => a.uncertaintyMs - b.uncertaintyMs || a.rttMs - b.rttMs);
  const clusters: Array<{ members: TimeSample[]; center: number }> = [];
  for (const sample of ordered) {
    const offset = sample.serverMs - sample.deviceMs;
    const hit = clusters.find((cluster) => Math.abs(cluster.center - offset) <= toleranceMs);
    if (hit) {
      hit.members.push(sample);
      const offsets = hit.members.map((m) => m.serverMs - m.deviceMs).sort((a, b) => a - b);
      hit.center = offsets[Math.floor(offsets.length / 2)];
    } else {
      clusters.push({ members: [sample], center: offset });
    }
  }
  const score = (cluster: { members: TimeSample[]; center: number }) => {
    const families = new Set(cluster.members.map((m) => m.family)).size;
    const bestIndex = Math.min(...cluster.members.map((m) => samples.indexOf(m)));
    return { families, members: cluster.members.length, bestIndex };
  };
  const ranked = clusters.slice().sort((a, b) => {
    const sa = score(a);
    const sb = score(b);
    return sb.families - sa.families || sb.members - sa.members || sa.bestIndex - sb.bestIndex;
  });
  const winner = ranked[0];
  const runnerUp = ranked[1];
  const agreement: Consensus['agreement'] = samples.length === 1 ? 'single' : runnerUp && score(runnerUp).families === score(winner).families && score(runnerUp).members === score(winner).members ? 'tie' : 'agree';
  const accepted = winner.members;
  const rejected = samples.filter((s) => !accepted.includes(s)).map((s) => ({
    source: s.source,
    reason: `disagrees with ${accepted[0].source} by ${Math.round(Math.abs(s.serverMs - s.deviceMs - winner.center) / 1000)} s`,
  }));
  // Inverse-variance weighting: a precise answer counts more than a slow whole-second one.
  let weightSum = 0;
  let weighted = 0;
  for (const sample of accepted) {
    const weight = 1 / Math.max(1, sample.uncertaintyMs) ** 2;
    weightSum += weight;
    weighted += weight * (sample.serverMs - sample.deviceMs);
  }
  return {
    accepted,
    rejected,
    offsetMs: weighted / weightSum,
    uncertaintyMs: 1 / Math.sqrt(weightSum),
    best: accepted[0],
    agreement,
  };
}

export interface SyncTimeOptions extends NetworkOptions {
  sources?: TimeSource[];
  /** Whole budget for one attempt; the second wave is skipped when the first already used it up. */
  deadlineMs?: number;
  /** How long to wait for a second opinion after the first valid answer (0 = take the first answer and go). */
  corroborateMs?: number;
}

export interface SyncTimeResult {
  ok: boolean;
  /** real − device in ms (positive: the device clock is behind). */
  offsetMs: number;
  uncertaintyMs: number;
  /** The accepted answer with the smallest uncertainty. */
  source: string | null;
  family: string | null;
  agreement: Consensus['agreement'] | null;
  accepted: TimeSample[];
  rejected: RejectedSource[];
  /** Why nothing could be used, in one line. */
  error: string | null;
}

interface SyncContext {
  fetch: FetchLike;
  now: () => number;
  timeoutMs: number;
  corroborateMs: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Why one source produced no usable answer (one line, shown in the clock status). */
class SourceError extends Error {}

/**
 * One request: sends, reads the stamp and places the server time at the midpoint of the round trip.
 * The server produced the answer somewhere between `sentAt` and `receivedAt`; assuming the network
 * is symmetric the midpoint is the best guess, and half the round trip is the uncertainty.
 * Resolves only with a plausible answer, so a nonsense answer never counts as "the first answer".
 */
async function measure(source: TimeSource, ctx: SyncContext): Promise<TimeSample> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), ctx.timeoutMs) : null;
  const sentAt = ctx.now();
  try {
    const url = `${source.url}${source.url.includes('?') ? '&' : '?'}_=${sentAt}`;
    const res = await ctx.fetch(url, { method: 'GET', cache: 'no-store', signal: ctrl?.signal });
    const body = await res.text();
    const receivedAt = ctx.now();
    if (!res.ok) throw new SourceError(`HTTP ${res.status}`);
    const stamp = source.read(res, body);
    if (!stamp || !Number.isFinite(stamp.ms) || stamp.ms <= 0) throw new SourceError('no timestamp in the answer');
    if (!isPlausibleEpochMs(stamp.ms)) throw new SourceError(`implausible answer (year ${epochYear(stamp.ms)})`);
    source.observe?.(body);
    const rttMs = Math.max(0, receivedAt - sentAt);
    // A whole-second stamp is the floor of the server time: the true time is up to one second later.
    const serverMs = stamp.ms + stamp.resolutionMs / 2;
    return {
      source: source.id,
      family: source.family,
      serverMs,
      deviceMs: (sentAt + receivedAt) / 2,
      rttMs,
      uncertaintyMs: rttMs / 2 + stamp.resolutionMs / 2,
    };
  } catch (err) {
    if (err instanceof SourceError) throw err;
    const aborted = ctrl?.signal.aborted || (err as { name?: string } | null)?.name === 'AbortError';
    throw new SourceError(aborted ? 'timed out' : 'network error');
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type WaveAnswer = { source: string; sample?: TimeSample; reason?: string };

/**
 * Asks every source of one wave at once. Resolves as soon as all of them answered or failed — or
 * `corroborateMs` after the first valid answer, so a slow or hanging second opinion never delays
 * the clock (the stragglers still hit their own timeout). Answers come back in source order.
 */
async function runWave(sources: TimeSource[], ctx: SyncContext): Promise<WaveAnswer[]> {
  const results: Array<WaveAnswer | undefined> = new Array(sources.length);
  let firstAnswered: (() => void) | null = null;
  const firstAnswer = new Promise<void>((resolve) => {
    firstAnswered = resolve;
  });
  const asked = sources.map(async (source, index) => {
    try {
      const sample = await measure(source, ctx);
      results[index] = { source: source.id, sample };
      firstAnswered?.();
    } catch (err) {
      results[index] = { source: source.id, reason: (err as Error)?.message || 'no answer' };
    }
  });
  const all = Promise.all(asked);
  await Promise.race([
    all,
    firstAnswer.then(() => sleep(ctx.corroborateMs)),
  ]);
  return sources.map((source, index) => results[index] ?? { source: source.id, reason: 'no answer in time' });
}

/**
 * Measures the device clock's error against the internet time. Never throws: when nothing could be
 * read the result is `ok: false` with the reasons. The network calls come from `opts.fetch`
 * (the global `fetch` by default) and the device clock from `opts.now` (`Date.now` by default).
 */
export async function syncTime(opts: SyncTimeOptions = {}): Promise<SyncTimeResult> {
  const fetchLike = opts.fetch ?? defaultFetch();
  const now = opts.now ?? Date.now;
  const startedAt = now();
  const ctx: SyncContext = {
    fetch: fetchLike as FetchLike,
    now,
    timeoutMs: opts.timeoutMs ?? DEFAULT_SOURCE_TIMEOUT_MS,
    corroborateMs: opts.corroborateMs ?? DEFAULT_CORROBORATE_MS,
  };
  const sources = opts.sources ?? TIME_SOURCES;
  const samples: TimeSample[] = [];
  const rejected: RejectedSource[] = [];
  let error: string | null = fetchLike ? null : 'no network access';
  if (fetchLike) {
    for (const wave of [1, 2] as const) {
      const answers = await runWave(sources.filter((s) => s.wave === wave), ctx);
      for (const answer of answers) {
        if (answer.sample) samples.push(answer.sample);
        else rejected.push({ source: answer.source, reason: answer.reason || 'no answer' });
      }
      if (samples.length) break;
      if (now() - startedAt > (opts.deadlineMs ?? DEFAULT_SYNC_DEADLINE_MS)) break;
    }
    if (!samples.length) error = rejected.length ? `no time source answered (${rejected.map((r) => `${r.source}: ${r.reason}`).join('; ')})` : 'no time sources';
  }
  const consensus = selectConsensus(samples);
  if (!consensus) {
    return { ok: false, offsetMs: 0, uncertaintyMs: 0, source: null, family: null, agreement: null, accepted: [], rejected, error };
  }
  return {
    ok: true,
    offsetMs: Math.round(consensus.offsetMs),
    uncertaintyMs: consensus.uncertaintyMs,
    source: consensus.best.source,
    family: consensus.best.family,
    agreement: consensus.agreement,
    accepted: consensus.accepted,
    rejected: [...rejected, ...consensus.rejected],
    error: null,
  };
}
