/**
 * The A/B/C buttons of a rhythm group, as a bit mask. Bit 0 is A, bit 1 is B
 * and bit 2 is C, so several buttons can be held at once. The engine resolves
 * a mixed mask to the highest bank (C before B before A), as the panel's
 * priority chain does. Zero is the unlatched state: no A/B/C button is pressed,
 * which selects the group's bank 0 intro/fill-in loop.
 */
export type Variation = number;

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
export const VARIATION_NONE = 0x00;
export const VARIATION_A = 0x01;
export const VARIATION_B = 0x02;
export const VARIATION_C = 0x04;
export const VARIATION_MASK = VARIATION_A | VARIATION_B | VARIATION_C;

/** The single-button mask of the A/B/C button at `index` (0..2). */
export function variationBit(index: number): Variation {
  return index === 0 ? VARIATION_A : index === 1 ? VARIATION_B : VARIATION_C;
}

/** The index (0..2) of the winning bank in a mask, or -1 when none is held. */
export function variationIndex(mask: Variation): number {
  if ((mask & VARIATION_C) !== 0) {
    return 2;
  }
  if ((mask & VARIATION_B) !== 0) {
    return 1;
  }
  if ((mask & VARIATION_A) !== 0) {
    return 0;
  }
  return -1;
}

/** The single bank the engine resolves a mask to, or VARIATION_NONE. */
export function variationWinner(mask: Variation): Variation {
  const index = variationIndex(mask);
  return index < 0 ? VARIATION_NONE : variationBit(index);
}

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
  groupButtons: number;
  variationButtons: Variation;
  running: boolean;
  lamps: number;
  stepCount: number;
  beatsPerMeasure: number;
  phase: number;
  step: number;
  stepLength: number;
}

export const INITIAL_PANEL_STATE: PanelState = {
  group: 13,
  variation: VARIATION_A,
  groupButtons: 1 << 13,
  variationButtons: VARIATION_A,
  running: false,
  lamps: 0,
  stepCount: 32,
  beatsPerMeasure: 4,
  phase: 0,
  step: 0,
  stepLength: 32,
};

export type EngineCommand =
  | { type: 'start' }
  | { type: 'stop' }
  | { type: 'selectGroups'; buttons: number; variation: Variation }
  | { type: 'variation'; variation: Variation }
  | { type: 'introFill' }
  | { type: 'tempo'; bpm: number }
  | { type: 'externalClock'; on: boolean; bpm?: number }
  | { type: 'clockTick' }
  | { type: 'swing'; value: number }
  | { type: 'swingMode'; mode: number }
  | { type: 'masterVolume'; value: number }
  | { type: 'groupVolume'; group: number; value: number }
  | { type: 'groupPan'; group: number; value: number }
  | { type: 'groupReverbSend'; group: number; value: number }
  | { type: 'trigger'; instrument: number }
  | { type: 'sync' };

export type EngineEvent =
  | { type: 'ready' }
  | { type: 'panel'; state: PanelState }
  | { type: 'sounding'; on: boolean }
  | { type: 'error'; message: string };
