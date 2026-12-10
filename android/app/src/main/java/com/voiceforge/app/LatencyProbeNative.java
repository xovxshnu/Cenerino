package com.voiceforge.app;

public class LatencyProbeNative {
    static { System.loadLibrary("cenerino_audio"); }
    public native boolean nativeStart();
    public native boolean nativeDone();
    public native void nativeTimeout();
    public native void nativeStop();
    public native double[] nativeAnalyze();
}
