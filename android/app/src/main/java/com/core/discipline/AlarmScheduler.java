package com.core.discipline;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.TimeZone;

/**
 * v8: one place that knows every native alarm Core has set.
 *
 * Alarms live in AlarmManager, which forgets everything on a reboot. Every alarm is therefore also
 * written to SharedPreferences; {@link BootReceiver} puts them back after a restart, and each alarm
 * carries its HH:MM time and weekday rule so it can advance itself to the next day after it rings
 * — tomorrow's wake-up exists even if Core is never opened again today.
 */
final class AlarmScheduler {
    private static final String PREFS = "core_alarms";
    private static final String KEY_ALARMS = "alarms";
    private static final String TAG = "CoreAlarmScheduler";
    /** A second trigger one minute later in case the exact alarm was dropped by the system. */
    static final long BACKUP_DELAY_MS = 60 * 1000L;

    /** Alarms with an id >= this are one-off re-rings / snoozes and are not persisted as repeating. */
    static final int NO_TIME = -1;

    static final class Entry {
        int id;
        long at;
        String title;
        String body;
        /** HH:MM, or null for a one-off alarm. */
        String time;
        /** Comma-separated weekdays (0 = Sunday), or null / empty = every day. */
        String repeatDays;
        /**
         * v10: how far the phone's clock is behind real (internet) time, in ms, and the user's
         * location zone. Repeating alarms are advanced in REAL time and in the user's zone, then
         * converted back to the phone's clock — so a phone set to the wrong time still rings at
         * the right moment.
         */
        long clockOffset;
        String zoneId;
    }

