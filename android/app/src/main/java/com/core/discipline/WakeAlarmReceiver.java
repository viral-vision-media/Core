package com.core.discipline;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;

/**
 * v7: the wake-up alarm that opens Core even when the phone is locked.
 *
 * The notification plugin only posts a normal notification, so with the screen off the alarm was
 * just a silent line on the lock screen. This receiver is fired by AlarmManager at the exact alarm
 * time and posts a notification with a FULL-SCREEN INTENT: Android then wakes the screen and
 * launches MainActivity (which is showWhenLocked + turnScreenOn) over the lock screen, exactly
 * like a real alarm clock app. Everything is wrapped so a failure never crashes the device.
 */
public class WakeAlarmReceiver extends BroadcastReceiver {
    static final String CHANNEL_ID = "core_wake_alarms";
    static final String ACTION = "com.core.discipline.WAKE_ALARM";
    static final String EXTRA_ID = "coreAlarmId";
    static final String EXTRA_TITLE = "coreAlarmTitle";
    static final String EXTRA_BODY = "coreAlarmBody";

    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            int id = intent.getIntExtra(EXTRA_ID, 7001);
            String title = intent.getStringExtra(EXTRA_TITLE);
            String body = intent.getStringExtra(EXTRA_BODY);
            if (title == null || title.length() == 0) title = "Core";
            if (body == null || body.length() == 0) body = "Time to get up.";

            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "Core alarms", NotificationManager.IMPORTANCE_HIGH);
                channel.setDescription("Wake-up alarms that open Core over the lock screen");
                channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                channel.enableVibration(true);
                nm.createNotificationChannel(channel);
            }

            // Tapping the notification (or the full-screen intent) opens Core straight into the alarm.
            Intent launch = new Intent(context, MainActivity.class)
                    .setPackage(context.getPackageName())
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                    .putExtra("coreAction", "alarm")
                    .putExtra(EXTRA_ID, id);
            PendingIntent open = PendingIntent.getActivity(
                    context, id, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

            Notification notification;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                notification = new Notification.Builder(context, CHANNEL_ID)
                        .setContentTitle(title)
                        .setContentText(body)
                        .setSmallIcon(R.drawable.ic_tile_core)
                        .setPriority(Notification.PRIORITY_MAX)
                        .setCategory(Notification.CATEGORY_ALARM)
                        .setVisibility(Notification.VISIBILITY_PUBLIC)
                        .setAutoCancel(true)
                        .setContentIntent(open)
                        .setFullScreenIntent(open, true)
                        .build();
            } else {
                notification = new NotificationCompat.Builder(context)
                        .setContentTitle(title)
                        .setContentText(body)
                        .setSmallIcon(R.drawable.ic_tile_core)
                        .setPriority(NotificationCompat.PRIORITY_MAX)
                        .setCategory(NotificationCompat.CATEGORY_ALARM)
                        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                        .setAutoCancel(true)
                        .setContentIntent(open)
                        .setFullScreenIntent(open, true)
                        .build();
            }
            nm.notify(id, notification);
        } catch (Exception ignored) {
            // An alarm must never crash the device; the in-app scheduler still rings when Core is open.
        }
    }
}
