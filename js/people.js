import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// 部屋にいる人のアバター。体は全員共通で、頭だけを種類ごとに差し替える（あとで自撮りから作った頭も付けられる）
export const KINDS = ['もも', 'ねこ', 'うさぎ', 'くま', 'ひよこ', 'ロボ'];
export const COLORS = [['赤', '#ef6351'], ['だいだい', '#f79a3e'], ['黄', '#f4cd45'], ['緑', '#62c06a'], ['水色', '#45bcc4'], ['青', '#5590ee'], ['紫', '#a47af0'], ['桃', '#f58ab6']];
export const ACTS = { w: 1.9, j: 0.95, c: 1.7 };      // 身ぶりの秒数。w：手をふる、j：ジャンプ、c：はくしゅ
const MAX = 110, SPARKS = 260;
const HIP = 0.2, SHOULDER = 0.47, NECK = 0.53;
const V = THREE.Vector3, tau = Math.PI * 2;

// ---- 形 ----
function part(geometry, color, { at = [0, 0, 0], size = [1, 1, 1], turn = [0, 0, 0] } = {}) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.applyMatrix4(new THREE.Matrix4().compose(new V(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn)), new V(...size)));
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.deleteAttribute('uv');
  return g;
}
const ball = (w = 10, h = 7) => new THREE.SphereGeometry(1, w, h);
const pill = (r, l) => new THREE.CapsuleGeometry(r, l, 3, 8);
function shaped(change, w = 20, h = 13) {
  const g = new THREE.SphereGeometry(1, w, h), p = g.attributes.position, v = new V();
  for (let i = 0; i < p.count; i++) { change(v.fromBufferAttribute(p, i)); p.setXYZ(i, v.x, v.y, v.z); }
  g.computeVertexNormals();
  return g;
}
const boxy = k => shaped(v => { const f = q => Math.sign(q) * Math.abs(q) ** k; v.set(f(v.x), f(v.y), f(v.z)); });

const INK = '#2b2521', CHEEK = '#ff9d95', CREAM = '#fff4e2';
const eyes = (y = 0, z = 0.275, x = 0.115) => [-1, 1].flatMap(s => [
  part(ball(), INK, { at: [s * x, y, z], size: [0.034, 0.05, 0.022] }),
  part(ball(6, 5), '#ffffff', { at: [s * x - 0.01, y + 0.02, z + 0.019], size: [0.011, 0.014, 0.007] })
]);
const cheeks = (y = -0.075, z = 0.243, x = 0.185) => [-1, 1].map(s => part(ball(8, 5), CHEEK, { at: [s * x, y, z], size: [0.042, 0.026, 0.014], turn: [0, s * 0.62, 0] }));
const smile = (y = -0.055, z = 0.292, r = 0.034) => part(new THREE.TorusGeometry(r, 0.0085, 4, 8, Math.PI), INK, { at: [0, y, z], turn: [0, 0, Math.PI] });

