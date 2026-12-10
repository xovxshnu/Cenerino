#include "latency_probe.h"
#include "lag_estimator.h"

#include <algorithm>
#include <android/log.h>
#include <cmath>
#include <dlfcn.h>
#include <time.h>

namespace {
constexpr int kErrorOpenOutput = 1;
constexpr int kErrorOpenInput = 2;
constexpr int kErrorStartStreams = 3;
constexpr int kErrorNoTimestamps = 4;
constexpr int kErrorTooFewTrials = 5;
constexpr int kErrorDisconnected = 6;
constexpr int kErrorTimeout = 7;
constexpr int kStepNone = 0;
constexpr int kStepOutputOpen = 1;
constexpr int kStepInputOpen = 2;
constexpr int kStepStart = 3;
constexpr int kStepFirstCallback = 4;
constexpr int kStepTrialComplete = 5;
constexpr int kStepTimestamp = 6;
constexpr int kStepTooFewTrials = 7;
constexpr int kStepDisconnected = 8;
constexpr int kStepTimeout = 9;

constexpr char kLogTag[] = "CenerinoLatency";

const char* sharingName(oboe::SharingMode sharingMode) {
    return sharingMode == oboe::SharingMode::Exclusive ? "exclusive" : "shared";
}

int mmapStatus(oboe::AudioStream* stream) {
    if (stream == nullptr || stream->getAudioApi() != oboe::AudioApi::AAudio) return -1;
    using IsMMapUsed = bool (*)(void*);
    void* library = dlopen("libaaudio.so", RTLD_NOW | RTLD_LOCAL);
    if (library == nullptr) return -1;
    auto function = reinterpret_cast<IsMMapUsed>(dlsym(library, "AAudioStream_isMMapUsed"));
    if (function == nullptr) {
        dlclose(library);
        return -1;
    }
    const int result = function(stream->getUnderlyingStream()) ? 1 : 0;
    dlclose(library);
    return result;
}

int deviceId(oboe::AudioStream* stream) {
    if (stream == nullptr || stream->getAudioApi() != oboe::AudioApi::AAudio) return -1;
    using GetDeviceId = int32_t (*)(void*);
    void* library = dlopen("libaaudio.so", RTLD_NOW | RTLD_LOCAL);
    if (library == nullptr) return -1;
    auto function = reinterpret_cast<GetDeviceId>(dlsym(library, "AAudioStream_getDeviceId"));
    if (function == nullptr) { dlclose(library); return -1; }
    const int result = function(stream->getUnderlyingStream());
    dlclose(library);
    return result;
}

int64_t frameTimeNs(int64_t frame, int64_t timestampFrame, int64_t timestampNs, int rate) {
    return timestampNs + static_cast<int64_t>(
            (static_cast<double>(frame - timestampFrame) * 1'000'000'000.0) / rate);
}
}

LatencyProbe::LatencyProbe() = default;

LatencyProbe::~LatencyProbe() {
    stopProbe();
}

void LatencyProbe::resetCaptureState() {
    done_ = false;
    errorCode_ = 0;
    trialIndex_ = 0;
    nextPulseFrame_ = -1;
    timelineInitialized_ = false;
    pulseTimeNs_.fill(0);
    trialCreated_.fill(false);
    trialValid_.fill(false);
    trialFrameCounts_.fill(0);
    trialCompleteLogged_.fill(false);
    firstCallbackLogged_ = false;
    errorStep_ = kStepNone;
    for (auto& frames : recordedFrames_) std::fill(frames.begin(), frames.end(), 0);
    for (auto& recording : recordings_) std::fill(recording.begin(), recording.end(), 0.0f);
}

bool LatencyProbe::openOutput(oboe::SharingMode sharingMode) {
    oboe::AudioStreamBuilder builder;
    builder.setDirection(oboe::Direction::Output)
            ->setPerformanceMode(oboe::PerformanceMode::LowLatency)
            ->setSharingMode(sharingMode)
            ->setFormat(oboe::AudioFormat::Float)
            ->setChannelCount(1)
            ->setUsage(oboe::Usage::Game)
            ->setDataCallback(this)
            ->setErrorCallback(this);
    const oboe::Result result = builder.openStream(output_);
    __android_log_print(ANDROID_LOG_INFO, kLogTag,
            "step=output_open sharing=%s result=%d", sharingName(sharingMode),
            static_cast<int>(result));
    if (result != oboe::Result::OK && output_) {
        output_->close();
        output_.reset();
    }
    return result == oboe::Result::OK;
}

bool LatencyProbe::openInput(oboe::SharingMode sharingMode) {
    oboe::AudioStreamBuilder builder;
    builder.setDirection(oboe::Direction::Input)
            ->setPerformanceMode(oboe::PerformanceMode::LowLatency)
            ->setSharingMode(sharingMode)
            ->setFormat(oboe::AudioFormat::Float)
            ->setChannelCount(1)
            ->setSampleRate(sampleRate_)
            ->setInputPreset(oboe::InputPreset::Unprocessed)
            ->setBufferCapacityInFrames(output_->getBufferCapacityInFrames() * 2);
    const oboe::Result result = builder.openStream(input_);
    __android_log_print(ANDROID_LOG_INFO, kLogTag,
            "step=input_open sharing=%s result=%d requested_rate=%d", sharingName(sharingMode),
            static_cast<int>(result), sampleRate_);
    if (result != oboe::Result::OK && input_) {
        input_->close();
        input_.reset();
    }
    return result == oboe::Result::OK;
}

bool LatencyProbe::startProbe() {
    stopProbe();
    resetCaptureState();

    if (!openOutput(oboe::SharingMode::Exclusive) && !openOutput(oboe::SharingMode::Shared)) {
        errorCode_ = kErrorOpenOutput;
        errorStep_ = kStepOutputOpen;
        __android_log_print(ANDROID_LOG_ERROR, kLogTag,
                "step=output_open failed error_code=%d", kErrorOpenOutput);
        done_ = true;
        return false;
    }
    sampleRate_ = output_->getSampleRate();
    if (sampleRate_ <= 0) {
        errorCode_ = kErrorOpenOutput;
        errorStep_ = kStepOutputOpen;
        __android_log_print(ANDROID_LOG_ERROR, kLogTag,
                "step=output_open invalid_sample_rate=%d error_code=%d", sampleRate_, kErrorOpenOutput);
        done_ = true;
        stopProbe();
        return false;
    }
    output_->setBufferSizeInFrames(std::max(output_->getFramesPerBurst() * 2,
                                            output_->getFramesPerBurst()));

    if (!openInput(oboe::SharingMode::Exclusive) && !openInput(oboe::SharingMode::Shared)) {
        errorCode_ = kErrorOpenInput;
        errorStep_ = kStepInputOpen;
        __android_log_print(ANDROID_LOG_ERROR, kLogTag,
                "step=input_open failed error_code=%d", kErrorOpenInput);
        done_ = true;
        stopProbe();
        return false;
    }

    const int maxFrames = sampleRate_ * (kPreRollMs + kCaptureAfterPulseMs) / 1000;
    preRollFrames_ = sampleRate_ * kPreRollMs / 1000;
    recordFrames_ = maxFrames;
    pulse_.resize(kPulseFrames);
    uint32_t state = 12345u;
    constexpr float kPi = 3.14159265358979323846f;
    for (int i = 0; i < kPulseFrames; ++i) {
        state = state * 1664525u + 1013904223u;
        const float noise = static_cast<float>((state >> 9) / 4194304.0) - 1.0f;
        const float window = 0.5f - 0.5f * std::cos(
                2.0f * kPi * i / static_cast<float>(kPulseFrames - 1));
        pulse_[i] = 0.24f * noise * window;
    }
    for (int i = 0; i < kTrialCount; ++i) {
        recordings_[i].assign(recordFrames_, 0.0f);
        recordedFrames_[i].assign(recordFrames_, 0);
    }

    setInputStream(input_.get());
    setOutputStream(output_.get());
    setNumInputBurstsCushion(0);
    fullDuplexConfigured_ = true;
    if (start() != oboe::Result::OK) {
        errorCode_ = kErrorStartStreams;
        errorStep_ = kStepStart;
        __android_log_print(ANDROID_LOG_ERROR, kLogTag,
                "step=start failed error_code=%d", kErrorStartStreams);
        done_ = true;
        stopProbe();
        return false;
    }
    __android_log_print(ANDROID_LOG_INFO, kLogTag,
            "step=start result=ok sample_rate=%d output_sharing=%d input_sharing=%d",
            sampleRate_, static_cast<int>(output_->getSharingMode()),
            static_cast<int>(input_->getSharingMode()));
    return true;
}

void LatencyProbe::stopProbe() {
    if (output_ || input_) {
        if (fullDuplexConfigured_) (void)oboe::FullDuplexStream::stop();
        else {
            if (input_) input_->requestStop();
            if (output_) output_->requestStop();
        }
        if (input_) {
            input_->close();
            input_.reset();
        }
        if (output_) {
            output_->close();
            output_.reset();
        }
        fullDuplexConfigured_ = false;
    }
}

void LatencyProbe::markTimeout() {
    errorCode_ = kErrorTimeout;
    errorStep_ = kStepTimeout;
    done_ = true;
    __android_log_print(ANDROID_LOG_ERROR, kLogTag,
            "step=timeout error_code=%d", kErrorTimeout);
}

void LatencyProbe::onErrorBeforeClose(oboe::AudioStream*, oboe::Result) {
    errorCode_ = kErrorDisconnected;
    errorStep_ = kStepDisconnected;
    __android_log_print(ANDROID_LOG_ERROR, kLogTag,
            "step=disconnected error_code=%d", kErrorDisconnected);
    done_ = true;
}

oboe::DataCallbackResult LatencyProbe::onBothStreamsReady(const void* inputData,
                                                           int numInputFrames,
                                                           void* outputData,
                                                           int numOutputFrames) {
    auto* output = static_cast<float*>(outputData);
    const auto* input = static_cast<const float*>(inputData);
    std::fill(output, output + numOutputFrames, 0.0f);
    if (!firstCallbackLogged_.exchange(true)) {
        errorStep_ = kStepFirstCallback;
        __android_log_print(ANDROID_LOG_INFO, kLogTag,
                "step=first_callback input_frames=%d output_frames=%d", numInputFrames, numOutputFrames);
    }

    auto* outputStream = getOutputStream();
    auto* inputStream = getInputStream();
    if (outputStream == nullptr || inputStream == nullptr) {
        errorCode_ = kErrorDisconnected;
        errorStep_ = kStepDisconnected;
        done_ = true;
        return oboe::DataCallbackResult::Stop;
    }

    const int64_t outputStartFrame = outputStream->getFramesWritten();
    if (!timelineInitialized_) {
        nextPulseFrame_ = outputStartFrame +
                static_cast<int64_t>(sampleRate_) * kWarmupMs / 1000;
        timelineInitialized_ = true;
    }

    int64_t outputTimestampFrame = 0;
    int64_t outputTimestampNs = 0;
    bool outputTimestampValid = false;
    if (trialIndex_ < kTrialCount && nextPulseFrame_ >= outputStartFrame &&
        nextPulseFrame_ < outputStartFrame + numOutputFrames) {
        outputTimestampValid = outputStream->getTimestamp(
                CLOCK_MONOTONIC, &outputTimestampFrame, &outputTimestampNs) == oboe::Result::OK;
        if (!outputTimestampValid && errorCode_.exchange(kErrorNoTimestamps) != kErrorNoTimestamps) {
            errorStep_ = kStepTimestamp;
            __android_log_print(ANDROID_LOG_WARN, kLogTag,
                    "step=timestamp output_timestamp_unavailable");
        }
        const int64_t pulseTime = outputTimestampValid
                ? frameTimeNs(nextPulseFrame_, outputTimestampFrame, outputTimestampNs, sampleRate_)
                : 0;
        pulseTimeNs_[trialIndex_] = pulseTime;
        trialCreated_[trialIndex_] = outputTimestampValid;
        trialValid_[trialIndex_] = outputTimestampValid;
        nextPulseFrame_ += static_cast<int64_t>(sampleRate_) *
                (kCaptureAfterPulseMs + kGapMs) / 1000;
        ++trialIndex_;
    }

    for (int frame = 0; frame < numOutputFrames; ++frame) {
        const int64_t outputFrame = outputStartFrame + frame;
        const int64_t firstPulseFrame = nextPulseFrame_ -
                static_cast<int64_t>(sampleRate_) * (kCaptureAfterPulseMs + kGapMs) / 1000;
        const bool pulseIsCurrent = trialIndex_ > 0 &&
                outputFrame >= firstPulseFrame && outputFrame < firstPulseFrame + kPulseFrames;
        if (pulseIsCurrent) output[frame] = pulse_[static_cast<std::size_t>(outputFrame - firstPulseFrame)];
    }

    int64_t maxInputTimeNs = 0;
    if (input != nullptr && numInputFrames > 0) {
        int64_t inputTimestampFrame = 0;
        int64_t inputTimestampNs = 0;
        const bool inputTimestampValid = inputStream->getTimestamp(
                CLOCK_MONOTONIC, &inputTimestampFrame, &inputTimestampNs) == oboe::Result::OK;
        const int64_t inputEndFrame = inputStream->getFramesRead();
        const int64_t inputStartFrame = inputEndFrame - numInputFrames;
        if (inputTimestampValid && inputEndFrame >= numInputFrames) {
            for (int i = 0; i < numInputFrames; ++i) {
                const int64_t sampleTimeNs = frameTimeNs(
                        inputStartFrame + i, inputTimestampFrame, inputTimestampNs, sampleRate_);
                maxInputTimeNs = std::max(maxInputTimeNs, sampleTimeNs);
                for (int trial = 0; trial < kTrialCount; ++trial) {
                    if (!trialCreated_[trial] || !trialValid_[trial]) continue;
                    const int64_t windowStartNs = pulseTimeNs_[trial] -
                            static_cast<int64_t>(preRollFrames_) * 1'000'000'000LL / sampleRate_;
                    const int64_t relativeNs = sampleTimeNs - windowStartNs;
                    if (relativeNs < 0 || relativeNs >=
                        static_cast<int64_t>(recordFrames_) * 1'000'000'000LL / sampleRate_) continue;
                    const int sampleIndex = static_cast<int>(
                            (static_cast<double>(relativeNs) * sampleRate_) / 1'000'000'000.0);
                    if (sampleIndex >= 0 && sampleIndex < recordFrames_ &&
                        !recordedFrames_[trial][sampleIndex]) {
                        recordings_[trial][sampleIndex] = input[i];
                        recordedFrames_[trial][sampleIndex] = 1;
                        ++trialFrameCounts_[trial];
                    }
                }
            }
        } else {
            if (errorCode_.exchange(kErrorNoTimestamps) != kErrorNoTimestamps) {
                errorStep_ = kStepTimestamp;
                __android_log_print(ANDROID_LOG_WARN, kLogTag,
                        "step=timestamp input_timestamp_unavailable output_timestamp_valid=%d", outputTimestampValid ? 1 : 0);
            }
            for (int trial = 0; trial < kTrialCount; ++trial) {
                if (trialCreated_[trial]) trialValid_[trial] = false;
            }
        }
    }

    for (int trial = 0; trial < kTrialCount; ++trial) {
        if (trialCreated_[trial] && !trialCompleteLogged_[trial] &&
            trialFrameCounts_[trial] >= recordFrames_) {
            trialCompleteLogged_[trial] = true;
            errorStep_ = kStepTrialComplete;
            __android_log_print(ANDROID_LOG_INFO, kLogTag,
                    "step=trial_complete trial=%d/%d captured_frames=%d valid=%d",
                    trial + 1, kTrialCount, trialFrameCounts_[trial], trialValid_[trial] ? 1 : 0);
        }
    }

    if (trialIndex_ >= kTrialCount && maxInputTimeNs > 0) {
        const int64_t lastWindowEnd = pulseTimeNs_[kTrialCount - 1] +
                static_cast<int64_t>(kCaptureAfterPulseMs) * 1'000'000LL;
        if (maxInputTimeNs >= lastWindowEnd) {
            done_ = true;
            return oboe::DataCallbackResult::Stop;
        }
    }
    return oboe::DataCallbackResult::Continue;
}

ProbeResult LatencyProbe::analyze() const {
    ProbeResult result;
    result.errorCode = errorCode_.load();
    result.errorStep = errorStep_.load();
    if (output_) {
        result.sampleRate = output_->getSampleRate();
        result.outputBurstFrames = output_->getFramesPerBurst();
        result.outputBufferFrames = output_->getBufferSizeInFrames();
        result.outputMmap = mmapStatus(output_.get());
        result.outputSharing = static_cast<int>(output_->getSharingMode());
        result.outputPerformance = static_cast<int>(output_->getPerformanceMode());
        result.outputAudioApi = static_cast<int>(output_->getAudioApi());
        result.outputDeviceId = deviceId(output_.get());
    }
    if (input_) {
        result.inputBurstFrames = input_->getFramesPerBurst();
        result.inputBufferFrames = input_->getBufferSizeInFrames();
        result.inputMmap = mmapStatus(input_.get());
        result.inputSharing = static_cast<int>(input_->getSharingMode());
        result.inputPerformance = static_cast<int>(input_->getPerformanceMode());
        result.inputPreset = static_cast<int>(input_->getInputPreset());
        result.inputDeviceId = deviceId(input_.get());
    }

    std::vector<double> measurements;
    const int minimumRecordedFrames = recordFrames_ * 3 / 4;
    for (int trial = 0; trial < kTrialCount; ++trial) {
        if (!trialCreated_[trial] || !trialValid_[trial] ||
            trialFrameCounts_[trial] < minimumRecordedFrames) continue;
        const LagResult estimate = estimateLag(recordings_[trial], pulse_);
        if (estimate.lag < preRollFrames_ || estimate.confidence < kMinimumConfidence) continue;
        measurements.push_back(1000.0 * (estimate.lag - preRollFrames_) / sampleRate_);
    }
    result.validTrials = static_cast<int>(measurements.size());
    if (measurements.size() >= 6) {
        std::sort(measurements.begin(), measurements.end());
        result.minMs = measurements.front();
        result.maxMs = measurements.back();
        const std::size_t middle = measurements.size() / 2;
        result.medianMs = measurements.size() % 2
                ? measurements[middle]
                : (measurements[middle - 1] + measurements[middle]) / 2.0;
        result.ok = true;
        result.errorCode = 0;
        result.errorStep = kStepNone;
        __android_log_print(ANDROID_LOG_INFO, kLogTag,
                "step=complete valid_trials=%d median_ms=%.3f", result.validTrials, result.medianMs);
    } else if (result.errorCode == 0) {
        result.errorCode = kErrorTooFewTrials;
        result.errorStep = kStepTooFewTrials;
        __android_log_print(ANDROID_LOG_ERROR, kLogTag,
                "step=too_few_trials valid_trials=%d required=6 error_code=%d",
                result.validTrials, result.errorCode);
    }
    return result;
}
