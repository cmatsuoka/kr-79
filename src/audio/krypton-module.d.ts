declare module '*krypton.mjs' {
  export interface KryptonModule {
    HEAPU8: Uint8Array;
    HEAPU16: Uint16Array;
    HEAP32: Int32Array;

    _malloc(size: number): number;
    _free(ptr: number): void;
    _kr_version(): number;
    _kr_group_count(): number;
    _kr_variation_count(): number;
    _kr_instrument_count(): number;
    _kr_volume_group_count(): number;
    _kr_create(sampleRate: number): number;
    _kr_destroy(ctx: number): void;
    _kr_reset(ctx: number): void;
    _kr_process(ctx: number, outPtr: number, frames: number): void;
    _kr_trigger(ctx: number, instrument: number): void;
    _kr_select_group(ctx: number, group: number, variation: number): void;
    _kr_select_rhythms(ctx: number, groupButtons: number, variation: number): void;
    _kr_set_variation(ctx: number, variation: number): void;
    _kr_start(ctx: number): void;
    _kr_stop(ctx: number): void;
    _kr_intro_fill(ctx: number): void;
    _kr_running(ctx: number): number;
    _kr_set_tempo(ctx: number, bpm: number): void;
    _kr_clock_tick(ctx: number): void;
    _kr_set_swing(ctx: number, swingQ16: number): void;
    _kr_set_swing_mode(ctx: number, mode: number): void;
    _kr_set_master_volume(ctx: number, volumeQ16: number): void;
    _kr_set_group_volume(ctx: number, group: number, volumeQ16: number): void;
    _kr_set_group_pan(ctx: number, group: number, panQ16: number): void;
    _kr_set_group_reverb_send(ctx: number, group: number, sendQ16: number): void;
    _kr_set_instr_pan(ctx: number, instrument: number, panQ16: number): void;
    _kr_panel_state(ctx: number): number;
  }

  export interface KryptonModuleOptions {
    wasmBinary?: ArrayBuffer;
    noInitialRun?: boolean;
    print?: (text: string) => void;
    printErr?: (text: string) => void;
    locateFile?: (path: string) => string;
    instantiateWasm?: (
      imports: WebAssembly.Imports,
      receiveInstance: (instance: WebAssembly.Instance) => WebAssembly.Exports,
    ) => WebAssembly.Exports;
    onRuntimeInitialized?: () => void;
  }

  const createKryptonModule: (
    options?: KryptonModuleOptions,
  ) => Promise<KryptonModule>;
  export default createKryptonModule;
}
