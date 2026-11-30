const BLOCKED = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Backquote']);

export class Input {
  constructor(canvas) {
    this.down = new Set();
    this.pressed = new Set();
    this.buttons = new Set();
    this.clicks = new Set();
    this.wheel = 0;
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.locked = false;
    this.dragging = false;
    this.enabled = true;
    this.lastMouse = -Infinity; // seconds; used to hand the camera back to auto-follow
    this.sensitivity = 1;
    this.invertY = false;

    addEventListener('keydown', (e) => {
      if (BLOCKED.has(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.down.add(e.code);
      this.pressed.add(e.code);
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => { this.down.clear(); this.buttons.clear(); });

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('mousedown', (e) => {
      if (!this.locked && e.button === 0 && this.enabled) {
        // first click only captures the mouse, it doesn't shoot
        canvas.requestPointerLock?.()?.catch?.(() => {});
        this.dragging = true;
        return;
      }
      this.buttons.add(e.button);
      this.clicks.add(e.button);
      this.dragging = true;
    });
    addEventListener('mouseup', (e) => { this.buttons.delete(e.button); this.dragging = false; });
    canvas.addEventListener('wheel', (e) => { this.wheel += Math.sign(e.deltaY); e.preventDefault(); }, { passive: false });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (!this.locked) this.buttons.clear();
    });
    addEventListener('mousemove', (e) => {
      if (!this.locked && !this.dragging) return;
      // some browsers report a huge spike on the first locked event
      this.mouseDX += Math.max(-200, Math.min(200, e.movementX)) * this.sensitivity;
      this.mouseDY += Math.max(-200, Math.min(200, e.movementY)) * this.sensitivity * (this.invertY ? -1 : 1);
      this.lastMouse = performance.now() / 1000;
    });
  }

  key(code) { return this.enabled && this.down.has(code); }
  hit(code) { return this.pressed.has(code); }
  button(b) { return this.enabled && this.buttons.has(b); }
  clicked(b) { return this.enabled && this.clicks.has(b); }

  endFrame() {
    this.pressed.clear();
    this.clicks.clear();
    this.wheel = 0;
    this.mouseDX = 0;
    this.mouseDY = 0;
  }
}
