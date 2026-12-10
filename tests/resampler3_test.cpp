#include "../android/app/src/main/cpp/resample3.h"

#include <algorithm>
#include <cassert>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <iterator>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
constexpr double kPi = 3.14159265358979323846;
constexpr int kRate48 = 48000;
constexpr int kRate16 = 16000;

std::vector<float> sine(double frequency) {
    std::vector<float> x(kRate48);
    for (int i = 0; i < kRate48; ++i) x[i] = static_cast<float>(0.5 * std::sin(2.0 * kPi * frequency * i / kRate48));
    return x;
}

std::vector<float> roundTrip(const std::vector<float>& input) {
    if (input.size() % 3) throw std::runtime_error("round-trip input must have a multiple of 3 samples");
    std::vector<float> at16(input.size() / 3), output(input.size());
    Decimate3 decimator;
    Interpolate3 interpolator;
    decimator.process(input.data(), static_cast<int>(at16.size()), at16.data());
    interpolator.process(at16.data(), static_cast<int>(at16.size()), output.data());
    return output;
}

int bestDelay(const std::vector<float>& input, const std::vector<float>& output, int maxDelay) {
    double best = -1.0;
    int lagBest = 0;
    for (int lag = 0; lag <= maxDelay; ++lag) {
        double dot = 0.0, a2 = 0.0, b2 = 0.0;
        for (int i = 1000; i < static_cast<int>(input.size()) - 1000; ++i) {
            const double a = input[i], b = output[i + lag];
            dot += a * b; a2 += a * a; b2 += b * b;
        }
        const double score = std::abs(dot) / std::sqrt(std::max(1e-30, a2 * b2));
        if (score > best) { best = score; lagBest = lag; }
    }
    return lagBest;
}

void passband() {
    std::vector<float> probe(kRate48);
    std::uint32_t random = 0xA11CEu;
    for (float& value : probe) {
        random = random * 1664525u + 1013904223u;
        value = static_cast<float>((random >> 8) / 8388608.0 - 1.0) * 0.4f;
    }
    const int delay = bestDelay(probe, roundTrip(probe), 400);
    if (delay < 140 || delay > 146) throw std::runtime_error("expected about 143 samples round-trip delay, measured " + std::to_string(delay));
    for (double frequency : {500.0, 1000.0, 3000.0}) {
        const auto input = sine(frequency);
        const auto output = roundTrip(input);
        double inputEnergy = 0.0, outputEnergy = 0.0;
        const int begin = std::max(1000, delay + 1000), end = kRate48 - 1000;
        for (int i = begin; i < end; ++i) {
            inputEnergy += input[i] * input[i];
            outputEnergy += output[i + delay] * output[i + delay];
        }
        const double ratio = std::sqrt(outputEnergy / inputEnergy);
        const double gainDb = 20.0 * std::log10(ratio);
        if (std::abs(gainDb) > 0.5) throw std::runtime_error("passband gain outside +/-0.5 dB at " + std::to_string(frequency) + " Hz: " + std::to_string(gainDb));
        std::cout << frequency << " Hz gain " << gainDb << " dB at delay " << delay << " samples\n";
    }
}

void aliasRejection() {
    constexpr double frequency = 10000.0;
    std::vector<float> input(kRate48);
    for (int i = 0; i < kRate48; ++i) input[i] = static_cast<float>(0.5 * std::sin(2.0 * kPi * frequency * i / kRate48));
    std::vector<float> output(kRate16);
    Decimate3 decimator;
    decimator.process(input.data(), kRate16, output.data());
    double energy = 0.0;
    for (int i = 1000; i < kRate16 - 1000; ++i) energy += output[i] * output[i];
    const double outputRms = std::sqrt(energy / (kRate16 - 2000));
    const double inputRms = 0.5 / std::sqrt(2.0);
    const double rejectionDb = 20.0 * std::log10(outputRms / inputRms);
    if (rejectionDb > -60.0) throw std::runtime_error("10 kHz alias rejection is only " + std::to_string(rejectionDb) + " dB");
    std::cout << "10 kHz decimator alias level " << rejectionDb << " dB\n";
}

void chunkInvariance() {
    std::vector<float> input(kRate48);
    std::uint32_t state = 0x12345678u;
    for (float& value : input) {
        state = state * 1664525u + 1013904223u;
        value = static_cast<float>((state >> 8) / 8388608.0 - 1.0) * 0.4f;
    }
    const auto full = roundTrip(input);
    std::vector<float> chunked(input.size());
    std::vector<float> low(16000), high(48000);
    Decimate3 decimator;
    Interpolate3 interpolator;
    const int chunks[] = {3 * 123, 3 * 1024, 3 * 17, 3 * 2049, 3 * 5};
    int offset = 0;
    std::size_t pattern = 0;
    while (offset < kRate48) {
        const int count = std::min(chunks[pattern++ % std::size(chunks)], kRate48 - offset);
        const int lowCount = count / 3;
        decimator.process(input.data() + offset, lowCount, low.data());
        interpolator.process(low.data(), lowCount, high.data());
        std::copy_n(high.data(), count, chunked.data() + offset);
        offset += count;
    }
    float maximum = 0.0f;
    for (int i = 0; i < kRate48; ++i) maximum = std::max(maximum, std::abs(full[i] - chunked[i]));
    if (maximum > 1e-6f) throw std::runtime_error("chunked resampler differs by " + std::to_string(maximum));
    std::cout << "chunk invariance max error " << maximum << '\n';
}

void resetReplay() {
    std::vector<float> input(kRate48);
    std::uint32_t state = 0xBADC0DEu;
    for (float& value : input) {
        state = state * 1664525u + 1013904223u;
        value = static_cast<float>((state >> 8) / 8388608.0 - 1.0) * 0.3f;
    }
    std::vector<float> first16(kRate16), second16(kRate16), first48(kRate48), second48(kRate48);
    Decimate3 decimator;
    Interpolate3 interpolator;
    decimator.process(input.data(), kRate16, first16.data());
    interpolator.process(first16.data(), kRate16, first48.data());
    decimator.reset(); interpolator.reset();
    decimator.process(input.data(), kRate16, second16.data());
    interpolator.process(second16.data(), kRate16, second48.data());
    float maximum = 0.0f;
    for (int i = 0; i < kRate48; ++i) maximum = std::max(maximum, std::abs(first48[i] - second48[i]));
    if (maximum != 0.0f) throw std::runtime_error("resampler reset replay differs by " + std::to_string(maximum));
    std::cout << "resampler reset replay max error " << maximum << '\n';
}
}

int main(int argc, char** argv) {
    if (argc != 2) return 2;
    const std::string mode = argv[1];
    if (mode == "passband") passband();
    else if (mode == "alias") aliasRejection();
    else if (mode == "chunks") chunkInvariance();
    else if (mode == "reset") resetReplay();
    else return 2;
}
