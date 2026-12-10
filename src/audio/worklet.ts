import './worklet-env';
import createKryptonModule, {
  type KryptonModule,
  type KryptonModuleOptions,
} from '../../build/krypton.mjs';
import {
  APPLY_NEXT_CYCLE,
  INITIAL_PANEL_STATE,
  VARIATION_A,
  VARIATION_MASK,
  VARIATION_NONE,
  type EngineCommand,
  type EngineEvent,
  type PanelState,
  type Variation,
  variationWinner,
} from './protocol';

const BLOCK_FRAMES = 128;
const PANEL_INTERVAL_BLOCKS = Math.max(
  1,
  Math.round(sampleRate / 20 / BLOCK_FRAMES),
);
const AUDIBLE_FLOOR = 2;
const GROUP_BUTTON_MASK = 0xffff;

/**
 * The group the engine's priority rules pick from a button mask. An empty
 * mask falls back to group 0 (Waltz), matching the library's priority chain.
 */
function highestGroup(mask: number): number {
  const buttons = mask & GROUP_BUTTON_MASK;
  return buttons === 0 ? 0 : 31 - Math.clz32(buttons);
}

interface WorkletOptions {
  processorOptions?: {
    wasmModule?: WebAssembly.Module;
    wasmBinary?: ArrayBuffer;
  };
}

type MutableKryptonModule = Partial<KryptonModule> & KryptonModuleOptions;

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

class KryptonProcessor extends AudioWorkletProcessor {
  private module: KryptonModule | null = null;
  private context = 0;
  private outPtr = 0;
  private samples: Int16Array | null = null;
  private queue: EngineCommand[] = [];
  private wasmBinary: ArrayBuffer | undefined;
  private building = false;

  private panel: PanelState = { ...INITIAL_PANEL_STATE };
  private lastPanel: PanelState = { ...INITIAL_PANEL_STATE };
  private sincePanel = 0;
  private sounding = false;
  /** Whether the steps follow the external 24-PPQN MIDI clock. */
  private externalClock = false;

  /**
   * Whether a group selection still waits for the cycle wrap. The engine
   * reports the asserted buttons at once, so the panel state is the source of
   * the selection to re-assert when a pending change is dropped.
   */
  private selectionPending = false;

  constructor(options: WorkletOptions) {
    super();

    this.port.onmessage = (event: MessageEvent<EngineCommand>) => {
      const command = event.data;
      if (this.module === null) {
        this.queue.push(command);
        return;
      }
      this.handle(command);
    };

    const wasmModule = options.processorOptions?.wasmModule;
    if (wasmModule !== undefined) {
      this.build(wasmModule);
      return;
    }

    this.wasmBinary = options.processorOptions?.wasmBinary;
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const module = this.module;
    const samples = this.samples;
    const output = outputs[0];

    if (module === null || samples === null || output === undefined) {
      if (!this.building) {
        this.compile();
      }
      if (output !== undefined) {
        for (const channel of output) {
          channel.fill(0);
        }
      }
      return true;
    }

    module._kr_process(this.context, this.outPtr, BLOCK_FRAMES);

    const left = output[0];
    const right = output[1] ?? output[0];
    if (left === undefined || right === undefined) {
      return true;
    }

    let audible = false;
    for (let frame = 0; frame < BLOCK_FRAMES; frame += 1) {
      const index = frame * 2;
      const leftSample = samples[index] ?? 0;
      const rightSample = samples[index + 1] ?? 0;
      if (
        Math.abs(leftSample) > AUDIBLE_FLOOR ||
        Math.abs(rightSample) > AUDIBLE_FLOOR
      ) {
        audible = true;
      }
      left[frame] = leftSample / 32768;
      right[frame] = rightSample / 32768;
    }

    this.updateSounding(audible);

    this.sincePanel += 1;
    if (this.sincePanel >= PANEL_INTERVAL_BLOCKS) {
      this.sincePanel = 0;
      this.readPanel();
      this.postPanel();
    }

    return true;
  }

  private build(wasmModule: WebAssembly.Module): void {
    this.building = true;

    const module: MutableKryptonModule = {
      instantiateWasm: (
        imports: WebAssembly.Imports,
        receiveInstance: (instance: WebAssembly.Instance) => WebAssembly.Exports,
      ) => {
        const instance = new WebAssembly.Instance(wasmModule, imports);
        return receiveInstance(instance);
      },
      onRuntimeInitialized: () => {
        this.attach(module as KryptonModule);
      },
    };

    try {
      void createKryptonModule(module).catch((error: unknown) => {
        this.emit({ type: 'error', message: describe(error) });
      });
    } catch (error: unknown) {
      this.emit({ type: 'error', message: describe(error) });
    }
  }

  private compile(): void {
    this.building = true;

    const wasmBinary = this.wasmBinary;
    if (wasmBinary === undefined) {
      this.emit({ type: 'error', message: 'the engine binary is missing' });
      return;
    }

    createKryptonModule({ wasmBinary, locateFile: (path) => path })
      .then((module) => {
        this.attach(module);
      })
      .catch((error: unknown) => {
        this.emit({ type: 'error', message: describe(error) });
      });
  }

  private attach(module: KryptonModule): void {
    const context = module._kr_create(sampleRate);
    if (context === 0) {
      this.emit({ type: 'error', message: 'could not allocate the engine context' });
      return;
    }

    this.context = context;
    this.module = module;
    this.outPtr = module._malloc(BLOCK_FRAMES * 2 * Int16Array.BYTES_PER_ELEMENT);
    this.samples = new Int16Array(
      module.HEAPU8.buffer,
      this.outPtr,
      BLOCK_FRAMES * 2,
    );

    // The machine comes up with Rock 1 A selected and the transport stopped.
    module._kr_select_group(this.context, 13, VARIATION_A);
    module._kr_stop(this.context);
    this.selectionPending = false;

    this.emit({ type: 'ready' });
    this.readPanel();
    this.postPanel();

    for (const command of this.queue) {
      this.handle(command);
    }
    this.queue.length = 0;
  }

