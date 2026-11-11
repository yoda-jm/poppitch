/** Default diagnostic thresholds (specs/04-diagnostics.md §3). Initial values, to be tuned. */
export interface Thresholds {
  /** Minimum detector confidence for a frame to count as voiced. */
  voicedConfidence: number;
  /** Frame level must exceed noise floor by this many dB. */
  voicedAboveNoiseDb: number;
  /** Mean confidence below which a note is reported as uncertain. */
  reportConfidence: number;
  searchBeforeS: number;
  searchAfterS: number;
  minVoicedRunS: number;
  shortNoteS: number;
  attackWindowS: number;
  /** Longest voiced consonant skipped before the vowel (s). */
  consonantMaxS: number;
  /** The vowel starts within this many dB of the note's level. */
  vowelLevelDb: number;
  attackOnTargetCents: number;
  convergenceToleranceCents: number;
  convergenceHoldS: number;
  /** Converging within this time still counts as `ok`. */
  convergenceOkS: number;
  /** Extra settling time allowed per semitone when sliding legato from the previous note. */
  legatoSlideSPerSemitone: number;
  /** Pitch bands of a held note (04 §3): in tune ≤ this… */
  sustainInTuneCents: number;
  /** …acceptable ≤ this (counts as OK; the singer's tolerance setting)… */
  sustainAcceptableCents: number;
  /** …to fix ≤ this, off beyond. */
  sustainClearCents: number;
  driftMinSustainS: number;
  driftReportCents: number;
  onsetInTimeMs: number;
  onsetClearMs: number;
  earlyReleaseMs: number;
  earlyReleaseMinNoteS: number;
  heldIntoRestMs: number;
  neighbourMinCents: number;
  neighbourSnapCents: number;
  neighbourMaxSpreadCents: number;
  octaveSnapCents: number;
  octaveMinConfidence: number;
  octaveMinDurationS: number;
  missedCoverage: number;
  uncertainCoverage: number;
  aggregateMinEvaluableShare: number;
  extraMinDurationS: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  voicedConfidence: 0.5,
  voicedAboveNoiseDb: 12,
  reportConfidence: 0.55,
  searchBeforeS: 0.25,
  searchAfterS: 0.15,
  minVoicedRunS: 0.04,
  // Fast passages (16ths at ~90 bpm ≈ 170 ms) are judged on presence and central pitch only.
  shortNoteS: 0.25,
  attackWindowS: 0.03,
  consonantMaxS: 0.12,
  vowelLevelDb: 6,
  attackOnTargetCents: 30,
  // Reaching the acceptable band counts as settled (a steady +25 cent note is acceptable).
  convergenceToleranceCents: 30,
  convergenceHoldS: 0.08,
  // A pop scoop (attack 30–50 cents off, corrected within 100–200 ms) is normal.
  convergenceOkS: 0.2,
  legatoSlideSPerSemitone: 0.03,
  // Pedagogical bands for pop/choir practice: 0–15 in tune, 15–30 acceptable, 30–50 to fix,
  // > 50 off. Not universal perception limits; in close a cappella harmony 15–20 cents already
  // beat, and just-intonation thirds differ from equal temperament by ~14 cents.
  sustainInTuneCents: 15,
  sustainAcceptableCents: 30,
  sustainClearCents: 50,
  driftMinSustainS: 0.6,
  driftReportCents: 25,
  onsetInTimeMs: 60,
  onsetClearMs: 150,
  earlyReleaseMs: 150,
  earlyReleaseMinNoteS: 0.5,
  heldIntoRestMs: 200,
  neighbourMinCents: 70,
  neighbourSnapCents: 35,
  neighbourMaxSpreadCents: 30,
  octaveSnapCents: 50,
  octaveMinConfidence: 0.8,
  octaveMinDurationS: 0.2,
  missedCoverage: 0.2,
  uncertainCoverage: 0.5,
  aggregateMinEvaluableShare: 0.6,
  extraMinDurationS: 0.3,
};

export type Strictness = "relaxed" | "normal" | "demanding";

export const STRICTNESS_FACTOR: Record<Strictness, number> = {
  relaxed: 1.5,
  normal: 1,
  demanding: 0.7,
};

/**
 * A comma as taught in French solfège: a ninth of a whole tone (200/9 ≈ 22.2 cents).
 * Kept to read takes saved when the tolerance was set in commas (before 2026-11-11).
 */
export const COMMA_CENTS = 200 / 9;
/**
 * Pitch tolerance setting, in cents (04 §7): the "acceptable" limit of a held note. The other
 * bands follow it (in tune = half, to fix = 5/3). 30 cents suits amateur choir practice.
 */
export const DEFAULT_PITCH_TOLERANCE_CENTS = 30;
export const PITCH_TOLERANCE_CENTS_MIN = 10;
export const PITCH_TOLERANCE_CENTS_MAX = 60;
export const PITCH_TOLERANCE_CENTS_STEP = 5;

/**
 * Thresholds for a strictness preset and a pitch tolerance (04 §7).
 *
 * With `pitchToleranceCents`, the acceptable band is ±that many cents and the other pitch bands
 * (in tune, to fix, attack, convergence, drift) keep their ratio to it; the preset then only
 * scales the timing bands. Without it (takes recorded before the setting existed), the preset
 * scales both, as it used to.
 */
export function thresholdsFor(
  strictness: Strictness,
  pitchToleranceCents?: number,
  base: Thresholds = DEFAULT_THRESHOLDS,
): Thresholds {
  const f = STRICTNESS_FACTOR[strictness] ?? 1;
  const p =
    pitchToleranceCents !== undefined && Number.isFinite(pitchToleranceCents)
      ? pitchToleranceCents / base.sustainAcceptableCents
      : f;
  return {
    ...base,
    attackOnTargetCents: base.attackOnTargetCents * p,
    convergenceToleranceCents: base.convergenceToleranceCents * p,
    convergenceOkS: base.convergenceOkS * f,
    sustainInTuneCents: base.sustainInTuneCents * p,
    sustainAcceptableCents: base.sustainAcceptableCents * p,
    sustainClearCents: base.sustainClearCents * p,
    driftReportCents: base.driftReportCents * p,
    onsetInTimeMs: base.onsetInTimeMs * f,
    onsetClearMs: base.onsetClearMs * f,
    earlyReleaseMs: base.earlyReleaseMs * f,
    heldIntoRestMs: base.heldIntoRestMs * f,
  };
}
