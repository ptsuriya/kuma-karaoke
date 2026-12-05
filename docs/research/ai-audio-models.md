# AI Audio Models Research (Track R08)

Date: 2026-12-05 (upstream files inspected via GitHub raw URLs on `main`/`master`).
Scope: `basic-pitch`, `vocal-remover`, `demucs`, `crepe`. (aubio covered in R07, intentionally excluded.)

## Summary Table

| Project | Classification | License (verified) | Best KUMA fit | Runtime feasibility (Tauri/Rust macOS ARM64 + Win x64) | Timing mode |
|---|---|---|---|---|---|
| spotify/basic-pitch | Algorithm reference / optional model asset | Apache-2.0 | Reference-melody extraction aid for auto scoring (offline/batch) | ONNX model usable via `ort`/ONNX Runtime; Core ML on macOS; Python/TF not bundle-friendly | Offline/batch preferred; near-real-time only for short clips |
| tsurumeso/vocal-remover | Architecture reference / not MVP | MIT | Possible future "make karaoke backing from track" (not MVP) | PyTorch model; ONNX export possible but not official; runtime integration heavy | Offline/batch only in practice |
| facebookresearch/demucs | Architecture reference / not MVP | MIT | Possible future source separation/backing extraction (not MVP) | PyTorch; ONNX export community-only; large model/runtime cost | Offline/batch (real-time impractical on target CPU budget) |
| marl/crepe | Algorithm reference / optional model asset | MIT | Monophonic pitch contour for scoring/reference extraction (offline/batch) | TF/Keras model; ONNX/Core ML conversion feasible; tiny models cheaper | Offline/batch preferred; small-model streaming possible with latency |

## Common KUMA Notes

- Architecture amendment section 8 requires "recording of the final mixed performance or double-system audio" and defines contest judging/sync/audio/timing rules; it does not require AI source separation in MVP. Pitch/note detection models can assist *reference melody extraction/pre-analysis* for automatic scoring, but not on the real-time audio callback.
- Guardrails: no GPL/AGPL deps copied/linked; no model weights committed; no realtime-thread alloc/IO/log; no local media upload without explicit authorization.
- For Tauri/Rust desktop: preferred inference path is ONNX Runtime (`ort` crate) or platform-native Core ML (macOS ARM64) with pre-exported models; PyTorch/TensorFlow Python runtimes are poor bundle candidates for end-user desktop distribution.

---

## 1) spotify/basic-pitch

### Upstream
- URL: https://github.com/spotify/basic-pitch
- Commit/tag inspected: `main` branch README/LICENSE fetched 2026-12-05 (no local clone). README describes model/runtime options and ICASSP 2022 paper/version note.
- Date: 2026-12-05

### Relevant features and implementation files
- Automatic Music Transcription (AMT): audio -> note events/MIDI, polyphonic, pitch bends, instrument-agnostic (best one instrument at a time). (`README.md`: "generate a MIDI file, complete with pitch bends")
- Outputs: MIDI, sonified WAV, raw model outputs NPZ, note events CSV; Python API `predict()`/`predict_and_save()`.
- Runtime selection in codebase (per README): TensorFlow, Core ML, TensorFlowLite, ONNX; default varies by platform.
- Relevant areas (by project structure described): `basic_pitch/inference.py`, model assets/serialization paths (`ICASSP_2022_MODEL_PATH`), CLI entry.

### Reusable libraries, modules, and algorithms
- Reusable as algorithm/model reference: lightweight polyphonic note transcription + multipitch estimation.
- Possible reusable artifact: published ONNX/CoreML/TFLite model files (license-compatible, Apache-2.0) for offline preprocessing.
- Not directly reusable as Rust crate; Python package is reference/integration via subprocess or converted model.

### License (verified)
- License: Apache License 2.0.
- Citation: https://github.com/spotify/basic-pitch/blob/main/LICENSE (fetched 2026-12-05; header "Apache License Version 2.0, January 2004"; copyright notice "Copyright 2022 Spotify AB").
- Note: model/code under Apache-2.0; verify any third-party model weights/dep notices before bundling.

### Maintenance status
- Active enough to have PyPI/npm sibling (`basic-pitch-ts`) and README updates (Python 3.7-3.11 noted; platform caveats). Not a high-churn realtime engine; treat as stable research/model project.

