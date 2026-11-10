# 05 — Visual design: the note highway

The practice screen should feel alive and musical, close to the horizontal
scrolling view of karaoke games such as Performous, while staying a
measurement tool. Eye candy is welcome as long as it never misrepresents what
was measured (00 §8).

**Primary goal:** live feedback. The singer sees their own pitch drawn in
real time, in sync, over the scrolling notes they must sing, and improves
while singing. Every choice below serves that loop first; the after-take
report comes second.

## 1. Layout (phone landscape and desktop; portrait stacks the same blocks)

```
┌──────────────────────────────────────────────────────────────┐
│ Title · Part · m.23 · ♩=83 · D major             ● mic  ■ stop│
├──────────────────────────────────────────────────────────────┤
│   note lines (semitone grid, octave lines stronger)          │
│              ║                                               │
│   ▬▬▬▬▬╲     ║    ▬▬▬▬▬▬▬▬      ▬▬▬▬                          │
│         ╲▬▬▬▬║▬▬▬        ▬▬▬▬▬▬▬     ▬▬▬▬▬▬                   │
│  ~~~~~~~~~~~~║  ← live pitch wave        upcoming notes →    │
│              ║ playhead (fixed, ~30% from the left)          │
├──────────────────────────────────────────────────────────────┤
│  current lyric line, syllable highlighted   │ next line      │
├──────────────────────────────────────────────────────────────┤
│  ◀◀  ▶/❚❚  ⟲ A–B   count-in   mix ▾          measure ruler   │
└──────────────────────────────────────────────────────────────┘
```

- **Fixed playhead**, notes scroll right to left. About 70% of the width
  shows what is coming, so singers can read ahead.
- **Note lines**: a semitone grid with stronger lines for the tonic and the
  octaves, and note names at the edge (optional).
- **Automatic vertical zoom**: the visible pitch range follows the upcoming
  notes (a few seconds ahead) plus a margin, and is animated smoothly (eased,
  never jumping). Manual zoom (pinch / buttons) overrides it until reset.
- **Measure bars and rehearsal marks** as faint vertical lines with labels.
- Lyrics sit below the highway, karaoke style. The current syllable fills
  progressively with the note's duration; melismas show an extension line.

## 2. Target notes

- Rounded bars with caps, height = the in-tune tolerance band (so a trace
  inside the bar *is* in tune by the current preset).
- **Divisi**: two thinner bars, upper and lower, with a small "÷" marker.
- **Glissando / slide** notes: a sloped bar from the previous pitch.
- Notes in the current loop range are emphasized; outside the range, dimmed.
- **While singing**: the part of the bar already sung lights up
  progressively. The fill intensity reflects the live in-tune share for that
  note. It is a glow, not a score number. Uncertain frames do not light the
  bar (and do not darken it either).
- After the note ends: a short, subtle "settle" animation (bar glows once)
  when the note was in tune; nothing negative is animated for missed or
  off-pitch notes.

## 3. The voice trace ("wave")

- A continuous ribbon following the detected pitch, drawn from the playhead
  backwards, with an animated texture whose phase advances with frequency
  (the wave visibly "vibrates" faster on higher notes).
- **Thickness follows the voice level**; the ribbon fades where confidence
  drops and is interrupted on unvoiced frames (no line drawn across
  consonants or breaths).
- Colour reflects deviation from the nearest target, with a second cue (a
  small arrow ▲/▼ at the tip when the voice is sharp/flat beyond tolerance),
  so colour is never the only signal.
- The tip at the playhead has a soft glow and a cents readout (toggle).

## 4. Moments of delight (all optional, all respectful)

- A small sparkle at the end of a phrase sung within tolerance.
- Count-in: beat pulses on the playhead line, synchronized with the clicks.
- End of take: the highway compresses into an overview of the whole range
  with the trace, then the report slides up.

## 5. Constraints

- **Honesty:** a glow or sparkle is only triggered by `ok` measurements.
  Live effects use live data and are labelled as approximate in the report
  screen.
- **Reduced motion:** with `prefers-reduced-motion`, no wave animation, no
  sparkles, and the scrolling is replaced by page-wise jumps if the user
  prefers.
- **Performance:** a single canvas (WebGL if Canvas 2D cannot hold 60 fps on
  a mid-range phone; decided in I04), DPR-aware, at most one allocation-free
  draw pass per frame. Budget: < 6 ms per frame on a mid-range phone.
- **Themes:** light and dark palettes from branding tokens; contrast checked
  (WCAG AA for text and note bars against the background).
- **Assets:** every graphic is drawn in code or made for this project. No
  asset is copied from another app.

## 6. Review mode

The same highway is used to review a take: scrubbing instead of playback,
the recorded trace drawn over the targets, per-note markers (attack arrow,
convergence tick, status icon) that open the note's details on tap.
