const MODES = ['PAN', 'VOLUME', 'REVERB'] as const;

/**
 * The fraction of the slot height where each detent sits. The lever is 20 px
 * tall inside a 56 px slot, so its centre runs from 13 px to 43 px.
 */
const DETENTS = [13 / 56, 0.5, 43 / 56] as const;

const DEFAULT_MODE = 1;

function closestDetent(y: number, height: number): number {
  const fraction = y / height;
  let best = 0;
  for (let index = 1; index < DETENTS.length; index += 1) {
    const distance = Math.abs(fraction - (DETENTS[index] ?? 0));
    const bestDistance = Math.abs(fraction - (DETENTS[best] ?? 0));
    if (distance < bestDistance) {
      best = index;
    }
  }
  return best;
}

/**
 * The three-way selector on the top cover. It is pointer driven only, like
 * the rest of the panel, and keeps its position so the plastic lever can be
 * seen where it was left.
 */
export class ModeSwitch {
  private readonly control: HTMLButtonElement;
  private readonly slot: HTMLElement;
  private readonly labels: HTMLElement[] = [];
  private readonly onChange?: (mode: number) => void;
  private mode = DEFAULT_MODE;
  private dragging = false;

  constructor(root: HTMLElement, onChange?: (mode: number) => void) {
    const control = root.querySelector<HTMLButtonElement>('.mode-control');
    const slot = root.querySelector<HTMLElement>('.mode-slot');
    if (control === null || slot === null) {
      throw new Error('missing mode switch parts');
    }
    this.control = control;
    this.slot = slot;
    this.onChange = onChange;
    root
      .querySelectorAll<HTMLElement>('.mode-label')
      .forEach((label) => this.labels.push(label));

    control.addEventListener('pointerdown', this.onPointerDown);
    control.addEventListener('pointermove', this.onPointerMove);
    control.addEventListener('pointerup', this.onPointerUp);
    control.addEventListener('pointercancel', this.onPointerUp);
    control.addEventListener('wheel', this.onWheel, { passive: false });

    this.render();
  }

  private select(clientY: number): void {
    const rect = this.slot.getBoundingClientRect();
    if (rect.height === 0) {
      return;
    }
    this.setMode(closestDetent(clientY - rect.top, rect.height));
  }

  private setMode(next: number): void {
    if (next === this.mode) {
      return;
    }
    this.mode = next;
    this.render();
    this.onChange?.(this.mode);
  }

  private render(): void {
    this.control.dataset.mode = String(this.mode);
    this.control.setAttribute('aria-valuenow', String(this.mode));
    this.control.setAttribute('aria-valuetext', MODES[this.mode] ?? 'VOLUME');
    this.labels.forEach((label, index) => {
      label.classList.toggle('is-active', index === this.mode);
    });
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    this.dragging = true;
    this.control.setPointerCapture(event.pointerId);
    this.select(event.clientY);
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.dragging) {
      return;
    }
    this.select(event.clientY);
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!this.dragging) {
      return;
    }
    this.dragging = false;
    if (this.control.hasPointerCapture(event.pointerId)) {
      this.control.releasePointerCapture(event.pointerId);
    }
  };

  private readonly onWheel = (event: WheelEvent): void => {
    if (event.deltaY === 0) {
      return;
    }
    event.preventDefault();
    const next = Math.min(
      MODES.length - 1,
      Math.max(0, this.mode + (event.deltaY < 0 ? -1 : 1)),
    );
    this.setMode(next);
  };
}
