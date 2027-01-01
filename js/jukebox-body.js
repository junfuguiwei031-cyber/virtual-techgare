import * as THREE from 'three';

// ジュークボックスの形。緑のスチールの引き出し、木の背板、小さなスピーカー、電球、上のふたが開くCDプレーヤー。
// 模様は小さな絵をその場で描いて使う。動く部分（引き出し、箱、盤、ふた）は jukebox.js が動かす
// 置き場所の正面が +z、床が y = 0、単位は m
export const DRAWER = { out: 0.4, floor: 0.612, front: 0.2, back: -0.11 };   // 引き出す長さ、底の高さ、選べる箱を並べる範囲（閉じたとき）
export const CASE = { w: 0.165, h: 0.15, t: 0.011 };
export const DISC = new THREE.Vector3(-0.075, 0.9535, 0.03);   // プレーヤーに入った盤の位置
const { clamp } = THREE.MathUtils;
const ink = hex => new THREE.Color(hex);

// いつも同じ傷と並びになる、でたらめな数
function dice(seed) { return () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
const picture = c => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };

// 模様：[左, 上, 幅, 高さ]（px）。1m が 1000px ほど
const TILE = { steel: [0, 0, 1024, 1024], wood: [1024, 0, 1024, 512], edge: [1024, 512, 512, 512], plain: [1536, 512, 256, 256], card: [1536, 800, 256, 128] };
function paint() {
  const [c, g] = canvas(2048, 1024), r = dice(7);
  const inside = ([x, y, w, h], draw) => { g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.translate(x, y); draw(w, h); g.restore(); };
  const cloud = (w, h, n, size, colors) => { for (let i = 0; i < n; i++) { const x = r() * w, y = r() * h, s = size * (0.4 + r()), f = g.createRadialGradient(x, y, 0, x, y, s); f.addColorStop(0, colors[i % colors.length]); f.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = f; g.fillRect(x - s, y - s, s * 2, s * 2); } };
  inside(TILE.steel, (w, h) => {
    g.fillStyle = '#4a8463'; g.fillRect(0, 0, w, h);
    cloud(w, h, 70, 170, ['rgba(96,160,118,.16)', 'rgba(20,58,40,.2)']);
    for (let i = 0; i < 5200; i++) { g.fillStyle = i % 2 ? 'rgba(255,255,255,.045)' : 'rgba(0,20,8,.07)'; g.fillRect(r() * w, r() * h, 2, 2); }
    for (let i = 0; i < 46; i++) { const x = r() * w, y = r() * h, a = r() * 6.3, l = 12 + r() * 70; g.strokeStyle = `rgba(190,222,196,${0.08 + r() * 0.2})`; g.lineWidth = 0.7 + r(); g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a) * l / 2 + r() * 6, y + Math.sin(a) * l / 2, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
    for (let i = 0; i < 16; i++) { g.fillStyle = 'rgba(112,74,46,.5)'; g.beginPath(); g.ellipse(r() * w, r() * h, 1.5 + r() * 3.5, 1 + r() * 2, r() * 3, 0, 7); g.fill(); }
  });
  inside(TILE.wood, (w, h) => {
    g.fillStyle = '#935a34'; g.fillRect(0, 0, w, h);
    for (let y = -20; y < h + 20; y += 2.2) {
      g.strokeStyle = r() < 0.5 ? `rgba(66,32,14,${r() * 0.34})` : `rgba(214,150,98,${r() * 0.2})`; g.lineWidth = 0.8 + r() * 2.4; g.beginPath();
      for (let x = 0; x <= w; x += 32) g.lineTo(x, y + Math.sin(x * 0.006 + y * 0.02) * 9 + Math.sin(x * 0.017 + y * 0.05) * 3);
      g.stroke();
    }
    for (let i = 0; i < 900; i++) { g.fillStyle = 'rgba(50,24,10,.22)'; g.fillRect(r() * w, r() * h, 6 + r() * 22, 1); }
  });
  // 角：塗りが薄くなり、ところどころ、はげて下の鉄が見える
  inside(TILE.edge, (w, h) => {
    g.fillStyle = '#639c78'; g.fillRect(0, 0, w, h);
    cloud(w, h, 60, 60, ['rgba(40,92,62,.55)', 'rgba(160,204,172,.3)']);
    for (let i = 0; i < 150; i++) { g.fillStyle = ['#7c5236', '#94694a', '#a9a294'][i % 3]; g.globalAlpha = 0.7; g.beginPath(); g.ellipse(r() * w, r() * h, 3 + r() * 17, 2 + r() * 7, r() * 3, 0, 7); g.fill(); }
    g.globalAlpha = 1;
  });
  inside(TILE.plain, (w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); for (let i = 0; i < 1200; i++) { g.fillStyle = 'rgba(0,0,0,.035)'; g.fillRect(r() * w, r() * h, 2, 2); } });
  inside(TILE.card, (w, h) => { g.fillStyle = '#f3ecdc'; g.fillRect(0, 0, w, h); g.fillStyle = '#16222e'; g.font = '900 78px "Zen Kaku Gothic New",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('CD', w / 2, h / 2 + 4); });
  return picture(c);
}

// 角を少し落とした箱。落とした面は edge の模様になる
function chamfer(w, h, d, b) {
  const half = [w / 2, h / 2, d / 2], pos = [], edge = [], n = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3();
  b = Math.min(b, ...half.map(v => v * 0.9));
  const at = (s, axis) => s.map((v, k) => v * (half[k] - (k === axis ? 0 : b)));
  const tri = (p, q, r, e) => {
    n.crossVectors(A.fromArray(q).sub(B.fromArray(p)), new THREE.Vector3().fromArray(r).sub(B));
    const out = n.x * (p[0] + q[0] + r[0]) / half[0] + n.y * (p[1] + q[1] + r[1]) / half[1] + n.z * (p[2] + q[2] + r[2]) / half[2] > 0;
    pos.push(...p, ...(out ? q : r), ...(out ? r : q)); edge.push(e, e, e);
  };
  const quad = (p, q, r, s, e) => { tri(p, q, r, e); tri(p, r, s, e); };
  const S = [-1, 1], sign = (a, sa, c, sc, k, sk) => { const s = [0, 0, 0]; s[a] = sa; s[c] = sc; s[k] = sk; return s; };
  for (let a = 0; a < 3; a++) {
    const c = (a + 1) % 3, k = (a + 2) % 3;
    for (const s of S) quad(at(sign(a, s, c, -1, k, -1), a), at(sign(a, s, c, 1, k, -1), a), at(sign(a, s, c, 1, k, 1), a), at(sign(a, s, c, -1, k, 1), a), 0);
    for (const s of S) for (const t of S) quad(at(sign(a, s, c, t, k, -1), a), at(sign(a, s, c, t, k, 1), a), at(sign(a, s, c, t, k, 1), c), at(sign(a, s, c, t, k, -1), c), 1);
  }
  for (const x of S) for (const y of S) for (const z of S) tri(at([x, y, z], 0), at([x, y, z], 1), at([x, y, z], 2), 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('edge', new THREE.Float32BufferAttribute(edge, 1));
  g.computeVertexNormals();
  return g;
}

// 形を足していき、最後に1つにまとめる。模様は、面の向きごとに正面から貼る
class Maker {
  constructor(seed = 1) { this.pos = []; this.nor = []; this.uv = []; this.col = []; this.r = dice(seed); }

  add(geometry, place, tile = 'plain', color = 0xffffff, edgeTile = tile === 'steel' ? 'edge' : tile) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry, p = g.attributes.position, q = g.attributes.normal, e = g.attributes.edge, tint = ink(color);
    const m = place instanceof THREE.Matrix4 ? place : new THREE.Matrix4().makeTranslation(...place), turn = new THREE.Matrix3().getNormalMatrix(m), v = new THREE.Vector3(), slide = [this.r(), this.r(), this.r()];
    g.computeBoundingBox();
    const low = g.boundingBox.min, size = g.boundingBox.getSize(new THREE.Vector3());
    for (let i = 0; i < p.count; i += 3) {
      const nx = Math.abs(q.getX(i) + q.getX(i + 1) + q.getX(i + 2)), ny = Math.abs(q.getY(i) + q.getY(i + 1) + q.getY(i + 2)), nz = Math.abs(q.getZ(i) + q.getZ(i + 1) + q.getZ(i + 2));
      const axis = nx > ny && nx > nz ? 0 : ny > nz ? 1 : 2, [a, b] = [['z', 'y'], ['x', 'z'], ['x', 'y']][axis], edge = e?.getX(i) > 0.5, [tx, ty, tw, th] = TILE[edge ? edgeTile : tile];
      for (let k = i; k < i + 3; k++) {
        v.fromBufferAttribute(p, k);
        const s = 1000, du = (v[a] - low[a]) * s + slide[axis] * Math.max(0, tw - 4 - size[a] * s), dv = (v[b] - low[b]) * s + slide[(axis + 1) % 3] * Math.max(0, th - 4 - size[b] * s);
        this.uv.push((tx + 2 + clamp(du, 0, tw - 4)) / 2048, 1 - (ty + 2 + clamp(dv, 0, th - 4)) / 1024);
        v.applyMatrix4(m); this.pos.push(v.x, v.y, v.z);
        v.fromBufferAttribute(q, k).applyMatrix3(turn).normalize(); this.nor.push(v.x, v.y, v.z);
        const light = edge && edgeTile === tile ? 1.16 : 1;
        this.col.push(tint.r * light, tint.g * light, tint.b * light);
      }
    }
    return this;
  }
  box(w, h, d, place, tile, color, bevel = 0.003) { return this.add(chamfer(w, h, d, bevel), place, tile, color); }

  // 影になる所を暗くする。shade(x, y, z, 上向き) は明るさ
  build(shade) {
    const g = new THREE.BufferGeometry(), set = (name, list, n) => g.setAttribute(name, new THREE.Float32BufferAttribute(list, n));
    if (shade) for (let i = 0; i < this.pos.length; i += 3) { const k = shade(this.pos[i], this.pos[i + 1], this.pos[i + 2], this.nor[i + 1]); this.col[i] *= k; this.col[i + 1] *= k; this.col[i + 2] *= k; }
    set('position', this.pos, 3); set('normal', this.nor, 3); set('uv', this.uv, 2); set('color', this.col, 3);
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  }
}
const at = (x, y, z, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
const can = (r, h, n = 20, top = r) => new THREE.CylinderGeometry(top, r, h, n);

// 横の木の板の、上のふち（奥から手前へ）[z, y]
const RIM = [[-0.27, 1.245], [-0.205, 1.245], [-0.15, 1.228], [-0.11, 1.178], [-0.075, 1.11], [-0.025, 1.055], [0.06, 1.027], [0.15, 1.008], [0.215, 0.972], [0.25, 0.92], [0.258, 0.874]];
const WIDE = 0.74, DEEP = 0.54, TOP = 0.87;

function handle(steel, paper, x, y, z, title) {
  const bar = new THREE.CatmullRomCurve3([[-0.055, 0, 0], [-0.055, -0.002, 0.022], [-0.046, -0.004, 0.03], [0, -0.005, 0.031], [0.046, -0.004, 0.03], [0.055, -0.002, 0.022], [0.055, 0, 0]].map(p => new THREE.Vector3(...p)), false, 'catmullrom', 0.3);
  steel.add(new THREE.TubeGeometry(bar, 18, 0.0048, 7), [x, y - 0.03, z], 'plain', 0xb9bcbc);
  for (const s of [-1, 1]) steel.box(0.018, 0.024, 0.004, [x + s * 0.055, y - 0.028, z + 0.002], 'plain', 0xa9acab, 0.001);
  for (const [w, h, dx, dy] of [[0.088, 0.005, 0, 0.019], [0.088, 0.005, 0, -0.019], [0.005, 0.038, -0.0415, 0], [0.005, 0.038, 0.0415, 0]]) steel.box(w, h, 0.004, [x + dx, y + 0.022 + dy, z + 0.002], 'plain', 0xb3b5b3, 0.001);
  const card = new THREE.PlaneGeometry(0.078, 0.034), i = paper.uv.length;
  paper.add(card, [x, y + 0.022, z + 0.0012], 'plain', 0xe9dfc8);
  if (title) { const [tx, ty, tw, th] = TILE.card, u = card.toNonIndexed().attributes.uv; for (let k = 0; k < u.count; k++) { paper.uv[i + k * 2] = (tx + u.getX(k) * tw) / 2048; paper.uv[i + k * 2 + 1] = 1 - (ty + (1 - u.getY(k)) * th) / 1024; } }
}

function makeBody() {
  const m = new Maker(3), steel = new Maker(4), cord = [], lamps = [];
  const green = (w, h, d, x, y, z, b) => m.box(w, h, d, [x, y, z], 'steel', 0xffffff, b), wood = (w, h, d, x, y, z, color = 0xffffff) => m.box(w, h, d, [x, y, z], 'wood', color, 0.004);
  // 足、側板、柱、上下の枠、天板
  for (const x of [-1, 1]) for (const z of [-1, 1]) { m.box(0.045, 0.06, 0.045, [x * 0.335, 0.045, z * 0.235], 'steel', 0xd5d5d5); m.box(0.05, 0.016, 0.05, [x * 0.335, 0.008, z * 0.235], 'plain', 0x1d2022); }
  for (const x of [-1, 1]) {
    green(0.02, 0.77, DEEP - 0.02, x * 0.36, 0.455, -0.004);
    green(0.05, 0.775, 0.03, x * 0.345, 0.455, 0.255, 0.004);
    for (const [y, h] of [[0.805, 0.085], [0.108, 0.085]]) {
      green(0.056, h, 0.006, x * 0.344, y, 0.2725, 0.0025); green(0.006, h, 0.06, x * 0.3725, y, 0.243, 0.0025);
      for (const dy of [-0.02, 0.02]) { steel.add(new THREE.SphereGeometry(0.0068, 10, 6), at(x * 0.345, y + dy, 0.2745), 'plain', 0xb4b7b4); steel.add(new THREE.SphereGeometry(0.0068, 10, 6), at(x * 0.3745, y + dy, 0.243), 'plain', 0xb4b7b4); }
    }
  }
  green(WIDE - 0.02, 0.77, 0.012, 0, 0.455, -0.26);
  green(WIDE, 0.03, DEEP, 0, TOP - 0.015, 0, 0.005);
  green(0.645, 0.07, 0.026, 0, 0.812, 0.256);
  green(0.645, 0.045, 0.026, 0, 0.09, 0.256);
  green(0.645, 0.012, 0.5, 0, 0.598, 0);                                        // 一番上の引き出しの下の板
  steel.add(can(0.014, 0.008, 22), at(0, 0.812, 0.272, Math.PI / 2), 'plain', 0xc4c5c0);
  steel.add(can(0.0095, 0.003, 18), at(0, 0.812, 0.277, Math.PI / 2), 'plain', 0x8f918d);
  m.box(0.0028, 0.009, 0.002, [0, 0.811, 0.2788], 'plain', 0x151515, 0.0003);
  // 動かない引き出し3段
  for (let i = 0; i < 3; i++) { const y = 0.194 + i * 0.161; green(0.63, 0.153, 0.022, 0, y, 0.262, 0.005); handle(steel, m, 0, y, 0.273); }
  // 木の背板、横の板、スピーカーの棚
  const spline = new THREE.CatmullRomCurve3(RIM.map(([z, y]) => new THREE.Vector3(0, y, z)), false, 'centripetal'), rim = spline.getPoints(44);
  const side = new THREE.Shape([new THREE.Vector2(0.27, TOP), ...rim.map(p => new THREE.Vector2(-p.z, p.y)), new THREE.Vector2(-0.258, TOP)]);
  const board = new THREE.ExtrudeGeometry(side, { depth: 0.022, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelOffset: -0.004, bevelSegments: 2, curveSegments: 1 });
  for (const x of [-1, 1]) m.add(board, at(x * 0.354 - 0.011, 0, 0, 0, Math.PI / 2), 'wood', 0xffffff);
  for (let i = 0; i < 5; i++) wood(0.1364, 0.362, 0.016, -0.2728 + i * 0.1364, TOP + 0.181, -0.258, 0xe2dcd6);
  wood(0.7, 0.02, 0.036, 0, 1.237, -0.25);
  wood(0.682, 0.016, 0.155, 0, 1.032, -0.172);
  for (const x of [-0.245, 0.245]) speaker(m, steel, x, 1.04, -0.172);
  // CDプレーヤー：黒い台、銀色の平たい上面、盤の入るくぼみ、つまみ
  for (const x of [-0.17, 0.17]) for (const z of [-0.09, 0.13]) steel.add(can(0.021, 0.014, 18), [x, TOP + 0.007, z], 'plain', 0x77797a);
  m.box(0.42, 0.036, 0.29, [0, TOP + 0.032, 0.02], 'plain', 0x24272a, 0.005);
  m.box(0.425, 0.026, 0.295, [0, TOP + 0.063, 0.02], 'plain', 0xb9b6ab, 0.005);
  const deck = TOP + 0.076, { x, z } = DISC;
  steel.add(new THREE.TorusGeometry(0.083, 0.0045, 8, 48), at(x, deck, z, Math.PI / 2), 'plain', 0xd4d6d4);
  m.add(can(0.081, 0.003, 44), [x, deck + 0.0005, z], 'plain', 0x1a1d20);
  steel.add(can(0.0085, 0.012, 16, 0.006), [x, deck + 0.007, z], 'plain', 0xcfd2d2);
  for (const [dx, dz, s] of [[0.105, 0.115, 0.017], [0.158, 0.115, 0.011], [0.19, 0.115, 0.011]]) { steel.add(can(s, 0.014, 22, s * 0.9), [dx, deck + 0.007, dz], 'plain', s > 0.012 ? 0xc9cbc9 : 0x3b3f42); m.box(0.0018, 0.001, s * 0.8, [dx, deck + 0.0145, dz + s * 0.35], 'plain', s > 0.012 ? 0x222222 : 0xe9e4d6, 0.0002); }
  m.box(0.09, 0.006, 0.032, [0.148, deck + 0.002, -0.06], 'plain', 0x101416, 0.002);
  for (let i = 0; i < 4; i++) m.box(0.018, 0.006, 0.011, [0.114 + i * 0.0225, deck + 0.002, -0.022], 'plain', i ? 0x4a4e50 : 0x3a7a54, 0.0015);
  m.box(0.006, 0.003, 0.07, [0.175, deck + 0.0005, 0.035], 'plain', 0x2a2d30, 0.0005); steel.box(0.022, 0.009, 0.011, [0.175, deck + 0.005, 0.05], 'plain', 0xc4c6c4, 0.002);
  // 電球：横のふちに沿って、奥の上に一列
  const bulb = (px, py, pz, nz, ny) => { m.add(can(0.0072, 0.009, 10), at(px, py + ny * 0.004, pz + nz * 0.004, Math.atan2(nz, ny)), 'plain', 0x2e2822); lamps.push([px, py + ny * 0.0205, pz + nz * 0.0205]); };
  const long = spline.getLength();
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 12; i++) { const u = (0.035 + i * 0.0565) / long; if (u > 0.985) break; const p = spline.getPointAt(u), t = spline.getTangentAt(u); bulb(sx * 0.354, p.y, p.z, -t.y, t.z); }
    cord.push(new THREE.CatmullRomCurve3(rim.map(p => new THREE.Vector3(sx * 0.354, p.y + 0.0005, p.z + 0.0005))));
  }
  for (let i = 0; i < 8; i++) bulb(-0.287 + i * 0.082, 1.247, -0.25, 0, 1);
  cord.push(new THREE.LineCurve3(new THREE.Vector3(-0.354, 1.2475, -0.25), new THREE.Vector3(0.354, 1.2475, -0.25)));
  for (const c of cord) m.add(new THREE.TubeGeometry(c, c.isLineCurve3 ? 2 : 36, 0.0018, 4), [0, 0, 0], 'plain', 0x2a211a);
  const shade = (px, py, pz, up) => {
    let k = 1;
    if (py > TOP + 0.001 && Math.abs(px) < 0.34) k *= pz < -0.2 && py < 1.025 ? 0.42 : up < -0.5 ? 0.4 : pz < -0.24 ? 0.78 : 1;   // 背板、棚の下
    if (Math.abs(py - TOP) < 0.002 && up > 0.5) k *= 0.9;
    if (py < 0.15) k *= 0.72 + py * 1.8;                                                       // 床の近く
    if (py > 0.59 && py < 0.785 && pz < 0.235 && Math.abs(px) < 0.349) k *= 0.25;             // 引き出しの奥
    if (py > 0.9) { let near = 1; for (const [lx, ly, lz] of lamps) near = Math.min(near, Math.hypot(px - lx, py - ly, pz - lz) / 0.09); k *= 1 + (1 - near) * 0.55; }
    return k;
  };
  return { body: m.build(shade), steel: steel.build(), lamps };
}

