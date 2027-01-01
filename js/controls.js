// キーボード、マウス、指の操作を「どちらへ歩くか」「どちらを見るか」に変える
const KEYS = {
  KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', KeyD: 'right', ArrowLeft: 'turnLeft', ArrowRight: 'turnRight',
  KeyQ: 'turnLeft', KeyE: 'turnRight', ShiftLeft: 'run', ShiftRight: 'run'
};
const STICK_RANGE = 46;
const RUN_KNOB = 62;           // 走っているとき、丸が出ていく所
const RUN_KEY = 'techgare-ran';
const MOUSE = 0.0022;          // マウスで見回す速さ。大きくすると速い

export class Controls {
  // onLock：マウスの矢印を消して見回しているかどうかが変わったとき
  constructor(surface, stick, wake, onLock = () => {}) {
    this.surface = surface;
    this.enabled = true;
    this.held = new Set();
    this.stick = { x: 0, y: 0, id: null, run: false };
    this.lookId = null;
    this.turnX = 0;
    this.turnY = 0;
    const knob = stick.firstElementChild;
    // 走り方の案内は、この端末で一度走るまで出す
    let ran = false;
    try { ran = !!localStorage.getItem(RUN_KEY); } catch { /* 覚えられない環境では、開くたびに出す */ }
    stick.classList.toggle('teach', !ran);
    const setRun = on => {
      if (this.stick.run === on) return;
      this.stick.run = on;
      stick.classList.toggle('run', on);
      if (!on || ran) return;
      ran = true;
      stick.classList.remove('teach');
      try { localStorage.setItem(RUN_KEY, '1'); } catch { /* 覚えられなくても走れる */ }
    };

    addEventListener('keydown', e => {
      if (!this.enabled || !KEYS[e.code] || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      this.held.add(KEYS[e.code]);
      wake();
    });
    addEventListener('keyup', e => this.held.delete(KEYS[e.code]));
    addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => this.release());

    const moveStick = e => {
      const box = stick.getBoundingClientRect();
      let x = e.clientX - box.left - box.width / 2, y = e.clientY - box.top - box.height / 2;
      // 指が輪の外まで出たら走る。境目で歩きと走りが何度も入れかわらないよう、戻すときは少し内側まで
      const far = Math.hypot(x, y), edge = box.width / 2;
      setRun(far > (this.stick.run ? edge - 10 : edge + 4));
      const over = Math.max(1, far / STICK_RANGE), out = this.stick.run ? RUN_KNOB / STICK_RANGE : 1;
      x /= over; y /= over;
      knob.style.transform = `translate(${x * out}px, ${y * out}px)`;
      this.stick.x = x / STICK_RANGE;
      this.stick.y = y / STICK_RANGE;
      wake();
    };
    stick.addEventListener('pointerdown', e => {
      e.preventDefault();
      stick.setPointerCapture(e.pointerId);
      this.stick.id = e.pointerId;
      moveStick(e);
    });
    stick.addEventListener('pointermove', e => { if (e.pointerId === this.stick.id) moveStick(e); });
    this.dropStick = () => {
      setRun(false);
      Object.assign(this.stick, { x: 0, y: 0, id: null });
      knob.style.transform = '';
    };
    for (const name of ['pointerup', 'pointercancel']) stick.addEventListener(name, this.dropStick);

    let px = 0, py = 0;
    surface.addEventListener('pointerdown', e => {
      if (!this.enabled || this.lookId !== null) return;
      surface.focus({ preventScroll: true });
      if (this.locked) return;
      surface.setPointerCapture(e.pointerId);
      this.capture(e);          // できない環境では、ドラッグで見回す
      this.lookId = e.pointerId; px = e.clientX; py = e.clientY;
      surface.classList.add('looking');
    });
    surface.addEventListener('pointermove', e => {
      if (this.locked || e.pointerId !== this.lookId) return;
      const rate = e.pointerType === 'touch' ? 0.0055 : 0.0038;
      this.turnX -= (e.clientX - px) * rate;
      this.turnY -= (e.clientY - py) * rate;
      px = e.clientX; py = e.clientY;
      wake();
    });
    // FPSと同じ見回し方。マウスの矢印を消し、動かした分だけ向きを変える
    document.addEventListener('mousemove', e => {
      if (!this.locked || !this.enabled) return;
      if (Math.abs(e.movementX) > 500 || Math.abs(e.movementY) > 500) return;   // ブラウザがまれに出す、飛んだ値を捨てる
      this.turnX -= e.movementX * MOUSE;
      this.turnY -= e.movementY * MOUSE;
      wake();
    });
    document.addEventListener('pointerlockchange', () => {
      if (this.locked && !this.enabled) { document.exitPointerLock(); return; }
      if (this.locked) this.dropLook();
      onLock(this.locked);
    });
    this.dropLook = () => { this.lookId = null; surface.classList.remove('looking'); };
    for (const name of ['pointerup', 'pointercancel']) {
      surface.addEventListener(name, e => { if (e.pointerId === this.lookId) this.dropLook(); });
    }
  }

  get locked() { return document.pointerLockElement === this.surface; }

  // マウスで押したときだけ始める。Escで終わる
  capture(e) {
    if (e?.pointerType !== 'mouse' || !this.enabled || this.locked || !this.surface.requestPointerLock) return;
    try { this.surface.requestPointerLock()?.catch?.(() => {}); } catch { /* ドラッグで見回す */ }
  }

  free() { if (this.locked) document.exitPointerLock(); }

  release() { this.held.clear(); this.dropStick?.(); this.dropLook?.(); }

  get active() { return this.held.size > 0 || this.stick.id !== null; }

  read(dt) {
    const on = k => (this.held.has(k) ? 1 : 0);
    const turnX = this.turnX + (on('turnLeft') - on('turnRight')) * 1.9 * dt, turnY = this.turnY;
    this.turnX = this.turnY = 0;
    return {
      forward: on('up') - on('down') - this.stick.y,
      right: on('right') - on('left') + this.stick.x,
      run: this.held.has('run') || this.stick.run,
      turnX, turnY
    };
  }
}
