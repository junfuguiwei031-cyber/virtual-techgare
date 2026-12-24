import * as THREE from 'three';

// 視点が急に動いたとき、小物が慣性で揺れて見える仕組み。
// どの部品がどこを支点に揺れるかは、モデルの頂点（_pivot・_sway）に書いてある
const SPRINGS = [15, 19, 23.5, 29];   // 組ごとの揺れの速さ。ずらして、ばらばらに揺れて見せる
const DAMP = 0.15;                    // 揺れの収まりやすさ
const GAIN = 1.15, LIMIT = 0.42;      // 揺れの強さと、上限（ラジアン）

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
    this.uniform = { value: SPRINGS.map(() => new THREE.Vector3()) };
    this.at = SPRINGS.map(() => new THREE.Vector3());
    this.speed = SPRINGS.map(() => new THREE.Vector3());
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

  // 飛んだ直後は、その速さのまま動いているものとして扱う
  jump(velocity) { this.last.copy(velocity); }

  // velocity：視点の速さ（m/秒）。揺れているあいだ true
  step(dt, velocity) {
    const pull = velocity.clone().sub(this.last).divideScalar(Math.max(dt, 0.001));
    this.last.copy(velocity);
    const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n;
    let energy = pull.lengthSq();
    SPRINGS.forEach((w, i) => {
      const x = this.at[i], v = this.speed[i];
      for (let k = 0; k < n; k++) {
        v.addScaledVector(x, -w * w * h).addScaledVector(v, -2 * DAMP * w * h).addScaledVector(pull, GAIN * h);
        x.addScaledVector(v, h);
      }
      const size = x.length();
      this.uniform.value[i].copy(x).multiplyScalar(LIMIT / (LIMIT + size) );
      energy += size + v.length() / w;
    });
    if (energy < 0.0015) { this.rest(); return false; }
    return true;
  }

  rest() {
    for (const list of [this.at, this.speed, this.uniform.value]) for (const v of list) v.set(0, 0, 0);
    this.last.set(0, 0, 0);
  }

  // 浮かぶカードなど、部品以外を同じ揺れに乗せるときに使う
  value(i = 0) { return this.uniform.value[i]; }
}
