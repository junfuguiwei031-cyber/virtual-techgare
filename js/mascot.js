import * as THREE from 'three';

// 部屋の真ん中にいるマスコット（ものづくりの小さなロボット）。外の素材は使わず、形の組み合わせだけで作る。
// state：'idle'（待つ）、'thinking'（考え中）、'talking'（話す）、'resting'（お休み中）
const LEAVE = 3.5;                // 話しかけた人がこの距離（m）より離れたら、元の向きに戻る（もっと遠くから話しかけたときは、そこから1m）
const BOUNCE = 1.6;               // 待つときに弾む周期（秒）
const STAND = 0.4, STAND_R = 0.42; // 台の高さと半径（m）。手前の机ごしにも顔と体が見える高さ
const HEIGHT = 1.21;              // ロボットの高さ（m）
// 次に描くまでの間（ミリ秒）。画面の書き換え（60Hz）に合わせると、待つときは毎秒20回、話すときは30回くらいになる
const IDLE_WAIT = 36, TALK_WAIT = 26, REST_WAIT = 70;
// 顔の画面の色：ふだんは緑、考え中は黄色、お休み中は暗い青
const GLOW = { idle: 0x7dffd2, talking: 0x7dffd2, thinking: 0xffd166, resting: 0x5f7fb0 };

// 色を塗った部品。光で立体に見せる部品と、光に関係なくはっきり見せる部品（目や口）がある
// 部屋を照らす明かりは people.js の1組だけ。ここで明かりを足すと、ポストや作品、アバターまで白く飛ぶので、材質の側で明るくする
const BRIGHT = 1.95;
const soft = (color, rough = 0.6) => new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(BRIGHT), roughness: rough, metalness: 0, emissive: new THREE.Color(color).multiplyScalar(0.2) });
const flat = color => new THREE.MeshBasicMaterial({ color });
const part = (geometry, material, x = 0, y = 0, z = 0, parent) => {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  parent?.add(m);
  return m;
};
const pivot = (x, y, z, parent) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };

// 角の丸い箱（w・h・d は外のりの大きさ、r は角の丸み）
function roundBox(w, h, d, r) {
  const s = new THREE.Shape(), x = w / 2 - r, y = h / 2 - r, c = r * 0.6;
  s.moveTo(-x, -y + c);
  s.lineTo(-x, y - c); s.quadraticCurveTo(-x, y, -x + c, y);
  s.lineTo(x - c, y); s.quadraticCurveTo(x, y, x, y - c);
  s.lineTo(x, -y + c); s.quadraticCurveTo(x, -y, x - c, -y);
  s.lineTo(-x + c, -y); s.quadraticCurveTo(-x, -y, -x, -y + c);
  return new THREE.ExtrudeGeometry(s, { depth: d - r * 2, bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 5, curveSegments: 6 })
    .translate(0, 0, -(d - r * 2) / 2);
}

// 下半分の円（口の形）。y を縮めると笑った口、伸ばすと大きく開いた口になる
const halfDisc = r => new THREE.CircleGeometry(r, 28, Math.PI, Math.PI);

// 文字を描いた板（お休み中の「Z」）
function letter(text, color) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.font = '900 50px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 8; g.lineJoin = 'round'; g.strokeStyle = '#1c2531'; g.strokeText(text, 32, 34);   // 縁取りで、どの壁の前でも読める
  g.fillStyle = color; g.fillText(text, 32, 34);
  return new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
}

// 足もとのやわらかい影。床から浮いて見えないようにする
function shadow(size, y) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d'), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(40,32,24,.42)'); grad.addColorStop(0.6, 'rgba(40,32,24,.2)'); grad.addColorStop(1, 'rgba(40,32,24,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  m.position.y = y;
  m.renderOrder = 1;
  return m;
}

// 低い丸い台。上にロボットが乗る
function stand() {
  const g = new THREE.Group(), side = soft(0x4a4f5c, 0.55), top = soft(0xf4efe4, 0.7), band = soft(0xf2722b, 0.5);
  part(new THREE.CylinderGeometry(STAND_R, STAND_R + 0.03, STAND - 0.04, 40), side, 0, (STAND - 0.04) / 2, 0, g);
  part(new THREE.CylinderGeometry(STAND_R + 0.005, STAND_R + 0.01, 0.05, 40), band, 0, STAND * 0.62, 0, g);
  part(new THREE.CylinderGeometry(STAND_R - 0.01, STAND_R, 0.04, 40), top, 0, STAND - 0.02, 0, g);
  return g;
}