### macOS ARM64 and Windows x64 compatibility
- README: supports macOS/Windows/Linux; Mac M1 hardware supported only for Python 3.10 per README note (may be outdated but signals care needed). ONNX/CoreML paths improve portability.
- For KUMA desktop targets: model inference via ONNX Runtime/Core ML is compatible with macOS ARM64 and Windows x64; Python package install not required in product.

### Runtime dependencies
- Python package deps (upstream): librosa-compatible audio decode, numpy/scipy stack; optional TensorFlow; platform-default CoreML/TFLite/ONNX runtimes.
- For Rust/Tauri bundling: need pre-exported ONNX model + `ort` (ONNX Runtime) or Core ML model + Core ML bindings; audio decode via existing symphonia pipeline.

### Latency and performance considerations
- "Lightweight" compared to larger AMT systems, but still neural inference; not designed for audio-callback real-time use.
- Expected use: run on loaded audio file/decoded buffer off real-time thread, produce notes/MIDI once per song. Memory/CPU spikes acceptable in background job.

### Integration complexity
- Low-medium for offline batch: export/use ONNX model, run in worker thread/process, cache MIDI/note events.
- Medium-high for in-app Rust: model packaging, ONNX Runtime dylib distribution, input feature parity (resample to 22050 Hz per README), postprocessing to KUMA scoring reference format.
- High/risky for live streaming scoring.

### Known limitations
- Best on one instrument at a time; polyphonic but not magic for dense mixes.
- Output is transcription estimate (octave/note errors possible), so only advisory/reference for scoring, not ground truth.
- Python runtime path has platform/Python constraints (M1 note in README).

### Recommended integration strategy
- **Classification: Algorithm reference / optional model asset (offline).**
- Do not bundle Python/TensorFlow. If adopted, precompute reference melody/MIDI from source audio in a background analysis job (desktop-side), store derived metadata only (notes/contour), not uploaded media.
- Prefer ONNX Runtime (`ort`) in Rust worker; on macOS ARM64 may evaluate Core ML for lower footprint. Keep behind a feature flag and out of MVP critical path.

### Classification
- **Algorithm reference / optional model asset (offline).** Not a direct dependency.

### KUMA fit (required)
- **Suitability:** offline/batch analysis. **Not real-time/streaming** on audio callback.
- **Use case:** can assist automatic scoring reference-melody extraction/pre-analysis (aligns with amendment scoring needs) by generating candidate note contour/MIDI from backing/reference audio. Must be validated before affecting Contest Mode.
- **MVP:** not required; optional future helper.

---

## 2) tsurumeso/vocal-remover

### Upstream
- URL: https://github.com/tsurumeso/vocal-remover
- Commit/tag inspected: `main` branch README/LICENSE fetched 2026-12-05.
- Date: 2026-12-05

### Relevant features and implementation files
- Deep-learning vocal/instrumental separation into `*_Instruments.wav` and `*_Vocals.wav` (`inference.py`).
- GPU (`--gpu`) and CPU modes; TTA (`--tta`) and postprocess mask options; training script (`train.py`).
- README references U-Net / DenseNet / complex-mask style architectures (papers listed).

### Reusable libraries, modules, and algorithms
- Algorithm/reference: U-Net-family singing voice separation, TTA/postprocessing ideas.
- Code is MIT but Python/PyTorch-oriented; direct Rust reuse unlikely.
- No official ONNX/Core ML export path in README.

### License (verified)
- License: MIT License.
- Citation: https://github.com/tsurumeso/vocal-remover/blob/main/LICENSE (fetched 2026-12-05; "MIT License", "Copyright (c) 2019 tsurumeso").

### Maintenance status
- Mature but relatively quiet project (README style indicates stable utility). Not positioned as maintained SDK.

### macOS ARM64 and Windows x64 compatibility
- Python+PyTorch can run on both where PyTorch supports; GPU acceleration depends on platform (CUDA common on Windows/Linux; macOS uses MPS/CPU).
- As packaged desktop feature, cross-platform bundling of PyTorch is heavy.

### Runtime dependencies
- Python, PyTorch, numpy/audio libs per `requirements.txt` (not vendored here). Model weights downloaded/packaged separately.

### Latency and performance considerations
- Offline separation job; minutes-scale depending on song length/hardware. Not real-time.
- CPU mode slow; GPU helpful but not guaranteed on target machines.

