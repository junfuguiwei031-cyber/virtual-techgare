import * as THREE from 'three';

// 視点が急に動いたとき、小物が慣性でぐらっと倒れかけ、少しためて、ゆっくり起き上がって見える仕組み。
// どの部品がどこを支点に揺れるかは、モデルの頂点（_pivot・_sway）に書いてある
const PACE = [1, 1.1, 1.2, 1.32];     // 組ごとの、起き上がるまでの長さの倍率。ずらして、ばらばらに見せる
const DELAY = [0, 0.03, 0.05, 0.08];  // 組ごとの、倒れ始める遅れ（秒）
const GAIN = 0.066, LIMIT = 0.42;     // 倒れかける強さと、上限（ラジアン）
const FOLLOW = 26;                    // 下の形をなめらかに追う速さ
// 倒れかけの形 [秒, 傾き]。1 がいちばん傾いた所。反対側へは、起き上がりの最後にごくわずか行き過ぎるだけ
const LEAN = [[0, 0], [0.32, 0.93], [0.56, 1], [1.03, -0.035], [1.205, 0]];
const HELD = LEAN[2][0], END = LEAN[4][0];
function lean(t) {
  if (t <= 0 || t >= END) return 0;
  const i = LEAN.findIndex(p => p[0] > t), [t0, a] = LEAN[i - 1], [t1, b] = LEAN[i], u = (t - t0) / (t1 - t0);
  return a + (b - a) * (i === 1 ? 1 - (1 - u) ** 2 : u * u * (3 - 2 * u));   // 出だしは速く、あとはゆるやかに
}

const HEAD = `
attribute vec3 _pivot;
attribute vec4 _sway;
attribute vec4 _reachA;
attribute vec4 _reachB;
attribute vec4 _reachC;
attribute vec4 _reachD;
uniform vec3 uSway[4];
uniform vec4 uPull;
// 向き d の底の端までの長さ。22.5度ごとの値のうち、d をはさむ2つだけに重みが付く（far は反対側の4方向）
float reach(vec2 d, vec4 x, vec4 z, vec4 near, vec4 far) {
  vec4 along = d.x * x + d.y * z, across = abs(d.y * x - d.x * z) * 2.41421356;
  return dot(max(along - across, 0.0), near) + dot(max(-along - across, 0.0), far);
}
`;
const BODY = `
#include <begin_vertex>
// 1冊だけ、底の手前の角を支えに、手前（+x）へ傾ける（motion.js）
if (uPull.w > 0.0 && distance(_pivot, uPull.xyz) < 0.004) {
  vec2 foot = vec2(0.133, _pivot.y), arm = transformed.xy - foot;
  float s = sin(uPull.w), c = cos(uPull.w);
  transformed.xy = foot + vec2(arm.x * c + arm.y * s, arm.y * c - arm.x * s);
}
{
  vec3 push = transpose(mat3(modelMatrix)) * uSway[int(_sway.z * 127.0 / 32.0 + 0.5)];
  if (_sway.w > 0.5) push.z = abs(push.z);
  float force = length(push.xz);
  if (force > 0.0001) {
    vec3 axis = vec3(push.z, 0.0, -push.x) / force;
    float angle = force * _sway.x, s = sin(angle), c = cos(angle);
    vec3 arm = transformed - _pivot;
    transformed = _pivot + arm * c + cross(axis, arm) * s + axis * dot(axis, arm) * (1.0 - c);
    transformed.xz += push.xz * _sway.y * 0.13;
    // 倒れる側の底の端が、置いた面から下に入らないように持ち上げる
    vec2 d = push.xz / force;
    float edge = reach(d, vec4(1.0, 0.92387953, 0.70710678, 0.38268343), vec4(0.0, 0.38268343, 0.70710678, 0.92387953), _reachA, _reachC)
      + reach(d, vec4(0.0, -0.38268343, -0.70710678, -0.92387953), vec4(1.0, 0.92387953, 0.70710678, 0.38268343), _reachB, _reachD);
    transformed.y += max(edge, 0.0) * s;
  }
}
`;

