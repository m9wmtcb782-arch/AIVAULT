# DH-49 — AIVAULT Native CPU Singing Analysis

## Purpose
DH-49 adds singing-oriented analysis descriptors on top of the AIVAULT-owned DH-42 CPU STFT/Mel/autocorrelation core. It is a signal-analysis stage, not a trained model.

## Inputs
- Mono Float32Array or Float64Array PCM.
- Sample rate.
- Caller-computed SHA-256 of the exact source audio asset. The engine does not claim to calculate a hash over caller-owned source bytes.

## Outputs
- Frame-level pitch track with confidence and conservative octave-jump correction.
- Local vibrato-rate/depth heuristics.
- Sustained note-event candidates with MIDI-like pitch and frequency.
- Spectral-flux onset cues.
- Low-energy/unvoiced pause candidates.
- An accompaniment-interference risk score based on observable heuristics, explicitly not a classifier.
- Original audio hash and DH-42 configuration provenance.

## API
`analyzeDH49Singing(pcm, { sampleRate, sourceAudioSha256, ...options })`

Defaults: 40 ms frame, 10 ms hop, 40 Mel bins, F0 range 65–1100 Hz, 600 ms vibrato window.

## Limits
- No vocal/accompaniment source separation.
- F0 may follow instruments or contain octave errors.
- Vibrato and note events are heuristic descriptors.
- Onsets and pauses are not lyric, breath, or syllable recognition.
- No ASR, G2P, forced alignment, or singing-style classification.
- Synthetic tests do not establish real-singer accuracy.
- Real, rights-cleared recordings and iPhone/browser performance remain REQUIRES TEST.

## Test
`node --test digital-human/native-phoneme/dh49-native-singing-analysis.test.mjs`
