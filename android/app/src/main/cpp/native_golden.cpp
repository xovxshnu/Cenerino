#include "golden_checks.h"

#include <android/asset_manager.h>
#include <android/asset_manager_jni.h>
#include <jni.h>

#include <cstdint>
#include <cstring>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
std::vector<uint8_t> readAsset(AAssetManager* manager, const char* name) {
    AAsset* asset = AAssetManager_open(manager, name, AASSET_MODE_BUFFER);
    if (asset == nullptr) throw std::runtime_error(std::string("Missing test asset: ") + name);
    const off_t length = AAsset_getLength(asset);
    if (length <= 0) {
        AAsset_close(asset);
        throw std::runtime_error(std::string("Empty test asset: ") + name);
    }
    std::vector<uint8_t> bytes(static_cast<std::size_t>(length));
    std::size_t read = 0;
    while (read < bytes.size()) {
        const int count = AAsset_read(asset, bytes.data() + read, bytes.size() - read);
        if (count <= 0) {
            AAsset_close(asset);
            throw std::runtime_error(std::string("Short read from test asset: ") + name);
        }
        read += static_cast<std::size_t>(count);
    }
    AAsset_close(asset);
    return bytes;
}

std::vector<float> readFloatAsset(AAssetManager* manager, const char* name) {
    const auto bytes = readAsset(manager, name);
    if (bytes.size() % sizeof(float) != 0)
        throw std::runtime_error(std::string("Invalid float32 test asset length: ") + name);
    std::vector<float> values(bytes.size() / sizeof(float));
    std::memcpy(values.data(), bytes.data(), bytes.size());
    return values;
}

void throwJava(JNIEnv* env, const char* message) {
    jclass exception = env->FindClass("java/lang/IllegalStateException");
    if (exception != nullptr) env->ThrowNew(exception, message);
}
}

extern "C" JNIEXPORT jdoubleArray JNICALL
Java_com_voiceforge_app_NativeGolden_run(JNIEnv* env, jclass, jobject javaAssetManager) {
    try {
        AAssetManager* manager = AAssetManager_fromJava(env, javaAssetManager);
        if (manager == nullptr) throw std::runtime_error("Could not access instrumentation test assets");
        const auto model = readAsset(manager, "gtcrn_simple.onnx");
        const auto input = readFloatAsset(manager, "golden_in.f32");
        const auto specIn = readFloatAsset(manager, "golden_spec_in.f32");
        const auto specOut = readFloatAsset(manager, "golden_spec_out.f32");
        const auto output = readFloatAsset(manager, "golden_out.f32");
        const GoldenReport report = runGolden(model.data(), model.size(), input, specIn, specOut, output);
        const jdouble values[] = {report.loaded ? 1.0 : 0.0, static_cast<double>(report.frames),
                report.stftRel, report.modelMax, report.e2eMax, report.resetMax,
                report.msMean, report.msP95};
        jdoubleArray result = env->NewDoubleArray(8);
        if (result == nullptr) return nullptr;
        env->SetDoubleArrayRegion(result, 0, 8, values);
        return result;
    } catch (const std::exception& error) {
        throwJava(env, error.what());
        return nullptr;
    }
}
