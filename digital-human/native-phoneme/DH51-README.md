# DH-51 — Local Native Training Workbench

## Page
`digital-human/native-phoneme/dh51-training-workbench.html`

## Use
1. Load a DH-39 corpus manifest JSON.
2. Select local audio files whose basenames exactly match sample IDs (for example `sample-001.wav`).
3. Set the small GRU training parameters.
4. Start training. The browser verifies original-file SHA-256, decodes audio locally, runs DH-42/DH-49 feature extraction, and trains DH-47.
5. Inspect speaker-disjoint validation/test metrics and warnings.
6. Optionally export the in-memory model using the DH-48 SHA-256 checkpoint envelope.

## Privacy and persistence
- No audio upload, network request, database write, or automatic browser storage.
- The model remains in memory until the page is closed or refreshed.
- Checkpoint download happens only after the user presses the export button.
- The checkpoint checksum is not a digital signature and does not certify model quality.

## Filename mapping
Audio file basename must match a manifest `sampleId`. Duplicate IDs are rejected; unmatched filenames are reported; missing files are allowed only while at least three matched, approved, rights-cleared training samples from three distinct pseudonymous speakers remain. For singing claims, use an adequately sized singing/mixed corpus; speech-only fixtures do not validate singing.

## Validation
`node --test digital-human/native-phoneme/dh51-training-workbench.test.mjs` plus `dh51-training-workbench-browser-smoke.spec.mjs` in the mainline Playwright workflow.

## Limits
This workbench is an early research workflow. It does not establish production-grade Mandarin ASR, singing recognition, lyric alignment, source separation, or real-time lip synchronization. Real corpus quality, singing conditions, iPhone Safari, memory and performance remain REQUIRES TEST.


此工作台的 Node 測試與瀏覽器 smoke test 已整合至主線既有 `dh-native-mandarin-tests.yml`；不新增第二條部署流程。瀏覽器 smoke test 使用合成 WAV 與合成匿名說話者資料，只驗證本機解碼、訓練與檢查點匯出，不代表真實歌唱準確率。


## DH-52 / DH-63 inference handoff

After explicitly downloading a DH-48 checkpoint, load that JSON and a local audio file in the DH-59 Dark Star browser lab. DH-52 runs the trained GRU locally; DH-63 groups frame predictions into candidate segments. Those candidates remain separate from `phoneSegments` and require human review before they can enter the DH-55 to DH-59 lip-sync pipeline.
