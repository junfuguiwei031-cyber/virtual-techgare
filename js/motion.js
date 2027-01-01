import * as THREE from 'three';

// 部屋の物が、人に返事をする動き。どれも短く、終わったら止まる（動いている間だけ step が true を返し、部屋は描画を休める）
// 家具の位置は保存と当たり判定に使うので、変えない。見た目のずれは、描く直前（before）に足し、描いた直後（after）に戻す
const PULL = 0.2, FORTH = 0.18, SLOT = 0.22, LIFT = 0.16, FALL = 0.1, REST = 0.25;   // 秒
const HIGH = 0.05, OFF = 0.03;                // 持った家具が浮く高さと、看板が壁から浮く長さ（m）
const DROP = 1.05, IN = 0.8;                  // 提案の紙が出てから終わるまでと、中に落ちる時刻（秒）
const MOUTH = { y: 0.4, z: 0.25, w: 0.3, h: 0.062 };   // ポストの口の、モデルの中での位置（m）
const { smoothstep, lerp } = THREE.MathUtils;

// 音への合図。同じ物では1秒以内に2回送らない
const sent = new Map();
export function cue(name, at = null, more = {}) {
  const key = name + (more.key ?? ''), now = performance.now();
  if (now - (sent.get(key) ?? -Infinity) < 1000) return;
  sent.set(key, now);
  dispatchEvent(new CustomEvent('techgare-sfx', { detail: { name, ...(at && { x: at.x, z: at.z }), ...more } }));
}

// 0〜1 の値を、決めた秒数で行き先へ近づける。動いたら true
const toward = (o, key, goal, dt, time, calm) => {
  const now = o[key];
  if (now === goal) return false;
  o[key] = calm ? goal : now < goal ? Math.min(goal, now + dt / time) : Math.max(goal, now - dt / time);
  return true;
};
const ease = t => 1 - (1 - t) ** 3;

export class Motion {
  constructor({ world, furniture, sway, works, calm, details }) {
    Object.assign(this, { world, furniture, sway, works, calm, details });
    this.spots = [];                           // 棚の作品の、前に出ている度合い
    this.book = { t: 0, pivot: null };
    this.slot = { t: 0 };
    this.page = { t: 1 };                      // カレンダー。1 で動き終わり
    this.held = null;                          // 持っている家具 { f, t }
    this.falls = new Map();                    // 置いた家具。落ちて落ち着くまで
    this.moved = [];
    this.post = furniture.get('sign_ideas_01');
    this.calendar = furniture.get('sign_schedule_01');
    this.makePost();
    const sheet = name => this.calendar?.getObjectByName(name);
    this.sheets = ['cal_front', 'cal_date', 'cal_rows'].map(sheet).filter(Boolean).map(o => ({ o, y: o.position.y, z: o.position.z }));
  }