// ロボット本体。四角い頭の画面に顔が映り、右手にスパナを持つ
function robot() {
  const root = new THREE.Group(), orange = soft(0xf2722b, 0.5), cream = soft(0xfff1dc), gray = soft(0x8a8f9c, 0.4), dark = soft(0x3a3d48, 0.5);
  for (const s of [-1, 1]) {
    part(roundBox(0.17, 0.09, 0.24, 0.035), dark, s * 0.11, 0.045, 0.02, root);
    part(new THREE.CylinderGeometry(0.045, 0.05, 0.22, 16), gray, s * 0.11, 0.18, 0, root);
  }
  const upper = pivot(0, 0, 0, root);
  part(roundBox(0.4, 0.32, 0.3, 0.06), orange, 0, 0.4, 0, upper);
  part(roundBox(0.26, 0.17, 0.04, 0.02), cream, 0, 0.41, 0.15, upper);
  [0xf0443a, 0xffcc2e, 0x3b82f6].forEach((c, i) => part(new THREE.CylinderGeometry(0.022, 0.022, 0.03, 16).rotateX(Math.PI / 2), soft(c, 0.3), (i - 1) * 0.07, 0.41, 0.175, upper));
  const arms = [-1, 1].map(s => {
    const arm = pivot(s * 0.205, 0.5, 0, upper);
    arm.rotation.z = s * 0.25;
    part(new THREE.CapsuleGeometry(0.04, 0.14, 6, 12), gray, 0, -0.1, 0, arm);
    part(new THREE.SphereGeometry(0.06, 20, 14), dark, 0, -0.21, 0, arm);
    return arm;
  });
  // 右手のスパナ
  const wrench = pivot(0, -0.22, 0.04, arms[1]);
  part(new THREE.BoxGeometry(0.03, 0.17, 0.016), gray, 0, -0.08, 0, wrench);
  part(new THREE.TorusGeometry(0.035, 0.014, 8, 20, Math.PI * 1.6).rotateZ(-Math.PI * 0.3), gray, 0, -0.18, 0, wrench);
  part(new THREE.CylinderGeometry(0.05, 0.06, 0.08, 16), gray, 0, 0.58, 0, upper);
  const head = pivot(0, 0.6, 0, upper);
  part(roundBox(0.54, 0.4, 0.36, 0.08), orange, 0, 0.2, 0, head);
  part(roundBox(0.45, 0.29, 0.03, 0.05), flat(0x1c2531), 0, 0.2, 0.17, head);
  for (const s of [-1, 1]) {
    part(new THREE.CylinderGeometry(0.065, 0.065, 0.05, 20).rotateZ(Math.PI / 2), gray, s * 0.285, 0.2, 0, head);
    part(new THREE.CylinderGeometry(0.03, 0.03, 0.03, 12).rotateZ(Math.PI / 2), dark, s * 0.32, 0.2, 0, head);
  }
  part(new THREE.CylinderGeometry(0.012, 0.012, 0.16, 8), dark, 0, 0.47, 0, head);
  const bulb = part(new THREE.SphereGeometry(0.045, 20, 14), flat(0xffcc2e), 0, 0.56, 0, head);

  // 画面に映る顔。目、口、ほおは同じ光る色で、表情ごとに色と形を変える
  const glow = flat(GLOW.idle), ink = flat(0x1c2531), Z = 0.187;
  const pupils = [];
  const eyes = [-1, 1].map(s => {
    const e = part(new THREE.CircleGeometry(0.048, 24), glow, s * 0.1, 0.24, Z, head);
    e.scale.y = 1.3;
    pupils.push(part(new THREE.CircleGeometry(0.016, 12), ink, 0.014, 0.016, 0.001, e));
    return e;
  });
  // 閉じた目（お休み中）：下向きの弧
  const sleepy = [-1, 1].map(s => {
    const m = part(new THREE.TorusGeometry(0.04, 0.009, 6, 20, Math.PI), glow, s * 0.1, 0.235, Z, head);
    m.rotation.z = Math.PI;
    return m;
  });
  const mouth = part(halfDisc(0.06), glow, 0, 0.155, Z, head);
  // 考え中の3つの点
  const dots = [-1, 0, 1].map(i => part(new THREE.CircleGeometry(0.017, 14), glow, i * 0.05, 0.135, Z, head));
  const cheeks = [-1, 1].map(s => { const c = part(new THREE.CircleGeometry(0.03, 16), flat(0xff7d9c), s * 0.17, 0.15, Z - 0.001, head); c.scale.y = 0.6; return c; });
  // お休み中に浮かぶ「Z」
  const zs = [0.12, 0.09].map((size, i) => { const z = letter('Z', '#a9cbff'); z.scale.setScalar(size); z.position.set(0.24 + i * 0.1, 0.46, 0.2); head.add(z); return z; });

  return {
    root, eyes, upper, head, arms, bulb, glow, pupils, sleepy, mouth, dots, cheeks, zs,
    // w：表情ごとの重み（0〜1）
    pose({ hop, t, calm, w }) {
      const breathe = calm ? 0 : Math.sin(t * 1.4) * 0.5 + 0.5;
      upper.position.y = hop * 0.022 * (1 - w.rest) - w.rest * (0.012 + breathe * 0.008);
      head.rotation.z = w.talk * Math.sin(t * 5.5) * 0.08 + w.think * (0.16 + (calm ? 0 : Math.sin(t * 1.8) * 0.04));
      head.rotation.x = (calm ? 0 : -hop * 0.03) * (1 - w.rest) + w.rest * 0.22 - w.think * 0.08;
      // 左手：話すときは振り、考え中はあごに当てる、お休み中は下ろす
      arms[0].rotation.z = -0.25 - w.talk * (0.5 + Math.sin(t * 7) * 0.4) + w.think * 0.85 + w.rest * 0.2;
      arms[0].rotation.x = -w.think * 1.45;
      arms[1].rotation.z = 0.25 + w.talk * Math.sin(t * 4) * 0.15 - w.rest * 0.2;
    }
  };
}

