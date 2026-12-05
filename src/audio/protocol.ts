/**
 * The A/B/C bank of a rhythm group. `3` is the unlatched state: no A/B/C
 * button is pressed, which selects the group's bank 0 intro/fill-in loop.
 */
export type Variation = 0 | 1 | 2 | 3;

/**
 * The sixteen front-panel rhythm groups, in the engine's panel order. The
 * upper row of the key bed is groups 9-16 and the lower row is groups 1-8.
 */
export const GROUP_NAMES: ReadonlyArray<readonly [string, string, string]> = [
  ['WALTZ', 'JAZZ\nWALTZ', 'ROCK WALTZ'],
  ['BALLAD 1', 'BALLAD 2', 'BALLAD 3'],
  ['5/4 BEAT 1', '5/4 BEAT 2', '5/4 BEAT 3'],
  ['MAMBO', 'RUMBA', 'BEGUINE'],
  ['POPS 1', 'POPS 2', 'POPS 3'],
  ['ROCK 4', 'ROCK 5', 'ROCK 6'],
  ['ROCK 10', 'ROCK 11', 'ROCK 12'],
  ['DISCO 4', 'DISCO 5', 'DISCO 6'],
  ['FOXTROT', 'SHUFFLE', 'MARCH'],
  ['SWING 1', 'SWING 2', 'SWING 3'],
  ['BOSSA\nNOVA 1', 'BOSSA\nNOVA 2', 'BOSSA\nNOVA 3'],
  ['CHACHA', 'SAMBA', 'AFRO'],
  ['ENKA', 'TANGO', 'HABANERA'],
  ['ROCK 1', 'ROCK 2', 'ROCK 3'],
  ['ROCK 7', 'ROCK 8', 'ROCK 9'],
  ['DISCO 1', 'DISCO 2', 'DISCO 3'],
] as const;

export const GROUP_TITLES: ReadonlyArray<string> = GROUP_NAMES.map((names) =>
  names.join(' / '),
);

export const VOLUME_GROUP_NAMES: ReadonlyArray<string> = [
  'BASS DRUM',
  'SNARE DRUM',
  'CYMBAL',
  'HI-HAT',
  'TOMTOM\nCONGA',
  'RIM SHOT\nCOWBELL / CLAVES',
] as const;

export const VARIATION_NAMES: ReadonlyArray<string> = ['A', 'B', 'C'] as const;

/** No A/B/C button latched; the group's bank 0 intro/fill-in loop plays. */
export const VARIATION_NONE = 3;

export const UPPER_GROUPS: ReadonlyArray<number> = [8, 9, 10, 11, 12, 13, 14, 15];
export const LOWER_GROUPS: ReadonlyArray<number> = [0, 1, 2, 3, 4, 5, 6, 7];
export const GROUP_COUNT = GROUP_NAMES.length;

/** The upper and lower key-bed rows, in the reading order of the panel. */
export const GROUP_ROWS: ReadonlyArray<ReadonlyArray<number>> = [
  UPPER_GROUPS,
  LOWER_GROUPS,
];

export const Q16 = 65536;

/**
 * Schedule flag OR-ed into a rhythm selection: finish the current cycle on the
 * old pattern, then start the new one at its first step. The library's
 * KRYPTON_APPLY_NEXT_CYCLE, above the sixteen group bits.
 */
export const APPLY_NEXT_CYCLE = 0x10000;

/** The tempo range of the engine, in BPM. */
export const TEMPO_MIN = 38;
export const TEMPO_MAX = 380;

/** Knob position 0..1 -> tempo BPM, on a musical logarithmic taper. */
export function tempoFromKnob(position: number): number {
  const clamped = Math.min(1, Math.max(0, position));
  return Math.round(TEMPO_MIN * Math.pow(TEMPO_MAX / TEMPO_MIN, clamped));
}

/** Tempo BPM -> knob position 0..1, the inverse of tempoFromKnob(). */
export function knobFromTempo(bpm: number): number {
  const clamped = Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, bpm));
  return Math.log(clamped / TEMPO_MIN) / Math.log(TEMPO_MAX / TEMPO_MIN);
}

/**
 * Instrument knob position 0..1 -> group gain Q16. The taper is squared so
 * the useful part of the travel is wide; the top of the knob is 2.0x.
 */
export function groupGainFromKnob(position: number): number {
  const clamped = Math.min(1, Math.max(0, position));
  return Math.round(clamped * clamped * 2 * Q16);
}

/**
 * Master knob position 0..1 -> master volume Q16. The engine's master range
 * is 0..4; 1.0, its factory balance point, sits a quarter of the way in.
 */
export function masterFromKnob(position: number): number {
  const clamped = Math.min(1, Math.max(0, position));
  return Math.round(clamped * 4 * Q16);
}

export interface PanelState {
  group: number;
  variation: Variation;
  running: boolean;
  lamps: number;
  stepCount: number;
  beatsPerMeasure: number;
  step: number;
}

export const INITIAL_PANEL_STATE: PanelState = {
  group: 13,
  variation: 0,
  running: false,
  lamps: 0,
  stepCount: 32,
  beatsPerMeasure: 4,
  step: 0,
};

export type EngineCommand =
  | { type: 'start' }
  | { type: 'stop' }
  | { type: 'selectGroups'; buttons: number; variation: Variation }
  | { type: 'variation'; variation: Variation }
  | { type: 'introFill' }
  | { type: 'tempo'; bpm: number }
  | { type: 'swing'; value: number }
  | { type: 'swingMode'; mode: number }
  | { type: 'masterVolume'; value: number }
  | { type: 'groupVolume'; group: number; value: number }
  | { type: 'trigger'; instrument: number }
  | { type: 'sync' };

export type EngineEvent =
  | { type: 'ready' }
  | { type: 'panel'; state: PanelState }
  | { type: 'sounding'; on: boolean }
  | { type: 'error'; message: string };
