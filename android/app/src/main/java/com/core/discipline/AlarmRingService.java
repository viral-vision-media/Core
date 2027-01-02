package com.core.discipline;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Log;

/**
 * v8: the alarm that actually rings.
 *
 * Before v8 the "alarm" was a notification and whatever the WebView happened to play — with the
 * screen off, a silenced phone or a killed app that is a silent line of text. This service is
 * started by {@link WakeAlarmReceiver} at the exact alarm time and:
 *
 *  - plays Core's own alarm tone on the ALARM audio stream with the stream volume forced to
 *    maximum (the ringer / media volume is irrelevant; the previous volume is restored after),
 *  - vibrates in a strong pattern,
 *  - wakes the screen and posts a full-screen notification that opens Core over the lock screen,
 *  - keeps ringing for up to 15 minutes and, if nobody answers, re-rings every 5 minutes (3 times)
 *    so an alarm can not be missed by sleeping through one burst,
 *  - stops when the user taps Dismiss / solves the challenge in the app, or snoozes when asked.
 *
 * Every step is guarded: an alarm must never crash the device.
 */
public class AlarmRingService extends Service {
    static final String CHANNEL_ID = "core_alarm_ring";
    static final String ACTION_START = "com.core.discipline.ALARM_RING_START";
    static final String ACTION_STOP = "com.core.discipline.ALARM_RING_STOP";
    static final String ACTION_SNOOZE = "com.core.discipline.ALARM_RING_SNOOZE";
    static final String EXTRA_ID = "coreAlarmId";
    static final String EXTRA_TITLE = "coreAlarmTitle";
    static final String EXTRA_BODY = "coreAlarmBody";
    static final String EXTRA_SNOOZE_MIN = "coreAlarmSnoozeMin";
    /** Rings this long before the automatic re-ring (ms). */
    static final long RING_WINDOW_MS = 15 * 60 * 1000L;
    static final int MAX_AUTO_RERINGS = 3;
    static final int NOTIFICATION_ID = 7100;
    private static final String TAG = "CoreAlarmRing";
    private static final String PREFS = "core_alarm_ring";

    /** The alarm currently ringing (0 = none). Static so a duplicate trigger can be ignored. */
    private static volatile int ringingId = 0;