export class Mascot {
  constructor({ world, x, z, yaw = 0, calm }) {
    Object.assign(this, { x, z, home: yaw, calm });
    this.state = 'idle';
    this.radius = STAND_R;
    this.top = new THREE.Vector3(x, STAND + HEIGHT + 0.08, z);   // 頭の上（吹き出しを付ける所）
    this.group = new THREE.Group();
    this.group.position.set(x, 0, z);
    this.turn = yaw;
    this.until = 0; this.reach = 0;   // この時刻まで、話しかけた人のほうを向く。離れてよい距離
    world.add(this.group);
    this.group.add(shadow(STAND_R * 2.7, 0.012), stand());
    const f = this.figure = robot();
    f.root.position.y = STAND;
    f.root.add(shadow(0.66, 0.004));
    f.root.rotation.y = this.turn;
    this.group.add(f.root);
    this.w = { talk: 0, think: 0, rest: 0 };
    this.clock = 0; this.last = 0; this.blinkAt = 2; this.frustum = new THREE.Frustum();
    this.box = new THREE.Sphere(new THREE.Vector3(x, (STAND + HEIGHT) / 2 + 0.1, z), (STAND + HEIGHT) * 0.62);
    this.face();
  }

  // 通れる場所の地図に、台の足もとを「物がある」として書き込む
  block(grid) {
    const r = this.radius + grid.cellSize, n = Math.ceil(r / grid.cellSize);   // マス目の丸めで近づきすぎないよう、1マス足す
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
      const dx = i * grid.cellSize, dz = j * grid.cellSize;
      if (Math.hypot(dx, dz) > r) continue;
      const k = grid.index(this.x + dx, this.z + dz);
      if (k >= 0) grid.solid[k] = 1;
    }
    grid.finish();
    return grid;
  }

  // 表情に合わせて、顔の部品の出し入れと色を変える
  face() {
    const f = this.figure, s = this.state;
    if (this.shown === s) return;
    this.shown = s;
    f.glow.color.setHex(GLOW[s] || GLOW.idle);
    for (const e of f.eyes) e.visible = s !== 'resting';
    for (const e of f.sleepy) e.visible = s === 'resting';
    for (const d of f.dots) d.visible = s === 'thinking';
    for (const z of f.zs) z.visible = s === 'resting';
    for (const c of f.cheeks) c.visible = s !== 'resting';
    f.mouth.visible = s !== 'thinking';
    // 考え中は上を見る
    for (const p of f.pupils) p.position.set(s === 'thinking' ? 0.012 : 0.014, s === 'thinking' ? 0.03 : 0.016, 0.001);
    f.bulb.material.color.setHex(s === 'resting' ? 0x6b6f7a : 0xffcc2e);
  }

  // 話しかけた人（この画面の人）のほうを、until の時刻（performance.now のミリ秒）まで向く。0 なら元の向きに戻る
  heed(until) { this.until = until; this.reach = 0; }

  // now：時刻（ミリ秒）、eye：見ている人の位置。次に描いてほしいまでのミリ秒を返す（0 ならもう描かなくてよい）
  step(now, eye, camera) {
    const dt = Math.min(0.1, (now - (this.last || now)) / 1000);
    this.last = now;
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    if (document.hidden || !this.frustum.intersectsSphere(this.box)) { this.last = 0; return 0; }
    const calm = this.calm.matches, s = this.state, f = this.figure, w = this.w;
    this.face();
    this.clock += dt;
    const t = this.clock;

    // 話しかけた人のほうへ、ゆっくり向きを変える。終わるか離れたら、元の向きに戻る
    const dx = eye.x - this.x, dz = eye.z - this.z, far = Math.hypot(dx, dz);
    if (this.until && !this.reach) this.reach = Math.max(LEAVE, far + 1);
    if (this.until && (now >= this.until || far > this.reach)) this.until = 0;
    const goal = this.until ? Math.atan2(dx, dz) : this.home;
    const diff = Math.atan2(Math.sin(goal - this.turn), Math.cos(goal - this.turn));
    this.turn += diff * (1 - Math.exp(-dt * (calm ? 12 : 4)));
    f.root.rotation.y = this.turn;
    const turning = Math.abs(diff) > 0.01;

    // 表情の重みを、なめらかに切り替える（動きを減らす設定では、すぐに切り替える）
    let settling = false;
    for (const [k, on] of [['talk', s === 'talking'], ['think', s === 'thinking'], ['rest', s === 'resting']]) {
      w[k] = calm ? +on : THREE.MathUtils.damp(w[k], on ? 1 : 0, k === 'rest' ? 4 : 8, dt);
      if (Math.abs(w[k] - on) > 0.01) settling = true;
    }
    // ゆっくり弾む（動きを減らす設定とお休み中は止める）。話すときは少し速く
    const hop = calm || s === 'resting' ? 0 : (1 - Math.cos(t * Math.PI * 2 / (BOUNCE / (1 + w.talk * 0.8)))) / 2;
    f.pose({ hop, t, calm, w });

    // まばたき（お休み中は目を閉じている）
    if (t > this.blinkAt + 0.16) this.blinkAt = t + 2 + Math.random() * 3;
    const blink = s !== 'resting' && t > this.blinkAt ? Math.sin((t - this.blinkAt) / 0.16 * Math.PI) : 0;
    for (const e of f.eyes) e.scale.y = 1.3 * (1 - blink * 0.9);

    // 口：待つときは小さく笑い、話すときはぱくぱく動く。お休み中は小さく閉じる
    const chat = calm ? 0.8 : Math.abs(Math.sin(t * 11) * (0.6 + 0.4 * Math.sin(t * 3.7)));
    f.mouth.scale.set(1 - w.rest * 0.5, 0.7 + w.talk * (chat * 1.1 - 0.3) - w.rest * 0.45, 1);
    // 考え中の点は、順に大きくなる
    f.dots.forEach((d, i) => d.scale.setScalar(calm ? 1 : 0.7 + 0.6 * Math.max(0, Math.sin(t * 6 - i * 0.9))));
    // お休み中の「Z」は、ゆっくり上へ漂う
    f.zs.forEach((z, i) => { const u = calm ? 0.5 : (t * 0.35 + i * 0.5) % 1; z.position.y = 0.44 + i * 0.1 + u * 0.08; z.material.opacity = calm ? 1 : Math.sin(u * Math.PI); });
    // 考え中はアンテナの玉が点滅する
    if (s === 'thinking') f.bulb.material.color.setHex(calm || Math.sin(t * 8) > 0 ? 0xffcc2e : 0xfff4c2);

    if (calm) return turning || blink > 0 || settling ? IDLE_WAIT : Math.max(IDLE_WAIT, Math.min((this.blinkAt - t) * 1000, this.until ? this.until - now : Infinity));   // 次のまばたきまで休む
    if (s === 'talking' || s === 'thinking' || settling) return TALK_WAIT;
    if (s === 'resting') return REST_WAIT;
    return IDLE_WAIT;
  }
}
