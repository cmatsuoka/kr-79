import wasmUrl from '../../build/krypton.wasm?url';
import workletUrl from './worklet.ts?worker&url';
import {
  GROUP_COUNT,
  INITIAL_PANEL_STATE,
  Q16,
  groupGainFromKnob,
  type EngineCommand,
  type EngineEvent,
  type PanelState,
  type Variation,
} from './protocol';

const FALLBACK_SAMPLE_RATE = 48000;

interface Settings {
  tempo: number;
  swing: number;
  swingMode: number;
  masterVolume: number;
  groupVolumes: number[];
  groupPans: number[];
  groupReverbSends: number[];
  fxEnabled: boolean;
}

function defaultSettings(): Settings {
  return {
    tempo: 120,
    // Middle travel is the classic 2:1 triplet (about 66% swing).
    swing: Math.round(0.5 * Q16),
    swingMode: 0,
    masterVolume: 2 * Q16,
    groupVolumes: Array.from({ length: GROUP_COUNT }, () =>
      groupGainFromKnob(0.72),
    ),
    groupPans: Array.from({ length: GROUP_COUNT }, () => Math.round(0.5 * Q16)),
    groupReverbSends: Array.from({ length: GROUP_COUNT }, () => 0),
    fxEnabled: false,
  };
}

function workletUnavailableReason(): string | null {
  if (typeof AudioWorkletNode === 'undefined') {
    return 'this browser does not support the Web Audio worklet';
  }
  if (!window.isSecureContext) {
    return 'the Web Audio worklet needs a secure context — open the app on http://localhost:5173 or over HTTPS';
  }
  return null;
}

export class KryptonEngine {
  private context: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private starting: Promise<void> | null = null;
  private fatal: Error | null = null;
  private pending: EngineCommand[] = [];
  private settings = defaultSettings();
  private externalClockOn = false;
  private panelState: PanelState = { ...INITIAL_PANEL_STATE };
  private panelListeners = new Set<(state: PanelState) => void>();
  private errorListeners = new Set<(message: string) => void>();
  private soundingListeners = new Set<(on: boolean) => void>();

  constructor() {
    const unsupported = workletUnavailableReason();
    if (unsupported !== null) {
      this.fatal = new Error(unsupported);
    }
  }

  get unavailable(): string | null {
    return this.fatal?.message ?? null;
  }

  get panel(): PanelState {
    return this.panelState;
  }

  get running(): boolean {
    return this.panelState.running;
  }

  get tempo(): number {
    return this.settings.tempo;
  }

  get masterVolume(): number {
    return this.settings.masterVolume;
  }

  get swing(): number {
    return this.settings.swing;
  }

  get swingMode(): number {
    return this.settings.swingMode;
  }

  get externalClock(): boolean {
    return this.externalClockOn;
  }

  get fxEnabled(): boolean {
    return this.settings.fxEnabled;
  }

  get sampleRate(): number {
    return this.context?.sampleRate ?? FALLBACK_SAMPLE_RATE;
  }

  onPanel(listener: (state: PanelState) => void): () => void {
    this.panelListeners.add(listener);
    return () => {
      this.panelListeners.delete(listener);
    };
  }

  onError(listener: (message: string) => void): () => void {
    this.errorListeners.add(listener);
    return () => {
      this.errorListeners.delete(listener);
    };
  }

  onSounding(listener: (on: boolean) => void): () => void {
    this.soundingListeners.add(listener);
    return () => {
      this.soundingListeners.delete(listener);
    };
  }

  async init(): Promise<void> {
    try {
      await this.ensure();
    } catch (error: unknown) {
      this.emitError(error instanceof Error ? error.message : String(error));
    }
  }

  async start(): Promise<void> {
    await this.ensure();
    this.post({ type: 'start' });
    void this.resume();
  }

  stop(): void {
    this.post({ type: 'stop' });
  }

  selectGroup(group: number, variation: Variation): void {
    this.selectGroups(1 << group, variation);
  }

  /**
   * Select a combination of panel keys. Bit n is group n; the library applies
   * the hardware priority and the WALTZ/BALLAD/5/4/Swing combination rules.
   */
  selectGroups(buttons: number, variation: Variation): void {
    this.post({ type: 'selectGroups', buttons, variation });
  }

