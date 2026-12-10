import type { KryptonEngine } from '../audio/engine';
import {
  GROUP_NAMES,
  GROUP_ROWS,
  GROUP_TITLES,
  Q16,
  TEMPO_MAX,
  TEMPO_MIN,
  VARIATION_A,
  VARIATION_MASK,
  VARIATION_NAMES,
  VOLUME_GROUP_NAMES,
  groupGainFromKnob,
  knobFromTempo,
  masterFromKnob,
  tempoFromKnob,
  variationBit,
  variationIndex,
  type PanelState,
  type Variation,
} from '../audio/protocol';
import { MidiController } from '../midi';
import { Knob } from './knob';
import { ModeSwitch } from './mode-switch';

const DEFAULT_KNOB_POSITION = 0.72;
const DEFAULT_MASTER = 2 * Q16;
const DEFAULT_GROUP_PAN = 0.5;
const DEFAULT_GROUP_REVERB = 0;

/** The positions of the top-cover selector, in panel order. */
const INSTRUMENT_MODE_PAN = 0;
const INSTRUMENT_MODE_VOLUME = 1;
const INSTRUMENT_MODE_REVERB = 2;

/** Where the six instrument knobs keep their three sets of positions. */
const INSTRUMENT_STORAGE_KEY = 'kr79.instrument-positions.v2';
const FX_STORAGE_KEY = 'kr79.fx-enabled';
const STEREO_STORAGE_KEY = 'kr79.stereo-enabled';
const SETTINGS_STORAGE_KEY = 'kr79.settings.v1';

/** How long a rhythm, tempo or swing change waits before it is written. */
const SETTINGS_SAVE_DELAY_MS = 3000;

/**
 * How long a key has to be held down before the press counts as a long
 * press. A short press picks a single rhythm; a long press toggles the key
 * in the selection, so several keys can be latched one after another.
 */
const LONG_PRESS_MS = 500;

/**
 * The most fingers the key bed reads at once. Two is what a chord is: two
 * fingers on two keys latch them together, the way two keys pressed at the
 * same time do on the machine.
 */
const MAX_SIMULTANEOUS_KEYS = 2;

/**
 * How far a key travels while it is pressed, in the pixels of the panel.
 * It is the translateY of the active key; the hit footprint is padded by
 * it so a press that ends on the key still counts while the key sinks.
 */
const KEY_TRAVEL_PX = 4;

/** A key that is being held down. */
interface KeyPress {
  index: number;
  /** The long press has already been carried out. */
  long: boolean;
  timer: ReturnType<typeof setTimeout>;
  /** The press is one half of a chord. */
  chord: boolean;
  /** The place the key was when the finger went down. */
  footprint: Footprint | null;
}

/** An A/B/C button that is being held down. */
interface VariationPress {
  variation: Variation;
  /** The long press has already been carried out. */
  long: boolean;
  timer: ReturnType<typeof setTimeout>;
  /** The press is one half of a chord. */
  chord: boolean;
  /** The place the button was when the finger went down. */
  footprint: Footprint;
}

/** The place on the panel a press belongs to. */
interface Footprint {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

function footprintOf(button: HTMLElement): Footprint {
  const rect = button.getBoundingClientRect();
  return {
    top: rect.top - KEY_TRAVEL_PX,
    bottom: rect.bottom + KEY_TRAVEL_PX,
    left: rect.left,
    right: rect.right,
  };
}

/** Whether a point lies on a footprint. */
function onFootprint(footprint: Footprint, x: number, y: number): boolean {
  return (
    x >= footprint.left &&
    x <= footprint.right &&
    y >= footprint.top &&
    y <= footprint.bottom
  );
}

export class Panel {
  private readonly engine: KryptonEngine;
  private readonly root: HTMLElement;
  private readonly keyButtons = new Map<number, HTMLButtonElement>();
  private readonly pointerPresses = new Map<number, KeyPress>();
  private readonly variationPresses = new Map<number, VariationPress>();
  private readonly variationButtons: HTMLButtonElement[] = [];
  private readonly instrumentKnobs: Knob[] = [];
  private readonly instrumentCaption: HTMLElement;
  private readonly tempoKnob: Knob;
  private readonly swingKnob: Knob;
  private readonly volumeKnob: Knob;
  private readonly swingModeButton: HTMLButtonElement;
  private readonly startButton: HTMLButtonElement;
  private readonly introButton: HTMLButtonElement;
  private readonly fxButton: HTMLButtonElement;
  private readonly fxLed: HTMLElement;
  private readonly stereoButton: HTMLButtonElement;
  private readonly stereoLed: HTMLElement;
  private readonly midiButton: HTMLButtonElement;
  private readonly midiLed: HTMLElement;
  private readonly syncButton: HTMLButtonElement;
  private readonly syncLed: HTMLElement;
  private readonly midi: MidiController;
  private midiBusy = false;
  private midiError: string | null = null;
  /** Whether the steps follow the external MIDI clock. */
  private syncOn = false;
  /** Whether the player waits for the clock's start. */
  private midiArmed = false;
  /** Which figure the armed player begins with when the clock starts. */
  private armMode: 'start' | 'intro' = 'start';
  /** The tempo the clock reports, or zero while it says nothing usable. */
  private clockTempo = 0;
  private stereoEnabled = false;
  private readonly pilot: HTMLElement;
  private readonly beatLamps: HTMLElement[];
  private readonly introLamp: HTMLElement;
  private readonly fillLamp: HTMLElement;
  private readonly statusLine: HTMLElement;

