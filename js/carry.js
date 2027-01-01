// 歩く視点のまま模様替えをする。画面のまん中の印で家具を選び、持ち上げ、見ている先へ動かして置く。
// 部屋からはみ出さない決まり、壁への付け方、元に戻す記録は、上からの図と同じもの（editor.js）を使う
import * as THREE from 'three';
import { readItems, setHeight } from './layout.js';
import { sfx, sfxOf } from './sound.js';

const STEP = Math.PI / 12;                 // 1回で回す角度（15°）
const FAR = 4.5;                           // 持った家具を離せる、いちばん遠い距離（m）
const EASY = 0.05;                         // 看板が、もとの高さにぴたっと止まる近さ（m）
const LOW = 0.2;                           // これより低い面（ポールの土台など）には、のせない（m）
const PEN = 1.0;                           // 閉じこめられたとみなす広さ（m²）
const AIM = 0x46f2ff, GOOD = 0x2fd27a, WARN = 0xff3b14;
const $ = id => document.getElementById(id);
const shot = furniture => JSON.stringify(readItems(furniture));

// 家具に囲まれた狭い所にいるときは、広い所へ出る位置を返す（出なくてよいときは null）
export function escape(grid, x, z) {
  const from = grid.nearestFree(x, z), group = new Int32Array(grid.blocked.length), sizes = [0];
  for (let k = 0; k < group.length; k++) {
    if (grid.blocked[k] || group[k]) continue;
    const id = sizes.length, line = [k];
    let size = 0;
    group[k] = id;
    while (line.length) {
      const q = line.pop(), col = q % grid.cols;
      size++;
      for (const n of [col ? q - 1 : -1, col < grid.cols - 1 ? q + 1 : -1, q - grid.cols, q + grid.cols]) {
        if (n >= 0 && n < group.length && !grid.blocked[n] && !group[n]) { group[n] = id; line.push(n); }
      }
    }
    sizes.push(size);
  }
  const wide = sizes.indexOf(Math.max(...sizes)), here = group[grid.index(from.x, from.z)];
  if (!wide || here === wide || sizes[here] * grid.cellSize ** 2 >= PEN) return null;
  let best = null, near = Infinity;
  group.forEach((g, k) => {
    if (g !== wide) return;
    const p = grid.center(k), d = Math.hypot(p.x - x, p.z - z);
    if (d < near) { near = d; best = p; }
  });
  return best;
}

