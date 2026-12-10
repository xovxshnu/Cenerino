package com.voiceforge.app;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(LatencyProbePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