  setVariation(variation: Variation): void {
    this.post({ type: 'variation', variation });
  }

  introFill(): void {
    this.post({ type: 'introFill' });
    void this.resume();
  }

  trigger(instrument: number): void {
    this.post({ type: 'trigger', instrument });
    void this.resume();
  }

  setTempo(bpm: number): void {
    if (this.externalClockOn) {
      // The clock drives the steps: the tempo setting is not used.
      return;
    }
    this.settings.tempo = Math.min(380, Math.max(38, Math.round(bpm)));
    this.post({ type: 'tempo', bpm: this.settings.tempo });
  }

  /**
   * Put the sequencer under an external 24-PPQN MIDI clock, or hand the
   * tempo back to the knob. On, the engine holds its playhead until a clock
   * arrives; off, the given tempo resumes the internal clock from wherever
   * the clock-driven steps left the playhead.
   */
  setExternalClock(on: boolean, bpm = this.settings.tempo): void {
    this.externalClockOn = on;
    if (on) {
      this.post({ type: 'externalClock', on: true });
      return;
    }
    this.settings.tempo = Math.min(380, Math.max(38, Math.round(bpm)));
    this.post({ type: 'externalClock', on: false, bpm: this.settings.tempo });
  }

  /** One 24-PPQN clock pulse of the followed MIDI clock. */
  midiPulse(): void {
    this.post({ type: 'clockTick' });
  }

  setSwing(valueQ16: number): void {
    this.settings.swing = Math.min(Q16, Math.max(0, Math.round(valueQ16)));
    this.post({ type: 'swing', value: this.settings.swing });
  }

  setSwingMode(mode: number): void {
    this.settings.swingMode = mode === 1 ? 1 : 0;
    this.post({ type: 'swingMode', mode: this.settings.swingMode });
  }

  setMasterVolume(valueQ16: number): void {
    this.settings.masterVolume = Math.min(4 * Q16, Math.max(0, Math.round(valueQ16)));
    this.post({ type: 'masterVolume', value: this.settings.masterVolume });
  }

  setGroupVolume(group: number, valueQ16: number): void {
    if (group < 0 || group >= this.settings.groupVolumes.length) {
      return;
    }
    this.settings.groupVolumes[group] = Math.min(
      4 * Q16,
      Math.max(0, Math.round(valueQ16)),
    );
    this.post({ type: 'groupVolume', group, value: this.settings.groupVolumes[group] });
  }

  setGroupPan(group: number, valueQ16: number): void {
    if (group < 0 || group >= this.settings.groupPans.length) {
      return;
    }
    this.settings.groupPans[group] = Math.min(
      Q16,
      Math.max(0, Math.round(valueQ16)),
    );
    this.post({ type: 'groupPan', group, value: this.settings.groupPans[group] });
  }

  setGroupReverbSend(group: number, valueQ16: number): void {
    if (group < 0 || group >= this.settings.groupReverbSends.length) {
      return;
    }
    this.settings.groupReverbSends[group] = Math.min(
      Q16,
      Math.max(0, Math.round(valueQ16)),
    );
    this.post({
      type: 'groupReverbSend',
      group,
      value: this.settings.fxEnabled
        ? (this.settings.groupReverbSends[group] ?? 0)
        : 0,
    });
  }

  /**
   * Gate the send bus without losing the sends themselves. Disabling posts a
   * zero send for every group; enabling posts the stored sends again.
   */
  setEffectsEnabled(enabled: boolean): void {
    this.settings.fxEnabled = enabled;
    if (!enabled) {
      // Drop queued sends so a disable issued before the node exists cannot
      // be undone by a stale send that is still waiting in the queue.
      this.pending = this.pending.filter(
        (command) => command.type !== 'groupReverbSend',
      );
    }
    this.settings.groupReverbSends.forEach((value, group) => {
      this.post({
        type: 'groupReverbSend',
        group,
        value: enabled ? value : 0,
      });
    });
  }

  async dispose(): Promise<void> {
    this.node?.disconnect();
    this.node = null;
    const context = this.context;
    this.context = null;
    if (context !== null) {
      await context.close();
    }
  }