export class Carry {
  // extras：家具のほかに、重なりを調べる物（{ thing, of：のっている家具 }）
  // onLift：持ったとき（歩ける場所を作り直す）、onList：一覧の開け閉め
  constructor({ editor, walker, controls, canvas, world, room, wake, onLift, onList, extras = [] }) {
    Object.assign(this, { editor, walker, controls, canvas, room, wake, onLift, onList, extras });
    this.furniture = editor.furniture;
    this.held = null;      // 持っている家具
    this.target = null;    // 印を合わせている家具
    this.listing = false;
    this.ray = new THREE.Raycaster();
    const ink = () => new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.95, depthTest: false });
    this.bars = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), ink(), 13);
    this.pad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.4, depthWrite: false }));
    for (const o of [this.bars, this.pad]) { o.visible = false; o.frustumCulled = false; o.renderOrder = 10; world.add(o); }
    this.bind();
  }

  get on() { return this.editor.walking; }
  get ready() { return this.on && !this.listing; }

  start() { this.seen = ''; this.show(); this.wake(); }

  stop() {
    this.cancel();
    this.list(false);
    this.target = null;
    this.bars.visible = this.pad.visible = false;
  }

  // 見ている向きの線。turn・tilt は、向きを少しずらすとき
  aim(turn = 0, tilt = 0) {
    const { x, z } = this.walker, yaw = this.walker.yaw + turn, pitch = Math.max(-1.5, Math.min(1.5, this.walker.pitch + tilt)), c = Math.cos(pitch);
    this.ray.ray.origin.set(x, this.room.eyeHeight, z);
    this.ray.ray.direction.set(-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c);
    return this.ray.ray;
  }

  // 印の先にある家具。細い脚のすきまなどを見ているときは、家具を囲む箱で選ぶ
  pick() {
    const line = this.aim(), all = [...this.furniture.values()].filter(f => f.visible);
    const hit = this.ray.intersectObjects(all, false)[0];
    if (hit) return { f: hit.object, at: hit.point };
    let best = null, near = Infinity;
    const local = new THREE.Ray(), back = new THREE.Matrix4(), box = new THREE.Box3(), at = new THREE.Vector3();
    for (const f of all) {
      box.copy(f.geometry.boundingBox).expandByScalar(0.04);
      local.copy(line).applyMatrix4(back.copy(f.matrixWorld).invert());
      if (box.containsPoint(local.origin) || !local.intersectBox(box, at)) continue;
      at.applyMatrix4(f.matrixWorld);
      const d = at.distanceTo(line.origin);
      if (d < near) { near = d; best = { f, at: at.clone() }; }
    }
    return best;
  }

  // 見ている線が、高さ h の面か壁に当たる所
  spot(h) {
    const { origin: o, direction: d } = this.aim(), b = this.room.bounds;
    let t = Math.min(d.x > 0 ? (b.maxX - o.x) / d.x : d.x < 0 ? (b.minX - o.x) / d.x : Infinity, d.z > 0 ? (b.maxZ - o.z) / d.z : d.z < 0 ? (b.minZ - o.z) / d.z : Infinity);
    const level = (h - o.y) / d.y;
    if (level > 0) t = Math.min(t, level);
    const far = Math.hypot(d.x, d.z) * t;
    if (this.held && this.held.userData.type !== 'sign' && far > this.far) t *= this.far / far;
    return { x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t };
  }

  // 見ている先に、のせられる面があれば、そこへ置いてその高さを返す。なければ null（床に置く）
  perch(f) {
    const line = this.aim(this.lean.turn, this.lean.tilt), e = this.editor, b = f.geometry.boundingBox;
    const others = [...this.furniture.values()].filter(g => g !== f && g.visible && g.userData.type !== 'sign' && g.userData.type !== 'cord');
    const hit = this.ray.intersectObjects(others, false)[0], d = line.direction, flat = Math.hypot(d.x, d.z);
    if (!hit || Math.hypot(hit.point.x - line.origin.x, hit.point.z - line.origin.z) > this.far) return null;
    // 画面などの立った面を見ているときは、少し手前の、机の面を使う
    for (const back of [0, 0.05, 0.15, 0.3]) {
      const x = hit.point.x - d.x / flat * back, z = hit.point.z - d.z / flat * back;
      for (const h of this.editor.heights(x, z, f).filter(y => y > LOW && y < hit.point.y + 0.01).sort((p, q) => q - p)) {
        const y = h - b.min.y;
        if (y > e.limits(f)[1]) continue;
        e.moveTo(f, { x, z });
        const o = e.center(f), room = e.heights(o.x, o.z, f).every(q => q < h + 0.01 || q > h + b.max.y - b.min.y);   // 棚の段では、上の段につかえないか
        if (room && e.support(f, h) >= 0.5) return y;
      }
    }
    return null;
  }

  lift(f, at, before = shot(this.furniture)) {
    const { type, box } = f.userData, eye = this.room.eyeHeight, o = this.editor.center(f), w = this.walker;
    this.before = before;
    this.old = JSON.parse(before)[f.name];
    this.held = f;
    const gap = Math.hypot(o.x - w.x, o.z - w.z);
    this.far = Math.max(FAR, gap + 0.5);
    this.near = type === 'cord' ? 0 : Math.min(gap, Math.hypot(box.w, box.d) * 0.4 + 0.35);
    // つかんだ所が、そのまま印の下に来るように動かす。目の高さに近い所は向きのわずかな差で遠くへ飛ぶので、低い面で動かす
    const y = (at?.y ?? 0) - (type === 'cord' ? 0 : f.position.y - f.userData.base);   // 高い所にある物も、床にあるときと同じ動かし方にする
    this.moved = !at;        // 持っただけでは、位置も高さも変えない
    this.manual = false;     // 手で高さを変えたら、置くまで保つ
    // 机などの上の物は、印が物の横を指していても、その物の底の所を見ているものとして始める。ずれは、見回すあいだになくす
    this.lean = { turn: 0, tilt: 0 };
    if (at && type !== 'sign' && f.position.y > f.userData.base) {
      const turn = Math.atan2(w.x - o.x, w.z - o.z) - w.yaw;
      this.lean = { turn: Math.atan2(Math.sin(turn), Math.cos(turn)), tilt: Math.atan2(f.position.y + f.geometry.boundingBox.min.y - eye, Math.max(0.1, gap)) - w.pitch };
    }
    this.level = type === 'sign' ? 0 : y > eye - 0.55 && y < eye + 0.35 ? (type === 'cord' ? eye + 0.6 : 0.6) : y;
    this.grip = at && type !== 'sign' ? { x: o.x - at.x, z: o.z - at.z } : { x: 0, z: 0 };
    const p = this.spot(this.level);
    // 持ち上げた瞬間に飛ばないよう、ずれは、見回したり歩いたりするあいだに少しずつなくす
    this.slip = at ? { x: o.x - p.x - this.grip.x, y: f.position.y + this.middle(f) - p.y, z: o.z - p.z - this.grip.z } : { x: 0, y: 0, z: 0 };
    this.pose = { x: w.x, z: w.z, yaw: w.yaw, pitch: w.pitch };
    this.onLift();
    sfxOf('lift', f);
    this.show();
    this.wake();
  }

  middle(f) { const b = f.geometry.boundingBox; return (b.min.y + b.max.y) / 2; }

  follow() {
    const w = this.walker, f = this.held, was = this.pose;
    const ease = Math.exp(-(Math.abs(w.yaw - was.yaw) + Math.abs(w.pitch - was.pitch)) * 5 - Math.hypot(w.x - was.x, w.z - was.z) * 1.5);
    this.pose = { x: w.x, z: w.z, yaw: w.yaw, pitch: w.pitch };
    if (ease > 0.9999 && !this.moved) return;
    this.moved = true;
    for (const k of ['x', 'y', 'z']) this.slip[k] *= ease;
    this.lean.turn *= ease; this.lean.tilt *= ease;
    const { type, fixed, base } = f.userData;
    if (type !== 'sign' && !fixed) {
      const y = this.perch(f);
      if (!this.manual) this.editor.setY(f, y ?? base);
      if (y !== null) return;
    }
    const p = this.spot(this.level);
    let x = p.x + this.grip.x + this.slip.x, z = p.z + this.grip.z + this.slip.z;
    if (f.userData.type !== 'sign' && Math.hypot(x - w.x, z - w.z) < this.near) { x = w.x - Math.sin(w.yaw) * this.near; z = w.z - Math.cos(w.yaw) * this.near; }
    this.editor.moveTo(f, { x, z });
    if (type !== 'sign' || fixed || this.manual) return;
    const y = p.y + this.slip.y - this.middle(f);      // 看板は、見ている高さに、まん中を合わせる
    this.editor.setY(f, Math.abs(y - base) < EASY ? base : y);
  }

  // 5cmずつ上げ下げする
  raise(way) {
    const f = this.held;
    if (!f || f.userData.fixed) return;
    this.manual = true;
    this.editor.raise(f, way);
    sfx('turn', f.position);
    this.wake();
  }

  put() {
    if (!this.held) return;
    sfxOf('put', this.held);
    this.held = null;
    if (shot(this.furniture) !== this.before) this.editor.remember(this.before);
    this.done();
  }

  // 持つ前の所へ戻す
  restore() {
    const f = this.held, { x, y, z, yaw, shown } = this.old;
    this.held = null;
    f.position.x = x; f.position.z = z; setHeight(f, y); f.rotation.y = yaw; f.visible = shown;
    return f;
  }
  cancel() { if (this.held) { sfx('undo', this.restore().position); this.done(); } }

  stow() {
    if (this.held) {
      const f = this.restore();
      if (f.visible) { this.editor.remember(this.before); f.visible = false; sfx('stow'); }
      this.done();
    } else if (this.target) { this.editor.stow(this.target); this.done(false); }
  }

  done(refresh = true) {
    this.seen = '';
    if (refresh) this.editor.refresh();
    this.show();
    this.wake();
  }

  act() { if (this.held) this.put(); else if (this.target) this.lift(this.target, this.at); }

  rotate(angle) {
    const f = this.held;
    if (!f) return;
    f.rotation.y = Math.atan2(Math.sin(f.rotation.y + angle), Math.cos(f.rotation.y + angle));
    sfx('turn', f.position);
    this.wake();
  }

  undo() { if (this.held) this.cancel(); else { this.editor.undo(); this.done(false); } }
  redo() { if (!this.held) { this.editor.redo(); this.done(false); } }

  // 一覧で選んだ家具を、広い面を自分に向けて、目の前に出す
  take(f, e) {
    this.list(false, e);
    const before = shot(this.furniture), w = this.walker, { type, box } = f.userData;
    f.visible = true;
    if (type !== 'sign') {
      const yaw = Math.round((w.yaw + (box.d > box.w * 1.5 ? Math.PI / 2 : 0)) / STEP) * STEP;   // 奥に長い家具は、広い面をこちらに向ける
      f.rotation.y = Math.atan2(Math.sin(yaw), Math.cos(yaw));
      const ahead = Math.hypot(box.w, box.d) / 2 + 1.4, look = Math.atan2(this.room.eyeHeight, ahead);
      if (type === 'cord') w.pitch = Math.max(w.pitch, 0.35); else w.pitch = Math.min(w.pitch, -look);
    }
    this.lift(f, null, before);
  }

  // 一覧で「配置中」を押したとき、その家具のほうを向く
  face(f, e) {
    this.list(false, e);
    const o = this.editor.center(f), w = this.walker, b = f.geometry.boundingBox, dx = o.x - w.x, dz = o.z - w.z;
    w.yaw = Math.atan2(-dx, -dz);
    w.pitch = Math.max(-1.2, Math.min(1.2, Math.atan2(f.position.y + (b.min.y + b.max.y) / 2 - this.room.eyeHeight, Math.max(0.3, Math.hypot(dx, dz)))));
    this.wake();
  }

  list(on, e) {
    if (on === this.listing || (on && (!this.on || this.held))) return;
    this.listing = on;
    this.onList(on, e);
    this.show();
    this.wake();
  }

  // f を囲む箱に、物 g の形が入りこんでいるか。机の上や棚の中では、囲む箱どうしだと、いつも重なってしまうため
  touches(f, g) {
    const back = f.matrixWorld.clone().invert(), box = f.geometry.boundingBox.clone().expandByScalar(-0.015), m = new THREE.Matrix4(), t = new THREE.Triangle(), part = new THREE.Box3();
    let hit = false;
    g.updateWorldMatrix(true, true);
    g.traverseVisible(o => {
      if (hit || !o.isMesh || o.name === 'edit-tag') return;
      const { attributes: { position: p }, index } = o.geometry;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      m.multiplyMatrices(back, o.matrixWorld);
      if (!part.copy(o.geometry.boundingBox).applyMatrix4(m).intersectsBox(box)) return;
      for (let i = 0, n = index ? index.count : p.count; i < n && !hit; i += 3) {
        [t.a, t.b, t.c].forEach((v, k) => v.fromBufferAttribute(p, index ? index.getX(i + k) : i + k).applyMatrix4(m));
        hit = box.intersectsTriangle(t);
      }
    });
    return hit;
  }

  // ほかの家具と重なっているか。床の物どうしと看板は、囲む箱どうしで調べる
  crowded(f) {
    f.updateMatrixWorld();
    const raised = q => q.userData.type !== 'sign' && q.position.y !== q.userData.base;
    for (const { thing, of } of this.extras) if (of !== f && of.visible && f.userData.type !== 'sign' && this.touches(f, thing)) return true;
    const plan = q => {
      const { box } = q.userData, o = this.editor.center(q), c = Math.cos(q.rotation.y), s = Math.sin(q.rotation.y), b = q.geometry.boundingBox;
      return { o, w: box.w / 2 - 0.015, d: box.d / 2 - 0.015, u: [c, -s], v: [s, c], low: q.position.y + b.min.y, high: q.position.y + b.max.y };
    };
    const a = plan(f), size = (p, n) => p.w * Math.abs(p.u[0] * n[0] + p.u[1] * n[1]) + p.d * Math.abs(p.v[0] * n[0] + p.v[1] * n[1]);
    for (const g of this.furniture.values()) {
      if (g === f || !g.visible) continue;
      if (g.userData.type !== 'sign' && f.userData.type !== 'sign' && (raised(f) || raised(g))) { if (this.touches(f, g)) return true; continue; }
      const b = plan(g);
      if (Math.min(a.high, b.high) - Math.max(a.low, b.low) < 0.03) continue;
      if ([a.u, a.v, b.u, b.v].every(n => Math.abs((a.o.x - b.o.x) * n[0] + (a.o.z - b.o.z) * n[1]) < size(a, n) + size(b, n))) return true;
    }
    return false;
  }

  // 毎回の描画の前に呼ぶ
  step() {
    if (!this.ready) { this.bars.visible = this.pad.visible = false; return; }
    if (this.held) this.follow();
    else {
      const w = this.walker, now = [w.x, w.z, w.yaw, w.pitch].join();
      if (now !== this.seen) {        // 視点が動いたときだけ調べる
        this.seen = now;
        const hit = this.pick();
        this.target = hit?.f || null;
        this.at = hit?.at;
      }
    }
    this.outline(this.held || this.target);
    this.show();
  }

  outline(f) {
    this.bars.visible = !!f;
    this.pad.visible = !!this.held;
    this.clash = !!this.held && this.crowded(f);
    this.float = !!this.held && this.editor.floating(f);
    if (!f) return;
    f.updateMatrixWorld();
    const color = !this.held ? AIM : this.clash ? WARN : GOOD, b = f.geometry.boundingBox;
    const mid = b.getCenter(new THREE.Vector3()), size = b.getSize(new THREE.Vector3()).addScalar(0.03), m = new THREE.Matrix4();
    const { x, z } = this.editor.center(f), T = Math.max(0.005, Math.min(0.02, Math.hypot(x - this.walker.x, z - this.walker.z) * 0.005));   // 遠くでも近くでも、同じくらいの太さに見せる
    this.bars.material.color.set(color);
    this.pad.material.color.set(color);
    let i = 0;
    for (const a of ['x', 'y', 'z']) for (const p of [-1, 1]) for (const q of [-1, 1]) {
      const [j, k] = ['x', 'y', 'z'].filter(n => n !== a), at = mid.clone(), s = new THREE.Vector3(T, T, T);
      at[j] += size[j] / 2 * p; at[k] += size[k] / 2 * q; s[a] = size[a] + T;
      this.bars.setMatrixAt(i++, m.makeScale(s.x, s.y, s.z).setPosition(at).premultiply(f.matrixWorld));
    }
    // 床から離れている物は、真下の床まで細い線をおろして、高さを分かるようにする
    const low = f.position.y + b.min.y, drop = this.held && !f.userData.fixed && low > 0.03;
    this.bars.setMatrixAt(12, drop ? m.makeScale(T, low, T).setPosition(x, low / 2, z) : m.makeScale(0, 0, 0));
    this.pad.material.depthTest = !drop;
    this.bars.instanceMatrix.needsUpdate = true;
    this.pad.position.set(x, 0.012, z);
    this.pad.rotation.y = f.rotation.y;
    this.pad.scale.set(size.x + 0.05, 1, size.z + 0.05);
  }

  // 文字とボタンを、今できることに合わせる
  show() {
    const f = this.held || this.target, held = !!this.held, wall = held && f.userData.type === 'sign';
    const text = !f ? (this.controls.locked || matchMedia('(any-pointer:coarse)').matches ? '印を家具に合わせてください' : '画面をクリックすると、マウスで見回せます')
      : f.userData.label + (held && this.clash ? '：ほかの家具と重なっています' : held && this.float ? '：浮いています' : wall ? '：壁の近くでは、壁に付きます' : '');
    const state = [text, this.controls.locked, held, !!f, this.editor.undoStack.length > 0, this.editor.redoStack.length > 0].join('|');
    if (state === this.shown) return;
    this.shown = state;
    $('place-name').textContent = text;
    $('place-name').classList.toggle('warn', held && (!!this.clash || !!this.float));
    $('place-esc').hidden = !this.controls.locked;
    $('place-aim').classList.toggle('on', !!f);
    $('place-grab').hidden = $('place-stow').hidden = !f;
    $('place-grab').firstChild.data = held ? '置く' : '持つ';
    for (const id of ['place-left', 'place-right', 'place-cancel']) $(id).hidden = !held;
    for (const id of ['place-rise', 'place-sink']) $(id).hidden = !held || !!f.userData.fixed;
    for (const id of ['place-undo', 'place-redo', 'place-top']) $(id).hidden = held;
    $('place-undo').setAttribute('aria-disabled', !this.editor.undoStack.length);
    $('place-redo').setAttribute('aria-disabled', !this.editor.redoStack.length);
  }

  bind() {
    const c = this.canvas;
    let down = null, roll = 0, rolled = 0;
    c.addEventListener('pointerdown', e => {
      if (!this.ready) return;
      const locked = this.controls.locked;
      if (locked) { down = null; if (e.button === 0) this.act(); else if (e.button === 2) this.cancel(); return; }
      down = down ? { id: null } : { id: e.pointerId, x: e.clientX, y: e.clientY, at: performance.now() };   // 2本目の指が触れたら、押したことにしない
    });
    c.addEventListener('pointerup', e => {
      const d = down;
      down = null;
      if (!this.ready || !d || d.id !== e.pointerId || e.button > 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8 || performance.now() - d.at > 400) return;
      if (e.pointerType !== 'mouse') { this.act(); return; }
      // 矢印が消えたときは、見回し始めるためのクリックだったので、持ったり置いたりしない
      setTimeout(() => { if (this.ready && !this.controls.locked) this.act(); }, 250);
    });
    c.addEventListener('pointercancel', () => { down = null; });
    c.addEventListener('contextmenu', e => { if (this.on) e.preventDefault(); });
    c.addEventListener('wheel', e => {
      if (!this.ready || !this.held) return;
      e.preventDefault();
      const spin = e.deltaY || e.deltaX;       // Shiftを押すと、横の動きとして届くことがある
      if (Math.sign(spin) !== Math.sign(roll)) roll = 0;
      roll += spin * (e.deltaMode ? 33 : 1);
      if (Math.abs(roll) < 50 || performance.now() - rolled < 50) return;
      if (e.shiftKey) this.raise(roll > 0 ? -1 : 1); else this.rotate(roll > 0 ? -STEP : STEP);
      roll = 0; rolled = performance.now();
    }, { passive: false });
    // Escで矢印が戻ったときも、置くのをやめる（ブラウザが、このときのEscキーを知らせないことがあるため）
    document.addEventListener('pointerlockchange', () => { if (this.on) { if (!this.controls.locked) this.cancel(); this.show(); } });
    addEventListener('keydown', e => {
      if (!this.on || e.altKey) return;
      const key = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
      if (mod && (key === 'z' || key === 'y')) { e.preventDefault(); if (key === 'y' || e.shiftKey) this.redo(); else this.undo(); return; }
      if (mod) return;
      if (key === 'escape') { if (this.listing) this.list(false); else this.cancel(); }
      else if (e.code === 'KeyF' && !e.repeat) this.list(!this.listing, { pointerType: 'mouse' });
      else if (this.listing) return;
      else if (e.code === 'KeyR') this.rotate(e.shiftKey ? STEP : -STEP);
      else if (key === 'pageup' || key === 'pagedown') { e.preventDefault(); this.raise(key === 'pageup' ? 1 : -1); }
      else if (key === 'delete' || key === 'backspace') { e.preventDefault(); if (!e.repeat) this.stow(); }
    });
    const press = (id, act) => { $(id).onclick = e => { act(e); c.focus({ preventScroll: true }); }; };
    press('place-grab', () => this.act());
    press('place-left', () => this.rotate(STEP));
    press('place-right', () => this.rotate(-STEP));
    press('place-rise', () => this.raise(1));
    press('place-sink', () => this.raise(-1));
    press('place-stow', () => this.stow());
    press('place-cancel', () => this.cancel());
    press('place-undo', () => this.undo());
    press('place-redo', () => this.redo());
    $('place-list').onclick = () => this.list(true);
  }
}
