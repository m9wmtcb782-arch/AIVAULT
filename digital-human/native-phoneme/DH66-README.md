# DH-66 — CTC singing-phone inference

DH-66 connects the DH-65 AIVAULT-owned CTC checkpoint to DH-42 log-Mel frames. It reconstructs the configured temporal context window, verifies checkpoint SHA-256, validates model tensor dimensions and feature contract, runs CPU frame inference, and greedily collapses CTC blank/repeated phone predictions. It returns frame posteriors and estimated phone spans on the DH-42 audio time axis.

This is phone recognition only, not lyric-text transcription. It requires a real DH-65 checkpoint trained on approved data. Synthetic checkpoints are useful for interface tests only and do not establish singing accuracy. The output remains a human-review candidate. Real singing evaluation, iPhone Safari performance, and integration with DH-62 remain unverified.
