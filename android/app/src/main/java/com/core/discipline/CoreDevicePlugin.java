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
     * v7: schedule a wake-up alarm that opens Core over the lock screen. Uses AlarmManager's
     * alarm-clock API (exact, survives Doze) when the exact-alarm permission is granted, and an
     * inexact wake-up otherwise. The alarm itself is delivered to {@link WakeAlarmReceiver}.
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
            if (at <= System.currentTimeMillis()) {
                JSObject skip = new JSObject();
                skip.put("scheduled", false);
                call.resolve(skip);
                return;
            }
            Context ctx = getContext();
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am == null) {
                call.reject("Alarm service unavailable");
                return;
            }
            Intent intent = new Intent(ctx, WakeAlarmReceiver.class)
                    .setAction(WakeAlarmReceiver.ACTION)
                    .putExtra(WakeAlarmReceiver.EXTRA_ID, id)
                    .putExtra(WakeAlarmReceiver.EXTRA_TITLE, title)
                    .putExtra(WakeAlarmReceiver.EXTRA_BODY, body);
            PendingIntent fire = PendingIntent.getBroadcast(ctx, id, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            boolean exact = true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) exact = am.canScheduleExactAlarms();
            if (exact) {
                PendingIntent show = PendingIntent.getActivity(
                        ctx, id, new Intent(ctx, MainActivity.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                am.setAlarmClock(new AlarmManager.AlarmClockInfo(at, show), fire);
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, fire);
            }
            JSObject ret = new JSObject();
            ret.put("scheduled", true);
            ret.put("exact", exact);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /** v7: remove a scheduled wake-up alarm (no-op when it does not exist). */
    @PluginMethod
    public void cancelWakeAlarm(PluginCall call) {
        try {
            Integer idObj = call.getInt("id");
            int id = idObj == null ? 7001 : idObj;
            Context ctx = getContext();
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            Intent intent = new Intent(ctx, WakeAlarmReceiver.class).setAction(WakeAlarmReceiver.ACTION);
            PendingIntent fire = PendingIntent.getBroadcast(ctx, id, intent, PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
            if (fire != null && am != null) am.cancel(fire);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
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