// 頭の中心が原点。tint は選んだ色に染まる部分、plain は元の色のままの部分
const HEADS = [
  () => ({
    tint: [part(shaped(v => { const top = Math.max(0, v.y); v.x *= 1 - top ** 3 * 0.35; v.z *= 1 - top ** 3 * 0.35; if (v.z < 0) { const d = Math.exp(-((v.x * 5) ** 2)) * 0.13; v.multiplyScalar(1 - d); } v.y *= 1 + top * 0.12; }), '#ffffff', { size: [0.315, 0.29, 0.295] })],
    plain: [...eyes(), ...cheeks(), smile(),
      part(ball(8, 5), '#6fb35a', { at: [0.1, 0.335, 0.02], size: [0.12, 0.022, 0.055], turn: [0, 0, 0.42] }),
      part(ball(8, 5), '#86c86c', { at: [-0.09, 0.33, 0], size: [0.1, 0.02, 0.048], turn: [0, 0, -0.42] }),
      part(new THREE.CylinderGeometry(0.012, 0.016, 0.08, 7), '#7a5a3a', { at: [0, 0.345, 0] })]
  }),
  () => ({
    tint: [part(ball(20, 13), '#ffffff', { size: [0.32, 0.275, 0.285] }), ...[-1, 1].map(s => part(new THREE.ConeGeometry(0.105, 0.19, 12), '#ffffff', { at: [s * 0.19, 0.265, -0.01], turn: [0, 0, -s * 0.36], size: [1, 1, 0.62] }))],
    plain: [...eyes(0.01), ...cheeks(), ...[-1, 1].map(s => part(new THREE.ConeGeometry(0.06, 0.12, 10), '#ffc2bb', { at: [s * 0.186, 0.257, 0.034], turn: [0, 0, -s * 0.36], size: [1, 1, 0.5] })),
      part(ball(), CREAM, { at: [0, -0.085, 0.235], size: [0.1, 0.066, 0.055] }), part(ball(6, 5), '#e4716a', { at: [0, -0.05, 0.287], size: [0.021, 0.015, 0.012] }),
      ...[-1, 1].map(s => part(new THREE.TorusGeometry(0.02, 0.006, 4, 6, Math.PI), INK, { at: [s * 0.02, -0.075, 0.289], turn: [0, 0, Math.PI] }))]
  }),
  () => ({
    tint: [part(ball(20, 13), '#ffffff', { size: [0.295, 0.28, 0.28] }), ...[-1, 1].map(s => part(pill(0.066, 0.24), '#ffffff', { at: [s * 0.115, 0.395, -0.03], turn: [-0.12, 0, -s * 0.17], size: [1, 1, 0.62] }))],
    plain: [...eyes(0, 0.262), ...cheeks(-0.07, 0.23, 0.178), ...[-1, 1].map(s => part(pill(0.034, 0.2), '#ffc6c0', { at: [s * 0.115, 0.395, 0.003], turn: [-0.12, 0, -s * 0.17], size: [1, 1, 0.4] })),
      part(ball(6, 5), '#e4716a', { at: [0, -0.035, 0.28], size: [0.02, 0.014, 0.012] }), smile(-0.06, 0.273, 0.028),
      part(new THREE.BoxGeometry(0.036, 0.034, 0.012), '#ffffff', { at: [0, -0.102, 0.266] })]
  }),
  () => ({
    tint: [part(ball(20, 13), '#ffffff', { size: [0.315, 0.28, 0.285] }), ...[-1, 1].map(s => part(ball(), '#ffffff', { at: [s * 0.225, 0.22, -0.01], size: [0.098, 0.098, 0.062] }))],
    plain: [...eyes(0.02), ...cheeks(-0.06), ...[-1, 1].map(s => part(ball(10, 8), CREAM, { at: [s * 0.225, 0.22, 0.034], size: [0.058, 0.058, 0.03] })),
      part(ball(), CREAM, { at: [0, -0.085, 0.232], size: [0.118, 0.088, 0.068] }), part(ball(10, 8), INK, { at: [0, -0.045, 0.292], size: [0.034, 0.024, 0.018] }), smile(-0.092, 0.298, 0.024)]
  }),
  () => ({
    tint: [part(ball(20, 13), '#ffffff', { size: [0.305, 0.29, 0.29] }), ...[-0.5, 0, 0.5].map(a => part(ball(6, 5), '#ffffff', { at: [Math.sin(a) * 0.05, 0.31 + Math.cos(a) * 0.02, -0.01], size: [0.022, 0.07, 0.022], turn: [0, 0, -a] }))],
    plain: [...eyes(0.02, 0.27), ...cheeks(-0.06), part(new THREE.ConeGeometry(0.058, 0.1, 10), '#f58f1d', { at: [0, -0.045, 0.315], turn: [Math.PI / 2, 0, 0], size: [1.15, 1, 0.72] })]
  }),
  () => ({
    tint: [part(boxy(0.45), '#ffffff', { size: [0.3, 0.245, 0.25] }), ...[-1, 1].map(s => part(new THREE.CylinderGeometry(0.075, 0.075, 0.07, 14), '#d8d8d8', { at: [s * 0.315, 0, 0], turn: [0, 0, Math.PI / 2] }))],
    plain: [part(boxy(0.4), '#22303a', { at: [0, 0, 0.215], size: [0.232, 0.165, 0.05] }), ...[-1, 1].map(s => part(ball(), '#8ff3ea', { at: [s * 0.1, 0.022, 0.262], size: [0.032, 0.046, 0.012] })),
      part(new THREE.TorusGeometry(0.036, 0.009, 4, 8, Math.PI), '#8ff3ea', { at: [0, -0.055, 0.266], turn: [0, 0, Math.PI] }),
      part(new THREE.CylinderGeometry(0.011, 0.011, 0.12, 7), '#8d959a', { at: [0, 0.295, 0] }), part(ball(10, 8), '#ffd34d', { at: [0, 0.37, 0], size: [0.04, 0.04, 0.04] })]
  })
];
const BODY = {
  torso: { tint: [part(shaped(v => { const low = Math.max(0, -v.y); v.x *= 1 + low * 0.12; v.z *= 1 + low * 0.12; }), '#d6d2d2', { at: [0, 0.36, 0], size: [0.175, 0.2, 0.145] })], plain: [part(ball(18, 12), CREAM, { at: [0, 0.345, 0.062], size: [0.112, 0.135, 0.1] })] },
  arm: { tint: [part(pill(0.046, 0.12), '#d6d2d2', { at: [0, -0.085, 0] }), part(ball(10, 8), '#ffffff', { at: [0, -0.175, 0], size: [0.056, 0.056, 0.056] })] },
  leg: { tint: [part(pill(0.058, 0.08), '#d6d2d2', { at: [0, -0.07, 0] })], plain: [part(ball(10, 6), '#4a4038', { at: [0, -0.158, 0.026], size: [0.068, 0.044, 0.094] })] }
};

