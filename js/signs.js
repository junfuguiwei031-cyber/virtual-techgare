import * as THREE from 'three';

function textPlane(width, height, paint, pixels) {
  const c = document.createElement('canvas');
  c.width = Math.round(width * pixels);
  c.height = Math.round(height * pixels);
  paint(c.getContext('2d'), c.width, c.height);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshBasicMaterial({ map });
}
const FONT = '"Zen Kaku Gothic New","Hiragino Sans","Yu Gothic UI",Meiryo,sans-serif';
const fit = (g, text, size, max, weight = 900) => {
  do { g.font = `${weight} ${size}px ${FONT}`; size *= 0.94; } while (g.measureText(text).width > max);
};

// 情報を置く場所の「仮の目印」。中身の機能ができたら、ここを差し替える
export function makeSign({ name, size: [w, h], color, note }) {
  const face = textPlane(w, h, (g, W, H) => {
    g.fillStyle = '#fffdf8'; g.fillRect(0, 0, W, H);
    g.fillStyle = color; g.fillRect(0, 0, W, H * 0.42);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#fff'; fit(g, name, H * 0.24, W * 0.86); g.fillText(name, W / 2, H * 0.215);
    // note があれば、手前の物に隠れない高さに案内を書く。なければ「準備中」
    g.fillStyle = '#5d564b'; fit(g, note || '準備中', H * (note ? 0.065 : 0.13), W * 0.8, 700); g.fillText(note || '準備中', W / 2, H * (note ? 0.475 : 0.7));
  }, 360);
  const side = new THREE.MeshBasicMaterial({ color: 0x4a443b });
  const geometry = new THREE.BoxGeometry(w, h, 0.05).translate(0, 1.5, 0);
  const n = geometry.attributes.position.count, pivot = new Float32Array(n * 3), sway = new Float32Array(n * 4), group = name.length % 4;
  for (let i = 0; i < n; i++) { pivot.set([0, 1.5 + h / 2, 0], i * 3); sway.set([-0.62, 0, group * 32 / 127, 1], i * 4); }
  geometry.setAttribute('_pivot', new THREE.BufferAttribute(pivot, 3));
  geometry.setAttribute('_sway', new THREE.BufferAttribute(sway, 4));
  const sign = new THREE.Mesh(geometry, [side, side, side, side, face, side]);
  const tag = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.36).rotateX(-Math.PI / 2), textPlane(1.3, 0.36, (g, W, H) => {
    g.fillStyle = color; g.fillRect(0, 0, W, H);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    fit(g, name, H * 0.66, W * 0.9); g.fillText(name, W / 2, H * 0.54);
  }, 260));
  tag.position.set(0, 2.6, 0.75);   // 壁の外へはみ出さないよう、部屋の内側に寄せる
  tag.visible = false;
  tag.name = 'edit-tag';
  sign.add(tag);
  return sign;
}

// 天井コードは上から見えにくいので、模様替え中だけ丸い印を出す
export function makeMarker() {
  const ring = new THREE.Mesh(new THREE.CircleGeometry(0.13, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xf2b632 }));
  ring.position.y = -0.1;
  ring.visible = false;
  ring.name = 'edit-tag';
  return ring;
}
