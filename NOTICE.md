# Third-party notices

The optional on-device AI feature downloads a model file at the user's request
(it is not bundled in the app). Model: Qwen2.5-1.5B-Instruct (GGUF, Q4_K_M),
by the Qwen team, Alibaba Cloud, licensed under the Apache License 2.0
(https://www.apache.org/licenses/LICENSE-2.0). Source:
https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF

Inference runtime: llama.rn (MIT) wrapping llama.cpp (MIT).

The optional voice-transcription feature downloads the multilingual Whisper
tiny model in whisper.cpp GGML format from https://huggingface.co/ggerganov/whisper.cpp
(model repository declares the MIT license). It uses whisper.rn and
whisper.cpp (MIT): https://github.com/mybigday/whisper.rn and
https://github.com/ggml-org/whisper.cpp. The model is downloaded separately;
voice recordings are processed on the device.

Photo text recognition uses the Android ML Kit text-recognition library via
react-native-ml-kit: https://developers.google.com/ml-kit/vision/text-recognition.

The in-app screens deliberately show a generic "on-device AI model" label.
