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
uniform vec3 uSway[4];
`;
const BODY = `
#include <begin_vertex>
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
  }
}
`;

export class Sway {
  constructor() {
    this.uniform = { value: PACE.map(() => new THREE.Vector3()) };
    this.parts = PACE.map(() => ({ at: new THREE.Vector3(), speed: new THREE.Vector3(), push: new THREE.Vector3(), clock: Infinity }));
    this.last = new THREE.Vector3();
    this.done = new Set();
  }

  attach(object) {
    object.traverse(o => {
      if (!o.isMesh || !o.geometry.attributes._sway) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (this.done.has(m)) continue;
        this.done.add(m);
        m.onBeforeCompile = shader => {
          shader.uniforms.uSway = this.uniform;
          shader.vertexShader = HEAD + shader.vertexShader.replace('#include <begin_vertex>', BODY);
        };
        m.customProgramCacheKey = () => 'sway';
        m.needsUpdate = true;
      }
    });
  }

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
