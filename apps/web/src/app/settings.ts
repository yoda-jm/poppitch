import { useSyncExternalStore } from "react";
import { DEFAULT_PITCH_TOLERANCE_CENTS, type Strictness } from "@poppitch/core";

/** Per-device preferences (small, non-critical: localStorage, wrapped in try/catch). */
export interface Settings {
  strictness: Strictness;
  /** "Acceptable" limit of a held note, ± cents (04 §7); in tune is half of it. */
  pitchToleranceCents: number;
  keepTakeAudio: boolean;
  inputDeviceId: string | null;
  /** Name of the chosen mic: finds it again when the browser renews its ids. */
  inputDeviceLabel: string | null;
  showCents: boolean;
  showLyrics: boolean;
  showTargets: boolean;
  countInBars: number;
  /** Before a check, give the first note to sing (held), then the count-in. */
  firstNoteCue: boolean;
  metronome: boolean;
  partVolume: number;
  othersVolume: number;
  metronomeVolume: number;
  lastSongId: string | null;
  lastPartBySong: Record<string, string>;
  welcomed: boolean;
  storageNoticeSeen: boolean;
  timeZoom: number;
  /** Chosen playback speed, 0.5–1 by steps of 0.05. */
  playbackRate: number;
  /** In a loop, speed up one step per pass until 100 %. */
  progressiveLoop: boolean;
  /** Own recorded voice level when replaying a take (with the other parts). */
  replayVoiceVolume: number;
}

const DEFAULTS: Settings = {
  strictness: "normal",
  pitchToleranceCents: DEFAULT_PITCH_TOLERANCE_CENTS,
  keepTakeAudio: false,
  inputDeviceId: null,
  inputDeviceLabel: null,
  showCents: false,
  showLyrics: true,
  showTargets: true,
  countInBars: 1,
  firstNoteCue: true,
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
    if (raw) {
      // Tolerance used to be in commas with another meaning: the cents default replaces it.
      const { pitchToleranceCommas: _old, ...rest } = JSON.parse(raw) as Partial<Settings> & {
        pitchToleranceCommas?: number;
      };
      return { ...DEFAULTS, ...rest };
    }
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
