import type { KryptonEngine } from './audio/engine';
import { instrumentForNote } from './midi-notes';

const NOTE_ON = 0x90;
const START = 0xfa;
const CONTINUE = 0xfb;
const STOP = 0xfc;

type MidiMessageHandler = (event: MIDIMessageEvent) => void;

/**
 * Drives the engine from every connected MIDI input. The MIDI button opens
 * the access and attaches each input; a port that appears while the button
 * is on is attached too. Note-on messages trigger the mapped voice, and the
 * transport messages start and stop the sequencer.
 */
export class MidiController {
  private readonly engine: KryptonEngine;
  private readonly handlers = new Map<MIDIInput, MidiMessageHandler>();
  private access: MIDIAccess | null = null;
  private enabled = false;
  private readonly changedListeners = new Set<() => void>();

  constructor(engine: KryptonEngine) {
    this.engine = engine;
  }

  get isEnabled(): boolean {
    return this.enabled;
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
    if (this.access !== null) {
      this.access.onstatechange = null;
    }
    this.disconnectAll();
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
    if (status >= START) {
      this.onSystemMessage(status);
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

  private onSystemMessage(status: number): void {
    if (status === START || status === CONTINUE) {
      void this.engine.start();
    } else if (status === STOP) {
      this.engine.stop();
    }
  }

  private notify(): void {
    for (const listener of this.changedListeners) {
      listener();
    }
  }
}
