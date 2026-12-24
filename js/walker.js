// 歩く人の位置と向き。画面や操作の種類を知らないので、VRやアプリからも同じように使える。
export class Walker {
  constructor(grid, room) {
    this.grid = grid;
    this.room = room;
    this.vx = 0;
    this.vz = 0;
    this.reset();
  }

  reset() { this.place(this.room.start); }

  place({ x, z, yaw = 0, pitch = 0 }) {
    const p = this.grid.nearestFree(x, z);
    Object.assign(this, { x: p.x, z: p.z, yaw, pitch, vx: 0, vz: 0 });
  }

  look(dYaw, dPitch) {
    this.yaw += dYaw;
    this.pitch = Math.max(-1.2, Math.min(1.2, this.pitch + dPitch));
  }

  // forward・right は -1〜1。動いたときに true を返す
  step(dt, { forward, right, run }) {
    const size = Math.max(1, Math.hypot(forward, right));
    const speed = (run ? this.room.runSpeed : this.room.walkSpeed) / size;
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    const ease = 1 - Math.exp(-dt * 12);
    this.vx += ((-sin * forward + cos * right) * speed - this.vx) * ease;
    this.vz += ((-cos * forward - sin * right) * speed - this.vz) * ease;
    if (Math.hypot(this.vx, this.vz) < 0.01) { this.vx = this.vz = 0; return false; }

    // マスを飛び越えないよう短く刻み、ぶつかった向きだけ止めて壁沿いに滑らせる
    const count = Math.max(1, Math.ceil(Math.hypot(this.vx, this.vz) * dt / (this.grid.cellSize * 0.5)));
    const h = dt / count;
    for (let i = 0; i < count; i++) {
      const nx = this.x + this.vx * h, nz = this.z + this.vz * h;
      if (this.grid.isFree(nx, nz)) { this.x = nx; this.z = nz; continue; }
      if (this.grid.isFree(nx, this.z)) this.x = nx; else this.vx = 0;
      if (this.grid.isFree(this.x, nz)) this.z = nz; else this.vz = 0;
    }
    return true;
  }
}
