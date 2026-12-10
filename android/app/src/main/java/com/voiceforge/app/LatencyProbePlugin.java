package com.voiceforge.app;

import android.Manifest;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.PluginMethod;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "LatencyProbe", permissions = {
    @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
})
public class LatencyProbePlugin extends Plugin {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void run(PluginCall call) {
        if (getPermissionState("microphone") != com.getcapacitor.PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "runAfterPermission");
            return;
        }
        runProbe(call);
    }

    @PermissionCallback
    private void runAfterPermission(PluginCall call) {
        if (getPermissionState("microphone") != com.getcapacitor.PermissionState.GRANTED) {
            call.reject("Microphone permission is required for the acoustic test.");
            return;
        }
        runProbe(call);
    }

    private void runProbe(PluginCall call) {
        worker.execute(() -> {
            LatencyProbeNative probe = new LatencyProbeNative();
            boolean started = false;
            try {
                started = probe.nativeStart();
                boolean timedOut = false;
                if (started) {
                    long deadline = System.currentTimeMillis() + 12000;
                    while (!probe.nativeDone() && System.currentTimeMillis() < deadline) Thread.sleep(20);
                    timedOut = !probe.nativeDone();
                    if (timedOut) { probe.nativeTimeout(); probe.nativeStop(); }
                }
                double[] v = probe.nativeAnalyze();
                if (v == null || v.length < 22) throw new IllegalStateException("Native measurement returned incomplete diagnostics.");
                JSObject out = new JSObject();
                out.put("ok", v[0] == 1.0);
                out.put("medianMs", v[1]); out.put("minMs", v[2]); out.put("maxMs", v[3]);
                out.put("validTrials", (int)v[4]); out.put("sampleRate", (int)v[5]);
                out.put("outputBurstFrames", (int)v[6]); out.put("inputBurstFrames", (int)v[7]);
                out.put("outputBufferFrames", (int)v[8]); out.put("inputBufferFrames", (int)v[9]);
                out.put("outputMmap", (int)v[10]); out.put("inputMmap", (int)v[11]);
                out.put("outputSharing", (int)v[12]); out.put("inputSharing", (int)v[13]);
                out.put("outputPerformance", (int)v[14]); out.put("inputPerformance", (int)v[15]);
                out.put("inputPreset", (int)v[16]); out.put("outputAudioApi", (int)v[17]);
                out.put("outputDeviceId", (int)v[18]); out.put("inputDeviceId", (int)v[19]);
                out.put("errorCode", (int)v[20]); out.put("device", Build.MANUFACTURER + " " + Build.MODEL);
                int errorStep = (int)v[21];
                String failingStep = timedOut ? "timeout" : stepName(errorStep);
                out.put("errorStep", errorStep); out.put("failingStep", failingStep);
                out.put("route", describeRoute((int)v[18], (int)v[19]));
                String message = !started ? "Could not open microphone and speaker streams. Check microphone permission and the selected audio route."
                    : timedOut ? "Latency test timed out. Check the audio route and try again."
                    : !out.getBool("ok") ? "Probe stopped at " + failingStep + " (native error " + (int)v[20] + "). Check the audio route and logcat diagnostics, then retry."
                    : "";
                out.put("message", message);
                call.resolve(out);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? e.toString() : e.getMessage());
            } finally {
                probe.nativeStop();
            }
        });
    }

    private String stepName(int code) {
        switch (code) {
            case 1: return "output_open";
            case 2: return "input_open";
            case 3: return "start";
            case 4: return "first_callback";
            case 5: return "trial_complete";
            case 6: return "timestamp";
            case 7: return "too_few_trials";
            case 8: return "disconnected";
            case 9: return "timeout";
            default: return "none";
        }
    }

    private String describeRoute(int outputId, int inputId) {
        AudioManager manager = (AudioManager)getContext().getSystemService(android.content.Context.AUDIO_SERVICE);
        StringBuilder routes = new StringBuilder();
        for (AudioDeviceInfo d : manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            if (routes.length() > 0) routes.append("; ");
            routes.append(d.getId() == outputId ? "active output: " : "output: ").append(d.getProductName()).append(" [").append(deviceType(d.getType())).append(", id ").append(d.getId()).append(']');
        }
        for (AudioDeviceInfo d : manager.getDevices(AudioManager.GET_DEVICES_INPUTS)) {
            if (routes.length() > 0) routes.append("; ");
            routes.append(d.getId() == inputId ? "active input: " : "input: ").append(d.getProductName()).append(" [").append(deviceType(d.getType())).append(", id ").append(d.getId()).append(']');
        }
        if (outputId < 0 || inputId < 0) routes.append(" · active route id unavailable from audio API");
        return routes.length() == 0 ? "route unavailable" : routes.toString();
    }

    private String deviceType(int type) {
        switch (type) {
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER: return "built-in speaker";
            case AudioDeviceInfo.TYPE_BUILTIN_MIC: return "built-in mic";
            case AudioDeviceInfo.TYPE_WIRED_HEADPHONES: case AudioDeviceInfo.TYPE_WIRED_HEADSET: return "wired headset";
            case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP: case AudioDeviceInfo.TYPE_BLUETOOTH_SCO: return "Bluetooth";
            case AudioDeviceInfo.TYPE_USB_DEVICE: case AudioDeviceInfo.TYPE_USB_HEADSET: return "USB audio";
            default: return "type " + type;
        }
    }
}
