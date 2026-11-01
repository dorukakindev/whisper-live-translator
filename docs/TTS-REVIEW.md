# Speech playback reliability (PR #82)

Speech playback is a pronunciation reference before the user reads an answer aloud. Incorrect locale selection or an error from an older reading must not mislead that workflow.

## Research and local application

- [Open WebUI overlapping-playback discussion](https://github.com/open-webui/open-webui/discussions/18730): reviewed the last-request/cancellation problem. Our previous reading is now cancelled before rejecting a newly requested language with no installed voice.
- [WebKit SpeechSynthesis state guards](https://github.com/WebKit/WebKit/blob/dddaa9bb93f1061268dc42f5f5bdd01dcc34e065/Source/WebCore/Modules/speech/SpeechSynthesis.cpp): its implementation distinguishes current from stale utterances and handles synchronous/late cancellation events. Applied the ownership principle in application JavaScript, with a generation and current-utterance reference. Electron uses Chromium; this is not a WebKit engine patch or a copied implementation.
- [Web Speech API](https://webaudio.github.io/web-speech-api/): reviewed language tags, cancellation and error events. Matching normalizes case and underscores, preferring exact locale before same-language fallback. Intentional cancelled/interrupted events stay silent; genuine current-engine failures show a localized message.

No upstream source files, external TTS service, model, dependency or API key was added. Existing voice refresh, empty-list behavior, supported languages, playback-rate bounds and one-warning-per-missing-language policy remain.

## Behavior and checks

`stopSpeech()` invalidates ownership before calling native cancel, protecting against synchronous callbacks. New requests, reading-mode open/close and the Stop button use this helper. Old completion/error callbacks cannot clear the current utterance or report a false error. Synchronous speak exceptions follow the same visible failure path.

Fourteen focused source-function tests and all28plain Node suites passed. Actual Windows Electron reading-mode DOM checks passed20assertions, including three new ownership/cancellation checks with a synthetic engine. The capture-lifecycle40scenarios and Cockpit suite also passed. Three inline blocks, i18n coverage (656candidates/zero leaks), source/package scans, rebuilt portable and HTTP checks passed; three changed runtime files matched source byte for byte. Independent correctness and standards reviews found no remaining P1/P2 issue.

Actual audible Windows voice output, installed voice quality, real Discord, normal BAT launch and clean-machine installation were not tested. Synthetic playback checks verify application state and event handling, not acoustic correctness. Backend/ASR/translation behavior was unchanged.
