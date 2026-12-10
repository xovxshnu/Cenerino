package com.voiceforge.app;

import android.content.res.AssetManager;

public final class NativeGolden {
    private NativeGolden() {}
    public static native double[] run(AssetManager assets);
}
