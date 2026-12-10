#include <jni.h>

#include "latency_probe.h"

#include <mutex>

namespace {
LatencyProbe gProbe;
std::mutex gProbeMutex;
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_voiceforge_app_LatencyProbeNative_nativeStart(JNIEnv*, jobject) {
    std::lock_guard<std::mutex> lock(gProbeMutex);
    return gProbe.startProbe() ? JNI_TRUE : JNI_FALSE;
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_voiceforge_app_LatencyProbeNative_nativeDone(JNIEnv*, jobject) {
    return gProbe.done() ? JNI_TRUE : JNI_FALSE;
}

extern "C" JNIEXPORT void JNICALL
Java_com_voiceforge_app_LatencyProbeNative_nativeTimeout(JNIEnv*, jobject) {
    gProbe.markTimeout();
}

extern "C" JNIEXPORT void JNICALL
Java_com_voiceforge_app_LatencyProbeNative_nativeStop(JNIEnv*, jobject) {
    std::lock_guard<std::mutex> lock(gProbeMutex);
    gProbe.stopProbe();
}

extern "C" JNIEXPORT jdoubleArray JNICALL
Java_com_voiceforge_app_LatencyProbeNative_nativeAnalyze(JNIEnv* env, jobject) {
    const ProbeResult r = gProbe.analyze();
    const jdouble values[] = {
            r.ok ? 1.0 : 0.0,
            r.medianMs,
            r.minMs,
            r.maxMs,
            static_cast<double>(r.validTrials),
            static_cast<double>(r.sampleRate),
            static_cast<double>(r.outputBurstFrames),
            static_cast<double>(r.inputBurstFrames),
            static_cast<double>(r.outputBufferFrames),
            static_cast<double>(r.inputBufferFrames),
            static_cast<double>(r.outputMmap),
            static_cast<double>(r.inputMmap),
            static_cast<double>(r.outputSharing),
            static_cast<double>(r.inputSharing),
            static_cast<double>(r.outputPerformance),
            static_cast<double>(r.inputPerformance),
            static_cast<double>(r.inputPreset),
            static_cast<double>(r.outputAudioApi),
            static_cast<double>(r.outputDeviceId),
            static_cast<double>(r.inputDeviceId),
            static_cast<double>(r.errorCode),
            static_cast<double>(r.errorStep),
    };
    constexpr jsize kCount = sizeof(values) / sizeof(values[0]);
    jdoubleArray array = env->NewDoubleArray(kCount);
    if (array != nullptr) env->SetDoubleArrayRegion(array, 0, kCount, values);
    return array;
}