  private selectedMask = 1 << 13;
  private selectedGroup = 13;
  private selectedVariationMask: Variation = VARIATION_A;
  /** A local selection has been sent and the engine has not echoed it yet. */
  private selectionInFlight = false;

  /** What the six small knobs control, as set by the top-cover switch. */
  private instrumentMode = INSTRUMENT_MODE_VOLUME;
  private readonly instrumentPositions: number[][] = [
    Array.from({ length: VOLUME_GROUP_NAMES.length }, () => DEFAULT_GROUP_PAN),
    Array.from({ length: VOLUME_GROUP_NAMES.length }, () => DEFAULT_KNOB_POSITION),
    Array.from({ length: VOLUME_GROUP_NAMES.length }, () => DEFAULT_GROUP_REVERB),
  ];
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private settingsSaveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(engine: KryptonEngine, root: HTMLElement) {
    this.engine = engine;
    this.root = root;

    const keyGrid = this.query('#key-grid');
    const namesUpper = this.query('#names-upper');
    const namesLower = this.query('#names-lower');
    const instrumentKnobs = this.query('#instrument-knobs');
    this.instrumentCaption = this.query('#instrument-caption');
    this.swingModeButton = this.query<HTMLButtonElement>('#swing-mode');
    this.startButton = this.query<HTMLButtonElement>('#start-button');
    this.introButton = this.query<HTMLButtonElement>('#intro-button');
    this.fxButton = this.query<HTMLButtonElement>('#fx-button');
    this.fxLed = this.query('#fx-led');
    this.stereoButton = this.query<HTMLButtonElement>('#stereo-button');
    this.stereoLed = this.query('#stereo-led');
    this.midiButton = this.query<HTMLButtonElement>('#midi-button');
    this.midiLed = this.query('#midi-led');
    this.syncButton = this.query<HTMLButtonElement>('#sync-button');
    this.syncLed = this.query('#sync-led');
    this.midi = new MidiController(engine);
    this.midi.setClockHandlers({
      onPulse: () => this.engine.midiPulse(),
      onStart: () => this.onClockStart(),
      onStop: () => this.onClockStop(),
      onTempo: (bpm) => {
        this.clockTempo = bpm;
        this.updateStatus();
      },
    });
    this.pilot = this.query('#pilot-lamp');
    this.beatLamps = Array.from(
      this.root.querySelectorAll<HTMLElement>('.beat-lamp'),
    );
    this.introLamp = this.query('#intro-lamp');
    this.fillLamp = this.query('#fill-lamp');
    this.statusLine = this.query('#status-line');

    this.buildNames(namesUpper, GROUP_ROWS[0] ?? []);
    this.buildNames(namesLower, GROUP_ROWS[1] ?? []);
    this.buildKeyGrid(keyGrid);
    this.buildVariationButtons();
    this.restoreFxState();
    this.restoreInstrumentPositions();
    this.restoreStereoState();
    this.restoreSettings();
    this.buildInstrumentKnobs(instrumentKnobs);
    this.applyInstrumentPositions();
    new ModeSwitch(this.query('#mode-switch'), (mode) => {
      this.setInstrumentMode(mode);
    });

    this.swingKnob = new Knob({
      ariaLabel: 'Swing amount',
      size: 'large',
      value: this.engine.swing / Q16,
      min: 0,
      max: 1,
      defaultValue: this.engine.swing / Q16,
      ticks: 11,
      dialTicks: true,
      swingNotes: true,
      formatValue: (value) => `${Math.round(value * 100)} percent swing`,
      onChange: (value) => {
        this.engine.setSwing(value * Q16);
        this.scheduleSettingsSave();
      },
    });
    this.mount('#swing-knob', this.swingKnob);

    this.tempoKnob = new Knob({
      ariaLabel: 'Tempo',
      size: 'large',
      value: knobFromTempo(this.engine.tempo),
      min: 0,
      max: 1,
      defaultValue: knobFromTempo(this.engine.tempo),
      ticks: 11,
      dialTicks: true,
      tickLabels: ['', '1', '2', '3', '4', '5', '6', '7', '8', '9', ''],
      formatValue: (value) => `${tempoFromKnob(value)} BPM`,
      onChange: (value) => {
        this.engine.setTempo(tempoFromKnob(value));
        this.scheduleSettingsSave();
        this.updateStatus();
      },
    });
    this.mount('#tempo-knob', this.tempoKnob);

    this.volumeKnob = new Knob({
      ariaLabel: 'Volume',
      size: 'large',
      value: DEFAULT_MASTER / (4 * Q16),
      min: 0,
      max: 1,
      defaultValue: DEFAULT_MASTER / (4 * Q16),
      ticks: 11,
      dialTicks: true,
      formatValue: (value) => `${(masterFromKnob(value) / Q16).toFixed(2)} volume`,
      onChange: (value) => {
        this.setVolume(value);
      },
    });
    this.mount('#volume-knob', this.volumeKnob);

    this.startButton.addEventListener('click', () => {
      if (this.syncOn) {
        this.toggleArmedReplay('start');
        return;
      }
      if (this.engine.panel.running) {
        // The engine drops a selection that waits for the end of the cycle
        // when it stops. Give the keys that are still pressed back to it
        // after the stop, so the machine does not roll back to the rhythm
        // that was sounding; a stopped transport takes them at once.
        this.engine.stop();
        this.engine.selectGroups(this.selectedMask, this.selectedVariationMask);
      } else {
        // The panel's keys are what the machine starts with, even if a
        // pending change was cancelled before the transport stopped.
        this.engine.selectGroups(this.selectedMask, this.selectedVariationMask);
        void this.engine.start();
      }
    });

    this.introButton.addEventListener('click', () => {
      if (this.syncOn) {
        this.toggleArmedReplay('intro');
        return;
      }
      this.engine.introFill();
    });

    this.fxButton.addEventListener('click', () => {
      this.engine.setEffectsEnabled(!this.engine.fxEnabled);
      this.saveFxState();
      this.renderFx();
    });

    this.stereoButton.addEventListener('click', () => {
      this.setStereoEnabled(!this.stereoEnabled);
    });

    this.midiButton.addEventListener('click', () => {
      void this.toggleMidi();
    });
    this.syncButton.addEventListener('click', () => {
      this.toggleSync();
    });
    this.midi.onChange(() => {
      this.renderMidi();
    });

    this.swingModeButton.addEventListener('click', () => {
      const next = this.swingModeButton.getAttribute('aria-checked') === 'true' ? 0 : 1;
      this.engine.setSwingMode(next);
      this.renderSwingMode(next);
      this.scheduleSettingsSave();
    });

    this.engine.onPanel((state) => {
      this.render(state);
    });
    this.engine.onError((message) => {
      this.statusLine.textContent = message;
      this.statusLine.classList.add('is-error');
    });

    if (this.engine.unavailable !== null) {
      this.statusLine.textContent = this.engine.unavailable;
      this.statusLine.classList.add('is-error');
    }

    this.renderSwingMode(this.engine.swingMode);
    this.renderFx();
    this.renderStereo();
    this.renderMidi();
    this.renderSync();
    this.render(this.engine.panel);
  }

