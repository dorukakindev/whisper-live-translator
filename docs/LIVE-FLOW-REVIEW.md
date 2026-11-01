# Live-flow reliability and pressure handling

This work reviews both Discord system-audio mode and the general transcript/lifecycle UI. It uses local Windows validation and independent code review; automatic GitHub Actions remains disabled.

## Problems addressed

- Delayed speaker inference must retain the session, clear generation and speaker-profile generation of its originating transcript. Checking only the final UI callback cannot undo an earlier mutation of the voice tracker.
- Transcript timing must follow captured audio, including retained quiet-split tails, rather than move forward with queue and ASR delays. Existing historical timestamps cannot be reconstructed from previously discarded capture positions.
- A reconnect status response must not overwrite a newer start/stop/pause event while transcript history is loading.
- Correcting text must preserve a valid single-speaker/manual assignment. Previously aligned mixed-speaker turns remain invalid after a text edit.

## Adapted upstream ideas

The implementation uses our existing threaded NumPy queue and local speaker tracker. No upstream runtime package or source file is imported into the application.

| Reference | Idea and application |
| --- | --- |
| [WhisperLiveKit audio processor](https://github.com/QuentinFuxa/WhisperLiveKit/blob/13ee8515f136e0fd0bf31fb8ab0b63ab10670fa2/whisperlivekit/audio_processor.py), [throughput explanation](https://github.com/QuentinFuxa/WhisperLiveKit/blob/13ee8515f136e0fd0bf31fb8ab0b63ab10670fa2/docs/troubleshooting.md#cpu-throughput) | Bound buffered audio by samples and reduce repeated encoder passes by grouping small chunks. Our Discord policy uses a sound-duration budget and may combine compatible, already queued clips under pressure, without waiting for future audio. |
| [Whisper-Streaming time-bearing transcript buffer](https://github.com/ufal/whisper_streaming/blob/6da90b44b7e50d79695e68166d2a2c7609c75abb/whisper_online.py) | Keep audio/transcript positions separate from computation time. Our capture metadata carries source positions through the existing queue. |
| [Diart online speaker clustering](https://github.com/juanmc2005/diart/blob/392d53a1b0cd67701ecc20b683bb10614df2f7fc/src/diart/blocks/clustering.py) | Constrain identity assignments and centroid updates using reliable speech. Existing uncertainty, clean-duration and one-to-one guards remain; matching thresholds are not loosened against a small test set. |

## Local ASR experiment

One public CC BY 4.0 LibriSpeech sample from the checked-in [manifest](speaker-benchmark-manifest.json), `6930-75918-0000`, contains 56,080 samples at 16 kHz (3.505 seconds). Its checksum was verified. Four adjacent 14,020-sample clips concatenate exactly to the original audio.

On RTX 4070 SUPER, cached Faster-Whisper small/float16, five warm rounds alternating the two conditions measured:

| Processing | Median ASR time | p95 | Median RTF |
| --- | ---: | ---: | ---: |
| Four calls | 258.82 ms | 286.08 ms | 0.07384 |
| One combined call | 92.74 ms | 107.78 ms | 0.02646 |

This small experiment shows encoder/call overhead: approximately 166 ms less median work, or 64%. It does not establish end-to-end Discord speed or recognition accuracy. The separate clips returned ten word timestamps and the combined clip eight; neither result was scored against an authoritative transcript. Speaker inference, capture, scheduling, translation and game load were excluded. Both conditions were faster than real time on this GPU.

The ignored reproduction script/result are `artifacts/live-flow-hardening/coalescing_probe.py` and `result.json`. No private audio, account credentials, provider calls, downloads or model-cache writes were used.

The permanent helper also supports this comparison with an existing local model and authorized audio:

```powershell
.venv/Scripts/python.exe -m scripts.benchmark_live_asr --model-dir MODEL --audio SAMPLE.flac --device cuda --parts 1
.venv/Scripts/python.exe -m scripts.benchmark_live_asr --model-dir MODEL --audio SAMPLE.flac --device cuda --parts 4
```

Three-repeat verification of those commands on the same sample measured approximately 100 ms versus 273 ms median, respectively. Both consumed all 56,080 input samples; text accuracy was not scored.

## Operational limits

The system still receives mixed Windows audio. It cannot recover Discord account identities or guarantee separation of simultaneous voices. Short or uncertain speech can remain unknown. Explicit queue drops under overload must remain visible in counters. Source buffering limits do not include an already running model call and cannot guarantee a fixed end-to-end delay on arbitrary hardware.

## Follow-up: discontinuities and overflow recovery (2026-11-01, PR #79)

Additional primary-source research examined state boundaries and recovery rather than replacing the speech engine:

| Repository and pinned reference | Decision |
| --- | --- |
| [Silero VAD state reset](https://github.com/snakers4/silero-vad/blob/066409f3d9db45a30d21dfcbf9147826ffdd7052/src/silero_vad/utils_vad.py) | Its iterator/model clear context at an explicit reset boundary. Applied the state-isolation principle to our existing resampler; no Silero integration or VAD replacement. |
| [Python-SoXR ResampleStream.clear](https://github.com/dofuuz/python-soxr/blob/351f265bc251c0ab934e2c49169dc6a814560c1c/src/soxr/__init__.py) | Streaming resamplers retain pending data and expose reset for a fresh signal. Reset our existing FIR history and input carry when pause/clear/overflow breaks continuity; no new resampling package. |
| [WhisperLive buffering and error policy](https://github.com/collabora/WhisperLive/blob/8fb9780ae0252b805cc77581e4ca37827cfd1a14/whisper_live/backend/base.py) | Reviewed bounded work queues and error backoff. Our existing queue remains; input overflow now follows the already established retry delay and failure limit instead of bypassing both. |

Real capture-method replay with the production 48 kHz → 16 kHz resampler showed old filter history crossing pause, clear and overflow boundaries. After the fix, first post-boundary output matches a fresh resampler. Already accumulated pre-read-error audio and protected PTT are delivered separately from subsequent audio, with a timeline fence against coalescing. Recovery delivery is restricted to read failures; a notification failure after successful enqueue cannot deliver the same audio twice. Old-session errors cannot mutate a new session's preview sequence.

Validation: 54 relevant backend tests and 36 subtests, 40 Windows Electron lifecycle scenarios, source/portable HTTP checks, lint and packaging safety checks passed. The new synthetic regression file has five tests and five subtests. This is signal/state verification, not recognition accuracy, real hardware overflow, or Discord end-to-end latency measurement. Uncommitted filter carry is discarded at a discontinuity; missing driver samples cannot be reconstructed. No upstream source files or runtime dependencies were imported.

## Follow-up: translation work eligibility (PR #80)

Research revisited [WhisperLive's translation worker](https://github.com/collabora/WhisperLive/blob/8fb9780ae0252b805cc77581e4ca37827cfd1a14/whisper_live/backend/translation_backend.py), which filters work before inference, and its [bounded-queue change](https://github.com/collabora/WhisperLive/pull/439). [WhisperLiveKit's translation lifecycle](https://github.com/QuentinFuxa/WhisperLiveKit/blob/13ee8515f136e0fd0bf31fb8ab0b63ab10670fa2/docs/translation-alignatt.md) distinguishes draft/final delivery and visible failures. These informed an audit of our existing final-transcript translation path; no companion translation server or model was added.

The local status guard previously rejected a transition without telling the worker, which still called the provider. A worker now needs an accepted lifecycle-locked claim before inference. Terminal records and duplicate active work are skipped without a provider call; backlog handling cannot regress an already completed record. Existing correction-through-stop and in-flight watchdog delivery behavior remain intact.

Nine focused synthetic tests verify these rules, including two simultaneous jobs making one provider call. The relevant isolated group passed 67 tests and 14 subtests; Windows Electron lifecycle, source/portable HTTP, lint, build safety and independent reviews also passed. No live-provider or real Discord latency claim is made. This change filters ineligible work; it does not impose a hard size bound on ThreadPoolExecutor's pending queue. Existing sequence-based backlog handling remains, and strict pending-memory bounding would be separate work.

## Follow-up: hard pending capacity (PR #81)

The previously identified pending-memory gap is now addressed. Research used [WhisperLive's bounded queue](https://github.com/collabora/WhisperLive/pull/439), [CPython's executor work items](https://github.com/python/cpython/blob/3.11/Lib/concurrent/futures/thread.py) and [Python 3.11 cancellation semantics](https://docs.python.org/3.11/library/concurrent.futures.html). Cancelling a Future alone does not establish removal of a pending work item's arguments. A local Condition/deque scheduler replaces the translation executor without modifying private stdlib queues or importing upstream code.

Capacity is two active jobs plus eight pending jobs. Producers do not wait on a provider. At capacity the oldest pending live translation is removed and visibly marked skipped. User corrections are protected and selected first; when all eight pending slots are protected, a new correction is rejected before text/revision mutation and can safely retry. Stop/watchdog discard pending live jobs, clear discards all pending jobs. Existing ownership and in-flight delivery guards remain. `/api/stats.pipeline.translation_queue` reports active/pending/capacity/workers.

With both workers blocked, 10,000 submissions never exceeded eight pending jobs. Weak-reference tests verify evicted payloads are released. Seven scheduler tests and six admission tests cover priority, capacity, record preservation, cancellation, stop/clear and Future exception recovery. The relevant final group passed 133 tests/544 subtests; a180second synthetic soak passed, and final30second replay ended with zero errors and zero pending translations. RSS was unavailable; reference retention was tested, not process-RSS performance. Windows Electron40scenarios, source/portable HTTP, lint and packaging checks passed.

No external dependency was added. Running provider calls cannot be forcibly cancelled; capacity is a job-count bound, not a fixed latency guarantee. Real Discord, live paid providers, sustained GPU/game load and gated speaker inference were not tested.
