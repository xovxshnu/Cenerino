#pragma once

#include <algorithm>
#include <cmath>
#include <complex>
#include <cstring>
#include <stdexcept>
#include <vector>

// Streaming sqrt-Hann STFT for an even, power-of-two FFT with 50% overlap.
// Output is delayed by nfft-hop samples. The class owns all working buffers,
// so analyze/synthesize do not allocate in the audio processing loop.
class StreamingStft {
public:
    explicit StreamingStft(int nfft = 512, int hop = 256)
        : n_(nfft), hop_(hop), bins_(nfft / 2 + 1), window_(nfft),
          input_(nfft, 0.0f), overlap_(nfft, 0.0f), fft_(nfft) {
        if (n_ < 2 || (n_ & (n_ - 1)) != 0 || hop_ * 2 != n_) {
            throw std::invalid_argument("STFT requires a power-of-two FFT and 50% hop");
        }
        constexpr float kPi = 3.14159265358979323846f;
        for (int i = 0; i < n_; ++i) {
            window_[i] = std::sqrt(0.5f - 0.5f * std::cos(2.0f * kPi * i / n_));
        }
    }

    int bins() const { return bins_; }
    int hop() const { return hop_; }
    int latencySamples() const { return n_ - hop_; }

    void analyze(const float* samples, std::complex<float>* spectrum) {
        std::memmove(input_.data(), input_.data() + hop_,
                     static_cast<std::size_t>(n_ - hop_) * sizeof(float));
        std::memcpy(input_.data() + n_ - hop_, samples,
                    static_cast<std::size_t>(hop_) * sizeof(float));
        for (int i = 0; i < n_; ++i) fft_[i] = {input_[i] * window_[i], 0.0f};
        transform(false);
        std::copy_n(fft_.data(), bins_, spectrum);
    }

    void synthesize(const std::complex<float>* spectrum, float* output) {
        std::fill(fft_.begin(), fft_.end(), std::complex<float>{});
        std::copy_n(spectrum, bins_, fft_.data());
        for (int k = 1; k < bins_ - 1; ++k) fft_[n_ - k] = std::conj(spectrum[k]);
        transform(true);
        for (int i = 0; i < n_; ++i) overlap_[i] += fft_[i].real() * window_[i];
        std::memcpy(output, overlap_.data(), static_cast<std::size_t>(hop_) * sizeof(float));
        std::memmove(overlap_.data(), overlap_.data() + hop_,
                     static_cast<std::size_t>(n_ - hop_) * sizeof(float));
        std::fill(overlap_.begin() + n_ - hop_, overlap_.end(), 0.0f);
    }

    void reset() {
        std::fill(input_.begin(), input_.end(), 0.0f);
        std::fill(overlap_.begin(), overlap_.end(), 0.0f);
        std::fill(fft_.begin(), fft_.end(), std::complex<float>{});
    }

private:
    void transform(bool inverse) {
        for (int i = 1, j = 0; i < n_; ++i) {
            int bit = n_ >> 1;
            for (; j & bit; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) std::swap(fft_[i], fft_[j]);
        }
        constexpr float kPi = 3.14159265358979323846f;
        for (int length = 2; length <= n_; length <<= 1) {
            const float angle = (inverse ? 2.0f : -2.0f) * kPi / length;
            const std::complex<float> step(std::cos(angle), std::sin(angle));
            for (int start = 0; start < n_; start += length) {
                std::complex<float> twiddle(1.0f, 0.0f);
                for (int j = 0; j < length / 2; ++j) {
                    const auto even = fft_[start + j];
                    const auto odd = fft_[start + j + length / 2] * twiddle;
                    fft_[start + j] = even + odd;
                    fft_[start + j + length / 2] = even - odd;
                    twiddle *= step;
                }
            }
        }
        if (inverse) {
            const float scale = 1.0f / n_;
            for (auto& value : fft_) value *= scale;
        }
    }

    int n_, hop_, bins_;
    std::vector<float> window_, input_, overlap_;
    std::vector<std::complex<float>> fft_;
};
