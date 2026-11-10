# PopPitch — Complete implementation brief for Claude CLI

> **Working product name:** PopPitch. Other candidates: PopTune, PopSing, PopCoach Voice. The name must be configurable and must not be baked into package names, URLs, or data schemas until confirmed.
>
> **Instruction to the implementing agent:** You have access to the existing webapp factory and its infrastructure. Inspect it first, reuse its conventions, and implement this application end-to-end. Do not invent factory commands, credentials, domains, CI conventions, or deployment mechanisms. Discover them from the environment. Ask only for decisions that genuinely block progress. Do not stop at a mockup or a plan.

## 1. Product vision

Build a polished, accessible, mobile-friendly choir singing-practice web app. A member chooses an arrangement, selects their voice part, listens to a synchronized backing track, sings into their microphone, and sees precisely how their pitch and timing compare with the written score. This is a **teaching and self-improvement tool**, not a punitive SingStar clone.

The application must show: note attacks from below or above, slow pitch convergence, sharp/flat notes, wrong notes, octave errors, unstable sustained notes, early/late entries, missed notes, and optional vibrato/portamento analysis. Distinguish artistic expression from likely errors, and display uncertainty rather than fabricated precision.

A static client-only implementation is preferred. No server is required for basic usage. Keep recordings on the user's device unless the user explicitly exports them. Optional factory-hosted features may be added only if they provide a clear benefit and preserve privacy.

## 2. Agent operating instructions and factory integration

1. Inspect the webapp factory's repositories, manifests, project templates, deployment workflows, hosting, domains, observability, secret management, authentication options, and existing design systems. Record verified findings in `docs/factory-integration.md`.
2. Identify the canonical way to create, test, preview, publish, and roll back a new webapp. Reuse shared components and pipeline standards where sensible.
3. Build the application with React, TypeScript, and Vite unless the factory strongly favors another compatible stack. Use a static deployment target, HTTPS, and browser-side audio processing.
4. Keep the app independent of proprietary factory services through adapters. No secrets in browser bundles. Do not expose credentials or sensitive factory information in generated docs or logs.
5. Implement, run tests, run a production build, and deploy a preview using the factory's approved mechanisms. Do not deploy to production or modify shared infrastructure without explicit authorization.
6. Document what was actually tested, what remains uncertain, and how to operate and roll back the app. Never claim successful calibration, accuracy, or deployment without evidence.
7. Work in vertical slices, keep the app runnable, and commit coherent milestones if the repository workflow allows it.

## 3. Branding and UX

Working name: **PopPitch**. The user may rename it later. Make display name, app title, logo text, color tokens, favicon, metadata, and navigation labels configurable. Use a modern, musical, warm and welcoming visual identity aligned with the choir's existing `Pop...` app family, but inspect existing apps rather than guessing their style.

Core navigation: **Library**, **Practice**, **Review**, **Progress**, **Settings**. Onboarding explains headphones, microphone permission, calibration, and privacy. Provide clear empty/error states and a guided first run. Support desktop and mobile browsers, responsive graphs, keyboard navigation, accessible colors, and reduced-motion preferences. Localization-ready; start with French and English if practical, with all UI strings externalized.

The practice screen must contain:
- Arrangement title, selected voice part, measure/phrase, tempo, key, and playback state.
- Waveform or progress ruler, lyrics, measure numbers, optional simplified score/piano roll.
- Blue/neutral target-note segments and a contrasting actual-pitch trace; adjustable zoom in time and cents/semitones.
- Playback, pause, seek, countdown, loop selection, metronome, guide voice mix, and playback speed controls.
- Live mic level and pitch-confidence indicator, with a nonjudgmental performance summary.
- Clickable diagnostics that jump to the relevant attack or phrase; overlay multiple takes in review mode.

## 4. Arrangement library and score ingestion

Source of truth: MuseScore arrangements. Prefer **MusicXML** export for structured score data. Also support a matching MP3 backing track and, where useful, optional individual vocal-guide MP3s or stems. Provide an offline conversion pipeline, e.g. `scripts/import-arrangement`, that turns MusicXML and metadata into validated JSON consumed by the static app. Do not require a server to parse scores during normal practice.

The importer must correctly address:
- Multiple parts/voices and part names, MIDI note numbers, octave, tuning/reference pitch, rests, chords and unisons.
- Note onset and offset in seconds and musical positions; ties, dotted values, tuplets, grace notes, pickup measures, fermatas, tempo changes, and meter changes.
- Repeats, alternate endings, D.C./D.S./coda when represented, expanded into a linear **performance timeline**.
- Lyrics and syllables, measure IDs, phrase markers, optional rehearsal letters.
- Transposition for transposing parts, optional divisi, and a clear policy for ambiguous/polyphonic target parts.
- Validation and human-readable warnings for unsupported notation.

