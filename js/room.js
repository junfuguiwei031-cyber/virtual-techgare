import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { WalkGrid } from './grid.js';
import { makeSign, makeMarker } from './signs.js';

async function download(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  if (!res.body) return res.arrayBuffer();
  const reader = res.body.getReader(), parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.length;
    onProgress(size);
  }
  return new Blob(parts).arrayBuffer();
}

export async function loadModel(url, onProgress) {
  let data = await download(url, onProgress);
  // .glb を配れない公開先では、同じ中身を文字に変えた .txt を使う
  if (url.endsWith('.txt')) {
    data = Uint8Array.from(atob(new TextDecoder().decode(data).trim()), c => c.charCodeAt(0)).buffer;
  }
  // 画像を img として読ませる。公開先の安全設定で、別の読み方が止められることがあるため
  const saved = window.createImageBitmap;
  window.createImageBitmap = undefined;
  try { return (await new GLTFLoader().parseAsync(data, '')).scene; } finally { window.createImageBitmap = saved; }
}

// 部屋と家具を別々に読み、一覧で shown が true の家具だけを置く
export async function loadRoom(room, onProgress) {
  const list = await (await fetch(room.furniture)).json();
  const sizes = [0, 0];
  const track = i => size => { sizes[i] = size; onProgress(sizes[0] + sizes[1]); };
  const [walls, library] = await Promise.all([loadModel(room.model, track(0)), loadModel(list.model, track(1))]);
  const scene = new THREE.Group(), furniture = new Map();
  scene.add(walls);
  for (const place of list.placements) {
    const info = list.objects[place.object];
    const item = info.type === 'sign' ? makeSign(info) : library.getObjectByName(place.object).clone();
    if (info.type === 'cord') item.add(makeMarker());
    item.name = place.id;
    item.position.set(place.x, info.type === 'cord' ? room.ceilingHeight : 0, place.z);
    item.rotation.y = place.yaw;
    item.visible = place.shown;
    item.userData = { ...place, type: info.type, label: info.name };
    scene.add(item);
    furniture.set(place.id, item);
  }
  scene.updateMatrixWorld(true);
  return { scene, furniture, list, ceiling: walls.getObjectByName('ceiling') };
}

export function buildGrid(scene, room) {
  scene.updateMatrixWorld(true);
  const grid = new WalkGrid(room);
  const points = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  scene.traverseVisible(mesh => {
    if (!mesh.isMesh) return;
    const position = mesh.geometry.attributes.position, index = mesh.geometry.index;
    const total = index ? index.count : position.count;
    for (let i = 0; i < total; i += 3) {
      points.forEach((p, k) => p.fromBufferAttribute(position, index ? index.getX(i + k) : i + k).applyMatrix4(mesh.matrixWorld));
      grid.addTriangle(...points.map(p => [p.x, p.y, p.z]));
    }
  });
  grid.finish();
  return grid;
}
