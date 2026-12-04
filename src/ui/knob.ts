const SVG_NS = 'http://www.w3.org/2000/svg';
const CX = 60;
const CY = 60;
/* The printed scale sweeps clockwise from the 0 mark at 7:30 to the MAX
   mark at 4:30, leaving the bottom of the knob free of marks. */
const ARC_START = -225;
const ARC_END = 45;
/* A large knob has twelve tick positions around a full turn, but the
   bottom-most one is absent: eleven marks run from 7:00 to 5:00. */
const DIAL_MISSING_ANGLE = 90;

export type KnobSize = 'small' | 'large';

export interface KnobOptions {
  ariaLabel: string;
  size: KnobSize;
  value: number;
  min: number;
  max: number;
  defaultValue?: number;
  ticks?: number;
  dialTicks?: boolean;
  tickLabels?: ReadonlyArray<string>;
  endLabels?: { left?: string; right?: string };
  noteSymbols?: { left: string; right: string };
  label?: string;
  formatValue?: (value: number) => string;
  onChange?: (value: number, commit: boolean) => void;
}

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, String(value));
  }
  return element;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function polar(angleDegrees: number, radius: number): { x: number; y: number } {
  const radians = (angleDegrees * Math.PI) / 180;
  return {
    x: CX + Math.cos(radians) * radius,
    y: CY + Math.sin(radians) * radius,
  };
}

function angleFor(position: number, start: number, end: number): number {
  return start + (end - start) * clamp(position, 0, 1);
}

/**
 * A panel knob with its printed scale. It is pointer driven only: the
 * machine is a panel, not a form, and the control has no tab stop.
 */
export class Knob {
  readonly element: HTMLDivElement;
  private readonly options: KnobOptions;
  private readonly pointer: SVGGElement;
  private readonly scaleStart: number;
  private readonly scaleEnd: number;
  private value: number;
  private dragging = false;
  private startY = 0;
  private startValue = 0;

