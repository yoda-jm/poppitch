# PopPitch specs

Incremental specs: each increment is a vertical slice that leaves the app
usable and verifiable. Reference documents (01–05) are shared by all
increments.

## Index

| Doc | Content | Status |
|---|---|---|
| [00 — Scope](00-scope.md) | Vision, users, decisions, v1 scope, backlog, glossary | Draft |
| [01 — Architecture](01-architecture.md) | Stack, modules, threads, tooling, code layout | Draft |
| [02 — Package format](02-package-format.md) | What the importer produces and the app consumes | Draft |
| [03 — Time model](03-time-model.md) | Performance time, audio clock, latencies, capture | Draft |
| [04 — Diagnostics](04-diagnostics.md) | Measurement definitions, thresholds, wording | Draft |
| [05 — Visual design](05-visual-design.md) | Note highway, voice wave, animation rules | Draft |

| Increment | Visible outcome | Status |
|---|---|---|
| [I01 — Foundation](increments/I01-foundation.md) | Project builds, tests, runs over HTTPS on the LAN | In progress |
| [I02 — Score import](increments/I02-score-import.md) | `.mscz` → validated timeline (notes, lyrics, measures) | Done |
| [I03 — Audio rendering](increments/I03-audio-rendering.md) | Synchronized piano tracks "my part" / "the others" | In progress |
| [I04 — Library and player](increments/I04-library-player.md) | Pick song + part, listen with scrolling notes and lyrics | In progress |
| [I05 — Mic and live pitch](increments/I05-mic-live-pitch.md) | Live trace of your voice over the target notes | In progress |
| [I06 — Take and analysis](increments/I06-take-analysis.md) | Per-note report: attack, convergence, sustain | In progress |
| [I07 — Calibration and timing](increments/I07-calibration-timing.md) | Latency compensated, early/late verdicts | In progress |
| [I08 — Takes and history](increments/I08-takes-history.md) | Saved takes, comparison, deletion, export | In progress |
| [I09 — Private server](increments/I09-private-server.md) | App + songs served over HTTPS, restricted access | In progress |
| [I10 — Slow practice](increments/I10-slow-practice.md) | Free speed 50–100 % (rendered from the MIDI, in the app between published speeds), replay my take slower, progressive loop, work on weak passages, replay my take in the mix | In progress |

Build order: I01 → I09. I02/I03 and I04 may overlap once the package format
(02) is frozen.

## Conventions

- **Identifiers.** Requirements `Ixx-Rn`, acceptance criteria `Ixx-An`,
  decisions `Dn` (in 00), risks `Ixx-Kn`, spikes `Ixx-Sn`. Never reuse an
  identifier; a dropped requirement is struck through, not deleted.
- **Increment structure.** Goal · Scope · Out of scope · Requirements ·
  Technical notes · Acceptance criteria · Tests · Risks and open questions ·
  Validation log.
- **Statuses.** Draft → Approved (reviewed and accepted) → In progress → Done
  (all criteria verified, evidence in the validation log).
- **Language.** Documentation, specs, code and commits in English. The UI is
  French first, with every string externalized (D9).
- **Data.** Specs never name a song from the repertoire, a person, or a
  personal path. Real arrangements are referred to as "Ref A/B/C" and mapped
  to files only in `.env`.

## Definition of done for an increment

1. Every acceptance criterion is verified, with evidence (test output,
   measurement, screenshot) recorded in the validation log.
2. `npm run lint`, `npm test` and `npm run build` pass.
3. Whatever could not be verified (device unavailable, browser untested) is
   stated explicitly.
4. Specs are updated when implementation revealed a gap.