  // ---- 提案ポスト ----
  // 口のふたと、たたまれる紙。ポストのモデルの子にするので、模様替えで動かしても付いていく
  makePost() {
    const model = this.post?.getObjectByName('post_flag')?.parent;
    if (!model) return;
    const ink = color => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
    this.body = model;
    const hinge = this.flap = new THREE.Group();
    hinge.position.set(0, MOUTH.y + MOUTH.h / 2, MOUTH.z + 0.016);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(MOUTH.w, MOUTH.h, 0.006), [0xb9c5ce, 0xb9c5ce, 0xf7f9fa, 0x8fa1b1, 0xe6ecf0, 0x8fa1b1].map(ink));
    lid.position.y = -MOUTH.h / 2;
    const grip = new THREE.Mesh(new THREE.BoxGeometry(MOUTH.w * 0.3, 0.007, 0.01), ink(0x8fa1b1));
    grip.position.set(0, -MOUTH.h + 0.012, 0.006);
    hinge.add(lid, grip);
    model.add(hinge);
    // 紙は上半分と下半分。上半分が手前へ折れる
    const paper = this.paper = new THREE.Group(), half = new THREE.PlaneGeometry(0.2, 0.13), line = new THREE.PlaneGeometry(0.14, 0.006);
    const side = up => {
      const g = new THREE.Group(), sheet = new THREE.Mesh(half, ink(up ? 0xffffff : 0xf1f4f6));
      sheet.position.y = up ? 0.065 : -0.065;
      g.add(sheet);
      for (const y of [0.03, 0.06, 0.09]) { const l = new THREE.Mesh(line, ink(0x8fa1b1)); l.position.set(0, up ? y : -y, 0.001); g.add(l); }
      return g;
    };
    this.top = side(true);
    paper.add(this.top, side(false));
    paper.visible = false;
    this.drop = Infinity;
    model.add(paper);
  }

  // 提案を本当に送れた時だけ呼ぶ
  send() {
    if (!this.paper) return;
    cue('post-drop', this.post.position, { calm: this.calm.matches });
    if (!this.calm.matches && this.post.visible) this.drop = 0;
  }

  stepPost(dt, near) {
    if (!this.flap) return false;
    let busy = false;
    const open = near || this.drop < IN;
    if (open && !this.slot.on) cue('post-slot', this.post.position);
    this.slot.on = open;
    if (toward(this.slot, 't', open ? 1 : 0, dt, SLOT, this.calm.matches)) busy = true;
    this.flap.rotation.x = -ease(this.slot.t) * 1.15;
    if (this.drop === Infinity) return busy;
    const t = this.drop += dt, fold = smoothstep(t, 0.15, 0.4), go = smoothstep(t, 0.5, 0.78), nod = t > IN ? Math.sin((t - IN) / (DROP - IN) * Math.PI * 2) * (1 - (t - IN) / (DROP - IN)) : 0;
    this.paper.visible = t < IN;
    this.paper.scale.setScalar(Math.max(0.01, smoothstep(t, 0, 0.12)));
    this.top.rotation.x = fold * (Math.PI - 0.08);
    // 折ってから、口の向きに寝かせて、すべりこませる
    const lay = smoothstep(t, 0.38, 0.52);
    this.paper.rotation.x = -lay * 1.35;
    this.paper.position.set(0, lerp(0.56, MOUTH.y + 0.005, lay), lerp(0.42, 0.44, lay) - go * 0.34);
    this.body.rotation.x = nod * 0.022;
    if (t >= DROP) { this.drop = Infinity; this.body.rotation.x = 0; this.paper.visible = false; }
    return true;
  }

  // ---- カレンダー。いちばん上の紙が、輪の所から少し浮いてもどる ----
  stepPage(dt, near) {
    const p = this.page;
    if (near && !p.on && !this.calm.matches && p.t >= 1) { p.t = 0; cue('calendar-lift', this.calendar.position); }
    p.on = near;
    if (p.t >= 1) return false;
    p.t = Math.min(1, p.t + dt / 0.6);
    const a = -0.15 * (p.t < 0.3 ? Math.sin(p.t / 0.3 * Math.PI / 2) : (1 - smoothstep(p.t, 0.3, 0.85)) - Math.sin(smoothstep(p.t, 0.85, 1) * Math.PI) * 0.06), axis = 1.085;
    for (const { o, y, z } of this.sheets) {
      const up = y - axis, out = z - 0.076;
      o.rotation.x = a;
      o.position.y = axis + up * Math.cos(a) - out * Math.sin(a);
      o.position.z = 0.076 + up * Math.sin(a) + out * Math.cos(a);
    }
    return true;
  }

  // ---- 棚の作品と本 ----
  stepShelf(dt) {
    const w = this.works, aim = w.close ? w.aimed : null;
    let busy = false;
    w.spots?.forEach((spot, i) => {
      const s = this.spots[i] ||= { t: 0, x: spot.position.x };
      if (aim === i && !s.on) cue('work-forward', w.shelf.position, { key: i });
      s.on = aim === i;
      if (!toward(s, 't', s.on ? 1 : 0, dt, FORTH, this.calm.matches)) return;
      spot.position.x = s.x + ease(s.t) * 0.04;
      busy = true;
    });
    const b = this.book, on = aim === 'books';
    if (on && !b.on) {
      b.pivot = this.nextBook(w.shelf);
      if (b.pivot) cue('book-pull', w.shelf.position);
    }
    b.on = on;
    if (b.pivot && toward(b, 't', on ? 1 : 0, dt, PULL, this.calm.matches)) { this.sway.pull(b.pivot, ease(b.t) * 0.3); busy = true; }
    return busy;
  }

  // 棚の本のどれか1冊。モデルの頂点に、本ごとの支点が書いてある
  nextBook(shelf) {
    if (!this.pivots) {
      const { _pivot: p, _sway: s, position: q } = shelf.geometry.attributes, all = new Map();
      for (let i = 0; i < p.count; i++) if (s.getX(i) > 0.5 && q.getY(i) > 1.2) all.set([p.getX(i), p.getY(i), p.getZ(i)].map(v => v.toFixed(3)).join(), new THREE.Vector3().fromBufferAttribute(p, i));
      this.pivots = [...all.values()].filter(v => v.z > -0.66 && v.z < -0.16);
    }
    if (this.book.t > 0) return this.book.pivot;      // まだ戻りきっていない本は、そのまま続ける
    return this.pivots[Math.random() * this.pivots.length | 0] || null;
  }

  // ---- 模様替え ----
  // f：今持っている家具（なければ null）。置いた時は重さに合わせて落ちる
  hold(f) {
    if (f === (this.held?.f ?? null)) return;
    if (this.held && !this.calm.matches) {
      const { box } = this.held.f.userData, b = this.held.f.geometry.boundingBox, size = box.w * box.d * (b.max.y - b.min.y);
      if (this.held.f.visible) this.falls.set(this.held.f, { t: 0, from: this.held.t, heavy: smoothstep(size, 0.05, 0.5) });
    }
    this.held = f && { f, t: 0 };
    if (f) this.falls.delete(f);
  }

  stepHold(dt) {
    let busy = false;
    if (this.held && toward(this.held, 't', 1, dt, LIFT, this.calm.matches)) busy = true;
    for (const [f, d] of this.falls) { d.t += dt; busy = true; if (d.t >= FALL + REST) this.falls.delete(f); }
    return busy;
  }

  // 落ちる → 軽い物は小さくはね、重い物は少し沈んでもどる
  height({ t, from, heavy }) {
    if (t < FALL) return ease(from) * (1 - (t / FALL) ** 2);
    const u = (t - FALL) / REST, hop = Math.min(1, u / 0.56);
    return Math.sin(hop * Math.PI) * 0.22 * (1 - heavy) - Math.sin(u * Math.PI) * (1 - u) * 0.16 * heavy;
  }

  before() {
    const put = (f, k) => {
      const { type, fixed } = f.userData, { x, y, z } = f.position;
      if (!k || (fixed && type === 'cord')) return;
      this.moved.push([f, x, y, z]);
      if (type === 'sign') { const out = Math.max(0, k) * OFF; f.position.x += Math.sin(f.rotation.y) * out; f.position.z += Math.cos(f.rotation.y) * out; }
      else f.position.y += k * HIGH;
    };
    if (this.calm.matches) return;
    if (this.held) put(this.held.f, ease(this.held.t));
    for (const [f, d] of this.falls) put(f, this.height(d));
  }

  after() {
    for (const [f, x, y, z] of this.moved) { f.position.set(x, y, z); f.updateMatrixWorld(true); }
    this.moved.length = 0;
  }

  // 模様替えを終えた時など、すぐに元の形へ戻す
  rest() { this.held = null; this.falls.clear(); }

  step(dt, { editing, held }) {
    this.hold(held);
    const near = editing ? null : this.details.current?.userData.f;
    const a = this.stepPost(dt, !!near && near === this.post), b = this.stepPage(dt, !!near && near === this.calendar), c = this.stepShelf(dt), d = this.stepHold(dt);
    return a || b || c || d;
  }
}
