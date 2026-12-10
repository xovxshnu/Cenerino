#pragma once

#include <algorithm>
#include <cmath>
#include <cstring>
#include <stdexcept>
#include <vector>

inline double resamplerBesselI0(double x) {
    double sum = 1.0, term = 1.0;
    for (int k = 1; k < 40; ++k) {
        term *= (x / (2.0 * k)) * (x / (2.0 * k));
        sum += term;
    }
    return sum;
}

inline std::vector<float> designResamplerLowpass(int taps = 144,
                                                  double cutoff = 7000.0 / 48000.0,
                                                  double beta = 8.0) {
    if (taps < 6 || taps % 6 != 0 || cutoff <= 0.0 || cutoff >= 0.5) {
        throw std::invalid_argument("3:1 resampler requires taps divisible by 6 and cutoff in (0, 0.5)");
    }
    constexpr double kPi = 3.14159265358979323846;
    std::vector<float> coefficients(static_cast<std::size_t>(taps));
    const double center = (taps - 1) / 2.0;
    const double i0Beta = resamplerBesselI0(beta);
    double sum = 0.0;
    for (int n = 0; n < taps; ++n) {
        const double x = n - center;
        const double sinc = std::abs(x) < 1e-12
                ? 2.0 * cutoff
                : std::sin(2.0 * kPi * cutoff * x) / (kPi * x);
        const double ratio = x / center;
        const double window = resamplerBesselI0(beta * std::sqrt(std::max(0.0, 1.0 - ratio * ratio))) / i0Beta;
        coefficients[static_cast<std::size_t>(n)] = static_cast<float>(sinc * window);
        sum += sinc * window;
    }
    for (float& coefficient : coefficients) coefficient = static_cast<float>(coefficient / sum);
    return coefficients;
}

// Streaming 48 kHz -> 16 kHz decimator. Input length must be 3 * output length.
class Decimate3 {
public:
    explicit Decimate3(int taps = 144, double cutoff = 7000.0 / 48000.0, double beta = 8.0)
        : taps_(taps), coefficients_(designResamplerLowpass(taps, cutoff, beta)),
          history_(static_cast<std::size_t>(taps - 1), 0.0f) {}

    void process(const float* input, int outputFrames, float* output) {
        if (outputFrames < 0) throw std::invalid_argument("outputFrames must not be negative");
        const std::size_t historySize = history_.size();
        buffer_.resize(historySize + static_cast<std::size_t>(outputFrames) * 3);
        std::memcpy(buffer_.data(), history_.data(), historySize * sizeof(float));
        std::memcpy(buffer_.data() + historySize, input,
                    static_cast<std::size_t>(outputFrames) * 3 * sizeof(float));
        for (int frame = 0; frame < outputFrames; ++frame) {
            const float* newest = buffer_.data() + 3 * frame + taps_ - 1;
            float value = 0.0f;
            for (int tap = 0; tap < taps_; ++tap) value += coefficients_[tap] * newest[-tap];
            output[frame] = value;
        }
        std::memcpy(history_.data(), buffer_.data() + static_cast<std::size_t>(outputFrames) * 3,
                    historySize * sizeof(float));
    }

    void reset() { std::fill(history_.begin(), history_.end(), 0.0f); }
    double groupDelayAt48kSamples() const { return (taps_ - 1) / 2.0; }

private:
    int taps_;
    std::vector<float> coefficients_, history_, buffer_;
};

// Streaming 16 kHz -> 48 kHz interpolator (zero insertion plus low-pass).
class Interpolate3 {
public:
    explicit Interpolate3(int taps = 144, double cutoff = 7000.0 / 48000.0, double beta = 8.0)
        : taps_(taps), phaseTaps_(taps / 3), coefficients_(designResamplerLowpass(taps, cutoff, beta)),
          history_(static_cast<std::size_t>(phaseTaps_ - 1), 0.0f) {
        for (float& coefficient : coefficients_) coefficient *= 3.0f;
    }

    void process(const float* input, int inputFrames, float* output) {
        if (inputFrames < 0) throw std::invalid_argument("inputFrames must not be negative");
        const std::size_t historySize = history_.size();
        buffer_.resize(historySize + static_cast<std::size_t>(inputFrames));
        std::memcpy(buffer_.data(), history_.data(), historySize * sizeof(float));
        std::memcpy(buffer_.data() + historySize, input, static_cast<std::size_t>(inputFrames) * sizeof(float));
        for (int frame = 0; frame < inputFrames; ++frame) {
            const float* newest = buffer_.data() + frame + phaseTaps_ - 1;
            for (int phase = 0; phase < 3; ++phase) {
                float value = 0.0f;
                for (int tap = 0; tap < phaseTaps_; ++tap) {
                    value += coefficients_[3 * tap + phase] * newest[-tap];
                }
                output[3 * frame + phase] = value;
            }
        }
        std::memcpy(history_.data(), buffer_.data() + inputFrames, historySize * sizeof(float));
    }

    void reset() { std::fill(history_.begin(), history_.end(), 0.0f); }
    double groupDelayAt48kSamples() const { return (taps_ - 1) / 2.0; }

private:
    int taps_, phaseTaps_;
    std::vector<float> coefficients_, history_, buffer_;
};
