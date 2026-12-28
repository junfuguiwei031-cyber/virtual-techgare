import * as THREE from 'three';

// 掲示板などから浮かび上がる、くわしい説明のカード
const FONT = '"Zen Kaku Gothic New","Hiragino Sans","Yu Gothic UI",Meiryo,sans-serif';
const DENSITY = 900;                          // 1mあたりの画素数
const SHOW = 2.3, HIDE = 2.8;                 // 歩くとき、この距離（m）で表示し、この距離で消す
const HOVER = 6;                              // 漂う動きを続ける秒数。そのあとは止めて電池を節約する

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

export class Details {
  constructor({ world, furniture, info, sway, camera, calm, say }) {
    Object.assign(this, { world, furniture, info, sway, camera, calm, say });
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
    group.userData = { f, front: b.max.z, cards: [], clock: 0 };
    places(data.cards.length, w, h, wide).forEach((p, i) => {
      const material = new THREE.MeshBasicMaterial({ map: paint(data.cards[i], data.color, p.w, p.h), transparent: true, opacity: 0, depthTest: false, depthWrite: false });
      const card = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), material);
      const line = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3)),
        new THREE.LineBasicMaterial({ color: data.color, transparent: true, opacity: 0, depthTest: false }));
      line.frustumCulled = false;
      card.renderOrder = 22 + i; line.renderOrder = 21;
      const from = wide ? { x: Math.sign(p.x) * w * 0.36, y: p.y * 0.4 + 0.9 } : { x: p.x, y: 1.5 + Math.sign(p.y - 1.5) * h * 0.36 };
      group.add(line, card);
      group.userData.cards.push({ card, line, p, from, wide, t: 0, v: 0 });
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
    for (const g of this.groups.values()) { g.visible = false; for (const c of g.userData.cards) c.t = c.v = 0; }
  }

  // 動いているあいだ true
  step(dt) {
    let busy = false;
    for (const g of this.groups.values()) {
      const u = g.userData, on = g === this.current;
      if (!on && !g.visible) continue;
      g.visible = true;
      u.clock += dt;
      g.position.copy(u.f.position);
      g.rotation.y = u.f.rotation.y;
      const push = this.sway.value(0).clone().applyAxisAngle(THREE.Object3D.DEFAULT_UP, -u.f.rotation.y);
      const drift = this.calm.matches ? 0 : 1 - THREE.MathUtils.smoothstep(u.clock, HOVER - 2, HOVER);
      let left = 0;
      u.cards.forEach((q, i) => {
        // 出るときは順番に飛び出して少し行き過ぎ、消えるときはすばやく引っこむ
        // 動きを減らす設定では順番を待たない（待つと、動きがないと見なされて、出る前に描画が止まる）
        const goal = on && (this.calm.matches || u.clock > i * 0.07) ? 1 : 0;
        if (this.calm.matches || !on) { q.t += (goal - q.t) * (1 - Math.exp(-dt * 16)); q.v = 0; }
        else for (let k = 0, n = Math.ceil(dt * 200); k < n; k++) { q.v += ((goal - q.t) * 170 - q.v * 14) * dt / n; q.t += q.v * dt / n; }
        if (Math.abs(goal - q.t) + Math.abs(q.v) * 0.05 > 0.004) busy = true; else { q.t = goal; q.v = 0; }
        left += Math.abs(q.t);
        const { p, card, from } = q, t = this.calm.matches ? 1 : q.t, lag = 1.1 + i * 0.35;
        const x = from.x + (p.x - from.x) * t + push.x * lag * 0.45;
        const y = from.y + (p.y - from.y) * t + Math.sin(u.clock * 1.7 + i * 2.1) * 0.012 * drift;
        const z = u.front + p.z * t + push.z * lag * 0.6;
        card.position.set(x, y, z);
        card.rotation.set(push.z * 0.5, p.turn * t + push.x * 0.6 + Math.sin(u.clock * 1.2 + i) * 0.025 * drift, -push.x * 0.35);
        const size = Math.max(0.02, t);
        card.scale.set(size, Math.max(0.02, Math.min(1.05, t * 1.4 - 0.4)), 1);
        card.material.opacity = Math.max(0, Math.min(1, this.calm.matches ? q.t : q.t * 1.6 - 0.2));
        const a = q.line.geometry.attributes.position;
        a.setXYZ(0, from.x, from.y, u.front + 0.01);
        a.setXYZ(1, x - (q.wide ? Math.sign(p.x) * p.w * 0.5 * size : 0), y, z);
        a.needsUpdate = true;
        q.line.material.opacity = card.material.opacity * 0.9;
      });
      if (!on && left < 0.03) { g.visible = false; for (const q of u.cards) q.t = q.v = 0; }
      if (on && drift > 0) busy = true;
    }
    return busy;
  }
}