function speaker(m, steel, x, y, z) {
  const w = 0.118, h = 0.185, d = 0.125, f = z + d / 2;
  m.box(w, h, d, [x, y + h / 2, z], 'wood', 0xffffff, 0.003);
  m.box(w - 0.014, h - 0.014, 0.004, [x, y + h / 2, f + 0.001], 'plain', 0x3a3e41, 0.001);
  const cone = (r, cy) => {
    const flat = at(x, cy, f + 0.003, Math.PI / 2), line = pts => new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a * r, b * r)), 28);
    m.add(line([[1.16, 0], [1.14, 0.1], [1, 0.12], [0.98, 0.04]]), flat, 'plain', 0x6a6f72);
    m.add(line([[0.98, 0.04], [0.9, 0.16], [0.78, 0.05]]), flat, 'plain', 0x17191b);
    m.add(line([[0.78, 0.05], [0.3, -0.02]]), flat, 'plain', 0x43484b);
    m.add(line([[0.34, 0], [0.26, 0.16], [0.001, 0.24]]), flat, 'plain', 0x1c1f21);
  };
  cone(0.038, y + 0.066); cone(0.018, y + 0.14);
  for (const sx of [-1, 1]) for (const sy of [0.016, h - 0.016]) steel.add(new THREE.SphereGeometry(0.0034, 8, 5), [x + sx * (w / 2 - 0.016), y + sy, f + 0.003], 'plain', 0x9a9d9c);
}

