#pragma once

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <vector>

struct LagResult {
    int lag = -1;
    float confidence = 0.0f;
};

inline LagResult estimateLag(const std::vector<float>& recorded,
                             const std::vector<float>& pulse) {
    const int pulseSize = static_cast<int>(pulse.size());
    const int recordedSize = static_cast<int>(recorded.size());
    if (pulseSize < 8 || recordedSize <= pulseSize) return {};

    const int candidateCount = recordedSize - pulseSize + 1;
    std::vector<double> correlations(candidateCount, 0.0);
    double pulseEnergy = 0.0;
    for (float sample : pulse) pulseEnergy += static_cast<double>(sample) * sample;
    if (pulseEnergy <= 1e-12) return {};

    int best = -1;
    double bestMagnitude = 0.0;
    for (int lag = 0; lag < candidateCount; ++lag) {
        double dot = 0.0;
        double recordedEnergy = 0.0;
        for (int i = 0; i < pulseSize; ++i) {
            const double sample = recorded[lag + i];
            dot += sample * pulse[i];
            recordedEnergy += sample * sample;
        }
        const double score = (recordedEnergy > 1e-12)
                ? std::abs(dot) / std::sqrt(pulseEnergy * recordedEnergy)
                : 0.0;
        correlations[lag] = score;
        if (score > bestMagnitude) {
            bestMagnitude = score;
            best = lag;
        }
    }
    if (best < 0) return {};

    double floorSum = 0.0;
    int floorCount = 0;
    for (int i = 0; i < candidateCount; ++i) {
        if (std::abs(i - best) > pulseSize) {
            floorSum += correlations[i];
            ++floorCount;
        }
    }
    const double floorMean = floorCount ? floorSum / floorCount : 1e-9;
    return {best, static_cast<float>(bestMagnitude / (floorMean + 1e-9))};
}
