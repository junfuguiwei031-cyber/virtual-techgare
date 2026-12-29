import * as THREE from 'three';

// 掲示板などのそばに、画面の電源が入るように映る、くわしい説明のカード
const FONT = '"Zen Kaku Gothic New","Hiragino Sans","Yu Gothic UI",Meiryo,sans-serif';
const DENSITY = 900;                          // 1mあたりの画素数
const SHOW = 2.3, HIDE = 2.8;                 // 歩くとき、この距離（m）で表示し、この距離で消す
const ON = 0.36, OFF = 0.18, STEP = 0.07;     // 1枚が映るまでと消えるまでの秒数、次のカードとのずれ（3枚で0.5秒）
const LINE = 0.28, OPEN = 0.62;               // 映るまでを 0〜1 として、横線が伸びきる所と、上下に開ききる所
const BEAM = 0.014;                           // 横線の太さ（m）

const cut = text => ('Segmenter' in Intl ? [...new Intl.Segmenter('ja', { granularity: 'word' }).segment(text)].map(s => s.segment) : [...text]);
function wrap(g, text, max) {
  const lines = [''];
  for (const word of cut(text)) {
    const line = lines[lines.length - 1];
    if (line && g.measureText(line + word).width > max && !/^[、。」』）！？]/.test(word)) lines.push(word); else lines[lines.length - 1] += word;
  }
  return lines;
}

