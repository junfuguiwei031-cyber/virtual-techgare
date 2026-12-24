import * as THREE from 'three';

// 飛ぶ直前の画面を、進む方向へ引き伸ばした残像にして、新しい画面に重ねてすばやく消す
export function streak(ghost, canvas, camera, { from, to }) {
  const w = ghost.width = Math.round(canvas.width / 2), h = ghost.height = Math.round(canvas.height / 2);
  const g = ghost.getContext('2d');
  // 進む先が画面のどこにあるか。後ろへ進むときは、逆に縮めて見せる
  const d = new THREE.Vector3(to.x - from.x, to.y - from.y, to.z - from.z).applyQuaternion(camera.quaternion.clone().invert());
  const ahead = d.z < 0, depth = Math.max(Math.abs(d.z), 0.35 * Math.hypot(d.x, d.y), 0.001) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const side = ahead ? 1 : -1;
  const cx = w * (0.5 + side * d.x / (depth * camera.aspect) / 2), cy = h * (0.5 - side * d.y / depth / 2);
  const layers = 12;
  for (let i = 0; i < layers; i++) {
    const s = 1 + side * i * 0.02;
    g.globalAlpha = 1 / (i + 1);
    g.drawImage(canvas, cx - cx * s, cy - cy * s, w * s, h * s);
  }
  ghost.style.transformOrigin = `${cx / w * 100}% ${cy / h * 100}%`;
  ghost.getAnimations().forEach(a => a.cancel());
  ghost.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: `scale(${1 + side * 0.16})` }], { duration: 190, easing: 'ease-out' });
}
