/**
 * Scales the whole machine down when the viewport has no room for it. The
 * cabinet is laid out at its natural size, so its proportions never drift;
 * a transform shrinks it like a picture in a frame.
 */
export class FitScaler {
  private readonly unit: HTMLElement;
  private readonly observer: ResizeObserver;
  private readonly onResize = (): void => this.fit();

  constructor(unit: HTMLElement) {
    this.unit = unit;
    this.observer = new ResizeObserver(() => this.fit());
    this.observer.observe(unit);
    window.addEventListener('resize', this.onResize);
  }

  dispose(): void {
    this.observer.disconnect();
    window.removeEventListener('resize', this.onResize);
  }

  fit(): void {
    const stage = this.unit.parentElement;
    if (stage === null) {
      return;
    }

    const width = stage.clientWidth;
    const naturalWidth = this.unit.offsetWidth;
    const naturalHeight = this.unit.offsetHeight;
    if (width === 0 || naturalWidth === 0 || naturalHeight === 0) {
      return;
    }

    const body = getComputedStyle(document.body);
    const padding =
      (parseFloat(body.paddingTop) || 0) +
      (parseFloat(body.paddingBottom) || 0);
    const room = window.innerHeight - padding - 56;

    const scale = Math.max(
      0.12,
      Math.min(1, width / naturalWidth, room / naturalHeight),
    );
    const shift = (width - scale * naturalWidth) / 2;

    this.unit.style.setProperty('--unit-scale', scale.toFixed(4));
    this.unit.style.setProperty('--unit-shift', `${shift.toFixed(2)}px`);
    this.unit.style.marginBottom = `${(scale - 1) * naturalHeight}px`;
  }
}
