package com.core.discipline;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Resources;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.LayoutInflater;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.TextView;

/**
 * v8: the Core bubble that stays on screen over OTHER apps (YouTube, the browser, the home screen).
 *
 * A small draggable orb drawn with the system "draw over other apps" permission. Tapping it opens
 * Core straight into a Voice Talk session; dragging moves it and the position is remembered.
 * Long-press hides it until the user turns it on again in Settings. The orb shows a letter while
 * the coach is listening so it is obvious the mic is live.
 */
public class VoiceBubbleService extends Service {
    static final String CHANNEL_ID = "core_voice_bubble";
    static final String ACTION_SHOW = "com.core.discipline.VOICE_BUBBLE_SHOW";
    static final String ACTION_HIDE = "com.core.discipline.VOICE_BUBBLE_HIDE";
    static final String ACTION_STATE = "com.core.discipline.VOICE_BUBBLE_STATE";
    static final String EXTRA_LISTENING = "coreBubbleListening";
    static final String EXTRA_SPEAKING = "coreBubbleSpeaking";
    private static final int NOTIFICATION_ID = 7200;
    private static final String PREFS = "core_voice_bubble";
    private static final String TAG = "CoreVoiceBubble";

    private WindowManager wm;
    private FrameLayout bubble;
    private WindowManager.LayoutParams lp;
    private TextView badge;
    private View ring;
    private boolean showing;
    private static volatile boolean isShowing = false;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable pulse = new Runnable() {
        @Override
        public void run() {
            if (ring == null || !showing) return;
            float s = 1f + 0.12f * (float) Math.sin(System.currentTimeMillis() / 180.0);
            ring.setScaleX(s);
            ring.setScaleY(s);
            handler.postDelayed(this, 32);
        }
    };

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? ACTION_SHOW : intent.getAction();
        if (ACTION_HIDE.equals(action)) {
            hide();
            stopSelf();
            return START_NOT_STICKY;
        }
        if (ACTION_STATE.equals(action)) {
            boolean listening = intent.getBooleanExtra(EXTRA_LISTENING, false);
            boolean speaking = intent.getBooleanExtra(EXTRA_SPEAKING, false);
            if (badge != null) {
                badge.setText(speaking ? "…" : listening ? "●" : "");
                badge.setVisibility(speaking || listening ? View.VISIBLE : View.GONE);
            }
            if (ring != null) {
                ring.setVisibility(listening || speaking ? View.VISIBLE : View.GONE);
                handler.removeCallbacks(pulse);
                if (listening || speaking) handler.post(pulse);
            }
            return START_STICKY;
        }
        show();
        return START_STICKY;
    }

    private void show() {
        if (showing) return;
        try {
            wm = (WindowManager) getSystemService(WINDOW_SERVICE);
            if (wm == null) return;
            int size = dp(56);
            int pad = dp(4);
            bubble = new FrameLayout(this);
            FrameLayout.LayoutParams rootLp = new FrameLayout.LayoutParams(size, size);
            bubble.setLayoutParams(rootLp);

            // Outer ring (animated while listening).
            GradientDrawable ringBg = new GradientDrawable();
            ringBg.setShape(GradientDrawable.OVAL);
            ringBg.setColor(Color.TRANSPARENT);
            ringBg.setStroke(dp(2), 0x66FF3366);
            ring = new View(this);
            ring.setBackground(ringBg);
            bubble.addView(ring, new FrameLayout.LayoutParams(size, size));

            // The orb.
            FrameLayout orb = new FrameLayout(this);
            GradientDrawable orbBg = new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[]{0xFF14B8A6, 0xFF0F172A});
            orbBg.setShape(GradientDrawable.OVAL);
            orb.setBackground(orbBg);
            FrameLayout.LayoutParams orbLp = new FrameLayout.LayoutParams(size - pad * 2, size - pad * 2);
            orbLp.gravity = Gravity.CENTER;
            bubble.addView(orb, orbLp);

            ImageView icon = new ImageView(this);
            icon.setImageResource(R.mipmap.ic_launcher);
            icon.setPadding(dp(10), dp(10), dp(10), dp(10));
            orb.addView(icon, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

            badge = new TextView(this);
            badge.setTextColor(Color.WHITE);
            badge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
            badge.setShadowLayer(3f, 0, 0, Color.BLACK);
            badge.setGravity(Gravity.CENTER);
            FrameLayout.LayoutParams badgeLp = new FrameLayout.LayoutParams(dp(22), dp(22), Gravity.TOP | Gravity.END);
            badgeLp.setMargins(0, dp(2), dp(2), 0);
            GradientDrawable badgeBg = new GradientDrawable();
            badgeBg.setShape(GradientDrawable.OVAL);
            badgeBg.setColor(0xFFFF3366);
            badge.setBackground(badgeBg);
            badge.setVisibility(View.GONE);
            bubble.addView(badge, badgeLp);

            int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY : WindowManager.LayoutParams.TYPE_PHONE;
            lp = new WindowManager.LayoutParams(size, size, type,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
                    PixelFormat.TRANSLUCENT);
            lp.gravity = Gravity.TOP | Gravity.START;
            SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
            lp.x = prefs.getInt("x", -1);
            lp.y = prefs.getInt("y", -1);
            if (lp.x < 0 || lp.y < 0) {
                lp.x = dp(12);
                lp.y = Resources.getSystem().getDisplayMetrics().heightPixels / 3;
            }
            attachTouch(size);
            wm.addView(bubble, lp);
            showing = true;
            isShowing = true;
            startForegroundSafely();
            Log.i(TAG, "bubble shown");
        } catch (Exception e) {
            Log.w(TAG, "show: " + e.getMessage());
            stopSelf();
        }
    }

    private void attachTouch(final int size) {
        final int[] downX = {0};
        final int[] downY = {0};
        final int[] startX = {0};
        final int[] startY = {0};
        final long[] downAt = {0L};
        final boolean[] moved = {false};
        final int slop = dp(6);
        final Runnable longPress = () -> {
            if (!moved[0]) {
                hide();
                stopSelf();
            }
        };
        bubble.setOnTouchListener((v, ev) -> {
            switch (ev.getAction()) {
                case MotionEvent.ACTION_DOWN:
                    downX[0] = (int) ev.getRawX();
                    downY[0] = (int) ev.getRawY();
                    startX[0] = lp.x;
                    startY[0] = lp.y;
                    downAt[0] = System.currentTimeMillis();
                    moved[0] = false;
                    v.setAlpha(0.85f);
                    handler.postDelayed(longPress, 1200);
                    return true;
                case MotionEvent.ACTION_MOVE:
                    int dx = (int) ev.getRawX() - downX[0];
                    int dy = (int) ev.getRawY() - downY[0];
                    if (Math.abs(dx) > slop || Math.abs(dy) > slop) {
                        moved[0] = true;
                        handler.removeCallbacks(longPress);
                    }
                    lp.x = startX[0] + dx;
                    lp.y = startY[0] + dy;
                    try {
                        wm.updateViewLayout(bubble, lp);
                    } catch (Exception ignored) {
                    }
                    return true;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    v.setAlpha(1f);
                    handler.removeCallbacks(longPress);
                    if (!moved[0] && System.currentTimeMillis() - downAt[0] < 1100) {
                        openCore();
                    } else {
                        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putInt("x", lp.x).putInt("y", lp.y).apply();
                    }
                    return true;
                default:
                    return false;
            }
        });
    }

    private void openCore() {
        try {
            Intent launch = new Intent(this, MainActivity.class)
                    .setPackage(getPackageName())
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                    .putExtra("coreAction", "voice");
            startActivity(launch);
        } catch (Exception e) {
            Log.w(TAG, "open: " + e.getMessage());
        }
    }

    private void startForegroundSafely() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Core voice bubble", NotificationManager.IMPORTANCE_MIN);
                ch.setDescription("Keeps the Core bubble on screen over other apps");
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
            PendingIntent open = PendingIntent.getActivity(this, 7201,
                    new Intent(this, MainActivity.class).putExtra("coreAction", "voice"),
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            PendingIntent hidePi = PendingIntent.getService(this, 7202,
                    new Intent(this, VoiceBubbleService.class).setAction(ACTION_HIDE),
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification n;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                n = new Notification.Builder(this, CHANNEL_ID)
                        .setSmallIcon(R.drawable.ic_tile_core)
                        .setContentTitle("Core voice bubble is on")
                        .setContentText("Tap the bubble to talk. Long-press it to hide.")
                        .setContentIntent(open)
                        .setOngoing(true)
                        .setPriority(Notification.PRIORITY_MIN)
                        .addAction(new Notification.Action.Builder(null, "Hide bubble", hidePi).build())
                        .build();
            } else {
                n = new androidx.core.app.NotificationCompat.Builder(this)
                        .setSmallIcon(R.drawable.ic_tile_core)
                        .setContentTitle("Core voice bubble is on")
                        .setContentText("Tap the bubble to talk. Long-press it to hide.")
                        .setContentIntent(open)
                        .setOngoing(true)
                        .setPriority(androidx.core.app.NotificationCompat.PRIORITY_MIN)
                        .addAction(0, "Hide bubble", hidePi)
                        .build();
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTIFICATION_ID, n, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, n, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(NOTIFICATION_ID, n);
            }
        } catch (Exception e) {
            Log.w(TAG, "foreground: " + e.getMessage());
        }
    }

    private void hide() {
        handler.removeCallbacks(pulse);
        showing = false;
        isShowing = false;
        try {
            if (bubble != null && wm != null) wm.removeView(bubble);
        } catch (Exception ignored) {
        }
        bubble = null;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE);
            else stopForeground(true);
        } catch (Exception ignored) {
        }
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(NOTIFICATION_ID);
        } catch (Exception ignored) {
        }
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    @Override
    public void onDestroy() {
        hide();
        super.onDestroy();
    }

    static boolean isShowing() {
        return isShowing;
    }

    static boolean hasOverlayPermission(Context ctx) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && android.provider.Settings.canDrawOverlays(ctx);
    }

    static void start(Context ctx) {
        try {
            Intent i = new Intent(ctx, VoiceBubbleService.class).setAction(ACTION_SHOW);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i);
            else ctx.startService(i);
        } catch (Exception e) {
            Log.w(TAG, "start: " + e.getMessage());
        }
    }

    static void stop(Context ctx) {
        try {
            ctx.startService(new Intent(ctx, VoiceBubbleService.class).setAction(ACTION_HIDE));
        } catch (Exception e) {
            Log.w(TAG, "stop: " + e.getMessage());
        }
    }

    static void state(Context ctx, boolean listening, boolean speaking) {
        try {
            ctx.startService(new Intent(ctx, VoiceBubbleService.class).setAction(ACTION_STATE)
                    .putExtra(EXTRA_LISTENING, listening).putExtra(EXTRA_SPEAKING, speaking));
        } catch (Exception e) {
            Log.w(TAG, "state: " + e.getMessage());
        }
    }
}