### Integration complexity
- High for product integration: Python runtime + PyTorch + model weights + temp file I/O + progress/cancel UX.
- Medium if run as optional external tool by advanced user (not KUMA-bundled).

### Known limitations
- Separation artifacts/bleed; postprocess marked experimental in README.
- Quality varies by mix; not deterministic enough for unattended scoring-critical path.

### Recommended integration strategy
- **Classification: Architecture reference / not recommended for MVP integration.**
- Relevant only to a possible future "remove vocals from a track to make a karaoke backing" feature. Not part of MVP.
- If ever considered, run offline as explicit user-initiated job, never on realtime thread, never upload media. Prefer evaluating Demucs/UVR ecosystem maturity first.

### Classification
- **Architecture reference / not recommended for MVP integration.** (Code license MIT, but not suitable as KUMA dependency.)

### KUMA fit (required)
- **Suitability:** offline/batch only.
- **Use case:** possible future backing-track creation (source separation). **Not part of MVP; not for scoring/timing.**

---

## 3) facebookresearch/demucs

### Upstream
- URL: https://github.com/facebookresearch/demucs
- Commit/tag inspected: `main` branch README/LICENSE fetched 2026-12-05. README states "repository is not maintained anymore" and points to fork `adefossez/demucs`.
- Date: 2026-12-05

### Relevant features and implementation files
- Music source separation (v4 Hybrid Transformer Demucs): drums/bass/vocals/other; 6-source model adds guitar/piano.
- CLI/API (`demucs`), model zoo (`htdemucs`, `htdemucs_ft`, `mdx*`, etc.), bag-of-models shifts.
- Python package; torchaudio/ffmpeg audio IO; Docker/Colab/GUI ecosystem.

### Reusable libraries, modules, and algorithms
- Algorithm reference: hybrid waveform/spectrogram U-Net + transformer cross-domain separation.
- Model weights and code MIT-licensed but large; practical reuse is as external/offline tool or through ONNX-exported variants (not official).

### License (verified)
- License: MIT License.
- Citation: https://github.com/facebookresearch/demucs/blob/main/LICENSE (fetched 2026-12-05; "MIT License", "Copyright (c) Meta Platforms, Inc. and affiliates.").

### Maintenance status
- **Not maintained** per upstream README (important notice at top). Active fork exists (`adefossez/demucs`) but this ticket cites/evaluates the named upstream; fork should be re-checked before any adoption.

### macOS ARM64 and Windows x64 compatibility
- Python/PyTorch supports both; performance varies (Apple Silicon MPS/CPU, Windows CUDA/CPU). Official docs mention Linux/macOS/Windows support pages.
- Desktop bundling feasible only as heavy optional component.

### Runtime dependencies
- Python 3.8+, PyTorch/torchaudio, ffmpeg/soundstretch for some workflows, model downloads (large). GPU recommended.

### Latency and performance considerations
- Offline/batch; can be slow on CPU. README notes memory requirements (>=3GB GPU for demucs; 7GB default). Real-time separation not realistic for KUMA target.
- `--segment`/shifts trade speed/quality/memory.

### Integration complexity
- High: model download/management, large binaries, GPU/CPU fallback, long-running job UX, storage.
- Lower as "external tool" recommendation than embedded runtime.

### Known limitations
- Upstream unmaintained; model quality varies by source/song; piano/guitar experimental in 6s model.
- Large resource footprint; licensing of downloaded pretrained weights should be reconfirmed before redistribution.

### Recommended integration strategy
- **Classification: Architecture reference / not recommended for MVP integration.**
- Only relevant to possible future "remove vocals from a track to make karaoke backing" feature. Not MVP.
- If pursued later, prefer calling an external maintained separation tool/workflow or the maintained fork after license/weight review; keep fully offline and user-initiated.

### Classification
- **Architecture reference / not recommended for MVP integration.** (Upstream unmaintained; evaluate fork before any future use.)

### KUMA fit (required)
- **Suitability:** offline/batch only.
- **Use case:** possible future backing-track creation/source separation. **Not part of MVP; not for scoring/timing.**

---

## 4) marl/crepe

### Upstream
- URL: https://github.com/marl/crepe
- Commit/tag inspected: `master` branch README/LICENSE fetched 2026-12-05.
- Date: 2026-12-05

