// 通れる場所の地図。画面の表示とは無関係なので、アプリ版でも同じ考え方を使える。
export class WalkGrid {
  constructor({ bounds, cellSize, bodyRadius, obstacleHeight }) {
    Object.assign(this, { bounds, cellSize, bodyRadius, obstacleHeight });
    this.cols = Math.round((bounds.maxX - bounds.minX) / cellSize);
    this.rows = Math.round((bounds.maxZ - bounds.minZ) / cellSize);
    this.solid = new Uint8Array(this.cols * this.rows);   // 家具や壁があるマス
    this.blocked = new Uint8Array(this.cols * this.rows); // 体の幅を足した、中心が入れないマス
  }

  // 三角形を細かい点に分け、体の高さにある点のマスを「物がある」とする
  addTriangle(a, b, c) {
    const [low, high] = this.obstacleHeight;
    if (Math.max(a[1], b[1], c[1]) < low || Math.min(a[1], b[1], c[1]) > high) return;
    const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    const steps = Math.max(1, Math.ceil(Math.max(dist(a, b), dist(b, c), dist(c, a)) / (this.cellSize * 0.7)));
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps - i; j++) {
        const u = i / steps, v = j / steps, w = 1 - u - v;
        const y = a[1] * w + b[1] * u + c[1] * v;
        if (y < low || y > high) continue;
        const k = this.index(a[0] * w + b[0] * u + c[0] * v, a[2] * w + b[2] * u + c[2] * v);
        if (k >= 0) this.solid[k] = 1;
      }
    }
  }

  // 物があるマスのまわりを、体の半径だけ広げる
  finish() {
    const r = this.bodyRadius / this.cellSize, n = Math.ceil(r);
    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const edge = Math.min(col, row, this.cols - 1 - col, this.rows - 1 - row) < r;
        if (edge) this.blocked[row * this.cols + col] = 1;
        if (!this.solid[row * this.cols + col]) continue;
        for (let dy = -n; dy <= n; dy++) {
          for (let dx = -n; dx <= n; dx++) {
            const x = col + dx, y = row + dy;
            if (dx * dx + dy * dy <= r * r && x >= 0 && y >= 0 && x < this.cols && y < this.rows) {
              this.blocked[y * this.cols + x] = 1;
            }
          }
        }
      }
    }
  }

  index(x, z) {
    const col = Math.floor((x - this.bounds.minX) / this.cellSize);
    const row = Math.floor((z - this.bounds.minZ) / this.cellSize);
    return col < 0 || row < 0 || col >= this.cols || row >= this.rows ? -1 : row * this.cols + col;
  }

  isFree(x, z) {
    const k = this.index(x, z);
    return k >= 0 && !this.blocked[k];
  }

  center(k) {
    return {
      x: this.bounds.minX + ((k % this.cols) + 0.5) * this.cellSize,
      z: this.bounds.minZ + (Math.floor(k / this.cols) + 0.5) * this.cellSize
    };
  }

  nearestFree(x, z) {
    if (this.isFree(x, z)) return { x, z };
    let best = null, bestDistance = Infinity;
    this.blocked.forEach((b, k) => {
      if (b) return;
      const p = this.center(k), d = Math.hypot(p.x - x, p.z - z);
      if (d < bestDistance) { bestDistance = d; best = p; }
    });
    return best || { x, z };
  }
}