    private MediaPlayer player;
    private Ringtone fallbackTone;
    private Vibrator vibrator;
    private PowerManager.WakeLock screenLock;
    private PowerManager.WakeLock cpuLock;
    private AudioManager audio;
    private AudioFocusRequest focusRequest;
    private int previousAlarmVolume = -1;
    private int alarmId;
    private String title = "Core";
    private String body = "";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable windowEnd = this::onWindowEnd;
    private boolean startedForeground = false;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? ACTION_START : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            int target = intent.getIntExtra(EXTRA_ID, 0);
            if (target == 0 || target == alarmId || target == ringingId) {
                stopRing(true);
                stopSelf();
            }
            return START_NOT_STICKY;
        }
        if (ACTION_SNOOZE.equals(action)) {
            int minutes = intent.getIntExtra(EXTRA_SNOOZE_MIN, 5);
            snooze(minutes);
            return START_NOT_STICKY;
        }
        startRing(intent);
        return START_STICKY;
    }

    // ---- start --------------------------------------------------------------------------

    private void startRing(Intent intent) {
        int id = intent == null ? 7001 : intent.getIntExtra(EXTRA_ID, 7001);
        String t = intent == null ? null : intent.getStringExtra(EXTRA_TITLE);
        String b = intent == null ? null : intent.getStringExtra(EXTRA_BODY);
        if (t != null && t.length() > 0) title = t;
        if (b != null && b.length() > 0) body = b;
        if (ringingId != 0 && ringingId != id) {
            // A second alarm while one rings: the new one takes over (the user has two alarms).
            stopRing(false);
        }
        alarmId = id;
        ringingId = id;

        startForegroundSafely();
        wakeScreen();
        focusAndVolume();
        playTone();
        startVibration();
        handler.removeCallbacks(windowEnd);
        handler.postDelayed(windowEnd, RING_WINDOW_MS);
        Log.i(TAG, "ringing alarm " + id + " (" + title + ")");
    }

    private void startForegroundSafely() {
        try {
            Notification n = buildNotification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTIFICATION_ID, n, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, n, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIFICATION_ID, n);
            }
            startedForeground = true;
        } catch (Exception e) {
            // Foreground services may not start from the background without an exact-alarm
            // exemption (Android 12+). The notification below still wakes the screen and the
            // tone keeps playing while the process lives — better than nothing.
            Log.w(TAG, "foreground start failed: " + e.getMessage());
            try {
                NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                if (nm != null) nm.notify(NOTIFICATION_ID, buildNotification());
            } catch (Exception ignored) {
            }
        }
    }

    private Notification buildNotification() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Core alarm", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("The wake-up alarm");
            ch.setBypassDnd(true);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            ch.enableVibration(true);
            ch.setSound(null, null); // the service plays the loud tone itself
            nm.createNotificationChannel(ch);
        }
        Intent launch = new Intent(this, MainActivity.class)
                .setPackage(getPackageName())
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("coreAction", "alarm")
                .putExtra(EXTRA_ID, alarmId);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent open = PendingIntent.getActivity(this, alarmId, launch, piFlags);
        PendingIntent dismiss = PendingIntent.getService(this, alarmId + 100000,
                new Intent(this, AlarmRingService.class).setAction(ACTION_STOP).putExtra(EXTRA_ID, alarmId), piFlags);
        PendingIntent snooze = PendingIntent.getService(this, alarmId + 200000,
                new Intent(this, AlarmRingService.class).setAction(ACTION_SNOOZE).putExtra(EXTRA_ID, alarmId).putExtra(EXTRA_SNOOZE_MIN, 5), piFlags);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return new Notification.Builder(this, CHANNEL_ID)
                    .setSmallIcon(R.drawable.ic_tile_core)
                    .setContentTitle("⏰ " + title)
                    .setContentText(body.length() > 0 ? body : "Wake up. Core is ringing until you answer.")
                    .setStyle(new Notification.BigTextStyle().bigText((body.length() > 0 ? body + "\n" : "") + "Tap to solve the challenge. Dismiss stops the ring."))
                    .setPriority(Notification.PRIORITY_MAX)
                    .setCategory(Notification.CATEGORY_ALARM)
                    .setVisibility(Notification.VISIBILITY_PUBLIC)
                    .setOngoing(true)
                    .setAutoCancel(false)
                    .setContentIntent(open)
                    .setFullScreenIntent(open, true)
                    .addAction(new Notification.Action.Builder(null, "Snooze 5 min", snooze).build())
                    .addAction(new Notification.Action.Builder(null, "Dismiss", dismiss).build())
                    .build();
        }
        return new androidx.core.app.NotificationCompat.Builder(this)
                .setSmallIcon(R.drawable.ic_tile_core)
                .setContentTitle("⏰ " + title)
                .setContentText(body)
                .setPriority(androidx.core.app.NotificationCompat.PRIORITY_MAX)
                .setCategory(androidx.core.app.NotificationCompat.CATEGORY_ALARM)
                .setVisibility(androidx.core.app.NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setContentIntent(open)
                .setFullScreenIntent(open, true)
                .addAction(0, "Snooze 5 min", snooze)
                .addAction(0, "Dismiss", dismiss)
                .build();
    }

    private void wakeScreen() {
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm == null) return;
            if (screenLock == null) {
                // Deprecated flags, but still the only way to turn the screen on from a service on
                // every Android version; released two seconds later.
                screenLock = pm.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP | PowerManager.ON_AFTER_RELEASE, "core:alarmScreen");
            }
            if (!screenLock.isHeld()) screenLock.acquire(10 * 1000L);
            if (cpuLock == null) cpuLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "core:alarmCpu");
            if (!cpuLock.isHeld()) cpuLock.acquire(RING_WINDOW_MS + 60 * 1000L);
        } catch (Exception e) {
            Log.w(TAG, "wake lock: " + e.getMessage());
        }
    }

    private void focusAndVolume() {
        try {
            audio = (AudioManager) getSystemService(AUDIO_SERVICE);
            if (audio == null) return;
            // The alarm stream is independent of the ringer / media volume — force it to maximum.
            int max = audio.getStreamMaxVolume(AudioManager.STREAM_ALARM);
            try {
                previousAlarmVolume = audio.getStreamVolume(AudioManager.STREAM_ALARM);
                audio.setStreamVolume(AudioManager.STREAM_ALARM, max, 0);
            } catch (Exception volumeBlocked) {
                // Volume may be locked by a do-not-disturb rule; USAGE_ALARM still bypasses DND.
                previousAlarmVolume = -1;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build();
                focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
                        .setAudioAttributes(attrs)
                        .build();
                audio.requestAudioFocus(focusRequest);
            } else {
                audio.requestAudioFocus(null, AudioManager.STREAM_ALARM, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE);
            }
        } catch (Exception e) {
            Log.w(TAG, "audio focus: " + e.getMessage());
        }
    }

    private void playTone() {
        try {
            player = MediaPlayer.create(this, R.raw.core_alarm);
            if (player != null) {
                player.setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build());
                player.setLooping(true);
                player.setVolume(1f, 1f);
                player.setOnErrorListener((mp, what, extra) -> {
                    playFallbackTone();
                    return true;
                });
                player.start();
                return;
            }
        } catch (Exception e) {
            Log.w(TAG, "tone: " + e.getMessage());
        }
        playFallbackTone();
    }

    private void playFallbackTone() {
        try {
            Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (uri == null) uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            fallbackTone = RingtoneManager.getRingtone(this, uri);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                fallbackTone.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build());
            }
            fallbackTone.setLooping(true);
            fallbackTone.play();
        } catch (Exception ignored) {
        }
    }

    private void startVibration() {
        try {
            vibrator = (Vibrator) getSystemService(VIBRATOR_SERVICE);
            if (vibrator == null || !vibrator.hasVibrator()) return;
            long[] pattern = {0, 700, 350, 700, 350};
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
            } else {
                vibrator.vibrate(pattern, 0);
            }
        } catch (Exception ignored) {
        }
    }

    // ---- end / snooze -------------------------------------------------------------------

    private void onWindowEnd() {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        int rerings = prefs.getInt("rerings", 0);
        stopRing(false);
        if (rerings < MAX_AUTO_RERINGS) {
            prefs.edit().putInt("rerings", rerings + 1).apply();
            Log.i(TAG, "no answer — re-ring in 5 minutes (" + (rerings + 1) + "/" + MAX_AUTO_RERINGS + ")");
            AlarmScheduler.scheduleAt(this, alarmId, System.currentTimeMillis() + 5 * 60 * 1000L, title, body, null, null, true);
        } else {
            prefs.edit().putInt("rerings", 0).apply();
        }
        stopSelf();
    }

    private void snooze(int minutes) {
        int safe = Math.max(1, Math.min(60, minutes));
        stopRing(true);
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        prefs.edit().putInt("rerings", 0).apply();
        AlarmScheduler.scheduleAt(this, alarmId, System.currentTimeMillis() + safe * 60 * 1000L, title, body, null, null, true);
        Log.i(TAG, "snoozed " + safe + " min");
        stopSelf();
    }

    private void stopRing(boolean answered) {
        handler.removeCallbacks(windowEnd);
        ringingId = 0;
        try {
            if (player != null) {
                player.stop();
                player.release();
            }
        } catch (Exception ignored) {
        }
        player = null;
        try {
            if (fallbackTone != null) fallbackTone.stop();
        } catch (Exception ignored) {
        }
        fallbackTone = null;
        try {
            if (vibrator != null) vibrator.cancel();
        } catch (Exception ignored) {
        }
        vibrator = null;
        try {
            if (audio != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && focusRequest != null) audio.abandonAudioFocusRequest(focusRequest);
                else audio.abandonAudioFocus(null);
                if (previousAlarmVolume >= 0) {
                    audio.setStreamVolume(AudioManager.STREAM_ALARM, previousAlarmVolume, 0);
                    previousAlarmVolume = -1;
                }
            }
        } catch (Exception ignored) {
        }
        try {
            if (screenLock != null && screenLock.isHeld()) screenLock.release();
            if (cpuLock != null && cpuLock.isHeld()) cpuLock.release();
        } catch (Exception ignored) {
        }
        if (answered) {
            // The user answered: the automatic re-ring counter starts again for the next alarm.
            try {
                getSharedPreferences(PREFS, MODE_PRIVATE).edit().putInt("rerings", 0).apply();
            } catch (Exception ignored) {
            }
        }
        if (startedForeground) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE);
                else stopForeground(true);
            } catch (Exception ignored) {
            }
            startedForeground = false;
        }
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(NOTIFICATION_ID);
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onDestroy() {
        stopRing(false);
        super.onDestroy();
    }

    /** True while an alarm is ringing in this process. */
    static boolean isRinging() {
        return ringingId != 0;
    }

    static void start(Context ctx, int id, String title, String body) {
        Intent i = new Intent(ctx, AlarmRingService.class)
                .setAction(ACTION_START)
                .putExtra(EXTRA_ID, id)
                .putExtra(EXTRA_TITLE, title)
                .putExtra(EXTRA_BODY, body);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i);
            else ctx.startService(i);
        } catch (Exception e) {
            Log.w(TAG, "could not start ring service: " + e.getMessage());
        }
    }

    static void stop(Context ctx, int id) {
        Intent i = new Intent(ctx, AlarmRingService.class).setAction(ACTION_STOP).putExtra(EXTRA_ID, id);
        try {
            ctx.startService(i);
        } catch (Exception e) {
            Log.w(TAG, "could not stop ring service: " + e.getMessage());
        }
    }

    static void snooze(Context ctx, int id, int minutes) {
        Intent i = new Intent(ctx, AlarmRingService.class).setAction(ACTION_SNOOZE).putExtra(EXTRA_ID, id).putExtra(EXTRA_SNOOZE_MIN, minutes);
        try {
            ctx.startService(i);
        } catch (Exception e) {
            Log.w(TAG, "could not snooze ring service: " + e.getMessage());
        }
    }
}
