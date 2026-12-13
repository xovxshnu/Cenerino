package com.voiceforge.app;

import android.os.Build;
import android.util.Log;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Assume;
import org.junit.Test;
import org.junit.runner.RunWith;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

@RunWith(AndroidJUnit4.class)
public final class GoldenOnDeviceTest {
    static {
        System.loadLibrary("cenerino_audio");
    }

    @Test
    public void streamingModelMatchesHostReference() {
        double[] result;
        try {
            result = NativeGolden.run(InstrumentationRegistry.getInstrumentation().getContext().getAssets());
        } catch (UnsatisfiedLinkError e) {
            // Golden checks are only compiled with -PwithGolden=true (ONNX Runtime).
            Assume.assumeTrue("Built without -PwithGolden=true", false);
            return;
        }
        final double[] r = result;
        Log.i("CenerinoGolden", "frames=" + r[1] + " stftRel=" + r[2] + " modelMax=" + r[3]
                + " e2eMax=" + r[4] + " resetMax=" + r[5] + " inferenceMsMean=" + r[6]
                + " inferenceMsP95=" + r[7] + " abi=" + Build.SUPPORTED_ABIS[0] + " device=" + Build.MODEL);
        assertEquals(8, r.length);
        assertEquals(1.0, r[0], 0.0);
        assertTrue("STFT relative error: " + r[2], r[2] < 1e-4);
        assertTrue("Model max error: " + r[3], r[3] < 1e-3);
        assertTrue("End-to-end max error: " + r[4], r[4] < 1e-3);
        assertEquals("Reset replay error", 0.0, r[5], 1e-6);
    }
}
