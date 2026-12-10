#include "../android/app/src/main/cpp/lag_estimator.h"

#include <cassert>
#include <cmath>
#include <cstdint>
#include <iostream>

int main() {
    constexpr int pulseSize = 128;
    constexpr int delay = 731;
    std::vector<float> pulse(pulseSize);
    std::uint32_t state = 12345;
    for (int i = 0; i < pulseSize; ++i) {
        state = state * 1664525u + 1013904223u;
        const float noise = static_cast<float>((state >> 9) / 4194304.0) - 1.0f;
        const float window = 0.5f - 0.5f * std::cos(
                2.0f * static_cast<float>(M_PI) * i / (pulseSize - 1));
        pulse[i] = 0.8f * noise * window;
    }

    std::vector<float> recorded(4096, 0.0f);
    for (std::size_t i = 0; i < recorded.size(); ++i) {
        state = state * 1664525u + 1013904223u;
        recorded[i] = (static_cast<float>((state >> 9) / 4194304.0) - 1.0f) * 0.01f;
    }
    for (int i = 0; i < pulseSize; ++i) recorded[delay + i] += pulse[i] * 0.4f;

    const LagResult result = estimateLag(recorded, pulse);
    assert(result.lag == delay);
    assert(result.confidence > 6.0f);
    assert(estimateLag(std::vector<float>(32, 0.0f), pulse).lag == -1);
    std::cout << "lag estimator synthetic delay: " << result.lag
              << " frames, confidence " << result.confidence << '\n';
}