    private AlarmScheduler() {
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static synchronized void scheduleAt(Context ctx, int id, long at, String title, String body, String time, String repeatDays, boolean persist) {
        scheduleAt(ctx, id, at, title, body, time, repeatDays, persist, 0L, null);
    }

    static synchronized void scheduleAt(Context ctx, int id, long at, String title, String body, String time, String repeatDays, boolean persist, long clockOffset, String zoneId) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent fire = new Intent(ctx, WakeAlarmReceiver.class)
                .setAction(WakeAlarmReceiver.ACTION)
                .putExtra(WakeAlarmReceiver.EXTRA_ID, id)
                .putExtra(WakeAlarmReceiver.EXTRA_TITLE, title)
                .putExtra(WakeAlarmReceiver.EXTRA_BODY, body)
                .putExtra(WakeAlarmReceiver.EXTRA_TIME, time)
                .putExtra(WakeAlarmReceiver.EXTRA_REPEAT_DAYS, repeatDays)
                .putExtra(WakeAlarmReceiver.EXTRA_CLOCK_OFFSET, clockOffset)
                .putExtra(WakeAlarmReceiver.EXTRA_ZONE_ID, zoneId);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent primary = PendingIntent.getBroadcast(ctx, id, fire, flags);
        boolean exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms();
        try {
            if (exact) {
                PendingIntent show = PendingIntent.getActivity(ctx, id, new Intent(ctx, MainActivity.class), flags);
                am.setAlarmClock(new AlarmManager.AlarmClockInfo(at, show), primary);
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, primary);
            }
            // Backup trigger: a second, inexact alarm one minute later that is ignored when the
            // first one already rang (WakeAlarmReceiver de-duplicates by id).
            PendingIntent backup = PendingIntent.getBroadcast(ctx, id + 50_000_000, fire, flags);
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at + BACKUP_DELAY_MS, backup);
        } catch (Exception e) {
            Log.w(TAG, "schedule failed: " + e.getMessage());
        }
        if (persist) persist(ctx, id, at, title, body, time, repeatDays, clockOffset, zoneId);
    }

    static synchronized void cancel(Context ctx, int id) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        Intent fire = new Intent(ctx, WakeAlarmReceiver.class).setAction(WakeAlarmReceiver.ACTION);
        int create = PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent primary = PendingIntent.getBroadcast(ctx, id, fire, create);
        PendingIntent backup = PendingIntent.getBroadcast(ctx, id + 50_000_000, fire, create);
        try {
            if (am != null && primary != null) am.cancel(primary);
            if (am != null && backup != null) am.cancel(backup);
        } catch (Exception ignored) {
        }
        try {
            if (primary != null) primary.cancel();
            if (backup != null) backup.cancel();
        } catch (Exception ignored) {
        }
        List<Entry> all = read(ctx);
        List<Entry> keep = new ArrayList<>();
        for (Entry e : all) if (e.id != id) keep.add(e);
        write(ctx, keep);
    }

    /** Drops one-off alarms whose moment has passed and keeps repeating ones (called after boot / fire). */
    static synchronized void prune(Context ctx, long now) {
        List<Entry> all = read(ctx);
        List<Entry> keep = new ArrayList<>();
        boolean changed = false;
        for (Entry e : all) {
            boolean oneOff = e.time == null || e.time.length() == 0;
            if (oneOff && e.at < now - 24 * 3600 * 1000L) {
                changed = true;
                continue;
            }
            keep.add(e);
        }
        if (changed) write(ctx, keep);
    }

    static synchronized List<Entry> read(Context ctx) {
        List<Entry> out = new ArrayList<>();
        try {
            String raw = prefs(ctx).getString(KEY_ALARMS, "[]");
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                Entry e = new Entry();
                e.id = o.optInt("id", 7001);
                e.at = o.optLong("at", 0L);
                e.title = o.optString("title", "Core");
                e.body = o.optString("body", "");
                e.time = o.isNull("time") ? null : o.optString("time", null);
                e.repeatDays = o.isNull("repeatDays") ? null : o.optString("repeatDays", null);
                e.clockOffset = o.optLong("clockOffset", 0L);
                e.zoneId = o.isNull("zoneId") ? null : o.optString("zoneId", null);
                out.add(e);
            }
        } catch (Exception ignored) {
        }
        return out;
    }

    private static synchronized void write(Context ctx, List<Entry> entries) {
        try {
            JSONArray arr = new JSONArray();
            for (Entry e : entries) {
                JSONObject o = new JSONObject();
                o.put("id", e.id);
                o.put("at", e.at);
                o.put("title", e.title);
                o.put("body", e.body);
                o.put("time", e.time == null ? JSONObject.NULL : e.time);
                o.put("repeatDays", e.repeatDays == null ? JSONObject.NULL : e.repeatDays);
                o.put("clockOffset", e.clockOffset);
                o.put("zoneId", e.zoneId == null ? JSONObject.NULL : e.zoneId);
                arr.put(o);
            }
            prefs(ctx).edit().putString(KEY_ALARMS, arr.toString()).apply();
        } catch (Exception ignored) {
        }
    }

    private static synchronized void persist(Context ctx, int id, long at, String title, String body, String time, String repeatDays, long clockOffset, String zoneId) {
        List<Entry> all = read(ctx);
        for (Entry e : all) {
            if (e.id == id) {
                e.at = at;
                e.title = title;
                e.body = body;
                e.time = time;
                e.repeatDays = repeatDays;
                e.clockOffset = clockOffset;
                e.zoneId = zoneId;
                write(ctx, all);
                return;
            }
        }
        Entry e = new Entry();
        e.id = id;
        e.at = at;
        e.title = title;
        e.body = body;
        e.time = time;
        e.repeatDays = repeatDays;
            e.clockOffset = clockOffset;
            e.zoneId = zoneId;
        all.add(e);
        write(ctx, all);
    }

    /** Puts every stored alarm back after a reboot (exact when allowed). */
    static synchronized void restoreAll(Context ctx) {
        long now = System.currentTimeMillis();
        prune(ctx, now);
        int restored = 0;
        for (Entry e : read(ctx)) {
            boolean repeating = e.time != null && e.time.length() > 0;
            if (!repeating && e.at <= now) continue;
            long at = e.at;
            if (repeating && e.at <= now) at = nextDeviceOccurrence(e.time, e.repeatDays, now, e.clockOffset, e.zoneId);
            if (at <= now) continue;
            scheduleAt(ctx, e.id, at, e.title, e.body, e.time, e.repeatDays, false, e.clockOffset, e.zoneId);
            restored++;
        }
        Log.i(TAG, "restored " + restored + " alarm(s)");
    }

    /**
     * v10: next occurrence of a repeating alarm expressed on the PHONE's clock. The wall-clock
     * time is resolved in real (internet) time and in the user's location zone, then shifted back.
     */
    static long nextDeviceOccurrence(String time, String repeatDays, long deviceNow, long clockOffset, String zoneId) {
        long realNow = deviceNow + clockOffset;
        long next = nextOccurrence(time, repeatDays, realNow, zoneId);
        return next > 0 ? next - clockOffset : 0L;
    }

    /** Next epoch (strictly after `now`) for an HH:MM time and an optional weekday rule (device zone). */
    static long nextOccurrence(String time, String repeatDays, long now) {
        return nextOccurrence(time, repeatDays, now, null);
    }

    /** Same, in a given IANA zone (null = the phone's zone). */
    static long nextOccurrence(String time, String repeatDays, long now, String zoneId) {
        if (time == null || time.length() == 0) return 0L;
        String[] parts = time.split(":");
        int h = 0, m = 0;
        try {
            h = Integer.parseInt(parts[0]);
            m = parts.length > 1 ? Integer.parseInt(parts[1]) : 0;
        } catch (Exception e) {
            return 0L;
        }
        List<Integer> days = new ArrayList<>();
        if (repeatDays != null && repeatDays.length() > 0) {
            for (String s : repeatDays.split(",")) {
                try {
                    days.add(Integer.parseInt(s.trim()));
                } catch (Exception ignored) {
                }
            }
        }
        TimeZone zone = null;
        if (zoneId != null && zoneId.length() > 0) {
            try {
                zone = TimeZone.getTimeZone(zoneId);
            } catch (Exception ignored) {
                zone = null;
            }
        }
        Calendar cal = zone == null ? Calendar.getInstance() : Calendar.getInstance(zone);
        cal.setTimeInMillis(now);
        for (int i = 0; i < 8; i++) {
            Calendar c = (Calendar) cal.clone();
            c.add(Calendar.DAY_OF_YEAR, i);
            if (!days.isEmpty() && days.size() < 7 && !days.contains(c.get(Calendar.DAY_OF_WEEK) - 1)) continue;
            c.set(Calendar.HOUR_OF_DAY, h);
            c.set(Calendar.MINUTE, m);
            c.set(Calendar.SECOND, 0);
            c.set(Calendar.MILLISECOND, 0);
            if (c.getTimeInMillis() > now) return c.getTimeInMillis();
        }
        return 0L;
    }
}