function paint(card, color, w, h) {
  const c = document.createElement('canvas');
  c.width = Math.round(w * DENSITY); c.height = Math.round(h * DENSITY);
  const g = c.getContext('2d'), W = c.width, H = c.height, pad = 34;
  g.fillStyle = 'rgba(30,27,22,.9)'; g.fillRect(0, 0, W, H);
  g.strokeStyle = color; g.lineWidth = 8; g.strokeRect(4, 4, W - 8, H - 8);
  g.textBaseline = 'top';
  let size = w > 1 ? 72 : 46, lines, title = 52;
  for (; size > 22; size -= 2) {     // 枠に収まるまで文字を小さくする
    title = size * 1.2;
    g.font = `500 ${size}px ${FONT}`;
    lines = wrap(g, card.body, W - pad * 2);
    g.font = `900 ${title}px ${FONT}`;
    if (g.measureText(card.title).width < W - pad * 2 && pad * 2 + title * 1.45 + lines.length * size * 1.45 < H) break;
  }
  const top = Math.max(pad, (H - title * 1.45 - lines.length * size * 1.45) / 2);
  g.fillStyle = '#fff'; g.font = `900 ${title}px ${FONT}`; g.fillText(card.title, pad, top);
  g.fillStyle = '#f0e9da'; g.font = `500 ${size}px ${FONT}`;
  lines.forEach((l, i) => g.fillText(l, pad, top + title * 1.45 + i * size * 1.45));
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

// 横長の画面では左右に、縦長の画面では上下に並べる
function places(count, w, h, wide) {
  const side = w / 2 + 0.23, mid = 1.5;
  if (wide) {
    return [
      { x: -side, y: mid + 0.02, z: 0.3, w: 0.66, h: 0.62, turn: 0.32 },
      { x: side, y: mid + 0.3, z: 0.24, w: 0.66, h: 0.46, turn: -0.32 },
      { x: side + 0.02, y: mid - 0.24, z: 0.38, w: 0.66, h: 0.46, turn: -0.32 }
    ].slice(0, count);
  }
  const cw = Math.min(1.5, Math.max(1.4, w * 0.9));
  return [
    { x: 0, y: mid + h / 2 + 0.27, z: 0.22, w: cw, h: 0.42, turn: 0 },
    { x: -0.04, y: mid - h / 2 - 0.2, z: 0.3, w: cw, h: 0.42, turn: 0 },
    { x: 0.04, y: mid - h / 2 - 0.68, z: 0.2, w: cw, h: 0.42, turn: 0 }
  ].slice(0, count);
}

// 縦長の画面で、看板を rise（m）だけ上下に動かしたときの、カードの高さ。床や天井につかえる側には置かず、空いている側へ並べる
// middle：看板のまん中から見た、カードと看板全体のまん中の高さ、half：その全体の高さの半分（tour.js が、見る向きと距離に使う）
export function stack(count, h, rise, ceiling) {
  const at = n => Array.from({ length: count }, (_, i) => (i < n ? 1.77 + h / 2 + (n - 1 - i) * 0.48 : 1.3 - h / 2 - (i - n) * 0.48));
  const ends = ys => [Math.min(1.5 - h / 2, ...ys.map(y => y - 0.21)), Math.max(1.5 + h / 2, ...ys.map(y => y + 0.21))];
  let ys = at(1), least = Infinity;
  if (rise) for (const n of [1, 2, 0, 3].filter(n => n <= count)) {
    const [low, high] = ends(at(n)), over = Math.max(0, 0.05 - low - rise) + Math.max(0, high + rise - ceiling + 0.05);
    if (over < least - 0.02) { least = over; ys = at(n); }
  }
  const [low, high] = ends(ys);
  return { ys, middle: rise ? (low + high) / 2 - 1.5 : 0, half: rise ? (high - low) / 2 : 0 };
}

// カード1枚を、電源の入り具合 q.t（0〜1）の見た目にする。横線 → 上下に開く → 弱く1回だけちらついて文字が映る
function power({ card, beam, line, p, t }) {
  const { smoothstep, lerp } = THREE.MathUtils;
  const wide = smoothstep(t, 0, LINE), open = smoothstep(t, LINE, OPEN), text = Math.max(0, (t - OPEN) / (1 - OPEN));
  const flicker = text < 0.35 ? text / 0.35 * 0.85 : text < 0.6 ? lerp(0.85, 0.62, (text - 0.35) / 0.25) : lerp(0.62, 1, (text - 0.6) / 0.4);
  const tall = Math.max(BEAM / p.h, open);
  card.visible = open > 0;
  card.scale.set(1, tall, 1);
  card.material.color.setScalar(lerp(0.12, 1, flicker));
  beam.visible = t > 0 && t < 1;
  beam.scale.set(Math.max(0.02, wide), tall, 1);
  beam.material.opacity = Math.min(1, t / 0.06) * lerp(1, 0.16, open) * (1 - text);
  line.material.opacity = open * 0.9;
}

export class Details {
  // ceiling：部屋の天井の高さ（m）。看板の高さを変えたとき、カードが床や天井からはみ出さないようにする
  constructor({ world, furniture, info, camera, calm, say, ceiling = Infinity }) {
    Object.assign(this, { world, furniture, info, camera, calm, say, ceiling });
    this.groups = new Map();
    this.current = null;
    this.items = [...furniture.values()].filter(f => info[f.userData.object]);
  }

  build(f, wide) {
    const key = f.name + (wide ? '-wide' : '-tall');
    let group = this.groups.get(key);
    if (group) return group;
    const data = this.info[f.userData.object], b = f.geometry.boundingBox, w = b.max.x - b.min.x;
    const h = f.userData.type === 'sign' ? b.max.y - b.min.y : 1.1;
    group = new THREE.Group();
    group.userData = { f, cards: [], clock: 0, h, wide, rise: 0, shift: 0 };
    places(data.cards.length, w, h, wide).forEach((p, i) => {
      const material = new THREE.MeshBasicMaterial({ map: paint(data.cards[i], data.color, p.w, p.h), transparent: true, depthTest: false, depthWrite: false });
      const card = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), material);
      const beam = new THREE.Mesh(card.geometry, new THREE.MeshBasicMaterial({ color: new THREE.Color(data.color).lerp(new THREE.Color(0xffffff), 0.75), transparent: true, opacity: 0, depthTest: false, depthWrite: false }));
      const line = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3)),
        new THREE.LineBasicMaterial({ color: data.color, transparent: true, opacity: 0, depthTest: false }));
      card.renderOrder = 22 + i; beam.renderOrder = 22.5 + i; line.renderOrder = 21;
      const from = wide ? { x: Math.sign(p.x) * w * 0.36, y: p.y * 0.4 + 0.9 } : { x: p.x, y: 1.5 + Math.sign(p.y - 1.5) * h * 0.36 };
      for (const o of [card, beam]) { o.position.set(p.x, p.y, b.max.z + p.z); o.rotation.y = p.turn; }
      const a = line.geometry.attributes.position;
      a.setXYZ(0, from.x, from.y, b.max.z + 0.01);
      a.setXYZ(1, p.x - (wide ? Math.sign(p.x) * p.w * 0.5 : 0), p.y, b.max.z + p.z);
      group.add(line, card, beam);
      group.userData.cards.push({ card, beam, line, p, t: 0 });
    });
    group.visible = false;
    this.world.add(group);
    this.groups.set(key, group);
    return group;
  }

  // どの物の説明を出すか。null で消す
  focus(f) {
    const next = f && this.info[f.userData.object] && f.visible ? this.build(f, this.camera.aspect > 1) : null;
    if (next === this.current) return false;
    this.current = next;
    if (next) {
      next.userData.clock = 0;
      const d = this.info[f.userData.object];
      this.say(`${f.userData.label}。${d.cards.map(c => `${c.title}。${c.body}`).join(' ')}`);
    } else this.say('');
    return true;
  }

  // 歩いているとき、近くて正面に見えている物を選ぶ。選んだ物が quiet なら、何も出さない
  near({ x, z, yaw }, quiet = null) {
    let best = null, bestScore = Infinity;
    for (const f of this.items) {
      if (!f.visible) continue;
      const b = f.geometry.boundingBox, s = Math.sin(f.rotation.y), c = Math.cos(f.rotation.y), cx = (b.min.x + b.max.x) / 2, cz = b.max.z;
      const dx = f.position.x + cx * c + cz * s - x, dz = f.position.z - cx * s + cz * c - z, d = Math.hypot(dx, dz);
      const facing = (-Math.sin(yaw) * dx - Math.cos(yaw) * dz) / (d || 1), front = -(dx * s + dz * c) / (d || 1);
      const open = this.current?.userData.f === f;
      if (d > (open ? HIDE : SHOW) || facing < (open ? 0.45 : 0.68) || front < 0.2) continue;
      const score = d * (1.8 - facing) * (open ? 0.75 : 1);
      if (score < bestScore) { bestScore = score; best = f; }
    }
    return this.focus(best === quiet ? null : best);
  }

  clear() {
    this.current = null;
    for (const g of this.groups.values()) { g.visible = false; for (const c of g.userData.cards) c.t = 0; }
  }

  // 看板の高さが変わったとき、カードの高さと線を決め直す
  arrange(u) {
    const rise = u.rise = u.f.position.y, ys = u.wide ? u.cards.map(q => q.p.y) : stack(u.cards.length, u.h, rise, this.ceiling).ys;
    const low = Math.min(...u.cards.map((q, i) => ys[i] - q.p.h / 2)), high = Math.max(...u.cards.map((q, i) => ys[i] + q.p.h / 2));
    u.shift = Math.max(Math.min(0, 0.05 - low), Math.min(Math.max(0, this.ceiling - 0.05 - high), rise)) - rise;
    u.cards.forEach((q, i) => {
      const y = ys[i], a = q.line.geometry.attributes.position;
      q.card.position.y = q.beam.position.y = y;
      a.setY(0, (u.wide ? y * 0.4 + 0.9 : 1.5 + Math.sign(y - 1.5) * u.h * 0.36) - u.shift);
      a.setY(1, y);
      a.needsUpdate = true;
    });
  }

  // 動いているあいだ true
  step(dt) {
    let busy = false;
    for (const g of this.groups.values()) {
      const u = g.userData, on = g === this.current;
      if (!on && !g.visible) continue;
      u.clock += dt;
      g.position.copy(u.f.position);
      // 看板と一緒に上下させ、床と天井の間に収める。線の根元は看板から離さない
      if (u.rise !== u.f.position.y) this.arrange(u);
      g.position.y += u.shift;
      g.rotation.y = u.f.rotation.y;
      let left = false;
      u.cards.forEach((q, i) => {
        // 出るときは少しずつ順番に、消えるときは一緒に、逆の順で短く。動きを減らす設定では、すぐに出し入れする
        if (this.calm.matches) q.t = on ? 1 : 0;
        else if (!on) q.t = Math.max(0, q.t - dt / OFF);
        else if (u.clock > i * STEP) q.t = Math.min(1, q.t + Math.min(dt, u.clock - i * STEP) / ON);
        if (q.t !== (on ? 1 : 0)) busy = true;
        if (q.t > 0) left = true;
        power(q);
      });
      g.visible = on || left;
    }
    return busy;
  }
}