### Relevant features and implementation files
- Monophonic pitch tracker (deep CNN on waveform). Outputs time/frequency/confidence CSV; optional activation matrix/plot; Viterbi smoothing.
- CLI (`crepe audio.wav`) and Python API `crepe.predict(...)`.
- Model capacities: tiny/small/medium/large/full.

### Reusable libraries, modules, and algorithms
- Algorithm reference: CNN pitch estimation + confidence/activation + argmax-local weighted averaging.
- Useful concept for scoring: monophonic f0 contour with confidence; can compare sung melody/reference contour.
- Code/model usable as reference; direct Python dep not ideal for Rust desktop.

### License (verified)
- License: MIT License.
- Citation: https://github.com/marl/crepe/blob/master/LICENSE (fetched 2026-12-05; "The MIT License (MIT)", "Copyright (c) 2018 Jong Wook Kim").

### Maintenance status
- Research-grade, older codebase (README mentions TF 1.x/Keras 2.1.5 era, though pip instructions mention tensorflow >=2.0). Limited recent maintenance signals; stable but dated stack.

### macOS ARM64 and Windows x64 compatibility
- Python package historically ran on common desktop OSes; old TF/Keras stack may be awkward on modern macOS ARM64/Windows Python envs.
- Model itself is small and convertible; ONNX/Core ML conversion would be the portability path.

### Runtime dependencies
- Python, TensorFlow/Keras (per README), numpy/scipy/resampy, audio input WAV; 16 kHz internal resample.

### Latency and performance considerations
- Monophonic, 10 ms hop default. Small models can run faster; GPU helps but not required.
- Near-real-time possible in principle for small model/short windows, but Python/TF overhead and buffering make it non-trivial; safer as offline/streamed analysis off audio callback.

### Integration complexity
- Medium: convert model to ONNX/Core ML for Rust inference, or run Python sidecar for tooling. Need VAD/confidence handling and monophonic assumption management.
- Low as algorithmic reference for a native/Rust pitch detector.

### Known limitations
- Monophonic only; mixed/polyphonic sources confuse it.
- WAV-oriented CLI; 16 kHz resample assumption; dated dependency stack.
- Confidence needed to gate unvoiced/noisy frames.

### Recommended integration strategy
- **Classification: Algorithm reference / optional model asset (offline).**
- For KUMA scoring, prefer native signal-processing/pitch tracking (e.g. aubio/other per R07) for low-latency needs; use CREPE as benchmark/reference or optional offline contour extractor via converted ONNX tiny/small model.
- If integrated, run in background analysis worker, produce pitch contour + confidence; never in real-time audio callback.

### Classification
- **Algorithm reference / optional model asset (offline).** Not a direct dependency.

### KUMA fit (required)
- **Suitability:** offline/batch preferred; limited streaming possible only with small model and careful buffering (not audio callback).
- **Use case:** can assist automatic scoring reference-melody extraction / vocal pitch contour analysis when source is monophonic. Useful as reference for scoring algorithm design.
- **MVP:** not required.

---

## Integration Decision (R08)

- **Direct dependency now:** none.
- **Algorithm reference:** basic-pitch, crepe (and separation concepts from demucs/vocal-remover as context only).
- **Optional future offline assets:** basic-pitch ONNX model, CREPE small ONNX model, behind explicit feature flags.
- **Not MVP:** vocal-remover and demucs source separation; no media upload; no realtime inference on audio callback.

## Evidence / Sources

- spotify/basic-pitch README: https://github.com/spotify/basic-pitch/blob/main/README.md
- spotify/basic-pitch LICENSE (Apache-2.0): https://github.com/spotify/basic-pitch/blob/main/LICENSE
- tsurumeso/vocal-remover README: https://github.com/tsurumeso/vocal-remover/blob/main/README.md
- tsurumeso/vocal-remover LICENSE (MIT): https://github.com/tsurumeso/vocal-remover/blob/main/LICENSE
- facebookresearch/demucs README: https://github.com/facebookresearch/demucs/blob/main/README.md
- facebookresearch/demucs LICENSE (MIT): https://github.com/facebookresearch/demucs/blob/main/LICENSE
- marl/crepe README: https://github.com/marl/crepe/blob/master/README.md
- marl/crepe LICENSE (MIT): https://github.com/marl/crepe/blob/master/LICENSE
- KUMA context: `docs/PLAN.md` Track R08, `docs/REFERENCE_RESEARCH_BRIEF.md`, `docs/ARCHITECTURE_AMENDMENT.md` sec. 8.
