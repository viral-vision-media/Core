package com.core.discipline;

import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    /** Same extra the Quick Settings tiles use; CoreDevicePlugin.getLaunchAction() reads it once. */
    private static final String EXTRA_ACTION = "coreAction";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // v2 native hooks: battery optimisation bypass, usage stats, exact alarms, settings links.
        registerPlugin(CoreDevicePlugin.class);
        super.onCreate(savedInstanceState);
        // v7: the WebView must not zoom. Android ignores user-scalable=no in the viewport for
        // accessibility, so pinch and double-tap zoom are switched off here as well.
        try {
            if (bridge != null && bridge.getWebView() != null) {
                android.webkit.WebSettings webSettings = bridge.getWebView().getSettings();
                webSettings.setBuiltInZoomControls(false);
                webSettings.setDisplayZoomControls(false);
                webSettings.setTextZoom(100);
            }
        } catch (Exception ignored) {
            // Zoom stays as it was — the viewport meta tag still limits it.
        }
        // v4: launcher shortcuts — long-press Core for Today · Panic reset · AI coach.
        // Framework API only (Android 7.1+); never allowed to break the launch.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N_MR1) {
            try {
                ShortcutManager manager = getSystemService(ShortcutManager.class);
                if (manager != null) {
                    Icon icon = Icon.createWithResource(this, R.drawable.ic_tile_core);
                    List<ShortcutInfo> list = new ArrayList<>();
                    list.add(new ShortcutInfo.Builder(this, "core_today").setShortLabel("Today").setLongLabel("Today").setIcon(icon).setIntent(shortcutIntent("today")).build());
                    list.add(new ShortcutInfo.Builder(this, "core_panic").setShortLabel("Panic reset").setLongLabel("Panic reset").setIcon(icon).setIntent(shortcutIntent("panic")).build());
                    list.add(new ShortcutInfo.Builder(this, "core_coach").setShortLabel("AI coach").setLongLabel("AI coach").setIcon(icon).setIntent(shortcutIntent("coach")).build());
                    manager.setDynamicShortcuts(list);
                }
            } catch (Exception ignored) {
                // Shortcuts are optional.
            }
        }
    }

    private Intent shortcutIntent(String action) {
        return new Intent(Intent.ACTION_MAIN, null, this, MainActivity.class)
                .setPackage(getPackageName())
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(EXTRA_ACTION, action);
    }

    /** v3: the app is singleTask, so Quick Settings tiles arrive here while Core is already open. */
    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
    }
}