// 支点から底の端までの長さ（m）を、22.5度ごとの16方向で調べ、4方向ずつ _reachA〜_reachD として頂点に書き足す。
// 置いてある物だけ。壁の物・ぶら下がった物・傾かない物は 0 のままで、動きは変わらない
function addReach(geometry) {
  const SIDES = 16, { position, _pivot: pivot, _sway: sway } = geometry.attributes, groups = new Map(), n = position.count;
  const keys = Array.from({ length: n }, (_, i) => {
    const key = [pivot.getX(i), pivot.getY(i), pivot.getZ(i), sway.getX(i), sway.getY(i), sway.getZ(i), sway.getW(i)].map(v => v.toFixed(4)).join();
    if (!groups.has(key)) groups.set(key, { list: [], low: Infinity });
    const g = groups.get(key);
    g.list.push(i);
    g.low = Math.min(g.low, position.getY(i) - pivot.getY(i));
    return key;
  });
  for (const g of groups.values()) {
    const i = g.list[0], tilt = sway.getX(i);
    g.reach = new Array(SIDES).fill(0);
    if (tilt <= 0 || sway.getW(i) > 0.5 || g.low < -0.004) continue;
    const rise = 1 / Math.tan(LIMIT * tilt);   // 底より高い所は、いちばん傾いたときに下がる分だけを数える
    for (let k = 0; k < SIDES; k++) {
      const x = Math.cos(k * 2 * Math.PI / SIDES), z = Math.sin(k * 2 * Math.PI / SIDES);
      g.reach[k] = Math.max(...g.list.map(v => (position.getX(v) - pivot.getX(v)) * x + (position.getZ(v) - pivot.getZ(v)) * z - (position.getY(v) - pivot.getY(v) - Math.max(g.low, 0)) * rise));
    }
  }
  ['_reachA', '_reachB', '_reachC', '_reachD'].forEach((name, i) => {
    geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(keys.flatMap(key => groups.get(key).reach.slice(i * 4, i * 4 + 4))), 4));
  });
}

export class Sway {
  constructor() {
    this.uniform = { value: PACE.map(() => new THREE.Vector3()) };
    this.parts = PACE.map(() => ({ at: new THREE.Vector3(), speed: new THREE.Vector3(), push: new THREE.Vector3(), clock: Infinity }));
    this.pulled = { value: new THREE.Vector4(0, 0, 0, 0) };
    this.last = new THREE.Vector3();
    this.done = new Set();
  }

  attach(object) {
    object.traverse(o => {
      if (!o.isMesh || !o.geometry.attributes._sway) return;
      if (!o.geometry.attributes._reachA) addReach(o.geometry);   // 同じ形を使い回す物は1回だけ
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (this.done.has(m)) continue;
        this.done.add(m);
        m.onBeforeCompile = shader => {
          shader.uniforms.uSway = this.uniform;
          shader.uniforms.uPull = this.pulled;
          shader.vertexShader = HEAD + shader.vertexShader.replace('#include <begin_vertex>', BODY);
        };
        m.customProgramCacheKey = () => 'sway';
        m.needsUpdate = true;
      }
    });
  }

  // 支点が pivot の物を angle（ラジアン）だけ手前へ傾ける
  pull(pivot, angle) { this.pulled.value.set(pivot.x, pivot.y, pivot.z, angle); }

  // 飛んだ直後は、その速さのまま動いているものとして扱う。飛ぶ前の傾きは、新しい景色に持ちこまない
  jump(velocity) { this.rest(); this.last.copy(velocity); }

  // velocity：視点の速さ（m/秒）。揺れているあいだ true
  step(dt, velocity) {
    const kick = velocity.clone().sub(this.last);
    this.last.copy(velocity);
    const pushed = kick.lengthSq() > 1e-6, n = Math.max(1, Math.ceil(dt * 120)), h = dt / n, fade = Math.exp(-FOLLOW * h);
    let busy = false;
    this.parts.forEach((p, i) => {
      // 倒れかけている途中の力は足し合わせる。起き上がり始めたあとの力では、今の傾きから、もう一度倒れかける
      if (pushed) {
        if (p.clock / PACE[i] >= HELD) { p.push.set(0, 0, 0); p.clock = -DELAY[i]; }
        p.push.addScaledVector(kick, GAIN);
      }
      if (p.clock === Infinity) return;
      for (let k = 0; k < n; k++) {
        p.clock += h;
        const goal = p.push.clone().multiplyScalar(lean(p.clock / PACE[i]));
        const gap = p.at.clone().sub(goal), run = p.speed.clone().addScaledVector(gap, FOLLOW).multiplyScalar(h);
        p.speed.addScaledVector(run, -FOLLOW).multiplyScalar(fade);
        p.at.copy(goal).add(gap.add(run).multiplyScalar(fade));
      }
      if (p.clock / PACE[i] > END && p.at.length() + p.speed.length() / FOLLOW < 0.0015) { p.at.set(0, 0, 0); p.speed.set(0, 0, 0); p.clock = Infinity; }
      else busy = true;
      this.uniform.value[i].copy(p.at).multiplyScalar(LIMIT / (LIMIT + p.at.length()));
    });
    return busy;
  }

  rest() {
    for (const p of this.parts) { for (const v of [p.at, p.speed, p.push]) v.set(0, 0, 0); p.clock = Infinity; }
    for (const v of this.uniform.value) v.set(0, 0, 0);
    this.last.set(0, 0, 0);
  }

  // 浮かぶカードなど、部品以外を同じ揺れに乗せるときに使う
  value(i = 0) { return this.uniform.value[i]; }
}
