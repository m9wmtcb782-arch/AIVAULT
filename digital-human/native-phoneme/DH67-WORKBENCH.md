# DH-67 Browser Workbench

Open dh67-long-audio-workbench.html from a static server. Load a DH-48 SHA-256 checkpoint exported from the DH-51 workbench, select a local audio file, enter a rights/consent evidence reference, confirm the two declarations, then run inference.

All processing is browser-local. The page does not upload audio, checkpoints or results. Candidate export occurs only after the user explicitly clicks the export control.

The workbench verifies DH-48 checkpoint integrity before importing the in-memory model. This confirms checksum and structural integrity, not model accuracy or the independent truth of the training data.

The workbench requires rights/consent declarations for inference/evaluation. These are user declarations, not independent legal verification. All results remain candidate-only and require human review.
