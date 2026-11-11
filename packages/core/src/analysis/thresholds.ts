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
  sustainInTuneCents: number;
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
  shortNoteS: 0.15,
  attackWindowS: 0.03,
  consonantMaxS: 0.12,
  vowelLevelDb: 6,
  attackOnTargetCents: 30,
  convergenceToleranceCents: 25,
  convergenceHoldS: 0.08,
  convergenceOkS: 0.15,
  sustainInTuneCents: 20,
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
 * Pitch tolerance is set in commas in the settings (04 §7).
 */
export const COMMA_CENTS = 200 / 9;
/** ±1 comma: realistic "in tune" band for amateur choir practice. */
export const DEFAULT_PITCH_TOLERANCE_COMMAS = 1;
export const PITCH_TOLERANCE_COMMAS_MIN = 0.5;
export const PITCH_TOLERANCE_COMMAS_MAX = 3;
export const PITCH_TOLERANCE_COMMAS_STEP = 0.25;

/**
 * Thresholds for a strictness preset and a pitch tolerance (04 §7).
 *
 * With `pitchToleranceCommas`, the in-tune band is ±that many commas and the other pitch bands
 * (attack, convergence, clear deviation, drift) keep their ratio to it; the preset then only
 * scales the timing bands. Without it (takes recorded before the setting existed), the preset
 * scales both, as it used to.
 */
export function thresholdsFor(
  strictness: Strictness,
  pitchToleranceCommas?: number,
  base: Thresholds = DEFAULT_THRESHOLDS,
): Thresholds {
  const f = STRICTNESS_FACTOR[strictness] ?? 1;
  const p =
    pitchToleranceCommas !== undefined && Number.isFinite(pitchToleranceCommas)
      ? (pitchToleranceCommas * COMMA_CENTS) / base.sustainInTuneCents
      : f;
  return {
    ...base,
    attackOnTargetCents: base.attackOnTargetCents * p,
    convergenceToleranceCents: base.convergenceToleranceCents * p,
    convergenceOkS: base.convergenceOkS * f,
    sustainInTuneCents: base.sustainInTuneCents * p,
    sustainClearCents: base.sustainClearCents * p,
    driftReportCents: base.driftReportCents * p,
    onsetInTimeMs: base.onsetInTimeMs * f,
    onsetClearMs: base.onsetClearMs * f,
    earlyReleaseMs: base.earlyReleaseMs * f,
    heldIntoRestMs: base.heldIntoRestMs * f,
  };
}
