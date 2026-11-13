# I04 — Library and player

**Status:** In progress (implemented, real-device checks pending) · **Depends on:** I01, I03 (or hand-made fixture packages)

## Goal

A singer picks a song and a part, downloads it, and listens with target
notes, lyrics and measure numbers scrolling in sync. No microphone yet.

## Scope

- **Songs screen:** list from `index.json` (title, parts, duration, download
  size, "downloaded" state); part picker; last song and part remembered.
- **Download** with progress (bytes known from `downloadBytes`), decode, and
  clear errors (network, unsupported codec, out of memory).
- **Practice screen:**
  - header: title, part, current measure, tempo, key;
  - **note highway** of the chosen part as specified in
    [05 — Visual design](../05-visual-design.md) §1–2: horizontal scrolling
    with a fixed playhead, semitone grid, automatic smooth vertical zoom,
    note bars (divisi, slides), measure lines and rehearsal marks, karaoke
    lyrics line;
  - transport: play/pause, seek (tap on the ruler or pick a measure), count-in
    (off / 1 bar / 2 bars, default 1), loop A–B on measure boundaries;
  - mix: "my part", "the others", metronome — each with a volume. Presets:
    **Listen** (my part on) and **Check** (my part off).
- **Hidden sync page:** decodes each audio file of a song and reports the
  detected first onset vs the timeline (feeds spike I03-S1).

## Out of scope

Microphone, analysis, takes.

## Requirements

- **I04-R1** All audio comes from the clock model in 03: tracks of a segment
  start at the same `c0`; the UI never drives timing.
- **I04-R2** Loop A–B repeats without audible gap or drift over 20
  iterations.
- **I04-R3** Pause/resume and seek respect invariants 2 and 3 of 03.
- **I04-R4** Count-in clicks follow the tempo and meter at the start
  position and fall on the song's beat grid: started in the middle of a bar
  or a beat, the clicks land where the beats are, accented on that grid's
  downbeats, and the music enters in step; a pickup measure is counted from
  the right beat. Pre-roll: the music of the bars before the start plays
  under the count-in (not before the start of the song), fading in over
  30 ms. Stop keeps the position last heard (output latency); Listen then
  resumes from the start of that measure, with the count-in over the bar
  before. Moving in the song while listening
  restarts right there, without count-in or first note.
- **I04-R4b** First note given (setting, on by default): before listening or
  a check, the pitches of the first note to sing at or after the start are played with a
  short synthesized piano-like tone at the level of a guide part, tuned to the song's A4 and held ~1.4 s,
  lit on the keyboard; the count-in (if any) starts 0.35 s after it ends.
  Stopping cuts it. A click on a key of the highway's keyboard plays that
  pitch and lights the key (not during a check, where it would be recorded).
- **I04-R5** Metronome clicks are synthesized from `beats` (accented
  downbeats).
- **I04-R6** The highway stays at 60 fps on a mid-range phone (budget in 05
  §5); time zoom (pinch / buttons); automatic vertical zoom eased over ~300 ms.
  Canvas 2D first; switch to WebGL only if the budget is missed (decision
  recorded here).
- **I04-R9** `prefers-reduced-motion` is honoured as in 05 §5.
- **I04-R7** The screen stays on during playback (wake lock where available).
- **I04-R8** The colours of notes and playhead meet WCAG AA contrast in light
  and dark themes.

## Acceptance criteria

- **I04-A1** On Ref A, with Listen on the bass, the notes heard match the
  bars under the playhead (by ear) across the whole song, including divisi
  zones.
- **I04-A2** The sync page reports every file within ±5 ms on desktop Chrome,
  Chrome Android and Safari iOS (results copied into I03-S1).
- **I04-A3** Loop A–B over measures 47–54 of Ref A for 20 iterations: no
  gap, no drift (automated test on the scheduling, plus a listening check).
- **I04-A4** On Ref B, the measure counter follows the repeat (measures 5–21
  shown twice, then 23–24, displayed numbers).

## Tests

- Unit: segment mapping (`p ↔ c`), loop scheduling, count-in placement with a
  pickup, beat-to-click generation.
- E2E (Chromium): load a fixture package, play, pause, seek, loop; assert the
  playhead position from `currentTime`.

## Risks and open questions

- **I04-K1** iOS may route audio to the earpiece or lower the volume once the
  mic is used (I05). Watch it from here by testing playback with a headset.
- **I04-K2** Large songs on old phones may fail to decode. Show an explicit
  "not enough memory" message; consider a lower sample rate if it happens.

## Validation log

| Date | Check | Result |
|---|---|---|
| 2026-11-11 | E2E (Chrome, fixtures) | Song list, part choice, navigation without console errors; playback advances measures; stop works. |
| 2026-11-11 | Visual check (screenshots, phone and desktop sizes) | Highway with fixed playhead, divisi bars, lyrics and karaoke line render on Ref A. |
| 2026-11-11 | I04-A1/A2/A3 | **Not verified yet**: listening check and sync page on real phones; loop drift test by ear. Decoder offset is measured and corrected automatically at load time (`firstOnsetSeconds`). |
