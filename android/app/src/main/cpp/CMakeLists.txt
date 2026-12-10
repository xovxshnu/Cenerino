cmake_minimum_required(VERSION 3.22.1)
project(cenerino_audio LANGUAGES C CXX)

find_package(oboe REQUIRED CONFIG)

if(NOT DEFINED ORT_AAR_DIR)
    message(FATAL_ERROR "ORT_AAR_DIR must point to the extracted onnxruntime-android AAR")
endif()
set(ORT_INCLUDE_DIR "${ORT_AAR_DIR}/headers")
set(ORT_LIBRARY "${ORT_AAR_DIR}/jni/${ANDROID_ABI}/libonnxruntime.so")
if(NOT EXISTS "${ORT_INCLUDE_DIR}/onnxruntime_cxx_api.h" OR NOT EXISTS "${ORT_LIBRARY}")
    message(FATAL_ERROR "ONNX Runtime headers or library missing for ${ANDROID_ABI}; build extractOnnxRuntimeAar first")
endif()
add_library(onnxruntime SHARED IMPORTED GLOBAL)
set_target_properties(onnxruntime PROPERTIES IMPORTED_LOCATION "${ORT_LIBRARY}")

add_library(cenerino_audio SHARED
        jni_bridge.cpp
        latency_probe.cpp
        native_golden.cpp
        golden_checks.cpp)
target_compile_features(cenerino_audio PRIVATE cxx_std_17)
target_include_directories(cenerino_audio PRIVATE ${CMAKE_CURRENT_SOURCE_DIR} ${ORT_INCLUDE_DIR})
target_link_libraries(cenerino_audio PRIVATE oboe::oboe onnxruntime ${CMAKE_DL_LIBS} log android)
