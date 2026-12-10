import type { KryptonEngine } from './audio/engine';
import { instrumentForNote } from './midi-notes';

const NOTE_ON = 0x90;
const START = 0xfa;
const CONTINUE = 0xfb;
const STOP = 0xfc;
const CLOCK_PULSE = 0xf8;

/** The clock pulses MIDI counts on a quarter note. */
const PULSES_PER_QUARTER = 24;
/** How many pulse gaps one tempo estimate averages over. */
const WINDOW_PULSES = 24;
/** A gap longer than this is a pause of the clock, not a tempo. */
const MAX_PULSE_MS = 104;
/** How long an input stays the clock input after its last pulse. */
const CLOCK_IDLE_MS = 2000;

type MidiMessageHandler = (event: MIDIMessageEvent) => void;

/** What the panel does with the transport and tempo of the clock. */
export interface MidiClockHandlers {
  onPulse: () => void;
  onStart: () => void;
  onStop: () => void;
  /** The clock tempo in BPM, or zero while it says nothing usable. */
  onTempo: (bpm: number) => void;
}

/**
 * Drives the engine from every connected MIDI input. The MIDI button opens
 * the access and attaches each input; a port that appears while the button
 * is on is attached too. Note-on messages trigger the mapped voice.
 *
 * The transport starts and stops on the system messages. When the clock sync
 * is on, the timing clock pulses are handed to the panel, which steps the
 * engine at the clock's own grid; the transport messages go to the panel as
 * well, because a sync follower only plays once it has been armed.
 */
export class MidiController {
  private readonly engine: KryptonEngine;
  private readonly handlers = new Map<MIDIInput, MidiMessageHandler>();
  private access: MIDIAccess | null = null;
  private enabled = false;
  private syncEnabled = false;
  private clockHandlers: MidiClockHandlers | null = null;
  private readonly changedListeners = new Set<() => void>();

  private byArrival = false;
  private clockInput: MIDIInput | null = null;
  private readonly inputPulseSeen = new Map<MIDIInput, number>();
  private lastPulse = -1;
  private windowMs = 0;
  private windowCount = 0;
  private sentTempo = -1;