Use a schema-versioned manifest, for example:

```json
{
  "schemaVersion": 1,
  "id": "down-by-the-river",
  "title": "Down by the River",
  "audio": {"backing": "/arrangements/down-by-the-river/backing.mp3", "offsetSeconds": 0},
  "tuningA4Hz": 440,
  "parts": [
    {"id": "baritone", "label": "Baritone", "notes": [
      {"id": "n1", "startSeconds": 12.5, "durationSeconds": 1, "midi": 57, "measure": 24, "lyric": "Down"}
    ]}
  ]
}
```

This is illustrative, not a complete schema. Implement formal validation (e.g. Zod or JSON Schema), migration/versioning, fixtures, and importer tests.

**Critical:** A MusicXML note timeline is not automatically synchronized with an arbitrary MP3. When audio is rendered from the same score, preserve a common time origin and verify it. For recorded/performed tracks, offer a manual alignment editor with anchors, and optionally an assisted beat/onset alignment workflow. Store a time-warp mapping if tempo drifts. Make it possible to visually check alignment against transients and musical measures. Never silently assume the MP3 and score align.

Provide a simple admin/import workflow suitable for a nontechnical choir organizer, even if the first version uses a documented CLI and folder-based arrangement packages. Static assets may be hosted via the factory's existing asset mechanism. No copyrighted scores or recordings should be redistributed without permission.

## 5. Browser audio engine

Use `getUserMedia` for microphone capture and Web Audio API for playback and analysis. Prefer `AudioWorklet` for audio capture/processing with sample-accurate frame positions; use a Worker for heavier analysis where useful. Avoid main-thread audio work and UI-induced timing jitter.

- Request microphone access only after an explicit user action; explain HTTPS/localhost and permission errors.
- Request `{echoCancellation:false, noiseSuppression:false, autoGainControl:false}` where supported, inspect actual track settings, and explain when the browser or hardware does not honor them.
- Enumerate and select available input devices after permission. Handle device changes, disconnects, interruptions, suspended AudioContexts, and sample-rate changes.
- Prefer wired headphones. Warn that loudspeaker playback contaminates the mic and can cause false pitch readings. Bluetooth latency may be large and variable.
- Implement a robust playback clock based on audio timestamps, not UI timers. Track captured audio sample positions relative to the playback clock, including start/pause/seek/loop boundaries.
- Avoid unnecessary audio uploads. Do not start recording automatically in the background. Show a clear mic-active indicator and a stop button.
- Support optional guide-track volume, backing-track volume, metronome and count-in. Playback-rate adjustment should preserve pitch if enabled; choose and document a suitable browser-compatible time-stretching solution.

## 6. Calibration wizard

Build a guided calibration wizard with **measured, estimated, and manually adjusted** latency clearly distinguished.

### A. Device setup
Choose input/output devices when the browser permits; indicate limited output selection support. Recommend wired headphones, quiet room, and moderate input gain.

### B. Input/noise/voice check
Measure noise floor, clipping, mic level, usable fundamental-frequency range, voiced/unvoiced detection, and pitch confidence from a comfortable sustained note. Do not demand absolute-pitch singing. Detect excessive noise and offer guidance. Save settings per device fingerprint when feasible without intrusive identification.

### C. Acoustic round-trip calibration
When speakers and microphone can acoustically couple, emit a controlled chirp/click sequence and estimate recorded delay via cross-correlation. Repeat, report distribution and confidence, account for acoustic propagation and buffering, and reject inconsistent trials. Keep output volume safe. **Do not misrepresent acoustic round-trip delay as exact singer monitoring latency.** With headphones, the loopback may not exist: explain this and offer alternative timing calibration.

### D. Musical timing validation
Provide a click/short-note synchronization exercise and adjustable input offset. Distinguish human reaction/attack variability from device latency; use repeated trials and confidence intervals. Permit manual fine tuning against a displayed waveform and playback ruler. Validate on the same device/path used for practice.

### E. Persistence and invalidation
Store calibration locally (IndexedDB/localStorage as appropriate), include browser/device/sample-rate metadata, timestamp, uncertainty, and provenance. Recalibrate or warn after audio-device changes. Expose a reset control. Never silently apply stale calibration.

## 7. Pitch detection and signal analysis

Start with a monophonic detector such as **Pitchy / McLeod Pitch Method**, evaluating its maintenance status and browser performance before adoption. Encapsulate pitch detection behind an interface so alternatives (YIN, pYIN, neural methods) can be compared. Use overlapping windows, configurable window size/hop, amplitude gating, confidence thresholds, and sensible voiced/unvoiced logic.

