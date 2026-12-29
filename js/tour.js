import * as THREE from 'three';
import { stack } from './details.js';

const near = (angle, base) => base + Math.atan2(Math.sin(angle - base), Math.cos(angle - base));
const mix = (a, b, t) => a + (b - a) * t;

// 移動の見せ方。出だしに急加速し、途中は飛ばし、着く直前だけ減速する
const DASH = 0.2, DASH_LENGTH = 0.9;       // 出だしの秒数と、進む長さ（m）
const ARRIVE = 0.36, ARRIVE_LENGTH = 1.1;  // 到着の秒数と、進む長さ（m）
const HEAD_TURN = 0.6;                     // 出だしと到着で、それぞれ振り向く角度の上限（ラジアン）

// シンプル視点切り替えモード。見たい場所の前まで、すばやく移動する
export class Tour {
  constructor({ room, world, furniture, camera, info, getGrid, onCut }) {
    Object.assign(this, { room, world, furniture, camera, info, getGrid, onCut });
    this.fov = camera.fov;    // 普段の視野。移動中だけ rush に応じて広がる
    this.rush = 0;
    this.velocity = new THREE.Vector3();   // 小物の慣性に使う、いまの速さ
    this.active = false;
    this.move = null;
    this.current = null;
    this.eye = null;          // いまの視点 { x, y, z, yaw, pitch }
    this.calm = matchMedia('(prefers-reduced-motion: reduce)');
  }

  // 固定の場所（room.json）と、表示中の目印や大スクリーンから一覧を作る
  list() {
    const items = [...this.furniture.values()].filter(f => f.visible && (f.userData.type === 'sign' || this.room.viewObjects.includes(f.userData.object)));
    const rank = f => (f.userData.type === 'sign' ? 0 : 1);
    items.sort((a, b) => rank(a) - rank(b));
    return [...this.room.views, ...items.map(f => ({ id: f.name, name: f.userData.label, item: f }))];
  }

  // 目印が画面にちょうど収まり、手前の家具に隠れにくい立ち位置を選ぶ
  pose(view) {
    if (!view.item) return { x: view.x, y: view.y, z: view.z, yaw: view.yaw, pitch: view.pitch };
    const f = view.item, grid = this.getGrid(), y = this.room.eyeHeight;
    f.updateWorldMatrix(true, false);
    const box = f.geometry.boundingBox, target = new THREE.Vector3((box.min.x + box.max.x) / 2, 1.5, box.max.z).applyMatrix4(f.matrixWorld);
    const w = box.max.x - box.min.x, h = f.userData.type === 'sign' ? box.max.y - box.min.y : 1.2;
    const tan = Math.tan(THREE.MathUtils.degToRad(this.fov / 2));
    const info = this.info[f.userData.object], pile = info && this.camera.aspect <= 1 && f.userData.type === 'sign' ? stack(info.cards.length, h, f.position.y, this.room.ceilingHeight) : { middle: 0, half: 0 };
    // 浮かぶ説明のカード（横長の画面では左右、縦長では上下）まで入る距離をとる
    const cards = !this.info[f.userData.object] ? 0
      : this.camera.aspect > 1 ? (w / 2 + 0.7) / (tan * this.camera.aspect) + 0.38
        : Math.max(0.79 / (tan * this.camera.aspect) + 0.28, Math.max(h / 2 + 0.95, pile.half + 0.06) / (tan * 0.78) + 0.25);
    const fit = Math.max(1.15, cards, h / 2 / tan * 1.95, w / 2 / (tan * this.camera.aspect) * 1.18);
    const others = [...this.furniture.values()].filter(o => o.visible && o !== f);
    const ray = new THREE.Raycaster(), from = new THREE.Vector3(), aim = new THREE.Vector3();
    let best = null, bestScore = Infinity;
    for (const turn of [0, 0.2, -0.2, 0.4, -0.4, 0.62, -0.62]) for (const k of [1, 0.88, 1.15, 1.35, 0.75, 1.6]) {
      const a = f.rotation.y + turn, x = target.x + Math.sin(a) * fit * k, z = target.z + Math.cos(a) * fit * k;
      if (!grid.isFree(x, z)) continue;
      let hidden = 0;
      for (const u of [-0.42, 0, 0.42]) for (const v of [-0.38, 0, 0.38]) {
        from.set(x, y, z);
        aim.set(target.x + Math.cos(f.rotation.y) * u * w, target.y + v * h, target.z - Math.sin(f.rotation.y) * u * w).sub(from);
        const far = aim.length();
        ray.set(from, aim.normalize());
        ray.far = far - 0.06;
        if (ray.intersectObjects(others, false).length) hidden++;
      }
      const score = Math.abs(turn) * 1.6 + Math.abs(Math.log(k)) * (k < 1 && cards ? 6 : 1.5) + hidden * 0.35;
      if (score < bestScore) { bestScore = score; best = { x, z }; }
    }
    best ||= grid.nearestFree(target.x + Math.sin(f.rotation.y) * fit, target.z + Math.cos(f.rotation.y) * fit);
    const dx = target.x - best.x, dz = target.z - best.z;
    return { x: best.x, y, z: best.z, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(target.y + pile.middle - y, Math.hypot(dx, dz)) };
  }