  constructor(engine: KryptonEngine) {
    this.engine = engine;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  get isSyncEnabled(): boolean {
    return this.syncEnabled;
  }

  /** The number of inputs the controller is listening to. */
  get deviceCount(): number {
    return this.handlers.size;
  }

  /** The names of the inputs the controller is listening to. */
  get deviceNames(): string[] {
    return Array.from(this.handlers.keys(), (input) => input.name ?? 'MIDI input');
  }

  onChange(listener: () => void): () => void {
    this.changedListeners.add(listener);
    return () => {
      this.changedListeners.delete(listener);
    };
  }

  /** Install the panel's clock callbacks, or remove them. */
  setClockHandlers(handlers: MidiClockHandlers | null): void {
    this.clockHandlers = handlers;
  }

  async enable(): Promise<void> {
    if (this.enabled) {
      return;
    }
    if (typeof navigator.requestMIDIAccess !== 'function') {
      throw new Error('this browser does not support the Web MIDI API');
    }

    const access =
      this.access ??
      (await navigator.requestMIDIAccess({ sysex: false }));
    this.access = access;
    this.enabled = true;
    access.onstatechange = () => this.onStateChange();
    this.reconcileInputs();
    this.notify();
  }

  disable(): void {
    if (!this.enabled) {
      return;
    }
    this.enabled = false;
    this.syncEnabled = false;
    this.resetClock();
    if (this.access !== null) {
      this.access.onstatechange = null;
    }
    this.disconnectAll();
    this.notify();
  }

  /** Follow the timing clock of the attached inputs. MIDI must be on. */
  enableSync(): void {
    if (!this.enabled) {
      throw new Error('MIDI is off');
    }
    if (this.syncEnabled) {
      return;
    }
    this.syncEnabled = true;
    this.resetClock();
    this.notify();
  }

  /** Stop following the timing clock. */
  disableSync(): void {
    if (!this.syncEnabled) {
      return;
    }
    this.syncEnabled = false;
    this.resetClock();
    this.notify();
  }

  /**
   * Listen to every input the browser exposes, not just the one that
   * happened to be first. Called at enable and whenever the port list
   * changes, so a device that appears later joins and a removed one leaves.
   */
  private reconcileInputs(): void {
    const inputs = this.access?.inputs;
    if (inputs === undefined) {
      return;
    }
    const available = new Set<MIDIInput>();
    for (const input of inputs.values()) {
      available.add(input);
      this.attach(input);
    }
    for (const input of Array.from(this.handlers.keys())) {
      if (!available.has(input)) {
        this.detach(input);
      }
    }
  }

  private disconnectAll(): void {
    for (const [input, handler] of this.handlers) {
      input.removeEventListener('midimessage', handler);
    }
    this.handlers.clear();
  }

  private attach(input: MIDIInput): void {
    if (this.handlers.has(input)) {
      return;
    }
    const handler: MidiMessageHandler = (event) => {
      this.onMessage(event);
    };
    this.handlers.set(input, handler);
    input.addEventListener('midimessage', handler);
    // Every input is opened, so a port that does not auto-open on the first
    // listener still starts delivering messages. Opening is best effort: an
    // implementation that rejects it still receives through the listener.
    try {
      const opening = input.open?.();
      void opening?.catch(() => undefined);
    } catch {
      // Some implementations open implicitly and have no usable open().
    }
  }

  private detach(input: MIDIInput): void {
    const handler = this.handlers.get(input);
    if (handler === undefined) {
      return;
    }
    input.removeEventListener('midimessage', handler);
    this.handlers.delete(input);
    this.inputPulseSeen.delete(input);
    if (this.clockInput === input) {
      this.clockInput = null;
    }
  }

  private onStateChange(): void {
    if (!this.enabled) {
      return;
    }
    this.reconcileInputs();
    this.notify();
  }

  private onMessage(event: MIDIMessageEvent): void {
    const data = event.data;
    if (data === null || data.length === 0) {
      return;
    }
    const status = data[0] ?? 0;
    if (status >= 0xf0) {
      this.onSystemMessage(status, event);
      return;
    }
    const type = status & 0xf0;
    if (type !== NOTE_ON) {
      return;
    }
    // A note-on with velocity zero is a note-off in all but name.
    const velocity = data[2] ?? 0;
    if (velocity === 0) {
      return;
    }
    const instrument = instrumentForNote(data[1] ?? -1);
    if (instrument !== undefined) {
      this.engine.trigger(instrument);
    }
  }

  private onSystemMessage(status: number, event: MIDIMessageEvent): void {
    if (status === CLOCK_PULSE) {
      if (this.syncEnabled) {
        this.readPulse(event, event.target as MIDIInput | null);
      }
      return;
    }
    const clock = this.syncEnabled;
    if (status === START || status === CONTINUE) {
      if (clock) {
        this.clockHandlers?.onStart();
      } else {
        void this.engine.start();
      }
    } else if (status === STOP) {
      if (clock) {
        this.clockHandlers?.onStop();
      } else {
        this.engine.stop();
      }
    }
  }

  /** One timing clock pulse: a twenty-fourth of a quarter note. */
  private readPulse(event: MIDIMessageEvent, input: MIDIInput | null): void {
    const stamp = event.timeStamp;
    let time = stamp;
    if (!Number.isFinite(time) || time <= 0) {
      // No usable timestamp: read by arrival, and rebuild the estimate so
      // a clock that changes its mind is never read across the switch.
      if (!this.byArrival) {
        this.byArrival = true;
        this.windowMs = 0;
        this.windowCount = 0;
        this.lastPulse = -1;
      }
      time = performance.now();
    }

    // The clock is followed on one input: the first input that sends a pulse
    // latches it, and the pulses of the other inputs are left unread. An
    // input whose pulses stopped no longer holds the clock, so a paused
    // leader hands the following over to the live one.
    const previous = this.lastPulse;
    if (input !== null) {
      this.inputPulseSeen.set(input, time);
      const latched = this.clockInput;
      if (
        latched === null ||
        (input !== latched &&
          time - (this.inputPulseSeen.get(latched) ?? -Infinity) >
            CLOCK_IDLE_MS)
      ) {
        this.clockInput = input;
      } else if (input !== latched) {
        return;
      }
    }

    this.lastPulse = time;
    this.clockHandlers?.onPulse();

    const gap = previous >= 0 ? time - previous : -1;
    if (gap <= 0) {
      return;
    }
    if (gap > MAX_PULSE_MS) {
      this.onTempoMissing();
      return;
    }
    this.windowMs += gap;
    this.windowCount += 1;
    if (this.windowCount < WINDOW_PULSES) {
      return;
    }
    const quarter =
      (this.windowMs / 1000) * (PULSES_PER_QUARTER / this.windowCount);
    this.windowMs = 0;
    this.windowCount = 0;
    if (quarter < 0.03 || quarter > 2.0) {
      this.onTempoMissing();
      return;
    }
    const bpm = 60 / quarter;
    const rounded = Math.round(bpm);
    if (rounded !== this.sentTempo) {
      this.sentTempo = rounded;
      this.clockHandlers?.onTempo(rounded);
    }
  }

  private onTempoMissing(): void {
    this.windowMs = 0;
    this.windowCount = 0;
    if (this.sentTempo !== -1) {
      this.sentTempo = -1;
      this.clockHandlers?.onTempo(0);
    }
  }

  private resetClock(): void {
    this.byArrival = false;
    this.clockInput = null;
    this.inputPulseSeen.clear();
    this.lastPulse = -1;
    this.windowMs = 0;
    this.windowCount = 0;
    this.sentTempo = -1;
  }

  private notify(): void {
    for (const listener of this.changedListeners) {
      listener();
    }
  }
}
