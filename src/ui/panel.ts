import type { KryptonEngine } from '../audio/engine';
import {
  GROUP_NAMES,
  GROUP_ROWS,
  GROUP_TITLES,
  Q16,
  TEMPO_MAX,
  TEMPO_MIN,
  VARIATION_NAMES,
  VOLUME_GROUP_NAMES,
  groupGainFromKnob,
  knobFromTempo,
  masterFromKnob,
  tempoFromKnob,
  type PanelState,
  type Variation,
} from '../audio/protocol';
import { Knob } from './knob';

const DEFAULT_KNOB_POSITION = 0.72;
const DEFAULT_SWING = 0.33;
const DEFAULT_TEMPO = 120;
const DEFAULT_MASTER = 2 * Q16;

export class Panel {
  private readonly engine: KryptonEngine;
  private readonly root: HTMLElement;
  private readonly keyButtons = new Map<number, HTMLButtonElement>();
  private readonly variationButtons: HTMLButtonElement[] = [];
  private readonly instrumentKnobs: Knob[] = [];
  private readonly tempoKnob: Knob;
  private readonly swingKnob: Knob;
  private readonly volumeKnob: Knob;
  private readonly swingModeButton: HTMLButtonElement;
  private readonly startButton: HTMLButtonElement;
  private readonly introButton: HTMLButtonElement;
  private readonly pilot: HTMLElement;
  private readonly introLamp: HTMLElement;
  private readonly fillLamp: HTMLElement;
  private readonly statusLine: HTMLElement;

  private selectedMask = 1 << 13;
  private selectedGroup = 13;
  private selectedVariation: Variation = 0;