  private handle(command: EngineCommand): void {
    const module = this.module;
    if (module === null) {
      return;
    }

    switch (command.type) {
      case 'start':
        // Starting drops the engine's queued change; hand it the selection
        // the panel is holding so the machine starts with the pressed keys.
        if (this.selectionPending) {
          module._kr_select_rhythms(
            this.context,
            this.panel.groupButtons,
            this.panel.variationButtons,
          );
          this.selectionPending = false;
        }
        module._kr_start(this.context);
        break;
      case 'stop':
        module._kr_stop(this.context);
        // The engine throws away a change that waits for the cycle wrap when
        // it stops. A stopped transport takes the pressed keys at once, so
        // the machine does not roll back to the rhythm that was sounding.
        if (this.selectionPending) {
          module._kr_select_rhythms(
            this.context,
            this.panel.groupButtons,
            this.panel.variationButtons,
          );
          this.selectionPending = false;
        }
        break;
      case 'selectGroups': {
        // A change to another group made while the sequencer runs finishes
        // the current cycle on the old pattern, like the hardware and the
        // sibling library. A bank change on the group already playing takes
        // over at the current step, as the A/B/C buttons do on the panel.
        const running = this.panel.running;
        const groupChanged =
          highestGroup(command.buttons) !== this.panel.group;
        module._kr_select_rhythms(
          this.context,
          command.buttons | (running && groupChanged ? APPLY_NEXT_CYCLE : 0),
          command.variation,
        );
        this.selectionPending = running && groupChanged;
        break;
      }
      case 'variation':
        // A bank change applies at the current step; while a group selection
        // waits for the cycle the library folds it into that pending change,
        // so it lands with the new group instead of the running one.
        module._kr_set_variation(this.context, command.variation);
        break;
      case 'introFill':
        module._kr_intro_fill(this.context);
        break;
      case 'tempo':
        if (this.externalClock) {
          // The tempo setting is ignored while the clock drives the steps.
          break;
        }
        module._kr_set_tempo(this.context, command.bpm);
        break;
      case 'externalClock':
        if (command.on) {
          this.externalClock = true;
          module._kr_set_tempo(this.context, 0);
        } else {
          this.externalClock = false;
          const bpm = command.bpm ?? 0;
          if (bpm > 0) {
            module._kr_set_tempo(this.context, Math.round(bpm));
          }
        }
        break;
      case 'clockTick':
        if (this.externalClock) {
          module._kr_clock_tick(this.context);
        }
        break;
      case 'swing':
        module._kr_set_swing(this.context, command.value);
        break;
      case 'swingMode':
        module._kr_set_swing_mode(this.context, command.mode);
        break;
      case 'masterVolume':
        module._kr_set_master_volume(this.context, command.value);
        break;
      case 'groupVolume':
        module._kr_set_group_volume(
          this.context,
          command.group,
          command.value,
        );
        break;
      case 'groupPan':
        module._kr_set_group_pan(
          this.context,
          command.group,
          command.value,
        );
        break;
      case 'groupReverbSend':
        module._kr_set_group_reverb_send(
          this.context,
          command.group,
          command.value,
        );
        break;
      case 'trigger':
        module._kr_trigger(this.context, command.instrument);
        break;
      case 'sync':
        break;
    }

    this.readPanel();
    this.postPanel();
  }

  private readPanel(): void {
    const module = this.module;
    if (module === null) {
      return;
    }

    const pointer = module._kr_panel_state(this.context);
    const base = pointer >> 2;
    const heap = module.HEAP32;

    const panel = this.panel;
    const group = heap[base] ?? 0;
    const variation = heap[base + 1] ?? 0;
    panel.group = group >= 0 ? group : 0;
    panel.variation =
      variation >= 0 ? variationWinner(variation) : VARIATION_NONE;
    panel.groupButtons = (heap[base + 11] ?? 0) & GROUP_BUTTON_MASK;
    panel.variationButtons =
      (heap[base + 12] ?? 0) & VARIATION_MASK;
    panel.running = (heap[base + 2] ?? 0) !== 0;
    panel.lamps = (heap[base + 3] ?? 0) >>> 0;
    panel.stepCount = heap[base + 4] ?? 0;
    panel.beatsPerMeasure = heap[base + 5] ?? 0;
    panel.phase = heap[base + 8] ?? 0;
    panel.step = (heap[base + 9] ?? 0) >>> 0;
    panel.stepLength = (heap[base + 10] ?? 0) >>> 0;

    if (
      this.selectionPending &&
      panel.group === highestGroup(panel.groupButtons) &&
      panel.variation === variationWinner(panel.variationButtons)
    ) {
      this.selectionPending = false;
    }
  }

  private updateSounding(audible: boolean): void {
    if (this.panel.running || audible) {
      this.sounding = true;
    } else {
      this.sounding = false;
    }
  }

  private postPanel(): void {
    this.lastPanel = { ...this.panel };
    this.emit({ type: 'panel', state: { ...this.panel } });
    this.emit({ type: 'sounding', on: this.sounding });
  }

  private emit(event: EngineEvent): void {
    this.port.postMessage(event);
  }
}

registerProcessor('krypton-processor', KryptonProcessor);
