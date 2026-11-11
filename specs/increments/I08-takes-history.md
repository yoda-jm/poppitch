# I08 — Takes and history

**Status:** In progress (implemented, real-device checks pending) · **Depends on:** I06, I07

## Goal

Singers keep their takes on their device, compare two takes of the same
passage, and stay in full control of their data.

## Scope

- **Saving**: each take stores song id, content hash, part, range
  (occurrences), date, calibration profile used, strictness preset and
  thresholds, per-note results, and a compact pitch trace (5 ms frames,
  quantized to 1 cent / 8-bit confidence).
- **Audio** of a take is **not** kept by default. Setting « Garder l'audio de
  mes prises », off by default with a short explanation, stores it as
  compressed audio (Opus or AAC, depending on support) for replay later.
- **"My takes" screen**: per song and part, a list with date, range and
  summary; open a take on the review highway (05 §6).
- **Compare two takes** of overlapping ranges: both traces over the targets
  (distinct styles, not colour only), per-note differences (sustain median,
  convergence time, onset delta), and a short summary of what changed.
- **Storage**: show usage (`navigator.storage.estimate()`), request
  persistent storage on first save, warn near quota.
- **Export / delete**:
  - export one take or everything as a ZIP (JSON + audio if kept);
  - delete one take, all takes of a song, or everything (with confirmation);
  - « Effacer toutes mes données » also clears calibration profiles and
    settings.
- A take recorded against an older package version (different
  `contentHash`) stays readable and is labelled "score changed since".

## Out of scope

Cloud sync, sharing with a choir leader, long-term trends (backlog).

## Requirements

- **I08-R1** Nothing is stored before the user has seen what is stored (first
  save shows a one-time notice).
- **I08-R2** Stored data has a schema version and migrations, like packages.
- **I08-R3** Delete-all leaves no PopPitch data in IndexedDB, Cache Storage
  or localStorage (verified by an E2E test).
- **I08-R4** Import of an exported ZIP restores takes (round-trip test).

## Acceptance criteria

- **I08-A1** Save 3 takes of Ref A, reload the app, open and compare two:
  the differences shown match the individual reports.
- **I08-A2** With audio saving off, no audio blob exists in storage (E2E).
- **I08-A3** Delete-all verified by R3.

## Risks and open questions

- **I08-K1** iOS may evict storage of sites not added to the home screen.
  Mention it in the notice; persistent storage request helps on other
  platforms.

## Validation log

| Date | Check | Result |
|---|---|---|
| 2026-11-11 | E2E | Take saved after Check and reopened from "Mes prises"; delete-all removes the IndexedDB database. |
| 2026-11-11 | Deviation | Optional take audio is stored as 16-bit PCM at half rate (~5 MB/min), not compressed; compression is a follow-up. Stored-take replay plays the voice only. |
| 2026-11-11 | I08-A1/A2/R4 | **Not verified yet**: comparison of real takes, ZIP export/import round trip in a browser. |
