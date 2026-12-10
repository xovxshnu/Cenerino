#pragma once

#include <array>
#include <atomic>
#include <cstdint>
#include <memory>
#include <vector>

#include <oboe/Oboe.h>

struct ProbeResult {
    bool ok = false;
    double medianMs = 0.0;
    double minMs = 0.0;
    double maxMs = 0.0;
    int validTrials = 0;
    int sampleRate = 0;
    int outputBurstFrames = 0;
    int inputBurstFrames = 0;
    int outputBufferFrames = 0;
    int inputBufferFrames = 0;
    int outputMmap = -1;
    int inputMmap = -1;
    int outputSharing = -1;
    int inputSharing = -1;
    int outputPerformance = -1;
    int inputPerformance = -1;
    int inputPreset = -1;
    int outputAudioApi = -1;
    int outputDeviceId = -1;
    int inputDeviceId = -1;
    int errorCode = 0;
    int errorStep = 0;
};

class LatencyProbe final : public oboe::FullDuplexStream,
                           public oboe::AudioStreamErrorCallback {
public:
    LatencyProbe();
    ~LatencyProbe() override;

    bool startProbe();
    void stopProbe();
    bool done() const { return done_.load(); }
    ProbeResult analyze() const;
    void markTimeout();
    int errorCode() const { return errorCode_.load(); }
    int errorStep() const { return errorStep_.load(); }

    oboe::DataCallbackResult onBothStreamsReady(const void* inputData,
                                                int numInputFrames,
                                                void* outputData,
                                                int numOutputFrames) override;
    void onErrorBeforeClose(oboe::AudioStream* stream, oboe::Result error) override;

private:
    static constexpr int kTrialCount = 12;
    static constexpr int kPulseFrames = 256;
    static constexpr int kPreRollMs = 20;
    static constexpr int kCaptureAfterPulseMs = 250;
    static constexpr int kGapMs = 150;
    static constexpr int kWarmupMs = 1000;
    static constexpr float kMinimumConfidence = 6.0f;

    bool openOutput(oboe::SharingMode sharingMode);
    bool openInput(oboe::SharingMode sharingMode);
    void resetCaptureState();

    std::shared_ptr<oboe::AudioStream> input_;
    std::shared_ptr<oboe::AudioStream> output_;
    std::vector<float> pulse_;
    std::array<std::vector<float>, kTrialCount> recordings_;
    std::array<std::vector<uint8_t>, kTrialCount> recordedFrames_;
    std::array<int64_t, kTrialCount> pulseTimeNs_{};
    std::array<bool, kTrialCount> trialCreated_{};
    std::array<bool, kTrialCount> trialValid_{};
    std::array<int, kTrialCount> trialFrameCounts_{};
    std::array<bool, kTrialCount> trialCompleteLogged_{};

    std::atomic<bool> done_{false};
    std::atomic<int> errorCode_{0};
    std::atomic<int> errorStep_{0};
    std::atomic<bool> firstCallbackLogged_{false};
    int sampleRate_ = 0;
    int recordFrames_ = 0;
    int preRollFrames_ = 0;
    int trialIndex_ = 0;
    int64_t nextPulseFrame_ = -1;
    bool timelineInitialized_ = false;
    bool fullDuplexConfigured_ = false;
};
