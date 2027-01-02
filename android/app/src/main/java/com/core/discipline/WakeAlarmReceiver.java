package com.core.discipline;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/**
 * v8: fires at the alarm time (from AlarmManager) and starts the ringing service.
 *
 * The receiver de-duplicates: the exact alarm and its one-minute backup share an id, so the second
 * trigger is ignored while the first is still ringing, and a trigger that arrives within 90
 * seconds of the last ring of the same id is dropped. It then advances a repeating alarm to its
 * next day so the alarm chain never depends on the app being opened.
 */
public class WakeAlarmReceiver extends BroadcastReceiver {
    static final String ACTION = "com.core.discipline.WAKE_ALARM";
    static final String EXTRA_ID = "coreAlarmId";
    static final String EXTRA_TITLE = "coreAlarmTitle";
    static final String EXTRA_BODY = "coreAlarmBody";
    static final String EXTRA_TIME = "coreAlarmTime";
    static final String EXTRA_REPEAT_DAYS = "coreAlarmRepeatDays";
    /** v10: real-time correction (ms) and the user's location zone for advancing repeating alarms. */
    static final String EXTRA_CLOCK_OFFSET = "coreAlarmClockOffset";
    static final String EXTRA_ZONE_ID = "coreAlarmZoneId";

    private static int lastId = 0;
    private static long lastFiredAt = 0L;

    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            if (intent == null || !ACTION.equals(intent.getAction())) return;
            int id = intent.getIntExtra(EXTRA_ID, 7001);
            long now = System.currentTimeMillis();
            if (AlarmRingService.isRinging() || (id == lastId && now - lastFiredAt < 90_000L)) {
                Log.i("CoreWakeAlarm", "duplicate trigger for alarm " + id + " ignored");
                return;
            }
            lastId = id;
            lastFiredAt = now;
            String title = intent.getStringExtra(EXTRA_TITLE);
            String body = intent.getStringExtra(EXTRA_BODY);
            if (title == null || title.length() == 0) title = "Core";
            if (body == null || body.length() == 0) body = "Time to get up.";
            String time = intent.getStringExtra(EXTRA_TIME);
            String repeatDays = intent.getStringExtra(EXTRA_REPEAT_DAYS);

            AlarmRingService.start(context, id, title, body);

            // Advance a repeating alarm to its next occurrence right away.
            long clockOffset = intent.getLongExtra(EXTRA_CLOCK_OFFSET, 0L);
            String zoneId = intent.getStringExtra(EXTRA_ZONE_ID);
            if (time != null && time.length() > 0) {
                long next = AlarmScheduler.nextDeviceOccurrence(time, repeatDays, now, clockOffset, zoneId);
                if (next > now) AlarmScheduler.scheduleAt(context, id, next, title, body, time, repeatDays, true, clockOffset, zoneId);
            } else {
                AlarmScheduler.prune(context, now);
            }
        } catch (Exception e) {
            // An alarm must never crash the device; the in-app scheduler still rings when Core is open.
            Log.w("CoreWakeAlarm", "receiver: " + e.getMessage());
        }
    }
}
