package com.core.discipline;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // v2 native hooks: battery optimisation bypass, usage stats, exact alarms, settings links.
        registerPlugin(CoreDevicePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