const back = t => { const s = 1.9; t -= 1; return t * t * ((s + 1) * t + s) + 1; };   // 少し行き過ぎてから収まる
const turnTo = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

export class People {
  constructor({ world, camera, calm }) {
    Object.assign(this, { camera, calm });
    this.all = new Map();
    this.me = this.make(0, 0);
    this.showMe = false;
    this.clear = 0.8;             // 目の前のこの距離（m）より近い人は、小さくして消す
    this.scale = 1;               // 混み合うほど少し小さくして、重なりを減らす
    this.delay = 0.55;            // ほかの人を、この秒数だけ遅らせて、なめらかに動かす
    this.group = new THREE.Group();
    world.add(this.group, new THREE.HemisphereLight(0xffffff, 0xcdb9a2, 2.35));
    const sun = new THREE.DirectionalLight(0xfff3e0, 1.35);
    sun.position.set(0.4, 1, 0.55);
    world.add(sun);
    const material = new THREE.MeshLambertMaterial({ vertexColors: true });
    const make = (parts, count = MAX) => {
      const m = new THREE.InstancedMesh(mergeGeometries(parts), material, count);
      m.frustumCulled = false;
      m.count = 0;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(m);
      return m;
    };
    const pair = ({ tint, plain }, count) => ({ tint: make(tint, count), plain: plain && make(plain, count) });
    this.heads = HEADS.map(h => pair(h()));
    this.torso = pair(BODY.torso);
    this.arm = pair(BODY.arm, MAX * 2);
    this.leg = pair(BODY.leg, MAX * 2);
    this.shadow = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 22).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x2a241c, transparent: true, opacity: 0.24, depthWrite: false }), MAX);
    this.sparks = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1), new THREE.MeshBasicMaterial(), SPARKS);
    for (const m of [this.shadow, this.sparks]) { m.frustumCulled = false; m.count = 0; this.group.add(m); }
    this.meshes = [...this.heads, this.torso, this.arm, this.leg].flatMap(p => [p.tint, p.plain]).filter(Boolean).concat(this.shadow);
    this.colors = COLORS.map(c => new THREE.Color(c[1]));
    this.bits = [];
    this.clock = 0;
  }

  make(kind, color) { return { kind, color, x: 0, z: 0, yaw: 0, y: 0, speed: 0, stride: 0, path: [], act: null, actAt: 0, seq: null, pop: 0, out: false, lean: 0, tip: 0, was: 0, seed: Math.random() * 9 }; }

  get size() { let n = 0; for (const p of this.all.values()) if (!p.out) n++; return n; }

  // ほかの人の新しい様子が届いた。s：{ kind, color, x, z, yaw, seq, act }
  update(id, s) {
    let p = this.all.get(id);
    if (!p) {
      if (this.all.size >= MAX - 1) return;
      this.all.set(id, p = this.make(s.kind, s.color));
      Object.assign(p, { x: s.x, z: s.z, yaw: s.yaw, seq: s.seq });
      this.burst(s.x, 0.6, s.z, s.color, 12);
    }
    p.out = false;
    p.kind = s.kind; p.color = s.color;
    const last = p.path[p.path.length - 1], t = this.clock;
    if (!last || t - last.t > this.delay * 1.3 || t <= last.t) p.path = [{ t: t - this.delay * 0.7, x: p.x, z: p.z, yaw: p.yaw }];
    p.path.push({ t, x: s.x, z: s.z, yaw: s.yaw });
    if (s.seq !== p.seq) { p.seq = s.seq; if (ACTS[s.act]) this.act(p, s.act, this.delay * 0.4); }
  }

  leave(id) { const p = this.all.get(id); if (p && !p.out) { p.out = true; p.pop = Math.min(p.pop, 1); this.burst(p.x, 0.5, p.z, p.color, 8); } }

  // 部屋と広場を行き来したとき、描いている人をいちど全部消す
  reset() { this.all.clear(); this.bits = []; }

  act(p, act, wait = 0) { p.act = act; p.actAt = this.clock + wait; p.burst = false; }

  burst(x, y, z, color, count, spread = 1) {
    if (this.calm.matches) return;
    for (let i = 0; i < count && this.bits.length < SPARKS; i++) {
      const a = Math.random() * tau, v = (0.5 + Math.random() * 1.1) * spread;
      this.bits.push({ x, y, z, vx: Math.cos(a) * v, vy: 1 + Math.random() * 1.6 * spread, vz: Math.sin(a) * v, t: 0, life: 0.6 + Math.random() * 0.5, size: 0.018 + Math.random() * 0.022, spin: Math.random() * 9, color: i % 3 ? color : -1 });
    }
  }

  // 2：動いている、1：呼吸だけ（描く回数を減らせる）、0：描き直さなくてよい
  step(dt) {
    this.clock += dt;
    let level = 0;
    const fit = 1 - 0.22 * THREE.MathUtils.smoothstep(this.all.size, 18, 50);
    this.scale += (fit - this.scale) * (1 - Math.exp(-dt * 2));
    for (const m of this.meshes) m.count = 0;
    const draw = [...this.all].filter(([id, p]) => {
      const target = p.out ? 0 : 1;
      if (p.pop !== target) { p.pop = p.out ? p.pop - dt * 4 : Math.min(1, p.pop + dt * 2.2); level = 2; }
      if (p.out && p.pop <= 0) { this.all.delete(id); return false; }
      if (this.follow(p, dt)) level = 2;
      return true;
    }).map(e => e[1]);
    if (this.showMe) { if (this.me.pop < 1) { this.me.pop = Math.min(1, this.me.pop + dt * 2.2); level = 2; } draw.push(this.me); }
    for (const p of draw) if (this.pose(p, dt)) level = 2;
    for (const m of this.meshes) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
    if (this.fly(dt)) level = 2;
    return level || (draw.length && !this.calm.matches ? 1 : 0);
  }

  // 届いた位置のあいだを、少し遅れてなぞる
  follow(p, dt) {
    const t = this.clock - this.delay, path = p.path;
    if (!path.length) { p.speed = 0; return false; }
    while (path.length > 2 && path[1].t <= t) path.shift();
    const [a, b] = path, x = p.x, z = p.z;
    if (!b || t >= path[path.length - 1].t) {
      const e = path[path.length - 1];
      p.x = e.x; p.z = e.z; p.yaw += turnTo(p.yaw, e.yaw); p.path = [e];
    } else {
      const k = Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t || 1)));
      p.x = a.x + (b.x - a.x) * k; p.z = a.z + (b.z - a.z) * k; p.yaw = a.yaw + turnTo(a.yaw, b.yaw) * k;
    }
    const moved = Math.hypot(p.x - x, p.z - z);
    p.speed += (Math.min(4, moved / (dt || 1)) - p.speed) * (1 - Math.exp(-dt * 10));
    return path.length > 1 || p.speed > 0.02;
  }

  pose(p, dt, draw = true) {
    const near = Math.hypot(p.x - this.camera.position.x, p.z - this.camera.position.z);
    const calm = this.calm.matches, walk = Math.min(1, p.speed / 1.1), time = this.clock + p.seed;
    p.stride += p.speed * dt * 6.2;
    let y = Math.abs(Math.sin(p.stride)) * 0.045 * walk, squash = calm ? 0 : Math.sin(time * 2.3) * 0.012 * (1 - walk);
    let swing = Math.sin(p.stride) * 0.75 * walk, armL = -swing, armR = swing, outL = 0.2, outR = 0.2, tilt = calm ? 0 : Math.sin(time * 0.9) * 0.05, nod = 0, roll = Math.sin(p.stride) * 0.05 * walk, legs = 0;
    let busy = false;
    // 体の重さ。歩き始めは前へ、止まる時は体だけが少し前へ残ってからもどる。走ると前かがみ
    if (calm) p.lean = p.tip = 0;
    else if (dt > 0) {
      const want = THREE.MathUtils.smoothstep(p.speed, 1.9, 3) * 0.15, n = Math.ceil(dt * 60), h = dt / n;
      p.tip += Math.min(1.5, Math.abs(p.speed - p.was)) * 0.75;
      for (let i = 0; i < n; i++) { p.tip += ((want - p.lean) * 130 - p.tip * 11) * h; p.lean += p.tip * h; }
      if (Math.abs(p.lean - want) + Math.abs(p.tip) * 0.1 > 0.004) busy = true; else { p.lean = want; p.tip = 0; }
      squash -= Math.min(0.06, Math.abs(p.lean - want) * 0.5) * (1 - walk);
    }
    p.was = p.speed;
    const k = p.act ? (this.clock - p.actAt) / ACTS[p.act] : -1;
    if (k >= 1) p.act = null;
    else if (p.act) busy = true;
    if (k >= 0 && k < 1) {
      const ease = Math.min(1, k * 7, (1 - k) * 7);
      if (p.act === 'w') { outR += ease * (1.72 + Math.sin(k * tau * 3.2) * 0.45); armR *= 1 - ease; tilt += ease * (0.2 + Math.sin(k * tau * 3.2) * 0.05); }
      if (p.act === 'c') { const c = Math.abs(Math.sin(k * Math.PI * 7)); armL = armR = armL * (1 - ease) - ease * 1.45; outL = outR = 0.2 * (1 - ease) - ease * (0.62 - c * 0.5); nod = ease * 0.08 * c; y += ease * 0.02 * c; }
      if (p.act === 'j') {
        if (k < 0.18) squash -= Math.sin(k / 0.18 * Math.PI / 2) * 0.2;
        else if (k < 0.8) { const q = (k - 0.18) / 0.62; y += 4 * q * (1 - q) * 0.52; squash += 0.1 * (1 - q) - 0.02; outL = outR = 0.2 + Math.sin(q * Math.PI) * 2.3; legs = Math.sin(q * Math.PI) * 0.5; }
        else { const q = (k - 0.8) / 0.2; squash -= Math.sin(q * tau) * Math.exp(-2.2 * q) * 0.26; }   // 着地でつぶれ、少しのびてもどる
      }
      if (!p.burst && k > (p.act === 'j' ? 0.8 : 0.22)) {
        p.burst = true;
        const s = Math.sin(p.yaw), c = Math.cos(p.yaw);
        if (p !== this.me || this.showMe) p.act === 'j' ? this.burst(p.x, 0.08, p.z, p.color, 14, 1.2) : this.burst(p.x - s * 0.3, p.act === 'w' ? 1.05 : 0.6, p.z - c * 0.3, p.color, 9, 0.7);
      }
    }
    p.y = y;
    if (!draw) return busy;
    const hide = p === this.me ? THREE.MathUtils.smoothstep(near, 0.2, 0.45) : THREE.MathUtils.smoothstep(near, this.clear * 0.6, this.clear);   // 目の前に重なった人は消す
    const size = Math.max(0.001, (p.out ? p.pop : back(p.pop)) * hide * (p === this.me && this.all.size === 0 ? 1 : this.scale));
    const color = this.colors[p.color] || this.colors[0], n = this.torso.tint.count;
    ROOT.compose(P.set(p.x, y, p.z), Q.setFromEuler(E.set(walk * 0.03 + p.lean, p.yaw + Math.PI, roll)), S.set(size * (1 - squash * 0.6), size * (1 + squash), size * (1 - squash * 0.6)));
    this.put(this.torso, color, 0, 0, 0, 0, 0, 0);
    this.put(this.heads[p.kind] || this.heads[0], color, 0, NECK + 0.235, 0, nod + walk * 0.05, 0, tilt - roll);
    this.put(this.arm, color, -0.158, SHOULDER, 0, armL, 0, -outL);
    this.put(this.arm, color, 0.158, SHOULDER, 0, armR, 0, outR);
    this.put(this.leg, color, -0.08, HIP, 0, swing + legs, 0, 0);
    this.put(this.leg, color, 0.08, HIP, 0, -swing - legs * 0.4, 0, 0);
    const r = 0.23 * size * (1 - Math.min(0.5, y));
    this.shadow.setMatrixAt(n, M.compose(P.set(p.x, 0.012, p.z), Q.identity(), S.set(r, 1, r)));
    this.shadow.count = n + 1;
    return busy || p.speed > 0.02;
  }

  put({ tint, plain }, color, x, y, z, rx, ry, rz) {
    M.compose(P.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), S.set(1, 1, 1)).premultiply(ROOT);
    tint.setColorAt(tint.count, color);
    tint.setMatrixAt(tint.count++, M);
    if (plain) plain.setMatrixAt(plain.count++, M);
  }

  fly(dt) {
    this.bits = this.bits.filter(b => (b.t += dt) < b.life);
    this.bits.forEach((b, i) => {
      b.vy -= 4.2 * dt; b.x += b.vx * dt; b.y = Math.max(0.02, b.y + b.vy * dt); b.z += b.vz * dt;
      const s = b.size * (1 - (b.t / b.life) ** 2);
      this.sparks.setMatrixAt(i, M.compose(P.set(b.x, b.y, b.z), Q.setFromEuler(E.set(b.spin * b.t, b.spin, 0)), S.set(s, s, s)));
      this.sparks.setColorAt(i, b.color < 0 ? WHITE : this.colors[b.color]);
    });
    this.sparks.count = this.bits.length;
    if (this.bits.length) { this.sparks.instanceMatrix.needsUpdate = true; this.sparks.instanceColor.needsUpdate = true; }
    return this.bits.length > 0;
  }
}
const ROOT = new THREE.Matrix4(), M = new THREE.Matrix4(), P = new V(), S = new V(), Q = new THREE.Quaternion(), E = new THREE.Euler(0, 0, 0, 'YXZ'), WHITE = new THREE.Color('#ffffff');