  constructor(options: KnobOptions) {
    this.options = options;
    this.value = clamp(options.value, options.min, options.max);

    const element = document.createElement('div');
    element.className = `knob knob-${options.size}`;
    element.setAttribute('role', 'slider');
    element.setAttribute('tabindex', '-1');
    element.setAttribute('aria-label', options.ariaLabel);
    element.setAttribute('aria-valuemin', String(options.min));
    element.setAttribute('aria-valuemax', String(options.max));

    const root = svg('svg', {
      viewBox: '0 0 120 120',
      class: 'knob-svg',
      'aria-hidden': 'true',
    });

    const defs = svg('defs');
    const bodyGradient = svg('radialGradient', {
      id: `knob-body-${Math.random().toString(36).slice(2)}`,
      cx: '38%',
      cy: '30%',
      r: '72%',
    });
    bodyGradient.append(
      svg('stop', { offset: '0%', 'stop-color': '#545553' }),
      svg('stop', { offset: '48%', 'stop-color': '#202120' }),
      svg('stop', { offset: '100%', 'stop-color': '#050605' }),
    );
    const capGradient = svg('radialGradient', {
      id: `knob-cap-${Math.random().toString(36).slice(2)}`,
      cx: '42%',
      cy: '32%',
      r: '70%',
    });
    capGradient.append(
      svg('stop', { offset: '0%', 'stop-color': '#3e3f3d' }),
      svg('stop', { offset: '70%', 'stop-color': '#111211' }),
      svg('stop', { offset: '100%', 'stop-color': '#000000' }),
    );
    defs.append(bodyGradient, capGradient);
    root.append(defs);

    const bodyRadius = options.size === 'small' ? 27 : 33;
    const tickOuter = options.size === 'small' ? 49 : 51;
    const tickInner = options.size === 'small' ? 43 : 44;
    const tickCount = options.ticks ?? (options.size === 'small' ? 5 : 17);
    if (options.dialTicks === true) {
      const step = 360 / (tickCount + 1);
      this.scaleStart = DIAL_MISSING_ANGLE + step;
      this.scaleEnd = this.scaleStart + (tickCount - 1) * step;
    } else {
      this.scaleStart = ARC_START;
      this.scaleEnd = ARC_END;
    }

    const scale = svg('g', { class: 'knob-scale' });
    for (let index = 0; index < tickCount; index += 1) {
      const position = tickCount === 1 ? 0.5 : index / (tickCount - 1);
      const angle = angleFor(position, this.scaleStart, this.scaleEnd);
      const inner = polar(angle, tickInner);
      const outer = polar(angle, tickOuter);
      scale.append(
        svg('line', {
          x1: inner.x,
          y1: inner.y,
          x2: outer.x,
          y2: outer.y,
          class: 'knob-tick',
        }),
      );
    }
    root.append(scale);

    const labels = svg('g', { class: 'knob-tick-labels' });
    const tickLabels = options.tickLabels ?? [];
    tickLabels.forEach((text, index) => {
      const count = tickLabels.length === tickCount ? tickCount : tickLabels.length;
      const position = count === 1 ? 0.5 : index / (count - 1);
      const point = polar(
        angleFor(position, this.scaleStart, this.scaleEnd),
        options.size === 'small' ? 56 : 58,
      );
      const label = svg('text', {
        x: point.x,
        y: point.y,
        'text-anchor': 'middle',
        'dominant-baseline': 'middle',
      });
      label.textContent = text;
      labels.append(label);
    });
    root.append(labels);

    const arcRadius = bodyRadius + 8;
    const arc = svg('path', {
      d: describeArc(arcRadius, this.scaleStart, this.scaleEnd),
      class: 'knob-arc',
    });
    root.append(arc);

    const body = svg('circle', {
      cx: CX,
      cy: CY,
      r: bodyRadius,
      fill: `url(#${bodyGradient.id})`,
      class: 'knob-body',
    });
    const cap = svg('circle', {
      cx: CX,
      cy: CY - 1,
      r: bodyRadius - 5,
      fill: `url(#${capGradient.id})`,
      class: 'knob-cap',
    });

    const pointer = svg('g', { class: 'knob-pointer' }) as SVGGElement;
    pointer.append(
      svg('line', {
        x1: CX,
        y1: CY,
        x2: CX + bodyRadius - 4,
        y2: CY,
        class: 'knob-pointer-line',
      }),
    );
    this.pointer = pointer;

    root.append(body, cap, pointer);

    if (options.endLabels !== undefined) {
      const left = svg('text', {
        x: 22,
        y: 105,
        'text-anchor': 'middle',
        class: 'knob-end-label',
      });
      left.textContent = options.endLabels.left ?? '';
      const right = svg('text', {
        x: 98,
        y: 105,
        'text-anchor': 'middle',
        class: 'knob-end-label',
      });
      right.textContent = options.endLabels.right ?? '';
      root.append(left, right);
    }

    if (options.noteSymbols !== undefined) {
      const left = svg('text', {
        x: 20,
        y: 106,
        'text-anchor': 'middle',
        class: 'knob-note-symbol',
      });
      left.textContent = options.noteSymbols.left;
      const right = svg('text', {
        x: 100,
        y: 106,
        'text-anchor': 'middle',
        class: 'knob-note-symbol',
      });
      right.textContent = options.noteSymbols.right;
      root.append(left, right);
    }

    element.append(root);

    if (options.label !== undefined) {
      const label = document.createElement('div');
      label.className = 'knob-label';
      label.textContent = options.label;
      element.append(label);
    }

    element.addEventListener('pointerdown', this.onPointerDown);
    element.addEventListener('pointermove', this.onPointerMove);
    element.addEventListener('pointerup', this.onPointerUp);
    element.addEventListener('pointercancel', this.onPointerUp);
    element.addEventListener('dblclick', this.onDoubleClick);
    element.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        const step = (options.max - options.min) * 0.01;
        const next = clamp(
          this.value + (event.deltaY < 0 ? step : -step),
          options.min,
          options.max,
        );
        this.setValue(next);
        this.options.onChange?.(this.value, true);
      },
      { passive: false },
    );

    this.element = element;
    this.setValue(this.value, false);
  }

  setValue(value: number, notify = true): void {
    this.value = clamp(value, this.options.min, this.options.max);
    const position =
      this.options.max === this.options.min
        ? 0
        : (this.value - this.options.min) / (this.options.max - this.options.min);
    const angle = angleFor(position, this.scaleStart, this.scaleEnd);
    this.pointer.setAttribute('transform', `rotate(${angle} ${CX} ${CY})`);
    this.element.setAttribute('aria-valuenow', String(this.value));
    if (this.options.formatValue !== undefined) {
      this.element.setAttribute(
        'aria-valuetext',
        this.options.formatValue(this.value),
      );
    }
    if (notify) {
      this.options.onChange?.(this.value, false);
    }
  }

  getValue(): number {
    return this.value;
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    event.preventDefault();
    this.dragging = true;
    this.startY = event.clientY;
    this.startValue = this.value;
    this.element.setPointerCapture(event.pointerId);
    this.element.classList.add('is-dragging');
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.dragging) {
      return;
    }
    const range = this.options.max - this.options.min;
    const delta = ((this.startY - event.clientY) / 180) * range;
    this.setValue(this.startValue + delta);
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!this.dragging) {
      return;
    }
    this.dragging = false;
    this.element.classList.remove('is-dragging');
    if (this.element.hasPointerCapture(event.pointerId)) {
      this.element.releasePointerCapture(event.pointerId);
    }
    this.options.onChange?.(this.value, true);
  };

  private readonly onDoubleClick = (): void => {
    const reset = this.options.defaultValue;
    if (reset === undefined) {
      return;
    }
    this.setValue(reset);
    this.options.onChange?.(this.value, true);
  };
}

function describeArc(radius: number, start: number, end: number): string {
  const from = polar(start, radius);
  const to = polar(end, radius);
  const largeArc = Math.abs(end - start) > 180 ? 1 : 0;
  return [
    'M',
    from.x,
    from.y,
    'A',
    radius,
    radius,
    0,
    largeArc,
    1,
    to.x,
    to.y,
  ].join(' ');
}
