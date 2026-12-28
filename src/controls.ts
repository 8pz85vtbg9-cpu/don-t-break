export class Controls {
  sens = 1; useGyro = false; jump = false;
  private touch = 0; private roll = 0; private zero = 0;
  constructor(el: HTMLElement) {
    let x0 = 0, t0 = 0, moved = false;
    el.addEventListener('pointerdown', e => { x0 = e.clientX; t0 = e.timeStamp; moved = false; el.setPointerCapture(e.pointerId); });
    el.addEventListener('pointermove', e => {
      if (!e.buttons) return;
      if (Math.abs(e.clientX - x0) > 8) moved = true;
      this.touch = Math.max(-1, Math.min(1, (e.clientX - x0) / 90));
    });
    const up = (e: PointerEvent) => { if (!moved && e.timeStamp - t0 < 250) this.jump = true; this.touch = 0; };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', () => (this.touch = 0));
    addEventListener('deviceorientation', e => {
      const a = (screen.orientation?.angle ?? (window as any).orientation ?? 0) as number;
      this.roll = a === 90 ? e.beta ?? 0 : a === 270 || a === -90 ? -(e.beta ?? 0) : e.gamma ?? 0;
    });
  }
  async enableGyro(): Promise<boolean> {
    const D = (window as any).DeviceOrientationEvent;
    try { if (D?.requestPermission && (await D.requestPermission()) !== 'granted') return false; }
    catch { return false; }
    return !!D;
  }
  calibrate() { this.zero = this.roll; }
  /** -1..1, вправо положительный */
  get tilt() {
    const g = this.useGyro ? (this.roll - this.zero) / 25 : 0;
    return Math.max(-1, Math.min(1, (g + this.touch) * this.sens));
  }
}