// 一番上の引き出し。まん中に選べる箱、左右には、背の見える詰め物の箱
function makeDrawer() {
  const m = new Maker(9), steel = new Maker(10), fill = new Maker(11), r = dice(21), y = DRAWER.floor;
  const green = (w, h, d, x, py, z, k = 0xffffff) => m.box(w, h, d, [x, py, z], 'steel', k, 0.003);
  m.box(0.63, 0.164, 0.022, [0, 0.69, 0.262], 'steel', 0xffffff, 0.005);
  handle(steel, m, 0, 0.69, 0.273, true);
  for (const x of [-1, 1]) { green(0.008, 0.1, 0.44, x * 0.308, y + 0.05, 0.034); green(0.005, 0.085, 0.43, x * 0.101, y + 0.045, 0.034, 0xdddddd); steel.box(0.007, 0.026, 0.46, [x * 0.3155, y + 0.03, 0.02], 'plain', 0x8d9090, 0.001); }
  green(0.616, 0.006, 0.44, 0, y - 0.003, 0.034, 0x9a9a9a);
  green(0.616, 0.1, 0.008, 0, y + 0.05, -0.19);
  // 詰め物。くすんだ背の色と、透明な箱のふち
  const spines = [0x7d8a86, 0x4f6a78, 0xa08c62, 0x47524f, 0x8a5f48, 0x5f7466, 0xb0a68f, 0x3b454c, 0x7f5a52];
  for (const x of [-0.205, 0.205]) for (let z = 0.232; z > -0.175; z -= 0.0122) {
    const tilt = -0.1 + (r() - 0.5) * 0.05, h = CASE.h - 0.004, place = at(x + (r() - 0.5) * 0.006, y + h / 2, z, tilt);
    fill.add(new THREE.BoxGeometry(CASE.w, h, 0.0088), place, 'plain', spines[r() * spines.length | 0]);
    fill.add(new THREE.BoxGeometry(CASE.w + 0.002, 0.0022, 0.0024), at(x, y + h - 0.0004, z - 0.0035, tilt), 'plain', 0xb9c3c5);
  }
  const shade = (x, py, z) => (z < 0.25 ? clamp(0.3 + (py - y) * 5.2, 0.3, 1) : 1);
  return { body: m.build(shade), steel: steel.build(), fill: fill.build(shade) };
}

