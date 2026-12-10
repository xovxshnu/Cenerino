# GTCRN streaming reference model

`gtcrn_simple.onnx` is the streaming GTCRN model distributed by the sherpa-onnx speech-enhancement release. The sherpa-onnx documentation identifies the upstream GTCRN project as the model source. The upstream GTCRN MIT license is stored beside the model. `SHA256SUMS` pins the exact file used to produce the checked-in golden vectors.

The model is used only by offline regression tooling and is not copied into the website or Android APK by the asset builders.
