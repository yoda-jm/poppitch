import { useSyncExternalStore } from "react";
import { DEFAULT_PITCH_TOLERANCE_COMMAS, type Strictness } from "@poppitch/core";

/** Per-device preferences (small, non-critical: localStorage, wrapped in try/catch). */
export interface Settings {
  strictness: Strictness;
  /** In-tune band, ± this many commas (04 §7). */
  pitchToleranceCommas: number;
  keepTakeAudio: boolean;
  inputDeviceId: string | null;
  showCents: boolean;
  showLyrics: boolean;
  showTargets: boolean;
  countInBars: number;
  metronome: boolean;
  partVolume: number;
  othersVolume: number;
  metronomeVolume: number;
  lastSongId: string | null;
  lastPartBySong: Record<string, string>;
  welcomed: boolean;
  storageNoticeSeen: boolean;
  timeZoom: number;
  /** Chosen playback speed (1, or a slowed render's rate). */
  playbackRate: number;
  /** In a loop, speed up one step per pass until 100 %. */
  progressiveLoop: boolean;
  /** Own recorded voice level when replaying a take (with the other parts). */
  replayVoiceVolume: number;
}

const DEFAULTS: Settings = {
  strictness: "normal",
  pitchToleranceCommas: DEFAULT_PITCH_TOLERANCE_COMMAS,
  keepTakeAudio: false,
  inputDeviceId: null,
  showCents: false,
  showLyrics: true,
  showTargets: true,
  countInBars: 1,
  metronome: false,
  partVolume: 0.9,
  othersVolume: 0.8,
  metronomeVolume: 0.6,
  lastSongId: null,
  lastPartBySong: {},
  welcomed: false,
  storageNoticeSeen: false,
  timeZoom: 1,
  playbackRate: 1,
  progressiveLoop: false,
  replayVoiceVolume: 1,
};

const KEY = "poppitch.settings.v1";
let state: Settings = load();
const listeners = new Set<() => void>();

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch {
    // storage unavailable
  }
  return { ...DEFAULTS };
}

export function getSettings(): Settings {
  return state;
}

export function updateSettings(patch: Partial<Settings>): void {
  state = { ...state, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
  for (const l of listeners) l();
}

export function resetSettings(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
  state = { ...DEFAULTS };
  for (const l of listeners) l();
}

export function useSettings(): Settings {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}
