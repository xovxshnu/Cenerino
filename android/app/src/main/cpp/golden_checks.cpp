#include "golden_checks.h"

#include "stream_stft.h"
#include "streaming_model.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <complex>
#include <cstring>
#include <numeric>
#include <stdexcept>

namespace {
constexpr int kHop = 256;
constexpr int kBins = 257;
constexpr int kFloatsPerSpectrum = 2 * kBins;

float maxDifference(const std::vector<float>& actual, const std::vector<float>& reference,
                    std::size_t begin = 0) {
    if (actual.size() != reference.size() || begin > actual.size())
        throw std::runtime_error("Golden vector size mismatch");
    float error = 0.0f;
    for (std::size_t i = begin; i < actual.size(); ++i) {
        if (!std::isfinite(actual[i]) || !std::isfinite(reference[i]))
            throw std::runtime_error("Golden vectors contain non-finite samples");
        error = std::max(error, std::abs(actual[i] - reference[i]));
    }
    return error;
}
}

GoldenReport runGolden(const void* modelBytes, std::size_t modelSize,
                       const std::vector<float>& input,
                       const std::vector<float>& specInput,
                       const std::vector<float>& specOutput,
                       const std::vector<float>& output,
                       bool checkStft, bool checkModel,
                       bool checkEndToEnd, bool checkReset) {
    if (modelBytes == nullptr || modelSize == 0) throw std::runtime_error("ONNX model asset is empty");
    GoldenReport report;
    report.loaded = true;
    if (input.size() % kHop != 0 || output.size() != input.size() ||
        specInput.size() != (input.size() / kHop) * kFloatsPerSpectrum ||
        specOutput.size() != specInput.size())
        throw std::runtime_error("Golden fixture dimensions do not match the 256-sample hop");
    report.frames = static_cast<int>(input.size() / kHop);

    if (checkStft) {
        StreamingStft stft;
        std::vector<float> frame(kHop), actual(specInput.size());
        std::vector<std::complex<float>> spectrum(kBins);
        for (std::size_t i = 0; i < static_cast<std::size_t>(report.frames); ++i) {
            std::copy_n(input.data() + i * kHop, kHop, frame.data());
            stft.analyze(frame.data(), spectrum.data());
            std::memcpy(actual.data() + i * kFloatsPerSpectrum, spectrum.data(), kFloatsPerSpectrum * sizeof(float));
        }
        float scale = 0.0f;
        for (float value : specInput) scale = std::max(scale, std::abs(value));
        report.stftRel = maxDifference(actual, specInput) / std::max(1e-12f, scale);
        if (report.stftRel >= 1e-4) throw std::runtime_error("STFT golden relative error exceeded 1e-4");
    }

    if (checkModel) {
        if (specInput.size() % kFloatsPerSpectrum != 0) throw std::runtime_error("Model golden dimensions do not match");
        StreamingModel model(modelBytes, modelSize);
        std::vector<float> actual(specOutput.size());
        for (std::size_t i = 0; i < specInput.size() / kFloatsPerSpectrum; ++i)
            model.run(specInput.data() + i * kFloatsPerSpectrum, actual.data() + i * kFloatsPerSpectrum);
        report.modelMax = maxDifference(actual, specOutput);
        if (report.modelMax >= 1e-3) throw std::runtime_error("Model-only golden max error exceeded 1e-3");
    }

    if (checkEndToEnd) {
        StreamingStft stft;
        StreamingModel model(modelBytes, modelSize);
        std::vector<float> frame(kHop), block(kHop), actual(input.size());
        std::vector<std::complex<float>> spectrum(kBins), enhanced(kBins);
        std::vector<double> times;
        times.reserve(report.frames);
        for (int i = 0; i < report.frames; ++i) {
            std::copy_n(input.data() + static_cast<std::size_t>(i) * kHop, kHop, frame.data());
            stft.analyze(frame.data(), spectrum.data());
            const auto start = std::chrono::steady_clock::now();
            model.run(reinterpret_cast<const float*>(spectrum.data()), reinterpret_cast<float*>(enhanced.data()));
            const auto stop = std::chrono::steady_clock::now();
            times.push_back(std::chrono::duration<double, std::milli>(stop - start).count());
            stft.synthesize(enhanced.data(), block.data());
            std::copy(block.begin(), block.end(), actual.begin() + static_cast<std::size_t>(i) * kHop);
        }
        report.e2eMax = maxDifference(actual, output, std::min<std::size_t>(2 * kHop, actual.size()));
        if (report.e2eMax >= 1e-3) throw std::runtime_error("End-to-end golden max error exceeded 1e-3");
        if (!times.empty()) {
            report.msMean = std::accumulate(times.begin(), times.end(), 0.0) / times.size();
            std::sort(times.begin(), times.end());
            const auto p95 = static_cast<std::size_t>(std::ceil(0.95 * times.size())) - 1;
            report.msP95 = times[p95];
        }
    }

    if (checkReset) {
        if (specInput.size() < 100u * kFloatsPerSpectrum) throw std::runtime_error("Reset fixture needs at least 100 frames");
        StreamingModel model(modelBytes, modelSize);
        std::vector<float> first(100u * kFloatsPerSpectrum), second(first.size());
        for (int i = 0; i < 100; ++i) model.run(specInput.data() + i * kFloatsPerSpectrum, first.data() + i * kFloatsPerSpectrum);
        model.reset();
        for (int i = 0; i < 100; ++i) model.run(specInput.data() + i * kFloatsPerSpectrum, second.data() + i * kFloatsPerSpectrum);
        report.resetMax = maxDifference(first, second);
        if (report.resetMax > 1e-6) throw std::runtime_error("Model reset replay differs by more than 1e-6");
    }
    return report;
}
