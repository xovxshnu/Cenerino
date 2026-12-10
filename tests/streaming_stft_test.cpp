#include "../android/app/src/main/cpp/stream_stft.h"

#include <algorithm>
#include <cassert>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <vector>

int main() {
    constexpr int kRate = 16000;
    constexpr int kSeconds = 1;
    constexpr int kNfft = 512;
    constexpr int kHop = 256;
    const int sampleCount = kRate * kSeconds;
    const int hops = (sampleCount + kHop - 1) / kHop + 1; // include one latency flush hop

    StreamingStft stft(kNfft, kHop);
    assert(stft.bins() == 257);
    assert(stft.latencySamples() == 256);

    std::vector<float> input(sampleCount);
    std::vector<float> output(static_cast<std::size_t>(hops) * kHop, 0.0f);
    std::vector<float> frame(kHop, 0.0f), reconstructed(kHop, 0.0f);
    std::vector<std::complex<float>> spectrum(stft.bins());
    std::uint32_t state = 0xC0FFEEu;
    for (float& sample : input) {
        state = state * 1664525u + 1013904223u;
        sample = (static_cast<float>((state >> 8) / 8388608.0) - 1.0f) * 0.25f;
    }

    for (int hop = 0; hop < hops; ++hop) {
        std::fill(frame.begin(), frame.end(), 0.0f);
        const int offset = hop * kHop;
        if (offset < sampleCount) {
            const int count = std::min(kHop, sampleCount - offset);
            std::copy_n(input.data() + offset, count, frame.data());
        }
        stft.analyze(frame.data(), spectrum.data());
        stft.synthesize(spectrum.data(), reconstructed.data());
        std::copy(reconstructed.begin(), reconstructed.end(), output.begin() + offset);
    }

    float maxError = 0.0f;
    for (int i = 0; i < sampleCount; ++i) {
        maxError = std::max(maxError, std::abs(output[i + stft.latencySamples()] - input[i]));
    }
    assert(maxError < 1e-5f);
    stft.reset();
    std::fill(frame.begin(), frame.end(), 0.0f);
    stft.analyze(frame.data(), spectrum.data());
    stft.synthesize(spectrum.data(), reconstructed.data());
    assert(std::all_of(reconstructed.begin(), reconstructed.end(), [](float x) { return x == 0.0f; }));
    std::cout << "sqrt-Hann STFT reconstruction max error: " << maxError << '\n';
}
