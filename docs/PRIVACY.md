# Privacy and data flow

Use Whisper Pro only when you have the legal right and participants' consent to capture or process audio.

## Local processing

Microphone or Windows system audio is captured locally. faster-whisper performs speech recognition locally; voice activity detection and most transcript processing also run on the computer. Logs, transcripts, and speaker profiles may be stored locally.

Git ignores `.env`, `transcriptions.txt`, rotated transcripts, logs, and `speaker_profiles.json`. Ignoring a file does not encrypt or delete it.

Optional speaker matching stores voice vectors only in backend memory. Stopping capture preserves that memory; resetting speakers or closing the backend clears it. Speaker profile JSON stores names, not voice vectors. Transcript history, including `transcriptions.state.jsonl`, can retain speaker IDs, names, timings, and attributed text. Resetting speakers does not delete historical transcripts; the history clear action clears the in-app history.

Clearing history writes a reset marker; older log bytes can remain on disk until rotation or file deletion.

Manual speaker corrections and their single previous assignment can also be retained in transcript history. They change displayed attribution without training or changing a voice embedding. The speaker diagnostic download contains only fixed readiness/reason codes and aggregate counts/timings; it excludes audio, transcript text, speaker names/IDs, credentials and local paths.

## Optional cloud processing

When enabled, transcript text may be sent to Anthropic or OpenAI for replies, pronunciation, or translation; to DeepL for translation; or to an explicitly selected compatible provider. No cloud provider is contacted for local transcription itself. Provider retention, regional processing, and account terms are controlled by current provider policies and user configuration.

Hugging Face credentials are used to obtain optional diarization model artifacts. Diarization inference is intended to run locally after model loading, subject to installed third-party behavior.

## Credentials and retention

- Store secrets only in ignored local configuration.
- Never send `.env`, logs, transcripts, or speaker profiles with bug reports.
- If a credential is committed, revoke it immediately; later deletion does not remove Git history.
- Run `npm run scan` and `npm run audit:history` before publishing a fork.

`transcriptions.txt`, `speaker_profiles.json`, and Electron/browser local storage can contain sensitive conversation data, profiles, preferences, favorites, and glossary terms. Back up or delete them according to your own policy, with Whisper Pro closed.

The backend defaults to `127.0.0.1`. Do not bind it to a LAN/public interface without a separately reviewed authentication, authorization, transport-security, and cross-origin design.

Transcription, translation, attribution, and AI replies can be inaccurate. Do not use them as the sole basis for medical, legal, financial, safety-critical, employment, or identity decisions.
