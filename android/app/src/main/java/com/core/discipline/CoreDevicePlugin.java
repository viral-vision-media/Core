package com.core.discipline;

import android.app.usage.UsageStats;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.app.PendingIntent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Process;
import android.app.AlarmManager;
import android.app.AppOpsManager;
import android.app.NotificationManager;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * CoreDevice — native hooks the web app cannot do on its own:
 *  - battery optimisation bypass (so the 24/7 coach keeps working with the screen off)
 *  - other-app usage stats ("Phone Reality")
 *  - exact-alarm permission + settings deep links
 *  - v3: Quick Settings tile taps (check-in / panic) delivered through the launch intent
 */
@CapacitorPlugin(name = "CoreDevice")
public class CoreDevicePlugin extends Plugin {

    @PluginMethod
    public void isIgnoringBatteryOptimizations(PluginCall call) {
        try {
            boolean ignoring = true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Context ctx = getContext();
                android.os.PowerManager pm = (android.os.PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    ignoring = pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
                }
            }
            JSObject ret = new JSObject();
            ret.put("ignoring", ignoring);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void requestIgnoreBatteryOptimization(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                call.resolve();
                return;
            }
            Context ctx = getContext();
            // v5.1: open the system "Battery optimisation" list instead of the direct dialog.
            // The direct dialog needs REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, a permission Google Play
            // Protect flags on sideloaded apps ("harmful app" install block). The list needs no
            // permission — the user finds Core in it and picks "Don't optimise".
            Intent intent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void hasUsageAccess(PluginCall call) {
        try {
            Context ctx = getContext();
            AppOpsManager appOps = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
            boolean granted = false;
            if (appOps != null) {
                int mode = appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.getPackageName());
                granted = mode == AppOpsManager.MODE_ALLOWED;
            }
            JSObject ret = new JSObject();
            ret.put("granted", granted);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void requestUsageAccess(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /**
     * Foreground minutes of other apps since midnight (daily buckets). Core itself is excluded:
     * its own screen time is already measured by the in-app meter.
     */
    @PluginMethod
    public void queryAppUsage(PluginCall call) {
        try {
            Context ctx = getContext();
            UsageStatsManager usm = (UsageStatsManager) ctx.getSystemService(Context.USAGE_STATS_SERVICE);
            if (usm == null) {
                call.reject("Usage stats unavailable on this device");
                return;
            }
            Calendar cal = Calendar.getInstance();
            cal.set(Calendar.HOUR_OF_DAY, 0);
            cal.set(Calendar.MINUTE, 0);
            cal.set(Calendar.SECOND, 0);
            cal.set(Calendar.MILLISECOND, 0);
            long start = cal.getTimeInMillis();
            long end = System.currentTimeMillis();

            List<UsageStats> stats = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, start, end);
            String self = ctx.getPackageName();
            Map<String, Long> fg = new HashMap<>();
            if (stats != null) {
                for (UsageStats s : stats) {
                    if (s == null || s.getPackageName() == null) continue;
                    if (s.getPackageName().equals(self)) continue;
                    if (s.getLastTimeUsed() < start) continue;
                    long t = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? s.getTotalTimeVisible() : s.getTotalTimeInForeground();
                    if (t <= 0) continue;
                    Long prev = fg.get(s.getPackageName());
                    fg.put(s.getPackageName(), (prev == null ? 0L : prev) + t);
                }
            }

            PackageManager pm = ctx.getPackageManager();
            List<Map<String, Object>> apps = new ArrayList<>();
            long total = 0L;
            for (Map.Entry<String, Long> e : fg.entrySet()) {
                String label = e.getKey();
                try {
                    ApplicationInfo info = pm.getApplicationInfo(e.getKey(), 0);
                    CharSequence name = pm.getApplicationLabel(info);
                    if (name != null && name.length() > 0) label = name.toString();
                } catch (PackageManager.NameNotFoundException ignored) {
                    // keep package name
                }
                Map<String, Object> item = new HashMap<>();
                item.put("package", e.getKey());
                item.put("name", label);
                item.put("minutes", (int) Math.round(e.getValue() / 60000.0));
                apps.add(item);
                total += e.getValue();
            }
            apps.sort((a, b) -> Integer.compare((Integer) b.get("minutes"), (Integer) a.get("minutes")));
            if (apps.size() > 25) apps = new ArrayList<>(apps.subList(0, 25));

            JSArray arr = new JSArray();
            for (Map<String, Object> item : apps) {
                JSObject o = new JSObject();
                o.put("package", item.get("package"));
                o.put("name", item.get("name"));
                o.put("minutes", item.get("minutes"));
                arr.put(o);
            }
            JSObject ret = new JSObject();
            ret.put("totalMinutes", (int) Math.round(total / 60000.0));
            ret.put("apps", arr);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /**
     * v3: which Quick Settings tile launched or resumed the app ("checkin" | "panic").
     * The extra is consumed on first read so it never replays on the next resume.
     */
    @PluginMethod
    public void getLaunchAction(PluginCall call) {
        try {
            String action = null;
            if (getActivity() != null) {
                Intent intent = getActivity().getIntent();
                if (intent != null) {
                    action = intent.getStringExtra("coreAction");
                    if (action != null) {
                        intent.removeExtra("coreAction");
                    }
                }
            }
            JSObject result = new JSObject();
            result.put("action", action);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Could not read the launch action: " + e.getMessage());
        }
    }

    @PluginMethod
    public void canScheduleExactAlarms(PluginCall call) {
        try {
            boolean can = true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                AlarmManager am = (AlarmManager) getContext().getSystemService(Context.ALARM_SERVICE);
                if (am != null) can = am.canScheduleExactAlarms();
            }
            JSObject ret = new JSObject();
            ret.put("can", can);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void requestExactAlarms(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                AlarmManager am = (AlarmManager) getContext().getSystemService(Context.ALARM_SERVICE);
                if (am != null && !am.canScheduleExactAlarms()) {
                    Intent intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
                    intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                    getActivity().startActivity(intent);
                }
            }
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /**
     * v8: schedule an alarm that rings natively (AlarmRingService) and opens Core over the lock
     * screen. `time` (HH:MM) + `repeatDays` ("1,3,5") make it a repeating alarm that advances
     * itself after it rings; without them it is one-off. A one-minute backup trigger and the
     * persisted copy (restored after a reboot by BootReceiver) make it very hard to miss.
     */
    @PluginMethod
    public void scheduleWakeAlarm(PluginCall call) {
        try {
            Integer idObj = call.getInt("id");
            Long atObj = call.getLong("at");
            int id = idObj == null ? 7001 : idObj;
            long at = atObj == null ? 0L : atObj;
            String title = call.getString("title", "Core");
            String body = call.getString("body", "");
            String time = call.getString("time", null);
            String repeatDays = call.getString("repeatDays", null);
            // v10: `at` already arrives on the phone's clock (the web side converts real time);
            // these two let a repeating alarm advance itself in REAL time and the user's zone.
            Long offsetObj = call.getLong("clockOffset");
            long clockOffset = offsetObj == null ? 0L : offsetObj;
            String zoneId = call.getString("zoneId", null);
            long now = System.currentTimeMillis();
            // A repeating alarm whose moment passed today goes to its next occurrence instead of
            // being dropped (the web side may be catching up after the phone was asleep).
            if (time != null && time.length() > 0 && at <= now) {
                long next = AlarmScheduler.nextDeviceOccurrence(time, repeatDays, now, clockOffset, zoneId);
                if (next > now) at = next;
            }
            if (at <= now) {
                JSObject skip = new JSObject();
                skip.put("scheduled", false);
                call.resolve(skip);
                return;
            }
            Context ctx = getContext();
            boolean exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || canExact(ctx);
            AlarmScheduler.scheduleAt(ctx, id, at, title, body, time, repeatDays, true, clockOffset, zoneId);
            JSObject ret = new JSObject();
            ret.put("scheduled", true);
            ret.put("exact", exact);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    private static boolean canExact(Context ctx) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            return am != null && am.canScheduleExactAlarms();
        } catch (Exception e) {
            return false;
        }
    }

    /** v8: remove a scheduled alarm and its backup / persisted copy. */
    @PluginMethod
    public void cancelWakeAlarm(PluginCall call) {
        try {
            Integer idObj = call.getInt("id");
            int id = idObj == null ? 7001 : idObj;
            AlarmScheduler.cancel(getContext(), id);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /** v8: true while the native alarm is ringing. */
    @PluginMethod
    public void isAlarmRinging(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ringing", AlarmRingService.isRinging());
        call.resolve();
    }

    /** v8: stop the ring (the user solved the challenge in the app). */
    @PluginMethod
    public void stopAlarmRing(PluginCall call) {
        try {
            Integer idObj = call.getInt("id");
            AlarmRingService.stop(getContext(), idObj == null ? 0 : idObj);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /** v8: stop now and ring again in `minutes`. */
    @PluginMethod
    public void snoozeAlarmRing(PluginCall call) {
        try {
            Integer idObj = call.getInt("id");
            Integer minutes = call.getInt("minutes");
            AlarmRingService.snooze(getContext(), idObj == null ? 0 : idObj, minutes == null ? 5 : minutes);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /** v8: Android 14+ only lets alarm / calling apps use full-screen intents by default. */
    @PluginMethod
    public void canUseFullScreenIntent(PluginCall call) {
        try {
            boolean can = true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) can = nm.canUseFullScreenIntent();
            }
            JSObject ret = new JSObject();
            ret.put("can", can);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void requestFullScreenIntent(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                Intent intent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                getActivity().startActivity(intent);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    // ---- v8: the voice bubble over other apps ----

    @PluginMethod
    public void hasOverlayPermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", VoiceBubbleService.hasOverlayPermission(getContext()));
        call.resolve();
    }

    /** Opens Settings → "Display over other apps" for Core. */
    @PluginMethod
    public void requestOverlayPermission(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !VoiceBubbleService.hasOverlayPermission(getContext())) {
                Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                getActivity().startActivity(intent);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void showVoiceBubble(PluginCall call) {
        if (!VoiceBubbleService.hasOverlayPermission(getContext())) {
            call.reject("Display over other apps is not allowed yet");
            return;
        }
        VoiceBubbleService.start(getContext());
        call.resolve();
    }

    @PluginMethod
    public void hideVoiceBubble(PluginCall call) {
        VoiceBubbleService.stop(getContext());
        call.resolve();
    }

    /** The orb shows a live badge while the mic is open or the coach is speaking. */
    @PluginMethod
    public void setVoiceBubbleState(PluginCall call) {
        Boolean listening = call.getBoolean("listening", false);
        Boolean speaking = call.getBoolean("speaking", false);
        VoiceBubbleService.state(getContext(), Boolean.TRUE.equals(listening), Boolean.TRUE.equals(speaking));
        call.resolve();
    }

    @PluginMethod
    public void isVoiceBubbleShowing(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("showing", VoiceBubbleService.isShowing());
        call.resolve();
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            intent.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }
}
