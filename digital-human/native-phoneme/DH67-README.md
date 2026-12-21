# DH-67 — CTC prefix beam search and phone bigram prior

DH-67 adds a CPU CTC prefix beam search decoder. It keeps separate blank-ending and nonblank-ending path scores, correctly handles repeated phones separated by blank, and returns ranked phone-sequence candidates.

An optional AIVAULT-owned phone bigram prior can be trained from the DH-65 checkpoint's training-only sample/speaker manifest. It uses add-alpha smoothing and never consumes validation or test samples. The decoder accepts DH-66 frame posterior output directly.

This is not lyric transcription. Phone bigram probabilities do not understand words or meaning. G2P/lexicon mapping and singing-specific language constraints remain separate work. All candidates require human review. Tests use synthetic samples only; no real singing accuracy is established.