  constructor(engine: KryptonEngine, root: HTMLElement) {
    this.engine = engine;
    this.root = root;

    const keyGrid = this.query('#key-grid');
    const namesUpper = this.query('#names-upper');
    const namesLower = this.query('#names-lower');
    const instrumentKnobs = this.query('#instrument-knobs');
    this.swingModeButton = this.query<HTMLButtonElement>('#swing-mode');
    this.startButton = this.query<HTMLButtonElement>('#start-button');
    this.introButton = this.query<HTMLButtonElement>('#intro-button');
    this.pilot = this.query('#pilot-lamp');
    this.introLamp = this.query('#intro-lamp');
    this.fillLamp = this.query('#fill-lamp');
    this.statusLine = this.query('#status-line');

    this.buildNames(namesUpper, GROUP_ROWS[0] ?? []);
    this.buildNames(namesLower, GROUP_ROWS[1] ?? []);
    this.buildKeyGrid(keyGrid);
    this.buildVariationButtons();
    this.buildInstrumentKnobs(instrumentKnobs);

    this.swingKnob = new Knob({
      ariaLabel: 'Swing amount',
      size: 'large',
      value: DEFAULT_SWING,
      min: 0,
      max: 1,
      defaultValue: DEFAULT_SWING,
      ticks: 11,
      dialTicks: true,
      noteSymbols: { left: '♪', right: '♫' },
      formatValue: (value) => `${Math.round(value * 100)} percent swing`,
      onChange: (value) => {
        this.engine.setSwing(value * Q16);
      },
    });
    this.mount('#swing-knob', this.swingKnob);

    this.tempoKnob = new Knob({
      ariaLabel: 'Tempo',
      size: 'large',
      value: knobFromTempo(DEFAULT_TEMPO),
      min: 0,
      max: 1,
      defaultValue: knobFromTempo(DEFAULT_TEMPO),
      ticks: 11,
      dialTicks: true,
      tickLabels: ['', '1', '2', '3', '4', '5', '6', '7', '8', '9', ''],
      formatValue: (value) => `${tempoFromKnob(value)} BPM`,
      onChange: (value) => {
        this.engine.setTempo(tempoFromKnob(value));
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
      if (this.engine.panel.running) {
        // The engine drops a selection that waits for the end of the cycle
        // when it stops. Give the keys that are still pressed back to it
        // after the stop, so the machine does not roll back to the rhythm
        // that was sounding; a stopped transport takes them at once.
        this.engine.stop();
        this.engine.selectGroups(this.selectedMask, this.selectedVariation);
      } else {
        // The panel's keys are what the machine starts with, even if a
        // pending change was cancelled before the transport stopped.
        this.engine.selectGroups(this.selectedMask, this.selectedVariation);
        void this.engine.start();
      }
    });

    this.introButton.addEventListener('click', () => {
      this.engine.introFill();
    });

    this.swingModeButton.addEventListener('click', () => {
      const next = this.swingModeButton.getAttribute('aria-checked') === 'true' ? 0 : 1;
      this.engine.setSwingMode(next);
      this.renderSwingMode(next);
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
        button.title = 'Click to select; Shift-click to add to a combination';
        const dimple = document.createElement('span');
        dimple.className = 'key-dimple';
        dimple.setAttribute('aria-hidden', 'true');
        button.append(dimple);
        button.addEventListener('click', (event) => {
          this.selectGroup(group, event);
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
      const variation: Variation = value === 1 ? 1 : value === 2 ? 2 : 0;
      this.variationButtons[variation] = button;
      button.addEventListener('click', () => {
        // Always hand the bank over, even when the panel already shows it:
        // the panel's idea and the engine's can differ while a change waits
        // for the end of the cycle.
        this.selectedVariation = variation;
        this.engine.setVariation(variation);
        this.renderVariation(variation);
        this.updateStatus();
      });
    });
  }

  private buildInstrumentKnobs(host: HTMLElement): void {
    VOLUME_GROUP_NAMES.forEach((name, group) => {
      const knob = new Knob({
        ariaLabel: `${name.replace(/\n/g, ' ')} volume`,
        size: 'small',
        value: DEFAULT_KNOB_POSITION,
        min: 0,
        max: 1,
        defaultValue: DEFAULT_KNOB_POSITION,
        ticks: 11,
        endLabels: { left: '0', right: 'MAX' },
        label: name,
        formatValue: (value) =>
          `${name.replace(/\n/g, ' ')} ${Math.round(value * 100)} percent`,
        onChange: (value) => {
          this.engine.setGroupVolume(group, groupGainFromKnob(value));
        },
      });
      const cell = document.createElement('div');
      cell.className = 'instrument-cell';
      cell.append(knob.element);
      host.append(cell);
      this.instrumentKnobs.push(knob);
    });
  }

  private selectGroup(group: number, event: MouseEvent): void {
    const bit = 1 << group;
    const combine = event.shiftKey || event.ctrlKey || event.metaKey;
    let nextMask = combine ? this.selectedMask ^ bit : bit;
    if (nextMask === 0) {
      nextMask = bit;
    }
    if (nextMask === this.selectedMask) {
      return;
    }
    this.selectedMask = nextMask;
    this.selectedGroup = highestGroup(this.selectedMask);
    this.engine.selectGroups(this.selectedMask, this.selectedVariation);
    this.renderSelection(this.selectedVariation);
    this.updateStatus();
  }

  private setVolume(position: number): void {
    const value = masterFromKnob(position);
    this.engine.setMasterVolume(value);
    this.volumeKnob.element.classList.toggle('is-off', value === 0);
    this.updateStatus();
  }

  private render(state: PanelState): void {
    if (state.group >= 0) {
      this.selectedGroup = state.group;
    }
    this.selectedVariation = state.variation;
    this.renderSelection(this.selectedVariation);
    this.renderRunning(
      state.running,
      state.step,
      state.beatsPerMeasure,
    );
    this.renderLamps(state.lamps);
    this.updateStatus();
  }

  private renderSelection(variation: Variation): void {
    this.keyButtons.forEach((button, key) => {
      const active = (this.selectedMask & (1 << key)) !== 0;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    this.renderVariation(variation);
  }

  private renderVariation(variation: Variation): void {
    this.variationButtons.forEach((button, index) => {
      const active = index === variation;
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

  private updateStatus(): void {
    const name =
      GROUP_NAMES[this.selectedGroup]?.[this.selectedVariation] ?? 'Rhythm';
    const variation = VARIATION_NAMES[this.selectedVariation] ?? 'A';
    const bpm = this.engine.tempo;
    const tempo = Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, bpm));
    const keys = countBits(this.selectedMask);
    const combo = keys > 1 ? ` · ${keys}-key combination` : '';
    this.statusLine.textContent = `${name}${combo} · variation ${variation} · ${tempo} BPM`;
    this.statusLine.classList.remove('is-error');
  }
}

function highestGroup(mask: number): number {
  return 31 - Math.clz32(mask);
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
