#include "../android/app/src/main/cpp/golden_checks.h"

#include <fstream>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
std::vector<float> readFloats(const std::string& path) {
    std::ifstream input(path, std::ios::binary | std::ios::ate);
    if (!input) throw std::runtime_error("Cannot open golden vector: " + path);
    const auto bytes = input.tellg();
    if (bytes < 0 || bytes % static_cast<std::streamoff>(sizeof(float)) != 0)
        throw std::runtime_error("Invalid float32 golden vector: " + path);
    std::vector<float> values(static_cast<std::size_t>(bytes) / sizeof(float));
    input.seekg(0);
    input.read(reinterpret_cast<char*>(values.data()), bytes);
    if (!input) throw std::runtime_error("Short read from golden vector: " + path);
    return values;
}

std::vector<uint8_t> readBytes(const std::string& path) {
    std::ifstream input(path, std::ios::binary | std::ios::ate);
    if (!input) throw std::runtime_error("Cannot open ONNX model: " + path);
    const auto bytes = input.tellg();
    if (bytes <= 0) throw std::runtime_error("ONNX model is empty: " + path);
    std::vector<uint8_t> data(static_cast<std::size_t>(bytes));
    input.seekg(0);
    input.read(reinterpret_cast<char*>(data.data()), bytes);
    if (!input) throw std::runtime_error("Short read from ONNX model: " + path);
    return data;
}
}

int main(int argc, char** argv) {
    if (argc != 4) return 2;
    try {
        const std::string mode = argv[1], dir = argv[2];
        const auto model = readBytes(argv[3]);
        const auto input = readFloats(dir + "/golden_in.f32");
        const auto specIn = readFloats(dir + "/golden_spec_in.f32");
        const auto specOut = readFloats(dir + "/golden_spec_out.f32");
        const auto output = readFloats(dir + "/golden_out.f32");
        const GoldenReport report = runGolden(model.data(), model.size(), input, specIn, specOut, output,
                mode == "stft", mode == "model", mode == "e2e", mode == "reset");
        if (mode == "stft") std::cout << "STFT golden relative error: " << report.stftRel << '\n';
        else if (mode == "model") std::cout << "Model-only golden max error: " << report.modelMax << '\n';
        else if (mode == "e2e") std::cout << "End-to-end golden max error after 2 frames: " << report.e2eMax << '\n';
        else if (mode == "reset") std::cout << "State reset replay max error: " << report.resetMax << '\n';
        else return 2;
    } catch (const std::exception& e) {
        std::cerr << "golden error: " << e.what() << '\n';
        return 1;
    }
}
