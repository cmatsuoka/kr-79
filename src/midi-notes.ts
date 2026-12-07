/**
 * The engine's krypton_instr values, in the order of krypton.h. The library
 * imposes no note map, so the mapping from MIDI notes to these voices lives
 * here.
 */
export const KRYPTON_INSTRUMENT = {
  BASS_DRUM: 0,
  SNARE: 1,
  CYMBAL: 2,
  CLOSED_HAT: 3,
  OPEN_HAT: 4,
  LOW_CONGA: 5,
  HIGH_CONGA: 6,
  BASS_TOM: 7,
  TOM_TOM: 8,
  RIMSHOT: 9,
  CLAVES: 10,
  COWBELL: 11,
} as const;

export type KryptonInstrument =
  (typeof KRYPTON_INSTRUMENT)[keyof typeof KRYPTON_INSTRUMENT];

/**
 * The General MIDI percussion map, folded onto the twelve voices of the
 * machine. General MIDI Level 1 puts the kit on notes 35-81; the Level 2
 * extensions (27-34 and 82-87) are included where they have a close voice.
 * Several notes share a voice because the machine has fewer instruments than
 * a General MIDI kit.
 *
 * The machine has no velocity control: every note-on with a non-zero velocity
 * triggers its voice at the fixed hardware level.
 */
export const GM_DRUM_MAP: ReadonlyMap<number, KryptonInstrument> = new Map<
  number,
  KryptonInstrument
>([
  // GM2 percussion extensions below the GM1 kit.
  [27, KRYPTON_INSTRUMENT.CLAVES], // High Q
  [28, KRYPTON_INSTRUMENT.SNARE], // Slap
  [29, KRYPTON_INSTRUMENT.CLAVES], // Scratch Push
  [30, KRYPTON_INSTRUMENT.CLAVES], // Scratch Pull
  [31, KRYPTON_INSTRUMENT.RIMSHOT], // Sticks
  [32, KRYPTON_INSTRUMENT.RIMSHOT], // Square Click
  [33, KRYPTON_INSTRUMENT.RIMSHOT], // Metronome Click
  [34, KRYPTON_INSTRUMENT.COWBELL], // Metronome Bell

  // General MIDI Level 1 drum kit, notes 35-81.
  [35, KRYPTON_INSTRUMENT.BASS_DRUM], // Acoustic Bass Drum
  [36, KRYPTON_INSTRUMENT.BASS_DRUM], // Bass Drum 1
  [37, KRYPTON_INSTRUMENT.RIMSHOT], // Side Stick
  [38, KRYPTON_INSTRUMENT.SNARE], // Acoustic Snare
  [39, KRYPTON_INSTRUMENT.SNARE], // Hand Clap
  [40, KRYPTON_INSTRUMENT.SNARE], // Electric Snare
  [41, KRYPTON_INSTRUMENT.BASS_TOM], // Low Floor Tom
  [42, KRYPTON_INSTRUMENT.CLOSED_HAT], // Closed Hi-Hat
  [43, KRYPTON_INSTRUMENT.BASS_TOM], // High Floor Tom
  [44, KRYPTON_INSTRUMENT.CLOSED_HAT], // Pedal Hi-Hat
  [45, KRYPTON_INSTRUMENT.TOM_TOM], // Low Tom
  [46, KRYPTON_INSTRUMENT.OPEN_HAT], // Open Hi-Hat
  [47, KRYPTON_INSTRUMENT.TOM_TOM], // Low-Mid Tom
  [48, KRYPTON_INSTRUMENT.TOM_TOM], // Hi-Mid Tom
  [49, KRYPTON_INSTRUMENT.CYMBAL], // Crash Cymbal 1
  [50, KRYPTON_INSTRUMENT.TOM_TOM], // High Tom
  [51, KRYPTON_INSTRUMENT.CYMBAL], // Ride Cymbal 1
  [52, KRYPTON_INSTRUMENT.CYMBAL], // Chinese Cymbal
  [53, KRYPTON_INSTRUMENT.COWBELL], // Ride Bell
  [54, KRYPTON_INSTRUMENT.RIMSHOT], // Tambourine
  [55, KRYPTON_INSTRUMENT.CYMBAL], // Splash Cymbal
  [56, KRYPTON_INSTRUMENT.COWBELL], // Cowbell
  [57, KRYPTON_INSTRUMENT.CYMBAL], // Crash Cymbal 2
  [58, KRYPTON_INSTRUMENT.CLAVES], // Vibraslap
  [59, KRYPTON_INSTRUMENT.CYMBAL], // Ride Cymbal 2
  [60, KRYPTON_INSTRUMENT.HIGH_CONGA], // Hi Bongo
  [61, KRYPTON_INSTRUMENT.LOW_CONGA], // Low Bongo
  [62, KRYPTON_INSTRUMENT.HIGH_CONGA], // Mute Hi Conga
  [63, KRYPTON_INSTRUMENT.HIGH_CONGA], // Open Hi Conga
  [64, KRYPTON_INSTRUMENT.LOW_CONGA], // Low Conga
  [65, KRYPTON_INSTRUMENT.HIGH_CONGA], // High Timbale
  [66, KRYPTON_INSTRUMENT.LOW_CONGA], // Low Timbale
  [67, KRYPTON_INSTRUMENT.COWBELL], // High Agogo
  [68, KRYPTON_INSTRUMENT.COWBELL], // Low Agogo
  [69, KRYPTON_INSTRUMENT.CLAVES], // Cabasa
  [70, KRYPTON_INSTRUMENT.CLAVES], // Maracas
  [71, KRYPTON_INSTRUMENT.CLAVES], // Short Whistle
  [72, KRYPTON_INSTRUMENT.CLAVES], // Long Whistle
  [73, KRYPTON_INSTRUMENT.CLAVES], // Short Guiro
  [74, KRYPTON_INSTRUMENT.CLAVES], // Long Guiro
  [75, KRYPTON_INSTRUMENT.CLAVES], // Claves
  [76, KRYPTON_INSTRUMENT.CLAVES], // Hi Wood Block
  [77, KRYPTON_INSTRUMENT.CLAVES], // Low Wood Block
  [78, KRYPTON_INSTRUMENT.CLAVES], // Mute Cuica
  [79, KRYPTON_INSTRUMENT.CLAVES], // Open Cuica
  [80, KRYPTON_INSTRUMENT.COWBELL], // Mute Triangle
  [81, KRYPTON_INSTRUMENT.COWBELL], // Open Triangle

  // GM2 percussion extensions above the GM1 kit.
  [82, KRYPTON_INSTRUMENT.CLAVES], // Shaker
  [83, KRYPTON_INSTRUMENT.COWBELL], // Jingle Bell
  [84, KRYPTON_INSTRUMENT.COWBELL], // Belltree
  [85, KRYPTON_INSTRUMENT.CLAVES], // Castanets
  [86, KRYPTON_INSTRUMENT.BASS_DRUM], // Mute Surdo
  [87, KRYPTON_INSTRUMENT.BASS_DRUM], // Open Surdo
]);

/** The voice for a General MIDI percussion note, or undefined if unmapped. */
export function instrumentForNote(
  note: number,
): KryptonInstrument | undefined {
  return GM_DRUM_MAP.get(note);
}
