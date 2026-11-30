const BLOCKED = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Backquote']);

export class Input {
  constructor(canvas) {
    this.down = new Set();
    this.pressed = new Set();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.locked = false;
    this.dragging = false;
    this.lastMouse = -Infinity; // seconds; used to hand the camera back to auto-follow

    addEventListener('keydown', (e) => {
      if (BLOCKED.has(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.down.add(e.code);
      this.pressed.add(e.code);
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());

    canvas.addEventListener('mousedown', () => {
      this.dragging = true;
      if (!this.locked) canvas.requestPointerLock?.()?.catch?.(() => {});
    });
    addEventListener('mouseup', () => (this.dragging = false));
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
    });
    addEventListener('mousemove', (e) => {
      if (!this.locked && !this.dragging) return;
      // some browsers report a huge spike on the first locked event
      this.mouseDX += Math.max(-200, Math.min(200, e.movementX));
      this.mouseDY += Math.max(-200, Math.min(200, e.movementY));
      this.lastMouse = performance.now() / 1000;
    });
  }

  key(code) { return this.down.has(code); }
  hit(code) { return this.pressed.has(code); }

  endFrame() {
    this.pressed.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
  }
}
