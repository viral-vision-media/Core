package com.core.discipline;

import android.app.AlarmManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/**
 * v8: AlarmManager forgets every alarm when the phone restarts — one of the ways an alarm was
 * silently "missed". This receiver puts them all back after a reboot, and again when the user
 * grants the exact-alarm permission (the alarms set before that were inexact).
 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        boolean boot = Intent.ACTION_BOOT_COMPLETED.equals(action)
                || "android.intent.action.QUICKBOOT_POWERON".equals(action)
                || "com.htc.intent.action.QUICKBOOT_POWERON".equals(action)
                || Intent.ACTION_LOCKED_BOOT_COMPLETED.equals(action);
        boolean exactGranted = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                && AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED.equals(action);
        if (!boot && !exactGranted) return;
        try {
            AlarmScheduler.restoreAll(context);
        } catch (Exception ignored) {
            // Never crash at boot.
        }
    }
}