For each observation store: audio timestamp, estimated fundamental Hz, MIDI-equivalent pitch, cents deviation from the active target, confidence, RMS, voiced flag, and optional quality flags. Formula:

`cents = 1200 * log2(detectedHz / targetHz)`

Keep raw observations and separately smoothed display observations; **never use a heavily smoothed trace to judge attack onset**. Handle low baritone notes requiring several fundamental cycles, octave jumps, vibrato, noisy consonants, breaths, and silence. Mark uncertain frames as uncertain. Avoid interpreting pitch during unvoiced consonants as a wrong note.

Implement two analysis modes:
1. **Live mode:** responsive, approximate pitch trace and feedback with confidence/latency indications.
2. **Post-phrase/offline mode:** higher-accuracy analysis of captured PCM and note alignment, including onset and transition inspection. Prefer this for detailed attack classifications.

Keep analysis local. Provide an optional export of take data or WAV only after user action.

## 8. Diagnostics and scoring

Create an explainable diagnostics engine with configurable thresholds by voice/range and a confidence-based unknown state. A result must identify the measured observation window and the reason for the classification.

For each target note measure, where data quality permits:
- **Attack direction:** initial pitch below/above target; amount in cents; note whether an approach is intentional/ambiguous.
- **Convergence:** elapsed milliseconds until the pitch enters and stays within a configurable tolerance band; avoid claiming precision beyond window/hop resolution.
- **Attack timing:** estimated voiced onset relative to expected onset, separately from consonant/acoustic onset when possible.
- **Steady-state intonation:** median cents offset and robust spread, excluding attack/release transitions.
- **Sustain:** stability, pitch drift, excessive flat/sharp tendency, duration and premature release.
- **Wrong notes/octaves:** persistent pitch offset consistent with another note or octave, with detector-error safeguards.
- **Missed/extra notes:** target notes with insufficient confident voicing, or unexpected sustained notes in rests.
- **Vibrato/portamento:** optional descriptors, not automatic faults; allow users to suppress or reclassify artistic effects.
- **Phrase timing:** early/late entries and note transitions; optionally estimate rhythmic drift.

Default tolerance bands should be user-adjustable, not presented as universal vocal pedagogy. Example values such as ±20 cents or 150 ms are **initial configuration candidates**, not validated standards. Distinguish raw measurements from inferred advice.

Display a detailed per-note table, annotated pitch curves, and phrase summaries. Provide supportive wording: “Attack began ~45 cents below target and settled after ~170 ms,” rather than simply “bad note.” Provide optional aggregate accuracy metrics, but avoid misleading overall percentages when detection confidence is low. Show the confidence/coverage of analyzed material.

## 9. Practice controls and session review

- Choose arrangement, part, measure range or phrase; save last selection locally.
- Start playback with a configurable count-in; loop A–B; pause/seek; change tempo without changing pitch where supported.
- Toggle solo guide voice, backing mix, metronome, target notes, live trace and lyrics.
- After a phrase, inspect note-level deviations and click to replay a region.
- Save multiple local takes with timestamps and optional audio; compare pitch traces across takes.
- Maintain simple local progress trends for repeated phrases, with an option to delete/export all data.
- Consider optional offline caching/PWA, but do not cache sensitive microphone recordings without clear user consent.
- Avoid accounts and cloud sync in the first deployment. If added later, make them optional and obtain explicit consent for any uploaded audio.

## 10. Suggested code organization

```text
src/
  app/                 # routes, shell, configuration, i18n
  components/          # selectors, player, charts, diagnostics, wizard
  audio/               # playback clock, worklet, capture, devices
  calibration/         # noise, loopback, timing, persisted profiles
  pitch/               # detector interface, Pitchy adapter, smoothing
  analysis/            # alignment, attacks, sustain, classification
  score/               # types, note timeline, mapping, validation
  storage/             # IndexedDB sessions, settings, export/delete
  visualization/       # pitch timeline, note overlays, annotations
  test-fixtures/       # generated PCM, scores, known expected results
scripts/
  import-arrangement/  # MusicXML -> validated performance JSON
public/arrangements/   # example manifest/assets with permission
 docs/
  architecture.md
  factory-integration.md
  calibration.md
  importer.md
  privacy.md
  testing.md
  deployment.md
```

Use strict TypeScript, linting, formatting, unit tests, integration tests, and end-to-end browser tests. Keep DSP independent of React so it can be tested using synthetic PCM without a microphone.

## 11. Testing and acceptance criteria