  private async ensure(): Promise<void> {
    if (this.fatal !== null) {
      throw this.fatal;
    }
    if (this.node !== null) {
      return;
    }
    if (this.starting !== null) {
      return this.starting;
    }

    this.starting = this.createNode();
    try {
      await this.starting;
    } finally {
      this.starting = null;
    }
  }

  private async createNode(): Promise<void> {
    const unsupported = workletUnavailableReason();
    if (unsupported !== null) {
      this.fatal = new Error(unsupported);
      throw this.fatal;
    }

    const context = new AudioContext({ latencyHint: 'interactive' });
    const worklet = context.audioWorklet;
    if (worklet === undefined) {
      await context.close();
      this.fatal = new Error('this browser does not expose the Web Audio worklet');
      throw this.fatal;
    }

    try {
      const [bytes] = await Promise.all([
        fetch(wasmUrl).then(async (response) => {
          if (!response.ok) {
            throw new Error(`wasm request failed (${response.status})`);
          }
          return response.arrayBuffer();
        }),
        worklet.addModule(workletUrl),
      ]);

      const wasmModule = await WebAssembly.compile(bytes);
      const node = this.createWorkletNode(context, wasmModule, bytes);

      node.port.onmessage = (event: MessageEvent<EngineEvent>) => {
        this.handleEvent(event.data);
      };
      node.addEventListener('processorerror', () => {
        this.emitError('the audio processor stopped unexpectedly');
      });

      node.connect(context.destination);
      this.context = context;
      this.node = node;

      this.applySettings();

      for (const command of this.pending) {
        node.port.postMessage(command);
      }
      this.pending.length = 0;

      void this.resume();
    } catch (error) {
      await context.close();
      throw error;
    }
  }

  private createWorkletNode(
    context: AudioContext,
    wasmModule: WebAssembly.Module,
    bytes: ArrayBuffer,
  ): AudioWorkletNode {
    const options: AudioWorkletNodeOptions = {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    };

    try {
      return new AudioWorkletNode(context, 'krypton-processor', {
        ...options,
        processorOptions: { wasmModule },
      });
    } catch {
      return new AudioWorkletNode(context, 'krypton-processor', {
        ...options,
        processorOptions: { wasmBinary: bytes.slice(0) },
      });
    }
  }

  private applySettings(): void {
    if (this.externalClockOn) {
      this.post({ type: 'externalClock', on: true });
    } else {
      this.post({ type: 'tempo', bpm: this.settings.tempo });
    }
    this.post({ type: 'swing', value: this.settings.swing });
    this.post({ type: 'swingMode', mode: this.settings.swingMode });
    this.post({ type: 'masterVolume', value: this.settings.masterVolume });
    this.settings.groupVolumes.forEach((value, group) => {
      this.post({ type: 'groupVolume', group, value });
    });
    this.settings.groupPans.forEach((value, group) => {
      this.post({ type: 'groupPan', group, value });
    });
    this.settings.groupReverbSends.forEach((value, group) => {
      this.post({
        type: 'groupReverbSend',
        group,
        value: this.settings.fxEnabled ? value : 0,
      });
    });
  }

  private async resume(): Promise<void> {
    const context = this.context;
    if (context === null || context.state === 'running') {
      return;
    }
    try {
      await context.resume();
    } catch {
      // A closed context cannot be resumed.
    }
  }

  private handleEvent(event: EngineEvent): void {
    switch (event.type) {
      case 'panel':
        this.panelState = event.state;
        for (const listener of this.panelListeners) {
          listener(this.panelState);
        }
        break;
      case 'sounding':
        for (const listener of this.soundingListeners) {
          listener(event.on);
        }
        break;
      case 'error':
        this.emitError(event.message);
        break;
      case 'ready':
        break;
    }
  }

  private post(command: EngineCommand): void {
    if (this.node === null) {
      this.pending.push(command);
      void this.init();
      return;
    }
    this.node.port.postMessage(command);
  }

  private emitError(message: string): void {
    for (const listener of this.errorListeners) {
      listener(message);
    }
  }
}
