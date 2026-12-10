#pragma once

#include <cstddef>
#include <cstdint>
#include <vector>

struct GoldenReport {
    bool loaded = false;
    int frames = 0;
    double stftRel = 0;
    double modelMax = 0;
    double e2eMax = 0;
    double resetMax = 0;
    double msMean = 0;
    double msP95 = 0;
};

GoldenReport runGolden(const void* model, std::size_t modelBytes,
                       const std::vector<float>& input,
                       const std::vector<float>& specInput,
                       const std::vector<float>& specOutput,
                       const std::vector<float>& output,
                       bool checkStft = true, bool checkModel = true,
                       bool checkEndToEnd = true, bool checkReset = true);