  private query<T extends HTMLElement = HTMLElement>(selector: string): T {
    const element = this.root.querySelector<T>(selector);
    if (element === null) {
      throw new Error(`missing panel element: ${selector}`);
    }
    return element;
  }

  private mount(selector: string, knob: Knob): void {
    this.query(selector).append(knob.element);
  }

  private buildNames(host: HTMLElement, groups: ReadonlyArray<number>): void {
    for (let variation = 0; variation < 3; variation += 1) {
      const row = document.createElement('div');
      row.className = 'name-row';

      const label = document.createElement('span');
      label.className = 'row-label';
      label.textContent = VARIATION_NAMES[variation] ?? '';
      row.append(label);

      for (const group of groups) {
        const cell = document.createElement('span');
        cell.className = 'rhythm-name';
        cell.textContent = GROUP_NAMES[group]?.[variation] ?? '';
        row.append(cell);
      }

      host.append(row);
    }
  }

  private buildKeyGrid(host: HTMLElement): void {
    for (const rowGroups of GROUP_ROWS) {
      for (const group of rowGroups) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'group-button';
        button.dataset.group = String(group);
        button.setAttribute('aria-label', GROUP_TITLES[group] ?? 'Rhythm');
        button.setAttribute('aria-pressed', 'false');
        button.title =
          'Click to select; long-press (or hold two keys) for a combination';
        const dimple = document.createElement('span');
        dimple.className = 'key-dimple';
        dimple.setAttribute('aria-hidden', 'true');
        button.append(dimple);
        button.addEventListener('pointerdown', (event) => {
          this.onKeyPointerDown(group, button, event);
        });
        button.addEventListener('pointerup', (event) => {
          this.onKeyPointerUp(group, event);
        });
        button.addEventListener('pointercancel', (event) => {
          this.cancelPress(event.pointerId);
        });
        // A long press on a touch screen must not open the context menu.
        button.addEventListener('contextmenu', (event) => {
          event.preventDefault();
        });
        this.keyButtons.set(group, button);
        host.append(button);
      }
    }
  }

  private buildVariationButtons(): void {
    const buttons = this.root.querySelectorAll<HTMLButtonElement>(
      '.variation-button',
    );
    buttons.forEach((button) => {
      const value = Number(button.dataset.variation ?? '0');
      const index = value === 1 ? 1 : value === 2 ? 2 : 0;
      const variation = variationBit(index);
      this.variationButtons[index] = button;
      button.title =
        'Click to latch; long-press (or hold two buttons) for a combination';
      button.addEventListener('pointerdown', (event) => {
        this.onVariationPointerDown(variation, button, event);
      });
      button.addEventListener('pointerup', (event) => {
        this.onVariationPointerUp(variation, event);
      });
      button.addEventListener('pointercancel', (event) => {
        this.cancelVariationPress(event.pointerId);
      });
      // A long press on a touch screen must not open the context menu.
      button.addEventListener('contextmenu', (event) => {
        event.preventDefault();
      });
    });
  }

  /**
   * Latch a set of A/B/C buttons. Always hand the mask over, even when the
   * panel already shows it: the panel's idea and the engine's can differ
   * while a change waits for the end of the cycle.
   */
  private requestVariation(mask: Variation): void {
    this.selectedVariationMask = mask & VARIATION_MASK;
    this.selectionInFlight = true;
    this.engine.setVariation(this.selectedVariationMask);
    this.renderVariation(this.selectedVariationMask);
    this.updateStatus();
    this.scheduleSettingsSave();
  }

  private endVariationPress(pointerId: number): VariationPress | null {
    const press = this.variationPresses.get(pointerId);
    if (press === undefined) {
      return null;
    }
    clearTimeout(press.timer);
    this.variationPresses.delete(pointerId);
    return press;
  }

