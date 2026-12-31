package com.core.discipline;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // v2 native hooks: battery optimisation bypass, usage stats, exact alarms, settings links.
        registerPlugin(CoreDevicePlugin.class);
        super.onCreate(savedInstanceState);
    }

    /** v3: the app is singleTask, so Quick Settings tiles arrive here while Core is already open. */
    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
    }
}
