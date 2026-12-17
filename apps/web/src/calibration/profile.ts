/** Calibration profiles (I07): measured, estimated and manual values kept separate. */
import { db, STORE_PROFILES } from "../storage/db";

export interface CalibrationProfile {
  id: string;
  inputDeviceId: string;
  inputLabel: string;
  sampleRate: number;
  browser: string;
  createdAt: number;
  appVersion: string;
  bluetooth: boolean;
  /** Measured device round trip (acoustic loopback). */
  roundTrip: { ms: number; spreadMs: number; accepted: number; total: number } | null;
  /** Measured singer offset on clicks (reported, not applied). */
  singerOffset: { ms: number; spreadMs: number; accepted: number } | null;
  /** Browser hints only. */
  estimatedMs: number;
  /** By-ear adjustment added to the latency. */
  manualAdjustMs: number;
  manualConfirmed: boolean;
  /** Audio/visual offset (moves drawing only). */
  avOffsetMs: number;
  avSource: "manual" | "none";
  /** Input check results. */
  input: {
    noiseFloorDb: number;
    peakDb: number;
    voicedShare: number;
    medianConfidence: number;
  } | null;
}

export const APP_VERSION = "0.1.0";

export function browserName(): string {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return "Edge";
  if (/Firefox\//.test(ua)) return "Firefox";
  if (/CriOS|Chrome\//.test(ua)) return /Android/.test(ua) ? "Chrome Android" : "Chrome";
  if (/Safari\//.test(ua)) return /iPhone|iPad/.test(ua) ? "Safari iOS" : "Safari";
  return "Other";
}

export function profileKey(inputDeviceId: string, sampleRate: number): string {
  return `${inputDeviceId || "default"}|${sampleRate}|${browserName()}`;
}

export function latencyMs(p: CalibrationProfile): number {
  return (p.roundTrip ? p.roundTrip.ms : p.estimatedMs) + p.manualAdjustMs;
}

/** Timing verdicts are only given with a measured round trip or a confirmed by-ear check. */
export function isCalibrated(p: CalibrationProfile | null): boolean {
  return !!p && (p.roundTrip !== null || p.manualConfirmed);
}

export async function loadProfile(
  inputDeviceId: string,
  sampleRate: number,
  inputLabel = "",
): Promise<CalibrationProfile | null> {
  try {
    const p = await db.get<CalibrationProfile>(
      STORE_PROFILES,
      profileKey(inputDeviceId, sampleRate),
    );
    if (p || !inputLabel) return p ?? null;
    // The browser renews device ids (e.g. after a reset of the site's permissions): a profile of a
    // mic of the same name, rate and browser is the same mic; keep it under the new id.
    const same = (await db.all<CalibrationProfile>(STORE_PROFILES))
      .filter(
        (x) =>
          x.inputLabel === inputLabel && x.sampleRate === sampleRate && x.browser === browserName(),
      )
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    if (!same) return null;
    const moved = { ...same, id: profileKey(inputDeviceId, sampleRate), inputDeviceId };
    await db.put(STORE_PROFILES, moved);
    return moved;
  } catch {
    return null;
  }
}

export async function saveProfile(p: CalibrationProfile): Promise<void> {
  await db.put(STORE_PROFILES, p);
}

export async function listProfiles(): Promise<CalibrationProfile[]> {
  try {
    return await db.all<CalibrationProfile>(STORE_PROFILES);
  } catch {
    return [];
  }
}

export async function deleteProfile(id: string): Promise<void> {
  await db.delete(STORE_PROFILES, id);
}

export function emptyProfile(
  inputDeviceId: string,
  inputLabel: string,
  sampleRate: number,
  estimatedMs: number,
  bluetooth: boolean,
): CalibrationProfile {
  return {
    id: profileKey(inputDeviceId, sampleRate),
    inputDeviceId,
    inputLabel,
    sampleRate,
    browser: browserName(),
    createdAt: Date.now(),
    appVersion: APP_VERSION,
    bluetooth,
    roundTrip: null,
    singerOffset: null,
    estimatedMs,
    manualAdjustMs: 0,
    manualConfirmed: false,
    avOffsetMs: 0,
    avSource: "none",
    input: null,
  };
}
