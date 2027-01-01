import * as THREE from 'three';
import { readItems, applyItems, setHeight } from './layout.js';
import { sfx, sfxOf } from './sound.js';

const GROUPS = [['sign', '情報の目印（仮）'], ['chair', 'いす'], ['desk', '机'], ['shelf', '収納'], ['board', 'ボード・画面'], ['other', 'その他'], ['cord', '天井コード']];
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const RISE = 0.05, SNAP = 0.025;              // 1回で上げ下げする高さと、床や物の上に、ぴたっと止まる近さ（m）
const HEAD = 0.1;                             // 天井ぎわの配管に当たらないよう、空けておく高さ（m）
const turn = a => Math.atan2(Math.sin(a), Math.cos(a));

export class Editor {
  constructor({ canvas, room, world, furniture, list, ceiling, draw, onChange }) {
    Object.assign(this, { canvas, room, world, furniture, list, ceiling, draw, onChange });
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 30);
    this.view = { x: 0, z: 0, zoom: 1 };
    this.active = false;
    this.walking = false;      // true：歩く視点で置く（carry.js）、false：上からの図
    this.selected = null;
    this.undoStack = [];
    this.redoStack = [];
    this.pointers = new Map();
    this.frame = new THREE.LineLoop(
      new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3)),
      new THREE.LineBasicMaterial({ color: 0xff3b14, depthTest: false }));
    this.fill = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff3b14, transparent: true, opacity: 0.22, depthTest: false }));
    for (const o of [this.frame, this.fill]) { o.visible = false; o.renderOrder = 10; o.frustumCulled = false; world.add(o); }
    for (const f of furniture.values()) {
      f.geometry.computeBoundingBox();
      const b = f.geometry.boundingBox;
      f.userData.box = { cx: (b.min.x + b.max.x) / 2, cz: (b.min.z + b.max.z) / 2, w: b.max.x - b.min.x, d: b.max.z - b.min.z };
    }
    this.initial = readItems(furniture);
    this.saved = this.initial;
    this.bindPointer();
    this.bindKeys();
    this.bindPanel();
  }

  get dirty() { return JSON.stringify(readItems(this.furniture)) !== JSON.stringify(this.saved); }

  get top() { return this.active && !this.walking; }

  // walking：歩く視点で始めるか。模様替えのまま呼ぶと、見方だけを切り替える
  open(walking = false) {
    this.active = true;
    this.walking = walking;
    this.selected = null;
    this.ceiling.visible = walking;
    this.setTags(!walking);
    this.frame.visible = this.fill.visible = false;
    this.view = { x: 0, z: 0, zoom: 1 };
    this.refresh();
  }

  close() {
    this.active = this.walking = false;
    this.select(null);
    this.ceiling.visible = true;
    this.setTags(false);
  }

  setTags(on) {
    for (const f of this.furniture.values()) { const t = f.getObjectByName('edit-tag'); if (t) t.visible = on; }
  }

  // 横長の画面では部屋を横向きに見せる
  resize(w, h) {
    this.width = w; this.height = h;
    this.sideways = w > h;
    const { minX, maxX, minZ, maxZ } = this.room.bounds;
    const across = (this.sideways ? maxZ - minZ : maxX - minX) + 0.7, down = (this.sideways ? maxX - minX : maxZ - minZ) + 0.7;
    const half = Math.max(down, across * h / w) / 2;
    Object.assign(this.camera, { top: half, bottom: -half, left: -half * w / h, right: half * w / h });
  }

  look() {
    const c = this.camera;
    c.zoom = this.view.zoom;
    c.up.set(this.sideways ? 1 : 0, 0, this.sideways ? 0 : -1);
    c.position.set(this.view.x, 12, this.view.z);
    c.lookAt(this.view.x, 0, this.view.z);
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    for (const f of this.furniture.values()) {
      const t = f.getObjectByName('edit-tag');
      if (t) t.rotation.y = (this.sideways ? -Math.PI / 2 : 0) - f.rotation.y;
    }
    this.placeFrame();
  }

  toWorld(e) {
    const r = this.canvas.getBoundingClientRect();
    const v = new THREE.Vector3((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2, 0).unproject(this.camera);
    return { x: v.x, z: v.z };
  }

  center(f) {
    const { cx, cz } = f.userData.box, s = Math.sin(f.rotation.y), c = Math.cos(f.rotation.y);
    return { x: f.position.x + cx * c + cz * s, z: f.position.z - cx * s + cz * c };
  }

  // 家具の中心を p に置く。部屋からはみ出さないようにし、目印は壁に沿わせる
  moveTo(f, p) {
    const { box, type } = f.userData, b = this.room.bounds;
    let { x, z } = p;
    if (type === 'sign') {
      const gaps = [['minX', x - b.minX, Math.PI / 2], ['maxX', b.maxX - x, -Math.PI / 2], ['minZ', z - b.minZ, 0], ['maxZ', b.maxZ - z, Math.PI]];
      const [wall, gap, yaw] = gaps.sort((m, n) => m[1] - n[1])[0];
      if (gap < 0.5 + (f.userData.reach || 0)) {   // reach：厚いゲートは中心が壁から離れるので、その分だけ遠くから壁に付ける（arcade.js）
        f.rotation.y = yaw;
        const along = wall.endsWith('Z') ? x : z;
        const pillar = (this.room.pillars || []).find(q => q.wall === wall && along + box.w / 2 > q.from && along - box.w / 2 < q.to);
        const off = 0.04 + (wall.endsWith('X') ? 0.03 : 0) + (pillar ? pillar.depth : 0) + (f.userData.thick || 0) / 2;   // thick：?trial のモデルが、看板より厚い分（room.js）
        if (wall === 'minX') x = b.minX + off; if (wall === 'maxX') x = b.maxX - off;
        if (wall === 'minZ') z = b.minZ + off; if (wall === 'maxZ') z = b.maxZ - off;
      }
    }
    const s = Math.sin(f.rotation.y), c = Math.cos(f.rotation.y);
    const hx = (Math.abs(c) * box.w + Math.abs(s) * box.d) / 2, hz = (Math.abs(s) * box.w + Math.abs(c) * box.d) / 2;
    x = Math.max(b.minX + hx, Math.min(b.maxX - hx, x));
    z = Math.max(b.minZ + hz, Math.min(b.maxZ - hz, z));
    f.position.x = x - box.cx * c - box.cz * s;
    f.position.z = z + box.cx * s - box.cz * c;
  }

  // 動かせる高さの下限と上限
  limits(f) {
    const b = f.geometry.boundingBox, low = f.userData.type === 'sign' ? -b.min.y : 0;
    return [low, Math.max(0, this.room.ceilingHeight - HEAD - b.max.y)];
  }
  setY(f, y) { const [low, high] = this.limits(f); setHeight(f, +Math.max(low, Math.min(high, y)).toFixed(4)); }

  // 5cmずつ上げ下げする。床の高さや、下にある物の上の面の近くでは、そこにぴたっと止める
  raise(f, way) {
    const y = f.position.y + way * RISE, stops = [f.userData.base];
    if (f.userData.type !== 'sign') for (const p of this.foot(f)) {
      const all = this.heights(p.x, p.z, f);
      for (const h of all) if (!all.some(q => q > h + 0.001 && q < h + 0.1)) stops.push(h - f.geometry.boundingBox.min.y);   // 机の板の内側などの、隠れた面には止めない
    }
    const near = stops.sort((a, b) => Math.abs(a - y) - Math.abs(b - y))[0];
    this.setY(f, Math.abs(near - y) < SNAP ? near : y);
  }

  // 家具の、上を向いた面（物をのせられる所）。形ごとに1回だけ調べて覚えておく
  tops(g) {
    if (g.userData.tops) return g.userData.tops;
    const p = g.attributes.position, n = g.index ? g.index.count : p.count, out = [], t = new THREE.Triangle(), up = new THREE.Vector3();
    for (let i = 0; i < n; i += 3) {
      [t.a, t.b, t.c].forEach((v, k) => v.fromBufferAttribute(p, g.index ? g.index.getX(i + k) : i + k));
      if (t.getArea() > 1e-7 && t.getNormal(up).y > 0.95) out.push([t.a.x, t.a.y, t.a.z, t.b.x, t.b.y, t.b.z, t.c.x, t.c.y, t.c.z]);
    }
    return g.userData.tops = out;
  }

  // 床の点 (x, z) の真上にある、物をのせられる面の高さ。skip は数えない
  heights(x, z, skip) {
    const out = [];
    for (const f of this.furniture.values()) {
      if (f === skip || !f.visible || f.userData.type === 'sign' || f.userData.type === 'cord') continue;
      const b = f.geometry.boundingBox, s = Math.sin(f.rotation.y), c = Math.cos(f.rotation.y), dx = x - f.position.x, dz = z - f.position.z;
      const u = dx * c - dz * s, v = dx * s + dz * c;
      if (u < b.min.x || u > b.max.x || v < b.min.z || v > b.max.z) continue;
      for (const [ax, ay, az, bx, by, bz, cx, cy, cz] of this.tops(f.geometry)) {
        const k = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz), p = ((bz - cz) * (u - cx) + (cx - bx) * (v - cz)) / k, q = ((cz - az) * (u - cx) + (ax - cx) * (v - cz)) / k;
        if (p > -1e-4 && q > -1e-4 && p + q < 1.0001) out.push(f.position.y + p * ay + q * by + (1 - p - q) * cy);
      }
    }
    return out;
  }

  // 家具の底の、たて横5つずつの点
  foot(f) {
    const { box } = f.userData, o = this.center(f), s = Math.sin(f.rotation.y), c = Math.cos(f.rotation.y), out = [];
    for (const i of [-2, -1, 0, 1, 2]) for (const j of [-2, -1, 0, 1, 2]) { const u = box.w * i * 0.22, v = box.d * j * 0.22; out.push({ x: o.x + u * c + v * s, z: o.z - u * s + v * c }); }
    return out;
  }

  // 高さ h の面が、底のどれだけを支えているか（0〜1）
  support(f, h, slack = 0.004) {
    const foot = this.foot(f);
    return foot.filter(p => this.heights(p.x, p.z, f).some(y => Math.abs(y - h) <= slack)).length / foot.length;
  }

  // 床からも、ほかの物の上からも離れているか。看板は壁に付くので数えない
  floating(f) {
    const { type, fixed, base } = f.userData;
    return type !== 'sign' && !fixed && f.position.y > base + 0.01 && !this.support(f, f.position.y + f.geometry.boundingBox.min.y, 0.01);
  }

  pick(p) {
    let best = null, area = Infinity;
    const slack = 7 / (this.height / (this.camera.top * 2) * this.view.zoom);
    for (const f of this.furniture.values()) {
      if (!f.visible) continue;
      const { box } = f.userData, o = this.center(f), s = Math.sin(f.rotation.y), c = Math.cos(f.rotation.y);
      const dx = p.x - o.x, dz = p.z - o.z, u = dx * c - dz * s, v = dx * s + dz * c;
      const w = Math.max(box.w, 0.3) / 2 + slack, d = Math.max(box.d, 0.3) / 2 + slack;
      if (Math.abs(u) <= w && Math.abs(v) <= d && w * d < area) { area = w * d; best = f; }
    }
    return best;
  }

  placeFrame() {
    const f = this.selected;
    this.frame.visible = this.fill.visible = !!f;
    if (!f) return;
    const { box } = f.userData, o = this.center(f), s = Math.sin(f.rotation.y), c = Math.cos(f.rotation.y);
    const w = Math.max(box.w, 0.24) / 2 + 0.03, d = Math.max(box.d, 0.24) / 2 + 0.03, a = this.frame.geometry.attributes.position;
    [[-w, -d], [w, -d], [w, d], [-w, d]].forEach(([u, v], i) => a.setXYZ(i, o.x + u * c + v * s, 3, o.z - u * s + v * c));
    a.needsUpdate = true;
    this.fill.position.set(o.x, 2.99, o.z);
    this.fill.rotation.y = f.rotation.y;
    this.fill.scale.set(w * 2, 1, d * 2);
  }

  select(f) { this.selected = f; this.showSelected(); if (this.active) this.draw(); }

  remember(before = JSON.stringify(readItems(this.furniture))) {
    this.undoStack.push(before);
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  change(action) { this.remember(); action(); this.refresh(); }

  travel(from, to) {
    if (!from.length) return;
    to.push(JSON.stringify(readItems(this.furniture)));
    applyItems(this.furniture, JSON.parse(from.pop()));
    sfx('undo');
    if (this.selected && !this.selected.visible) this.selected = null;
    this.refresh();
  }
  undo() { this.travel(this.undoStack, this.redoStack); }
  redo() { this.travel(this.redoStack, this.undoStack); }

  rotate(angle) {
    const f = this.selected;
    if (f) sfx('turn');
    if (f) this.change(() => { const o = this.center(f); f.rotation.y = turn(f.rotation.y + angle); this.moveTo(f, o); });
  }
  lift(way) { const f = this.selected; if (f && !f.userData.fixed) { sfx('turn'); this.change(() => this.raise(f, way)); } }
  stow(f = this.selected) { if (f) { sfx('stow'); this.change(() => { f.visible = false; if (this.selected === f) this.selected = null; }); } }
  takeOut(f) { sfxOf('put', f); this.change(() => { f.visible = true; this.selected = f; }); }

  bindPointer() {
    const c = this.canvas;
    let drag = null, pinch = null;
    const spread = () => { const [a, b] = [...this.pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    c.addEventListener('pointerdown', e => {
      if (!this.top) return;
      c.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) { drag = null; pinch = { size: spread(), zoom: this.view.zoom }; return; }
      const p = this.toWorld(e), f = this.pick(p);
      this.select(f);
      if (f) { const o = this.center(f); drag = { f, dx: o.x - p.x, dz: o.z - p.z, sx: e.clientX, sy: e.clientY, before: JSON.stringify(readItems(this.furniture)), moved: false }; }
      else drag = { from: p, moved: false };
    });
    c.addEventListener('pointermove', e => {
      if (!this.top || !this.pointers.has(e.pointerId)) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && this.pointers.size === 2) { this.zoom(pinch.zoom * spread() / pinch.size); return; }
      if (!drag) return;
      const p = this.toWorld(e);
      if (drag.f) {
        if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
        if (!drag.moved) sfxOf('lift', drag.f);
        drag.moved = true;
        this.moveTo(drag.f, { x: p.x + drag.dx, z: p.z + drag.dz });
      } else if (this.view.zoom > 1) {
        this.view.x += drag.from.x - p.x;
        this.view.z += drag.from.z - p.z;
        this.limitView();
      }
      this.draw();
    });
    const up = e => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) pinch = null;
      if (drag?.f && drag.moved) { sfxOf('put', drag.f); this.remember(drag.before); this.refresh(); }
      drag = null;
    };
    for (const n of ['pointerup', 'pointercancel']) c.addEventListener(n, up);
    c.addEventListener('wheel', e => { if (!this.top) return; e.preventDefault(); this.zoom(this.view.zoom * Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  }

  zoom(z) { this.view.zoom = Math.max(1, Math.min(5, z)); this.limitView(); this.draw(); }
  limitView() {
    const k = 1 - 1 / this.view.zoom, b = this.room.bounds;
    this.view.x = Math.max(b.minX * k, Math.min(b.maxX * k, this.view.x));
    this.view.z = Math.max(b.minZ * k, Math.min(b.maxZ * k, this.view.z));
  }

  bindKeys() {
    addEventListener('keydown', e => {
      if (!this.top) return;
      const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
      if (mod && key === 'z') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
      if (mod && key === 'y') { e.preventDefault(); this.redo(); return; }
      if (mod || !this.selected) return;
      const step = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
      if (step) {
        e.preventDefault();
        const [u, v] = step, f = this.selected, o = this.center(f), d = 0.05;
        this.change(() => this.moveTo(f, this.sideways ? { x: o.x - v * d, z: o.z + u * d } : { x: o.x + u * d, z: o.z + v * d }));
      } else if (key === 'r') this.rotate(e.shiftKey ? Math.PI / 12 : -Math.PI / 12);
      else if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); this.lift(e.key === 'PageUp' ? 1 : -1); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.stow(); }
      else if (e.key === 'Escape') this.select(null);
    });
  }

  bindPanel() {
    $('turn-left').onclick = () => this.rotate(Math.PI / 12);
    $('turn-right').onclick = () => this.rotate(-Math.PI / 12);
    $('turn-quarter').onclick = () => this.rotate(-Math.PI / 2);
    $('rise').onclick = () => this.lift(1);
    $('sink').onclick = () => this.lift(-1);
    $('stow').onclick = () => this.stow();
    $('undo').onclick = () => this.undo();
    $('redo').onclick = () => this.redo();
    $('revert').onclick = () => this.change(() => { sfx('undo'); applyItems(this.furniture, this.saved); this.selected = null; });
    $('zoom-in').onclick = () => this.zoom(this.view.zoom * 1.4);
    $('zoom-out').onclick = () => this.zoom(this.view.zoom / 1.4);
    $('copy').onclick = async () => {
      const items = readItems(this.furniture);
      const data = { ...this.list, placements: this.list.placements.map(({ y, ...p }) => ({ ...p, ...items[p.id] })) };
      try { await navigator.clipboard.writeText(JSON.stringify(data, null, 1)); this.say('配置データをコピーしました'); }
      catch { this.say('コピーできませんでした'); }
    };
  }

  say(text) { $('note').textContent = text; }

  showSelected() {
    const f = this.selected;
    $('selected').hidden = !f;
    $('hint').hidden = !!f;
    $('hint').textContent = this.walking ? '「出す」を押すと、目の前に持った状態で出ます。「配置中」を押すと、その家具のほうを向きます。' : '家具を押すと選べます。そのまま引っぱると動きます。';
    if (!f) return;
    const { label, type, fixed, base } = f.userData, cm = Math.round((f.position.y - base) * 100);
    $('selected-name').textContent = label + (fixed || !cm ? '' : type === 'sign' ? `：もとの高さより${Math.abs(cm)}cm${cm > 0 ? '上' : '下'}` : `：床から${cm}cm`) + (this.floating(f) ? '（浮いています）' : '');
    $('rise').parentElement.hidden = !!fixed;
  }

  refresh() {
    this.showSelected();
    $('undo').setAttribute('aria-disabled', !this.undoStack.length);
    $('redo').setAttribute('aria-disabled', !this.redoStack.length);
    const all = [...this.furniture.values()], open = new Set([...document.querySelectorAll('#groups details[open]')].map(d => d.dataset.type));
    const first = !$('groups').children.length;
    $('groups').replaceChildren(...GROUPS.map(([type, title]) => {
      const items = all.filter(f => f.userData.type === type), out = items.filter(f => f.visible).length;
      const kinds = new Map();
      for (const f of items) { const k = kinds.get(f.userData.object) || []; k.push(f); kinds.set(f.userData.object, k); }
      const rows = [...kinds.values()].map(k => {
        const inside = k.filter(f => !f.visible);
        const b = el('button', { type: 'button', className: 'item', onclick: e => (this.walking ? (inside.length ? this.hand.take(inside[0], e) : this.hand.face(k[0], e)) : inside.length ? this.takeOut(inside[0]) : this.select(k[0])) },
          el('span', { textContent: k[0].userData.label }), el('b', { textContent: inside.length ? (k.length > 1 ? `出す（残り${inside.length}）` : '出す') : '配置中' }));
        b.classList.toggle('out', !inside.length);
        return b;
      });
      const bulk = el('div', { className: 'bulk' },
        el('button', { type: 'button', textContent: '全部出す', onclick: () => this.change(() => items.forEach(f => { f.visible = true; })) }),
        el('button', { type: 'button', textContent: '全部しまう', onclick: () => this.change(() => { items.forEach(f => { f.visible = false; }); this.selected = null; }) }));
      const d = el('details', { open: first ? type === 'sign' : open.has(type) }, el('summary', {}, el('span', { textContent: title }), el('small', { textContent: `${out} / ${items.length}` })), ...rows, bulk);
      d.dataset.type = type;
      return d;
    }));
    this.onChange();
    if (this.active) this.draw();
  }
}