  private cancelVariationPress(pointerId: number): void {
    this.endVariationPress(pointerId);
  }

  /**
   * A short press picks a single A/B/C button: the button that was pressed
   * becomes the only latched one. A click on a button that is already alone
   * keeps it.
   */
  private applyShortVariation(variation: Variation): void {
    if (this.selectedVariationMask === variation) {
      return;
    }
    this.requestVariation(variation);
  }

  /**
   * A long press works on the set of latched buttons: the button joins it, or
   * leaves it again, and the other buttons keep their state. Toggling the last
   * button off leaves the machine on the unlatched bank 0 intro/fill-in loop.
   */
  private applyLongVariation(variation: Variation): void {
    const next =
      (this.selectedVariationMask & variation) !== 0
        ? this.selectedVariationMask & ~variation
        : this.selectedVariationMask | variation;
    this.requestVariation(next);
  }

  /**
   * A finger goes down on an A/B/C button. The press belongs to that finger,
   * so a second finger can hold a second button at the same time.
   */
  private beginVariationPress(
    variation: Variation,
    pointerId: number,
    footprint: Footprint,
  ): void {
    const press: VariationPress = {
      variation,
      long: false,
      timer: 0,
      chord: false,
      footprint,
    };
    press.timer = setTimeout(() => {
      if (this.variationPresses.get(pointerId) !== press) {
        return;
      }
      press.long = true;
      this.applyLongVariation(variation);
    }, LONG_PRESS_MS);
    this.variationPresses.set(pointerId, press);

    // A second finger on another A/B/C button makes a chord: the two buttons
    // latch together, the way simultaneous presses do on the machine.
    if (this.variationPresses.size === 2) {
      this.startVariationChord();
    }
  }

  /**
   * Two A/B/C buttons are held down at the same time. They latch together and
   * make the whole selection.
   */
  private startVariationChord(): void {
    let mask = 0;
    for (const press of this.variationPresses.values()) {
      clearTimeout(press.timer);
      press.chord = true;
      mask |= press.variation;
    }
    this.requestVariation(mask);
  }

  private onVariationPointerDown(
    variation: Variation,
    button: HTMLButtonElement,
    event: PointerEvent,
  ): void {
    if (event.button !== 0) {
      return;
    }
    // A second finger on the same button is the same press, not a new one.
    for (const press of this.variationPresses.values()) {
      if (press.variation === variation) {
        return;
      }
    }
    // A chord is two buttons; a third finger has nothing to latch.
    if (this.variationPresses.size >= MAX_SIMULTANEOUS_KEYS) {
      return;
    }
    button.setPointerCapture(event.pointerId);
    this.beginVariationPress(variation, event.pointerId, footprintOf(button));
  }

  private onVariationPointerUp(
    variation: Variation,
    event: PointerEvent,
  ): void {
    const press = this.endVariationPress(event.pointerId);
    if (press === null || press.variation !== variation) {
      return;
    }
    // A chord has latched its buttons already, and a long press has done its
    // work when the timer ran.
    if (press.chord || press.long) {
      return;
    }
    // A press that ends outside the button is taken back.
    if (!onFootprint(press.footprint, event.clientX, event.clientY)) {
      return;
    }
    this.applyShortVariation(variation);
  }

  private buildInstrumentKnobs(host: HTMLElement): void {
    VOLUME_GROUP_NAMES.forEach((name, group) => {
      const value =
        this.instrumentPositions[this.instrumentMode]?.[group] ??
        DEFAULT_KNOB_POSITION;
      const knob = new Knob({
        ariaLabel: `${name.replace(/\n/g, ' ')} volume`,
        size: 'small',
        value,
        min: 0,
        max: 1,
        defaultValue: value,
        ticks: 11,
        endLabels: { left: '0', right: 'MAX' },
        label: name,
        formatValue: (current) =>
          `${name.replace(/\n/g, ' ')} ${Math.round(current * 100)} percent`,
        onChange: (next) => {
          this.onInstrumentKnob(group, next);
        },
      });
      const cell = document.createElement('div');
      cell.className = 'instrument-cell';
      cell.append(knob.element);
      host.append(cell);
      this.instrumentKnobs.push(knob);
    });
    this.updateInstrumentLabels();
  }

  private onInstrumentKnob(group: number, value: number): void {
    const positions = this.instrumentPositions[this.instrumentMode];
    if (positions === undefined) {
      return;
    }
    positions[group] = value;
    if (this.instrumentMode === INSTRUMENT_MODE_PAN) {
      if (this.stereoEnabled) {
        this.engine.setGroupPan(group, Math.round(value * Q16));
      }
    } else if (this.instrumentMode === INSTRUMENT_MODE_VOLUME) {
      this.engine.setGroupVolume(group, groupGainFromKnob(value));
    } else if (this.instrumentMode === INSTRUMENT_MODE_REVERB) {
      this.engine.setGroupReverbSend(group, Math.round(value * Q16));
    }
    this.scheduleInstrumentSave();
    this.updateInstrumentLabels();
  }