  begin(eye) { this.active = true; this.eye = { roll: 0, ...eye }; }
  end() { this.active = false; this.move = null; this.current = null; this.rush = 0; this.velocity.set(0, 0, 0); }

  go(view) {
    this.current = view.id;
    this.travel(this.pose(view));
  }

  travel(to, then) {
    const from = { ...this.eye };
    if (this.calm.matches) { Object.assign(this.eye, to); this.move = null; this.rush = 0; then?.(); return; }
    const straight = Math.hypot(to.x - from.x, to.z - from.z), turn = near(to.yaw, from.yaw) - from.yaw;
    // ほとんど動かないときは、そのまま短く動く
    if (straight < 0.6 && Math.abs(turn) < 0.5) { this.move = { short: true, from, to: { ...to, yaw: from.yaw + turn }, t: 0, then }; return; }

    // 出発点と行き先を結ぶ一直線の上だけを動く。出だしと到着のあいだは飛ばす
    const share = Math.max(-HEAD_TURN, Math.min(HEAD_TURN, turn / 2));
    // 横へ動くときは、進む側へ画面を少し傾ける
    const lean = yaw => -((to.x - from.x) * Math.cos(yaw) - (to.z - from.z) * Math.sin(yaw)) / Math.max(straight, 0.01) * 0.09;
    const on = (s, yaw, pitch) => ({ x: mix(from.x, to.x, s), y: mix(from.y, to.y, s), z: mix(from.z, to.z, s), yaw, pitch });
    const length = Math.max(straight, 0.01);
    const out = this.reach(from, to, Math.min(DASH_LENGTH, length * 0.45)) / length;
    const back = this.reach(to, from, Math.min(ARRIVE_LENGTH, length * 0.45)) / length;
    const goal = { ...to, yaw: from.yaw + turn };
    this.move = {
      from, to: goal, t: 0, then,
      dash: { ...on(out, from.yaw + share, mix(from.pitch, to.pitch, 0.4)), roll: lean(from.yaw) },
      appear: { ...on(1 - back, goal.yaw - share, mix(from.pitch, to.pitch, 0.6)), roll: lean(goal.yaw) }
    };
  }

  // 目の高さに棚などがあるときは、その手前までの長さにする（画面が家具の中に入らないように）
  reach(a, b, length) {
    const p = new THREE.Vector3(a.x, a.y, a.z), d = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z).normalize();
    const ray = new THREE.Raycaster(p, d, 0, length + 0.25);
    const hit = ray.intersectObjects([...this.furniture.values()].filter(f => f.visible), false)[0];
    return hit ? Math.max(0.1, hit.distance - 0.25) : length;
  }

  set(a, b, t) { for (const k of ['x', 'y', 'z', 'yaw', 'pitch', 'roll']) this.eye[k] = mix(a[k] || 0, b[k] || 0, t); }
  pace(a, b, rate) { this.velocity.set(b.x - a.x, b.y - a.y, b.z - a.z).multiplyScalar(rate); }

  // 進んだら true
  step(dt) {
    const m = this.move;
    if (!m) return false;
    m.t += dt;
    let end = false;
    if (m.short) {
      const u = Math.min(1, m.t / 0.35);
      this.set(m.from, m.to, u * u * (3 - 2 * u));
      end = u === 1;
    } else if (m.t < DASH) {
      const u = m.t / DASH;
      this.set(m.from, m.dash, u * u * u);
      this.pace(m.from, m.dash, 3 * u * u / DASH);
      this.rush = u * u;
    } else {
      if (!m.cut) {   // ここで行き先の手前へ飛ぶ
        m.cut = true;
        m.t = DASH;
        this.pace(m.appear, m.to, 3 / ARRIVE);
        this.onCut(m);
      }
      const u = Math.min(1, (m.t - DASH) / ARRIVE), left = (1 - u) ** 3;
      this.set(m.to, m.appear, left);
      this.pace(m.appear, m.to, 3 * (1 - u) ** 2 / ARRIVE);
      this.rush = left;
      end = u === 1;
    }
    if (end) { this.move = null; this.rush = 0; this.velocity.set(0, 0, 0); m.then?.(); }
    return true;
  }
}
