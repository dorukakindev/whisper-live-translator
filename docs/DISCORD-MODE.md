# Discord conversation mode

Discord mode uses the selected Windows system-audio source. It requires no Discord integration or account credentials. It keeps the existing local Faster-Whisper engine and asynchronous speaker identification.

## Behavior

Enable **Discord modu** in the main window, select the system-audio device and the other party's language, then start capture. The server owns the setting so connected windows can stay synchronized.

For system audio, the initial profile uses a 0.45-second silence boundary and a four-second maximum speech buffer. The existing quiet-boundary split retains its tail without duplicating audio. Quiet-boundary selection may release a shorter segment. Disabling the mode restores the normal configured profile; microphone/PTT settings are independent. When game mode is also enabled, Discord's system-audio profile takes precedence.

The mode does not silently change your model or CPU/GPU selection. When overloaded, inspect the active device and consider GPU execution or a smaller model. More frequent tiny chunks can increase total encoder work, so preview frequency is reduced under pressure instead of increasing inference calls indefinitely.

Speaker names remain asynchronous: text can appear before its speaker label. The existing session identity tracker remains the authority. Speaker inference follows each processed clip, including compatible queued audio grouped under pressure; historical voices are not carried into a new clip's label. Very short or ambiguous speech can remain unknown. A job invalidated by stop, clear or speaker reset cannot enroll old audio into the current voice tracker.

Discord mode targets an eight-second queued-audio budget, excluding the actively processed clip. Protected PTT recordings and a single long incoming clip can exceed it; the queue still holds at most five clips. Under pressure, already queued, contiguous clips may be grouped up to four seconds without waiting for new sound. Session, clear, pause/discontinuity and PTT boundaries prevent grouping. See the [live-flow review](LIVE-FLOW-REVIEW.md) for measured tradeoffs and upstream references.

## Pressure diagnostics

- **Queued audio seconds** measures buffered sound duration, rather than only the number of items.
- **ASR real-time factor (RTF)** is processing wall time divided by audio duration. Below 1 means that measured inference is faster than real time; it does not include the capture-window wait and does not guarantee end-to-end latency.
- **Queue wait / ASR time / processing time** distinguish waiting from model work. ASR wall time includes waiting for the shared model lock.
- **Dropped audio count/seconds** exposes the existing bounded queue's oldest-item discard under overload. Hardware that cannot sustain the stream can still lose audio; the mode cannot guarantee lossless live transcription at arbitrary load.
- **Audio budget / merge operations** show the current target and producer-side grouping count. A grouped clip can still be dropped later; this is not a guaranteed count of completed ASR calls saved.

New transcript start/end times follow captured audio positions, rather than ASR completion. Queue/model delays therefore do not shift future subtitle/export positions. Existing historical timestamps are preserved because their original capture positions were not stored.

## Hardware experiment, 2026-11-01

An offline local CUDA probe used two public LibriSpeech samples from the pinned [speaker manifest](speaker-benchmark-manifest.json), with checksums verified. Five warm repetitions consumed Faster-Whisper generators using beam=1, best_of=1, temperature=0, fixed English, VAD and word timestamps.

| Model | Audio duration | Median ASR time | p95 | Median RTF |
| --- | ---: | ---: | ---: | ---: |
| small | 3.505 s | 92.8 ms | 102.6 ms | 0.0265 |
| large-v3-turbo | 3.505 s | 138.1 ms | 146.3 ms | 0.0394 |
| small | 14.225 s | 250.4 ms | 270.1 ms | 0.0176 |
| large-v3-turbo | 14.225 s | 240.1 ms | 263.5 ms | 0.0169 |

Environment: RTX 4070 SUPER, 12 GB; Python 3.11.9, faster-whisper 1.2.1, CTranslate2 4.7.1, torch 2.10.0+cu130. Models were read locally without downloads or credentials. The ignored probe and metrics are under `artifacts/discord-live-mode/`.

For a fresh local measurement with an existing CTranslate2 Whisper model and an authorized audio file:

```powershell
.venv/Scripts/python.exe -m scripts.benchmark_live_asr --model-dir PATH_TO_MODEL --audio SAMPLE.flac --device cuda
```

This helper warms the model, consumes the inference generator and reports durations/RTF without printing transcript text. It uses local files only. A separate three-repeat verification on the short public sample measured approximately 103 ms median, RTF 0.029; timing variation is expected.

These are two audiobook clips, not real Discord or WASAPI measurements. They exclude capture buffering, concurrent game load, translation, full speaker inference and model loading. Cross-model text agreement is not a word-error-rate measurement. Disabling timestamps did not produce a consistent speedup across these short trials, so speaker alignment timestamps remain enabled.

The result supports testing shorter capture windows on this GPU. It does not establish a universal four-second end-to-end guarantee or justify automatically replacing the user's model.

## Research references

- [WhisperLiveKit](https://github.com/QuentinFuxa/WhisperLiveKit) and its [throughput notes](https://github.com/QuentinFuxa/WhisperLiveKit/blob/main/docs/troubleshooting.md#cpu-throughput) describe streaming policies and the encoder-work/update-frequency tradeoff.
- [SimulStreaming](https://github.com/ufal/SimulStreaming) provides incremental output policies for offline speech models.
- [Diart](https://github.com/juanmc2005/diart) provides online speaker clustering. Its latency figures do not establish performance in this application.

No third-party streaming runtime was added. Full gated speaker-pipeline quality, overlapping real speakers, sustained game/GPU load, and an actual Discord call still require separate validation.