  /**
   * The three sets of knob positions outlive a visit to the page. They are
   * written a second after the last move, so a drag costs one write, not
   * one per pointer event.
   */
  private scheduleInstrumentSave(): void {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
    }
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try {
        window.localStorage.setItem(
          INSTRUMENT_STORAGE_KEY,
          JSON.stringify(this.instrumentPositions),
        );
      } catch {
        // Private browsing and a full quota both make storage unavailable.
      }
    }, 1000);
  }

  private restoreFxState(): void {
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(FX_STORAGE_KEY);
    } catch {
      return;
    }
    if (raw === null) {
      return;
    }
    this.engine.setEffectsEnabled(raw === 'on');
  }

  private saveFxState(): void {
    try {
      window.localStorage.setItem(
        FX_STORAGE_KEY,
        this.engine.fxEnabled ? 'on' : 'off',
      );
    } catch {
      // Private browsing and a full quota both make storage unavailable.
    }
  }

  private applyInstrumentPositions(): void {
    const volumes = this.instrumentPositions[INSTRUMENT_MODE_VOLUME] ?? [];
    const sends = this.instrumentPositions[INSTRUMENT_MODE_REVERB] ?? [];
    VOLUME_GROUP_NAMES.forEach((_name, group) => {
      this.engine.setGroupVolume(
        group,
        groupGainFromKnob(volumes[group] ?? DEFAULT_KNOB_POSITION),
      );
      this.engine.setGroupReverbSend(
        group,
        Math.round((sends[group] ?? DEFAULT_GROUP_REVERB) * Q16),
      );
    });
    this.applyGroupPans();
  }

  /**
   * Push the pan positions to the engine. With stereo off every group is
   * centred; the knob positions are kept so switching back on restores them.
   */
  private applyGroupPans(): void {
    const pans = this.instrumentPositions[INSTRUMENT_MODE_PAN] ?? [];
    VOLUME_GROUP_NAMES.forEach((_name, group) => {
      const pan = this.stereoEnabled
        ? (pans[group] ?? DEFAULT_GROUP_PAN)
        : DEFAULT_GROUP_PAN;
      this.engine.setGroupPan(group, Math.round(pan * Q16));
    });
  }

  private setStereoEnabled(enabled: boolean): void {
    if (enabled === this.stereoEnabled) {
      return;
    }
    this.stereoEnabled = enabled;
    this.applyGroupPans();
    this.saveStereoState();
    this.renderStereo();
  }

  private async toggleMidi(): Promise<void> {
    if (this.midi.isEnabled) {
      this.disableSync();
      this.midi.disable();
      this.renderMidi();
      this.updateStatus();
      return;
    }
    if (this.midiBusy) {
      return;
    }
    this.midiBusy = true;
    this.midiError = null;
    this.midiButton.disabled = true;
    try {
      await this.midi.enable();
      this.updateStatus();
    } catch (error: unknown) {
      this.midiError =
        error instanceof Error ? error.message : String(error);
      this.statusLine.textContent = this.midiError;
      this.statusLine.classList.add('is-error');
    } finally {
      this.midiBusy = false;
      this.midiButton.disabled = false;
      this.renderMidi();
    }
  }

  /** Follow the MIDI clock with the SYNC button, or stop following it. */
  private toggleSync(): void {
    if (this.syncOn) {
      this.disableSync();
      return;
    }
    if (!this.midi.isEnabled) {
      this.updateStatus();
      return;
    }
    this.syncOn = true;
    this.midiArmed = false;
    this.armMode = 'start';
    this.clockTempo = 0;
    this.midi.enableSync();
    this.engine.setExternalClock(true);
    this.setClockControlsEnabled(false);
    this.renderSync();
    this.renderArmed();
    this.updateStatus();
  }

  private disableSync(): void {
    if (!this.syncOn) {
      return;
    }
    this.syncOn = false;
    this.midiArmed = false;
    this.clockTempo = 0;
    this.midi.disableSync();
    this.engine.setExternalClock(false, this.engine.tempo);
    this.setClockControlsEnabled(true);
    this.renderSync();
    this.renderArmed();
    this.updateStatus();
  }

  /** The tempo and swing knobs are owned by the clock while the sync is on. */
  private setClockControlsEnabled(enabled: boolean): void {
    this.tempoKnob.setEnabled(enabled);
    this.swingKnob.setEnabled(enabled);
  }

  /**
   * In sync mode the transport buttons do not start the machine: they arm it,
   * and the machine plays when the clock sends its start. The arming survives
   * a clock stop, so the next start plays again; a press while armed takes the
   * waiting back and stops a playing machine.
   */
  private toggleArmedReplay(mode: 'start' | 'intro'): void {
    if (!this.midiArmed) {
      this.midiArmed = true;
      this.armMode = mode;
      this.renderArmed();
      this.updateStatus();
      return;
    }
    this.midiArmed = false;
    if (this.engine.panel.running) {
      this.stopPlaying();
    }
    this.renderArmed();
    this.updateStatus();
  }

  private onClockStart(): void {
    if (!this.midiArmed) {
      return;
    }
    if (this.armMode === 'intro') {
      this.engine.introFill();
      return;
    }
    this.engine.selectGroups(this.selectedMask, this.selectedVariationMask);
    void this.engine.start();
  }

  private onClockStop(): void {
    if (this.engine.panel.running) {
      this.stopPlaying();
    }
    this.renderArmed();
    this.updateStatus();
  }

  private stopPlaying(): void {
    this.engine.stop();
    // A stopped transport takes the pressed keys at once, so the machine does
    // not roll back to the rhythm that was sounding.
    this.engine.selectGroups(this.selectedMask, this.selectedVariationMask);
  }

  private renderSync(): void {
    this.syncLed.classList.toggle('is-on', this.syncOn);
    this.syncButton.setAttribute('aria-pressed', this.syncOn ? 'true' : 'false');
    this.syncButton.setAttribute(
      'aria-label',
      this.syncOn ? 'MIDI sync on' : 'MIDI sync off',
    );
    this.syncButton.disabled = !this.midi.isEnabled;
  }

  /** Show whether the player waits for the clock's start. */
  private renderArmed(): void {
    const armed = this.syncOn && this.midiArmed;
    const waiting = armed && !this.engine.panel.running;
    this.introLamp.classList.toggle('is-armed', waiting);
    this.startButton.classList.toggle('is-armed', armed);
    this.introButton.classList.toggle('is-armed', armed);
    const label = this.syncOn
      ? armed
        ? 'Armed for the MIDI clock: press to disarm'
        : 'Arm for the MIDI clock'
      : 'Start and stop';
    this.startButton.setAttribute('aria-label', label);
    this.introButton.setAttribute(
      'aria-label',
      this.syncOn
        ? armed
          ? 'Armed for the MIDI clock: press to disarm'
          : 'Arm the intro for the MIDI clock'
        : 'Intro and fill in',
    );
  }

  private restoreStereoState(): void {
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(STEREO_STORAGE_KEY);
    } catch {
      return;
    }
    if (raw === null) {
      return;
    }
    this.stereoEnabled = raw === 'on';
  }

  private saveStereoState(): void {
    try {
      window.localStorage.setItem(
        STEREO_STORAGE_KEY,
        this.stereoEnabled ? 'on' : 'off',
      );
    } catch {
      // Private browsing and a full quota both make storage unavailable.
    }
  }

  private restoreSettings(): void {
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    } catch {
      return;
    }
    if (raw === null) {
      return;
    }

    let saved: unknown;
    try {
      saved = JSON.parse(raw);
    } catch {
      return;
    }
    if (typeof saved !== 'object' || saved === null) {
      return;
    }
    const data = saved as Record<string, unknown>;

    if (
      typeof data.buttons === 'number' &&
      Number.isInteger(data.buttons) &&
      data.buttons >= 0 &&
      data.buttons <= 0xffff
    ) {
      this.selectedMask = data.buttons;
      this.selectedGroup = highestGroup(data.buttons);
    }
    if (
      typeof data.variation === 'number' &&
      Number.isInteger(data.variation) &&
      (data.variation & ~VARIATION_MASK) === 0
    ) {
      this.selectedVariationMask = data.variation as Variation;
    }
    if (typeof data.tempo === 'number' && Number.isFinite(data.tempo)) {
      this.engine.setTempo(data.tempo);
    }
    if (typeof data.swing === 'number' && Number.isFinite(data.swing)) {
      this.engine.setSwing(data.swing);
    }
    if (data.swingMode === 0 || data.swingMode === 1) {
      this.engine.setSwingMode(data.swingMode);
    }

    this.selectionInFlight = true;
    this.engine.selectGroups(this.selectedMask, this.selectedVariationMask);
  }

  /**
   * Rhythm, variation, tempo and swing are written after three seconds
   * without a change, so a knob drag costs one write rather than one per
   * pointer event.
   */
  private scheduleSettingsSave(): void {
    if (this.settingsSaveTimer !== null) {
      clearTimeout(this.settingsSaveTimer);
    }
    this.settingsSaveTimer = setTimeout(() => {
      this.settingsSaveTimer = null;
      try {
        window.localStorage.setItem(
          SETTINGS_STORAGE_KEY,
          JSON.stringify({
            buttons: this.selectedMask,
            variation: this.selectedVariationMask,
            tempo: this.engine.tempo,
            swing: this.engine.swing,
            swingMode: this.engine.swingMode,
          }),
        );
      } catch {
        // Private browsing and a full quota both make storage unavailable.
      }
    }, SETTINGS_SAVE_DELAY_MS);
  }

  private restoreInstrumentPositions(): void {
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(INSTRUMENT_STORAGE_KEY);
    } catch {
      return;
    }
    if (raw === null) {
      return;
    }

    let saved: unknown;
    try {
      saved = JSON.parse(raw);
    } catch {
      return;
    }
    if (!Array.isArray(saved)) {
      return;
    }

    saved.forEach((values, mode) => {
      const target = this.instrumentPositions[mode];
      if (target === undefined || !Array.isArray(values)) {
        return;
      }
      values.forEach((value, group) => {
        if (group >= target.length || typeof value !== 'number') {
          return;
        }
        if (Number.isFinite(value) && value >= 0 && value <= 1) {
          target[group] = value;
        }
      });
    });
  }

  private setInstrumentMode(mode: number): void {
    if (mode !== INSTRUMENT_MODE_PAN && mode !== INSTRUMENT_MODE_VOLUME &&
        mode !== INSTRUMENT_MODE_REVERB) {
      return;
    }
    if (mode === this.instrumentMode) {
      return;
    }
    this.instrumentMode = mode;
    const positions = this.instrumentPositions[mode] ?? [];
    const fallback =
      mode === INSTRUMENT_MODE_VOLUME
        ? DEFAULT_KNOB_POSITION
        : mode === INSTRUMENT_MODE_REVERB
          ? DEFAULT_GROUP_REVERB
          : DEFAULT_GROUP_PAN;
    this.instrumentKnobs.forEach((knob, group) => {
      knob.setValue(positions[group] ?? fallback, false);
      knob.setDefaultValue(fallback);
    });
    this.updateInstrumentLabels();
  }

  private updateInstrumentLabels(): void {
    const pan = this.instrumentMode === INSTRUMENT_MODE_PAN;
    const reverb = this.instrumentMode === INSTRUMENT_MODE_REVERB;
    this.instrumentCaption.textContent = pan
      ? 'INSTRUMENTS PAN'
      : reverb
        ? 'INSTRUMENTS REVERB'
        : 'INSTRUMENTS VOLUME';
    this.instrumentKnobs.forEach((knob, group) => {
      const name = (VOLUME_GROUP_NAMES[group] ?? '').replace(/\n/g, ' ');
      if (pan) {
        knob.setDescription(`${name} pan`, (value) =>
          `${name} ${panDescription(value)}`,
        );
      } else if (reverb) {
        knob.setDescription(
          `${name} reverb`,
          (value) => `${name} ${Math.round(value * 100)} percent reverb`,
        );
      } else {
        knob.setDescription(
          `${name} volume`,
          (value) => `${name} ${Math.round(value * 100)} percent`,
        );
      }
    });
  }

  /** Latch a selection. The engine applies the hardware priority rules. */
  private requestSelection(mask: number): void {
    this.selectedMask = mask;
    this.selectedGroup = highestGroup(mask);
    this.selectionInFlight = true;
    this.engine.selectGroups(mask, this.selectedVariationMask);
    this.renderSelection();
    this.updateStatus();
    this.scheduleSettingsSave();
  }

  /**
   * A short press picks a single rhythm: the key that was pressed becomes
   * the only latched one. A click on a key that is already alone keeps it.
   */
  private applyShortPress(group: number): void {
    const bit = 1 << group;
    if (this.selectedMask === bit) {
      return;
    }
    this.requestSelection(bit);
  }

  /**
   * A long press works on the selection: the key joins it, or leaves it
   * again, and the other keys keep their state. Toggling the last key off
   * leaves the machine with no key pressed.
   */
  private applyLongPress(group: number): void {
    const bit = 1 << group;
    const next =
      (this.selectedMask & bit) !== 0
        ? this.selectedMask & ~bit
        : this.selectedMask | bit;
    this.requestSelection(next);
  }

  /**
   * A finger goes down on a key. The press belongs to that finger, so a
   * second finger can hold a second key at the same time.
   */
  private beginPointerPress(
    group: number,
    pointerId: number,
    footprint: Footprint,
  ): void {
    const press: KeyPress = {
      index: group,
      long: false,
      timer: 0,
      chord: false,
      footprint,
    };
    press.timer = setTimeout(() => {
      if (this.pointerPresses.get(pointerId) !== press) {
        return;
      }
      press.long = true;
      this.applyLongPress(group);
    }, LONG_PRESS_MS);
    this.pointerPresses.set(pointerId, press);

    // A second finger on another key makes a chord: the two keys latch
    // together, the way two keys pressed at the same time do on the machine.
    if (this.pointerPresses.size === 2) {
      this.startChord();
    }
  }

  /**
   * Two keys are held down at the same time. They latch together and make
   * the whole selection.
   */
  private startChord(): void {
    let mask = 0;
    for (const press of this.pointerPresses.values()) {
      clearTimeout(press.timer);
      press.chord = true;
      mask |= 1 << press.index;
    }
    this.requestSelection(mask);
  }

  private endPointerPress(pointerId: number): KeyPress | null {
    const press = this.pointerPresses.get(pointerId);
    if (press === undefined) {
      return null;
    }
    clearTimeout(press.timer);
    this.pointerPresses.delete(pointerId);
    return press;
  }

  /** A press that was taken back, for example when the pointer wandered off. */
  private cancelPress(pointerId: number): void {
    this.endPointerPress(pointerId);
  }

  private onKeyPointerDown(
    group: number,
    button: HTMLButtonElement,
    event: PointerEvent,
  ): void {
    if (event.button !== 0) {
      return;
    }
    // A second finger on the same key is the same press, not a new one.
    for (const press of this.pointerPresses.values()) {
      if (press.index === group) {
        return;
      }
    }
    // A chord is two keys; a third finger has nothing to latch.
    if (this.pointerPresses.size >= MAX_SIMULTANEOUS_KEYS) {
      return;
    }
    // The key travels while it is held down, so the pointer is captured:
    // the press belongs to the key that was pressed down, even when the
    // key moves out from under the pointer.
    button.setPointerCapture(event.pointerId);

    this.beginPointerPress(group, event.pointerId, footprintOf(button));
  }

  private onKeyPointerUp(group: number, event: PointerEvent): void {
    const press = this.endPointerPress(event.pointerId);
    if (press === null || press.index !== group) {
      return;
    }
    // A chord has latched its keys already, and a long press has done its
    // work when the timer ran.
    if (press.chord || press.long) {
      return;
    }
    // A press that ends outside the key is taken back.
    if (
      press.footprint !== null &&
      !onFootprint(press.footprint, event.clientX, event.clientY)
    ) {
      return;
    }
    this.applyShortPress(group);
  }

  private setVolume(position: number): void {
    const value = masterFromKnob(position);
    this.engine.setMasterVolume(value);
    this.volumeKnob.element.classList.toggle('is-off', value === 0);
    this.updateStatus();
  }

  private render(state: PanelState): void {
    // The engine reports the asserted panel buttons, which is the truth for
    // the key and A/B/C lamps. Keep the local gesture state only until the
    // engine echoes the selection that was just sent.
    if (
      !this.selectionInFlight ||
      (state.groupButtons === this.selectedMask &&
        state.variationButtons === this.selectedVariationMask)
    ) {
      this.selectionInFlight = false;
      this.selectedMask = state.groupButtons;
      this.selectedVariationMask = state.variationButtons;
    }
    if (state.group >= 0) {
      this.selectedGroup = state.group;
    }
    this.renderSelection();
    this.renderRunning(
      state.running,
      state.step,
      state.beatsPerMeasure,
    );
    this.renderLamps(state.lamps);
    this.renderArmed();
    this.updateStatus();
  }

  private renderSelection(): void {
    this.keyButtons.forEach((button, key) => {
      const active = (this.selectedMask & (1 << key)) !== 0;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    this.renderVariation(this.selectedVariationMask);
  }

  private renderVariation(mask: Variation): void {
    this.variationButtons.forEach((button, index) => {
      const active = (mask & variationBit(index)) !== 0;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  private renderRunning(
    running: boolean,
    step: number,
    beatsPerMeasure: number,
  ): void {
    this.startButton.classList.toggle('is-running', running);
    this.startButton.setAttribute('aria-pressed', running ? 'true' : 'false');
    const measure = Math.max(1, beatsPerMeasure * 4);
    const firstBeat = running && step % measure === 0;
    this.pilot.classList.toggle('is-running', running);
    this.pilot.classList.toggle('is-on', firstBeat);
    // Steps are sixteenth notes, so four to a beat; eight lamps cover eight
    // beats and light one at a time as the transport advances.
    const beat = Math.floor(step / 4) % this.beatLamps.length;
    this.beatLamps.forEach((lamp, index) => {
      lamp.classList.toggle('is-on', running && index === beat);
    });
  }

  private renderLamps(lamps: number): void {
    this.introLamp.classList.toggle('is-on', (lamps & 1) !== 0);
    this.fillLamp.classList.toggle('is-on', (lamps & 2) !== 0);
  }

  private renderSwingMode(mode: number): void {
    const all = mode === 1;
    this.swingModeButton.classList.toggle('is-all', all);
    this.swingModeButton.setAttribute('aria-checked', all ? 'true' : 'false');
  }

  private renderFx(): void {
    const on = this.engine.fxEnabled;
    this.fxLed.classList.toggle('is-on', on);
    this.fxButton.setAttribute('aria-pressed', on ? 'true' : 'false');
    this.fxButton.setAttribute('aria-label', on ? 'Effects on' : 'Effects off');
  }

  private renderStereo(): void {
    const on = this.stereoEnabled;
    this.stereoLed.classList.toggle('is-on', on);
    this.stereoButton.setAttribute('aria-pressed', on ? 'true' : 'false');
    this.stereoButton.setAttribute('aria-label', on ? 'Stereo on' : 'Stereo off');
  }

  private renderMidi(): void {
    const on = this.midi.isEnabled;
    const devices = this.midi.deviceCount;
    this.midiLed.classList.toggle('is-on', on);
    this.midiButton.setAttribute('aria-pressed', on ? 'true' : 'false');
    this.midiButton.setAttribute(
      'aria-label',
      on
        ? `MIDI on, ${devices} ${devices === 1 ? 'device' : 'devices'}`
        : 'MIDI off',
    );
    // Sync needs the MIDI inputs: without them its button is inert.
    this.syncButton.disabled = !on;
  }

  private updateStatus(): void {
    if (this.midiError !== null && !this.midi.isEnabled) {
      this.statusLine.textContent = this.midiError;
      this.statusLine.classList.add('is-error');
      return;
    }
    const selected = variationIndex(this.selectedVariationMask);
    const name =
      (selected < 0
        ? GROUP_NAMES[this.selectedGroup]?.[0]
        : GROUP_NAMES[this.selectedGroup]?.[selected]) ?? 'Rhythm';
    const bank =
      selected < 0
        ? 'no A/B/C (intro/fill)'
        : `variation ${VARIATION_NAMES[selected] ?? 'A'}`;
    const bpm = this.engine.tempo;
    const tempo = Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, bpm));
    const keys = countBits(this.selectedMask);
    const combo = keys > 1 ? ` · ${keys}-key combination` : '';
    const sync = this.syncOn
      ? ` · MIDI sync${
          this.clockTempo > 0 ? ` ${this.clockTempo} BPM` : ''
        }${this.midiArmed ? ' · armed' : ''}`
      : '';
    const midi = this.midi.isEnabled
      ? ` · MIDI: ${
          this.midi.deviceNames.length > 0
            ? this.midi.deviceNames.join(', ')
            : 'no devices'
        }`
      : '';
    this.statusLine.textContent = `${name}${combo} · ${bank} · ${tempo} BPM${sync}${midi}`;
    this.statusLine.classList.remove('is-error');
  }
}

/**
 * The group the engine's priority chain picks from a button mask. An empty
 * mask falls back to group 0 (Waltz), as the panel pull-downs do.
 */
function highestGroup(mask: number): number {
  return mask === 0 ? 0 : 31 - Math.clz32(mask);
}

function countBits(mask: number): number {
  let value = mask >>> 0;
  let count = 0;
  while (value !== 0) {
    value &= value - 1;
    count += 1;
  }
  return count;
}

/** How far a pan knob sits from the centre, spoken as left or right. */
function panDescription(value: number): string {
  const percent = Math.round(Math.abs(value - 0.5) * 200);
  if (percent < 1) {
    return 'centre';
  }
  return value < 0.5 ? `${percent} percent left` : `${percent} percent right`;
}