// CDの箱。底（盤をのせる台）と、左を軸に開くふた
function makeCase() {
  const tray = new Maker(31), { w, h, t } = CASE, y = h / 2;
  tray.box(w, h, t * 0.5, [0, y, -t * 0.25], 'plain', 0x2b3034, 0.0012);
  for (const s of [-1, 1]) tray.box(w, 0.0022, t, [0, y + s * (h / 2 - 0.0011), 0], 'plain', 0xcfd8dc, 0.0005);
  tray.add(new THREE.TorusGeometry(0.0695, 0.0012, 5, 40), [0.006, y, 0.0004], 'plain', 0x4a5156);
  tray.add(new THREE.CylinderGeometry(0.0085, 0.0095, 0.0022, 14), at(0.006, y, 0.001, Math.PI / 2), 'plain', 0x565d62);
  const strip = new Maker(32);                                  // ふたの左の、細い筋の入った所（原点は軸）
  strip.box(0.0135, h, 0.0032, [0.00675, y, 0.0016], 'plain', 0x30363a, 0.0006);
  for (let i = 0; i < 4; i++) strip.box(0.0011, h - 0.006, 0.0008, [0.003 + i * 0.0026, y, 0.0036], 'plain', 0x8b969c, 0.0003);
  const clear = new THREE.BoxGeometry(w, h, 0.0042).translate(w / 2, y, 0.0027);
  return { tray: tray.build(), strip: strip.build(), clear };
}

