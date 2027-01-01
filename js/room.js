import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { WalkGrid } from './grid.js';
import { makeSign, makeMarker } from './signs.js';
import { setHeight } from './layout.js';
import { makeJukebox } from './jukebox-body.js';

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

// 提案ポストとカレンダーは、仮の看板をこのモデルに差し替える。直した版ができたら、ここの url だけを変える
const MODELS = {
  sign_ideas_01: { url: 'models/mdl_suggestion_post_v02.glb', y: 1.10 },       // y は床からの高さ（m）。out は、壁の横レールに食い込まないよう手前へ出す長さ（m）
  sign_schedule_01: { url: 'models/mdl_schedule_calendar_v02.glb', y: 0.95, out: 0.02 }
};
const MAIL_TIME = 0.8;   // 提案ポストの旗と鳥が切り替わる秒数
const SIGN_BACK = -0.025, SIGN_MID = 1.5;   // 看板の裏面と、中心の高さ

// 看板の Mesh は、説明カード・視点・模様替えが大きさを読むので、見えない箱として残し、その子にモデルを付ける
async function placeModels(furniture, mailOn) {
  let mail = null;
  // loadModel は読み込み中に window の設定を一時的に変えるので、1つずつ読む
  for (const [id, { url, y, out = 0 }] of Object.entries(MODELS)) {
    const sign = furniture.get(id);
    if (!sign) continue;
    try {
      const model = await loadModel(url, () => {});
      model.position.set(0, y, SIGN_BACK + out);
      // 旗などで左右の幅が違っても、箱の中心は看板と同じ所に置く
      const { min, max } = new THREE.Box3().setFromObject(model);
      const w = Math.max(-min.x, max.x) * 2, h = Math.max(SIGN_MID - min.y, max.y - SIGN_MID) * 2, d = max.z - SIGN_BACK;
      const post = id === 'sign_ideas_01' ? new Mail(model, mailOn) : null;   // 大きさは、旗を上げた形で測ったあとに動かす
      const box = new THREE.BoxGeometry(w, h, d).translate(0, SIGN_MID, SIGN_BACK + d / 2);
      box.computeBoundingBox();
      sign.geometry = box;
      sign.material = new THREE.MeshBasicMaterial({ visible: false });
      sign.userData.thick = d - 0.05;   // 看板（厚さ0.05m）より厚い分。模様替えで壁に付けるときに使う
      sign.add(model);
      mail = post || mail;
    } catch (error) { console.warn('sign model', id, error); }   // 読めないときは、元の看板のまま使う
  }
  return mail;
}

// 提案ポストの旗と鳥。届いているときは旗を上げて鳥を出し、届いていないときは旗を真下へ倒して鳥を消す
class Mail {
  constructor(model, on) {
    this.flag = model.getObjectByName('post_flag');
    this.bird = model.getObjectByName('post_bird');
    if (!this.flag || !this.bird) throw new Error('post_flag or post_bird missing');
    this.middle = new THREE.Box3().setFromObject(this.bird).getCenter(new THREE.Vector3()).sub(model.position);
    this.inks = [];
    this.bird.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.material.transparent = true; this.inks.push([o.material, o.material.opacity]); } });
    this.on = on;
    this.t = on ? 1 : 0;
    this.show();
  }

  set(on) { this.on = !!on; }

  // 動いているあいだ true。calm：動きを減らす設定では、すぐに切り替える
  step(dt, calm) {
    const goal = this.on ? 1 : 0;
    if (this.t === goal) return false;
    this.t = calm ? goal : goal ? Math.min(1, this.t + dt / MAIL_TIME) : Math.max(0, this.t - dt / MAIL_TIME);
    this.show();
    return this.t !== goal;
  }

  // 旗が先に動き、鳥はあとから少し浮き上がって現れる
  show() {
    const { smoothstep } = THREE.MathUtils, bird = smoothstep(this.t, 0.45, 1), size = 0.6 + bird * 0.4;
    this.flag.rotation.x = Math.PI * (1 - smoothstep(this.t, 0, 0.7));
    this.bird.visible = bird > 0;
    this.bird.scale.setScalar(size);
    this.bird.position.copy(this.middle).multiplyScalar(1 - size);
    this.bird.position.y -= (1 - bird) * 0.06;
    for (const [ink, full] of this.inks) ink.opacity = full * bird;
  }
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
    const item = info.type === 'sign' ? makeSign(info) : place.object === 'jukebox' ? makeJukebox() : library.getObjectByName(place.object).clone();
    if (info.type === 'cord') item.add(makeMarker());
    item.name = place.id;
    item.position.set(place.x, 0, place.z);
    item.rotation.y = place.yaw;
    item.visible = place.shown;
    const cord = info.type === 'cord';
    item.userData = { ...place, type: info.type, label: info.name, base: cord ? room.ceilingHeight : 0, fixed: cord };
    setHeight(item, place.y);
    scene.add(item);
    furniture.set(place.id, item);
  }
  const query = new URLSearchParams(location.search);
  const mail = await placeModels(furniture, query.has('mail'));   // ?mail：提案が届いている見た目で始める
  scene.updateMatrixWorld(true);
  return { scene, furniture, list, mail, ceiling: walls.getObjectByName('ceiling') };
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