### Deterministic DSP fixtures
Generate synthetic signals and store expected outcomes, including:
- A3 = 220 Hz at reference tuning; exact pitch and offsets of +25, −50, +100 cents.
- An attack beginning 60 cents flat and converging over 180 ms.
- An attack starting sharp, then settling; slow and fast convergence.
- Vibrato around the correct note, glissando, portamento, sustained drift.
- Early/late onsets and transitions, silence/rests, noisy consonants.
- Octave doubling/halving and harmonic-rich low male voices.
- Mixed backing-track contamination and clipped/noisy input.

Assert numerical tolerances and classification confidence; document failures and known limits. Add importer fixtures for repeats, ties, tempo changes, lyrics and pickups. Add timing tests for play/pause/seek/loop and offset compensation. Test on real recordings with permission; synthetic success alone does not establish vocal accuracy.

### Browser acceptance
- Desktop Chrome/Edge/Safari and mobile Safari/Chrome, where their APIs permit.
- Permissions granted/denied/revoked, device changes, Bluetooth and wired devices.
- CPU/latency under typical laptop and phone conditions; no persistent audio glitches.
- Accessible, responsive UI; graphs readable on small screens.
- No microphone data sent to a server during ordinary practice; verify via network inspection.
- Static production build deploys and reloads correctly, with assets and deep links resolved.

### Functional acceptance
A new user can open the app, select a score and voice, complete calibration, practice a phrase with headphones, and inspect a target-vs-actual pitch chart. The app can identify a deliberately flat approach to a note on a controlled test fixture, display the cents offset and convergence time, and avoid reporting uncertain pitch frames as confidently wrong. Users can replay and compare takes, and delete their data.

## 12. Implementation milestones

**Milestone 0 — Factory discovery and architecture:** inspect factory, select hosting and project structure, document deployment, implement skeleton.

**Milestone 1 — Arrangement pipeline:** MusicXML importer, schema, sample arrangement, selection UI, synchronized playback, target-note visualization.

**Milestone 2 — Live singing:** mic permissions, device selection, AudioWorklet, pitch detection, confidence, live trace, synchronized clock.

**Milestone 3 — Calibration:** input checks, acoustic loopback where feasible, musical timing validation, profiles, manual offsets.

**Milestone 4 — Detailed diagnostics:** post-phrase analysis, attack classification, intonation, wrong notes, rhythm, uncertainty, note-level review.

**Milestone 5 — Complete practice UX:** loops, speed, guide tracks, lyrics, local takes, comparisons, progress, accessibility, localization.

**Milestone 6 — Hardening and preview:** browser compatibility, privacy tests, performance profiling, docs, factory CI/CD, preview deployment and rollback instructions.

At every milestone, provide a short factual progress report, runnable build, test results, unresolved risks and the next actions. Continue through all milestones unless blocked by permissions or a decision requiring user input.

## 13. Security, privacy and deployment

Default to no analytics, no tracking pixels, no account, no microphone uploads. Use a clear privacy notice explaining on-device processing and local session storage. If the factory provides telemetry, capture only opt-in, non-sensitive technical diagnostics; never raw audio or pitch traces without explicit consent. Use appropriate Content Security Policy, dependency scanning and HTTPS. Handle large score/audio assets efficiently; lazy-load arrangements and workers.

For preview deployment, use only verified factory workflows and approved preview domains. Do not create external accounts, spend money, expose the app publicly, or promote to production without authorization. Provide exact reproducible commands once discovered.

## 14. Decisions to surface without blocking initial work

- Final product name and branding (default **PopPitch**).
- First arrangement and permitted MusicXML/MP3 files; create clearly labeled synthetic demo fixtures until real assets are provided.
- Expected practice hardware: **wired headphones recommended**; laptop speakers supported only with warnings and reduced confidence.
- Preferred languages and choir voice-part naming; support arbitrary part names from imported scores.
- Whether organizers need a browser-based arrangement upload/editor or whether factory-assisted CLI import is sufficient.
- Whether optional shared progress/account features are desired in a later phase.

## 15. Final deliverables

1. Working source repository integrated into the existing webapp factory.
2. Running preview deployment URL, if permitted and available.
3. Documented MusicXML/MP3 import procedure and sample fixtures.
4. Functional microphone calibration and local audio analysis.
5. Interactive practice and post-phrase diagnostics UI.
6. Automated test suite, browser compatibility notes, and measured limitations.
7. Privacy documentation and local data deletion/export.
8. Factory deployment/rollback guide and concise handover.

**Success criterion:** this is a usable, technically honest choir rehearsal companion that lets singers see not just whether they reached a note, but *how* they approached and sustained it. Prioritize meaningful audio accuracy and trustworthy uncertainty handling over flashy scoring.