// 表紙の絵をまとめた1枚。最後の2つのますは、白い紙と、盤の裏の虹色
class Covers {
  constructor(count) {
    this.grid = Math.ceil(Math.sqrt(count + 2)); this.cell = 480; this.count = count;
    [this.canvas, this.g] = canvas(this.grid * this.cell, this.grid * this.cell);
    const g = this.g, c = this.cell, fill = ['#e9b13c', '#3d8a86', '#c8512f', '#473a86', '#26405f', '#6b3f8c'];
    for (let i = 0; i < count; i++) this.put(i, () => { g.fillStyle = fill[i % fill.length]; g.fillRect(0, 0, c, c); });
    this.put(count, () => { g.fillStyle = '#f4f0e6'; g.fillRect(0, 0, c, c); });
    this.put(count + 1, () => {
      const f = g.createConicGradient(0.4, c / 2, c / 2), list = ['#dfe3e6', '#c5cbd2', '#b9e3d5', '#f0e5a8', '#edb7b0', '#b9b4e6', '#cfd6da', '#eef0f1'];
      for (let i = 0; i <= 16; i++) f.addColorStop(i / 16, list[i % 8]);
      g.fillStyle = f; g.fillRect(0, 0, c, c);
    });
    this.map = picture(this.canvas);
  }
  put(i, draw) { const g = this.g, c = this.cell; g.save(); g.translate(i % this.grid * c, Math.floor(i / this.grid) * c); g.beginPath(); g.rect(0, 0, c, c); g.clip(); draw(); g.restore(); }
  // 絵の uv（0〜1）を、まとめた絵の中の場所に直す
  fit(geometry, i) {
    const u = geometry.attributes.uv, n = this.grid, pad = 0.006;
    for (let k = 0; k < u.count; k++) u.setXY(k, (i % n + pad + u.getX(k) * (1 - 2 * pad)) / n, 1 - (Math.floor(i / n) + pad + (1 - u.getY(k)) * (1 - 2 * pad)) / n);
    return geometry;
  }
  async load(urls) {
    await Promise.all(urls.map(async (url, i) => {
      if (!url) return;
      const img = new Image(); img.src = url;
      try { await img.decode(); this.put(i, () => this.g.drawImage(img, 0, 0, this.cell, this.cell)); } catch { /* 絵がないときは、色だけの表紙にする */ }
    }));
    this.map.needsUpdate = true;
  }
}

