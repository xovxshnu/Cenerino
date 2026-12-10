#pragma once

#include <onnxruntime_cxx_api.h>
#include <algorithm>
#include <cstdint>
#include <cstring>
#include <memory>
#include <numeric>
#include <stdexcept>
#include <string>
#include <vector>

class StreamingModel {
public:
    explicit StreamingModel(const char* modelPath)
        : env_(ORT_LOGGING_LEVEL_WARNING, "cenerino-golden"),
          memory_(Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault)),
          session_(env_, modelPath, makeOptions()) {
        initialize();
    }

    StreamingModel(const void* modelData, std::size_t modelBytes)
        : env_(ORT_LOGGING_LEVEL_WARNING, "cenerino-golden"),
          memory_(Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault)),
          session_(env_, modelData, modelBytes, makeOptions()) {
        initialize();
    }

    void reset() {
        for (auto& side : cacheBuffers_) for (auto& buffer : side) std::fill(buffer.begin(), buffer.end(), 0.0f);
        parity_ = 0;
        rebuildTensors();
    }

    void run(const float* mixComplex, float* enhancedComplex) {
        std::memcpy(mix_.data(), mixComplex, mix_.size() * sizeof(float));
        session_.Run(Ort::RunOptions{nullptr}, inputNamePointers_.data(), inputTensors_[parity_].data(),
                     inputTensors_[parity_].size(), outputNamePointers_.data(),
                     outputTensors_[parity_].data(), outputTensors_[parity_].size());
        std::memcpy(enhancedComplex, enhanced_.data(), enhanced_.size() * sizeof(float));
        parity_ ^= 1;
    }

private:
    void initialize() {
        Ort::AllocatorWithDefaultOptions allocator;
        for (std::size_t i = 0; i < session_.GetInputCount(); ++i) {
            auto name = session_.GetInputNameAllocated(i, allocator);
            inputNames_.emplace_back(name.get());
        }
        for (std::size_t i = 0; i < session_.GetOutputCount(); ++i) {
            auto name = session_.GetOutputNameAllocated(i, allocator);
            outputNames_.emplace_back(name.get());
        }
        const std::vector<std::string> expectedInputs{"mix", "conv_cache", "tra_cache", "inter_cache"};
        const std::vector<std::string> expectedOutputs{"enh", "conv_cache_out", "tra_cache_out", "inter_cache_out"};
        if (inputNames_ != expectedInputs || outputNames_ != expectedOutputs) {
            throw std::runtime_error("Unexpected GTCRN streaming ONNX input/output order");
        }

        mixShape_ = shapeOfInput(0);
        enhShape_ = shapeOfOutput(0);
        if (elementCount(mixShape_) != 514 || mixShape_ != enhShape_) {
            throw std::runtime_error("GTCRN mix/enh tensors must share a 514-float frame layout");
        }
        mix_.resize(elementCount(mixShape_));
        enhanced_.resize(elementCount(enhShape_));
        for (std::size_t i = 1; i < inputNames_.size(); ++i) {
            auto shape = shapeOfInput(i);
            auto outputShape = shapeOfOutput(i);
            if (shape != outputShape) throw std::runtime_error("GTCRN cache input/output shapes differ");
            cacheShapes_.push_back(shape);
            const auto count = elementCount(shape);
            cacheBuffers_[0].emplace_back(count, 0.0f);
            cacheBuffers_[1].emplace_back(count, 0.0f);
        }
        rebuildTensors();
    }
    static Ort::SessionOptions makeOptions() {
        Ort::SessionOptions options;
        options.SetIntraOpNumThreads(1);
        options.SetInterOpNumThreads(1);
        options.SetGraphOptimizationLevel(GraphOptimizationLevel::ORT_ENABLE_ALL);
        return options;
    }
    static std::size_t elementCount(const std::vector<int64_t>& shape) {
        return static_cast<std::size_t>(std::accumulate(shape.begin(), shape.end(), int64_t{1}, std::multiplies<int64_t>()));
    }
    std::vector<int64_t> shapeOfInput(std::size_t index) {
        auto shape = session_.GetInputTypeInfo(index).GetTensorTypeAndShapeInfo().GetShape();
        for (auto& dim : shape) if (dim < 0) dim = 1;
        return shape;
    }
    std::vector<int64_t> shapeOfOutput(std::size_t index) {
        auto shape = session_.GetOutputTypeInfo(index).GetTensorTypeAndShapeInfo().GetShape();
        for (auto& dim : shape) if (dim < 0) dim = 1;
        return shape;
    }
    Ort::Value tensor(std::vector<float>& data, const std::vector<int64_t>& shape) {
        return Ort::Value::CreateTensor<float>(memory_, data.data(), data.size(), shape.data(), shape.size());
    }
    void rebuildTensors() {
        inputNamePointers_.clear(); outputNamePointers_.clear();
        for (const auto& name : inputNames_) inputNamePointers_.push_back(name.c_str());
        for (const auto& name : outputNames_) outputNamePointers_.push_back(name.c_str());
        for (int side = 0; side < 2; ++side) {
            inputTensors_[side].clear(); outputTensors_[side].clear();
            inputTensors_[side].push_back(tensor(mix_, mixShape_));
            outputTensors_[side].push_back(tensor(enhanced_, enhShape_));
            for (std::size_t cache = 0; cache < cacheShapes_.size(); ++cache) {
                inputTensors_[side].push_back(tensor(cacheBuffers_[side][cache], cacheShapes_[cache]));
                outputTensors_[side].push_back(tensor(cacheBuffers_[1 - side][cache], cacheShapes_[cache]));
            }
        }
    }

    Ort::Env env_;
    Ort::MemoryInfo memory_;
    Ort::Session session_;
    std::vector<std::string> inputNames_, outputNames_;
    std::vector<const char*> inputNamePointers_, outputNamePointers_;
    std::vector<int64_t> mixShape_, enhShape_;
    std::vector<std::vector<int64_t>> cacheShapes_;
    std::vector<float> mix_, enhanced_;
    std::vector<std::vector<float>> cacheBuffers_[2];
    std::vector<Ort::Value> inputTensors_[2], outputTensors_[2];
    int parity_ = 0;
};