const join = list => {
  const g = new THREE.BufferGeometry(), all = list.map(x => (x.index ? x.toNonIndexed() : x));
  for (const [name, n] of [['position', 3], ['normal', 3], ['uv', 2]]) g.setAttribute(name, new THREE.Float32BufferAttribute(all.flatMap(x => [...x.attributes[name].array]), n));
  return g;
};

// 床の影と、電球のにじみ
const soft = (stops, w = 64) => { const [c, g] = canvas(w, w), f = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); for (const [at_, color] of stops) f.addColorStop(at_, color); g.fillStyle = f; g.fillRect(0, 0, w, w); return picture(c); };

// 部屋に置く家具としての本体。中の部品は item.juke に入れる
export function makeJukebox() {
  const map = paint(), { body, steel, lamps } = makeBody();
  const paintMat = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.6, metalness: 0 }), steelMat = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.34, metalness: 0.75 });
  const item = new THREE.Mesh(body, paintMat), mesh = (g, m, parent) => { const o = new THREE.Mesh(g, m); parent.add(o); return o; };
  mesh(steel, steelMat, item);
  const box = makeDrawer(), drawer = new THREE.Group();
  mesh(box.body, paintMat, drawer); mesh(box.steel, steelMat, drawer);
  const fill = mesh(box.fill, paintMat, drawer);
  fill.matrixAutoUpdate = false;
  item.add(drawer);
  // 電球。明るさは色の強さで変える
  const glass = new THREE.SphereGeometry(0.0135, 12, 9), dots = lamps.map(p => glass.clone().translate(...p));
  const bulbs = mesh(join(dots), new THREE.MeshBasicMaterial({ color: 0xffc874, transparent: true, depthWrite: false }), item);
  const halo = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lamps.flat(), 3)),
    new THREE.PointsMaterial({ size: 0.1, map: soft([[0, 'rgba(255,246,214,1)'], [0.16, 'rgba(255,214,128,.7)'], [0.4, 'rgba(255,176,66,.2)'], [1, 'rgba(255,160,50,0)']]), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  bulbs.renderOrder = 1; halo.renderOrder = 2;  // にじみを、球の上に重ねる
  item.add(halo);
  // プレーヤーの透明なふた。奥を軸に開く
  const lid = new THREE.Group(), clearMat = new THREE.MeshStandardMaterial({ color: 0xdfeaf0, transparent: true, opacity: 0.2, roughness: 0.06, metalness: 0.1, depthWrite: false });
  lid.position.set(DISC.x, DISC.y + 0.009, DISC.z - 0.1);
  const rim = new Maker(41), W = 0.2;
  for (const [w, d, x, z] of [[W, 0.007, 0, 0.0035], [W, 0.007, 0, W - 0.0035], [0.007, W, -W / 2 + 0.0035, W / 2], [0.007, W, W / 2 - 0.0035, W / 2]]) rim.box(w, 0.011, d, [x, 0, z], 'plain', 0xc7cac9, 0.002);
  for (const x of [-0.06, 0.06]) rim.add(can(0.006, 0.026, 12), at(x, 0, 0, 0, 0, Math.PI / 2), 'plain', 0x6e7274);
  rim.box(0.04, 0.005, 0.01, [0, -0.002, W + 0.003], 'plain', 0xaeb1b0, 0.0015);
  mesh(rim.build(), steelMat, lid);
  const pane = mesh(new THREE.BoxGeometry(W - 0.012, 0.004, W - 0.012).translate(0, 0.002, W / 2), clearMat, lid);
  pane.renderOrder = 3;
  item.add(lid);
  // 盤の上の、動かない光のすじ
  const [c, g] = canvas(128, 128), f = g.createConicGradient(0.7, 64, 64);
  for (const [s, a] of [[0, 0], [0.06, 0.6], [0.13, 0], [0.5, 0], [0.57, 0.5], [0.65, 0], [1, 0]]) f.addColorStop(s, `rgba(255,255,255,${a})`);
  g.fillStyle = f; g.fillRect(0, 0, 128, 128);
  const sheen = mesh(new THREE.RingGeometry(0.0205, 0.066, 48), new THREE.MeshBasicMaterial({ map: picture(c), transparent: true, depthWrite: false }), item);
  sheen.position.copy(DISC).y += 0.0012; sheen.rotation.x = -Math.PI / 2; sheen.visible = false; sheen.renderOrder = 2;
  const shadow = mesh(new THREE.PlaneGeometry(1.06, 0.86), new THREE.MeshBasicMaterial({ map: soft([[0, 'rgba(20,18,14,.62)'], [0.55, 'rgba(20,18,14,.42)'], [1, 'rgba(20,18,14,0)']]), transparent: true, depthWrite: false }), item);
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.004;
  item.juke = { drawer, fill, bulbs, halo, lid, sheen, paintMat, steelMat, clearMat };
  return item;
}

// 曲の数だけ、箱と盤を作って本体に足す
export function makeCases(item, count) {
  const { paintMat, clearMat } = item.juke, { tray, strip, clear } = makeCase(), covers = new Covers(count), art = new THREE.MeshStandardMaterial({ map: covers.map, roughness: 0.42 }), s = CASE.h - 0.004;
  const shiny = new THREE.MeshStandardMaterial({ map: covers.map, roughness: 0.24, metalness: 0.15 });
  const list = Array.from({ length: count }, (_, i) => {
    const box = new THREE.Group(), lid = new THREE.Group(), disc = new THREE.Group(), add = (g, m, to, z = 0) => { const o = new THREE.Mesh(g, m); o.position.z = z; to.add(o); return o; };
    add(tray, paintMat, box);
    lid.position.set(-CASE.w / 2, 0, CASE.t * 0.1);
    add(strip, paintMat, lid);
    const wide = CASE.w - 0.0155, front = new THREE.PlaneGeometry(wide, s).translate(0.0142 + wide / 2, CASE.h / 2, 0.0024);
    const back = new THREE.PlaneGeometry(wide, s).rotateY(Math.PI).translate(0.0142 + wide / 2, CASE.h / 2, 0.0006);
    add(join([covers.fit(front, i), covers.fit(back, count)]), art, lid);
    add(clear, clearMat, lid).renderOrder = 3;
    box.add(lid);
    // 盤：表は表紙の絵、ふちと中ほどは銀色、裏は虹色
    const silver = covers.fit(new THREE.RingGeometry(0.0078, 0.0205, 40), count + 1), edge = covers.fit(new THREE.RingGeometry(0.066, 0.0685, 48), count + 1), under = covers.fit(new THREE.RingGeometry(0.0078, 0.0685, 48), count + 1).rotateY(Math.PI).translate(0, 0, -0.0008);
    add(join([covers.fit(new THREE.RingGeometry(0.0205, 0.066, 48), i), silver, edge, under]), shiny, disc);
    item.add(box, disc);
    box.visible = disc.visible = false;
    return { box, lid, disc };
  });
  return { list, covers, materials: [art, shiny] };
}

// 映りこみ用の、ぼんやりした部屋の明かり。1回だけ作る
export function shine(renderer, materials) {
  const scene = new THREE.Scene(), wall = (w, h, x, y, z, color, power) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.1), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power) })); m.position.set(x, y, z); m.lookAt(0, 0, 0); scene.add(m); };
  scene.background = new THREE.Color(0x8c8a84);
  for (const x of [-2.4, 0, 2.4]) wall(0.8, 5, x, 4, 0.01, 0xfff6e4, 5);
  wall(8, 3, 0, -1, -5, 0x3d6f9f, 0.7); wall(8, 3, 0, 0, 5, 0xf1ece0, 1.3); wall(8, 8, 0, -4, 0.01, 0x6a5b48, 0.8);
  const make = new THREE.PMREMGenerator(renderer), env = make.fromScene(scene, 0.03).texture;
  make.dispose();
  scene.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); });
  for (const [m, power] of materials) { m.envMap = env; m.envMapIntensity = power; m.needsUpdate = true; }
}
