import * as THREE from 'three';
import { loadModel, buildGrid } from './room.js';
import { Details } from './details.js';
import { PLAZA } from './online.js';
import { ArcadePlay, playUrl } from './arcade-play.js';
import { cue } from './motion.js';

// ゲートの先の空間（ネオンのゲームセンター街の広場）。部屋のデータのあとに、main.js が読み込む
const CENTER = PLAZA;
const PLAZA_R = 12;
const GATE_R = 9.5;
const GATE_MODEL = 'models/mdl_game_hub_gate_v01.glb';
const ROOM_GATE_MODEL = 'models/mdl_game_hub_gate_v02.glb';   // 部屋のゲーム筐体と、近づくと開くゲート
const ROOM_BG = 0xd9d5cc;
const PLAZA_BG = 0x090b1d;
const FONT = '"Zen Kaku Gothic New","Hiragino Sans","Yu Gothic UI",Meiryo,sans-serif';

const WARP_TOTAL = 1.3;        // 移動の演出の合計秒数。過ぎたら歩ける
const WARP_COVER = 0.6;        // 画面を光で覆い切るまでの秒数
const WARP_OPEN = 0.55;        // 光のまん中が開いて、先の景色が見えるまでの秒数
const BACK_TOTAL = 0.9, BACK_COVER = 0.4;   // 部屋へ帰るとき（短く）
const LIGHTS_WAIT = 0.25;      // 広場に着いてから、店の明かりがつき始めるまでの秒数
const LIGHTS_STEP = 0.085;     // 店が1軒ずつ、手前から前へつく間かく（秒）。左右で11回
const LIGHTS_HERO = 1.0, LIGHTS_END = 1.3;  // 大看板がつき始める時刻と、全部つき終わる時刻（秒）
const WARP_CALM_TOTAL = 0.42;  // 動きを減らす設定のときの短いフェード
const WARP_CALM_COVER = 0.2;
const PORTAL_WAIT = 80;        // 渦だけが動いているときの描画間隔（ms）
const GATE_OPEN = 2.5, GATE_CLOSE = 3.5;    // 部屋のゲートが開く距離と閉じる距離（m）。差をつけて、境目で開け閉めをくり返さない
const GATE_TIME = 1.2;         // 開ききるまでの秒数
const GATE_SHUT = 2.4;         // 閉じるときの速さ（開くときの何倍か）
const GATE_CALM = 0.2;         // 動きを減らす設定のときの、短いフェードの秒数
const ROOM_GATE = { z: -0.025, depth: 0.96, x: 0.09 };   // 部屋のゲートの裏の位置、奥行き、通れる所の中心（m）
const PLAY_NEAR = 2.6, PLAY_FACE = 0.7;   // 遊べるゲートの「遊ぶ」ボタンを出す距離（m）と、正面を向いている度合い
const CAB_NEAR = 1.9, CAB_DIM = 0.55, CAB_TIME = 0.25;   // 広場の筐体の画面が明るくなる距離（m）、ふだんの明るさ、秒数
const CARD_CLEAR = 1.2;        // 入れるゲートの正面でこの距離（m）以内は説明カードを消す

const fitText = (g, text, size, max, weight = 900) => {
  do { g.font = `${weight} ${size}px ${FONT}`; size *= 0.93; } while (g.measureText(text).width > max && size > 12);
  return size;
};

function makeCanvasTexture(w, h, paint) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  paint(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// 複数の BufferGeometry（非インデックスでも可、position / normal / uv）を1つにまとめてドローコールを抑える
function mergeGeometries(list) {
  let count = 0;
  const parts = list.map(raw => {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    count += g.attributes.position.count;
    return g;
  });
  const pos = new Float32Array(count * 3);
  const norm = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  let off = 0;
  for (const g of parts) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, off * 3);
    norm.set(g.attributes.normal.array, off * 3);
    uv.set(g.attributes.uv.array, off * 2);
    off += n;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return merged;
}

// 広場の明かり。lit.value は、つき始めてからの秒数（ふだんは全部ついた値）。1つずつ、一瞬ちらっとしてつく
const LIT = 99;
const flick = x => (x <= 0 ? 0 : x < 0.05 ? 0.7 : x < 0.11 ? 0.35 : 0.35 + 0.65 * THREE.MathUtils.smoothstep(x, 0.11, 0.25));
// 広場の中心から見た位置（x, z）の店がつく時刻。戻るゲートのわきが最初で、正面が最後
const lightAt = (x, z) => (10 - Math.floor(Math.abs(Math.atan2(x, -z)) / (Math.PI / 10) + 0.5)) * LIGHTS_STEP;
// off：消えているときの明るさ。flow：店ごとではなく、床の光がなめらかに前へ流れる
function lightUp(material, lit, off, flow = false) {
  material.onBeforeCompile = shader => {
    shader.uniforms.uLit = lit;
    shader.vertexShader = 'varying vec2 vPlaza;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec4 spot = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        spot = instanceMatrix * spot;
      #endif
      vPlaza = (modelMatrix * spot).xz - vec2(${CENTER.x.toFixed(2)}, ${CENTER.z.toFixed(2)});`);
    shader.fragmentShader = 'varying vec2 vPlaza;\nuniform float uLit;\n' + shader.fragmentShader.replace('#include <alphatest_fragment>', `
      if (uLit < 9.0) {
        ${flow ? `float on = smoothstep(0.0, 0.3, uLit - (1.0 - vPlaza.y / ${GATE_R.toFixed(1)}) * 0.45);`
    : `float x = uLit - (10.0 - floor(abs(atan(vPlaza.x, -vPlaza.y)) / 0.31415927 + 0.5)) * ${LIGHTS_STEP};
        float on = x <= 0.0 ? 0.0 : x < 0.05 ? 0.7 : x < 0.11 ? 0.35 : 0.35 + 0.65 * smoothstep(0.11, 0.25, x);`}
        diffuseColor.rgb *= mix(${off.toFixed(2)}, 1.0, on);
      }
      #include <alphatest_fragment>`);
  };
  material.customProgramCacheKey = () => `plaza-${flow}-${off}`;
  return material;
}

// 加算合成用のやわらかいネオングロー板テクスチャ
function makeGlowTexture() {
  return makeCanvasTexture(128, 128, (g, W, H) => {
    const grad = g.createRadialGradient(W / 2, H / 2, 4, W / 2, H / 2, W / 2);
    grad.addColorStop(0, 'rgba(255,255,255,0.85)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.38)');
    grad.addColorStop(0.7, 'rgba(255,255,255,0.09)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
  });
}

// ゲートの看板（gate_sign の手前に重ねる 1.57×0.29m の文字板）
function makeGateSignPlate(text, { active, accent }) {
  const tex = makeCanvasTexture(512, 96, (g, W, H) => {
    const bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, active ? '#191136' : '#121320');
    bg.addColorStop(1, active ? '#0e1d3a' : '#161826');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.strokeStyle = active ? accent : '#385068';
    g.lineWidth = 6;
    g.strokeRect(5, 5, W - 10, H - 10);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    fitText(g, text, 54, W * 0.86, 900);
    if (active) {
      g.shadowColor = accent;
      g.shadowBlur = 14;
      g.fillStyle = '#ffffff';
      g.fillText(text, W / 2, H / 2 + 2);
      g.shadowBlur = 0;
    } else {
      g.fillStyle = '#7e93ad';
      g.fillText(text, W / 2, H / 2 + 2);
    }
  });
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1.57, 0.29),
    new THREE.MeshBasicMaterial({ map: tex })
  );
  mesh.position.set(0, 1.808, 0.55);
  mesh.userData.plate = true;
  return mesh;
}

// 準備中ゲートの開口部に掛ける「準備中」の札
function makeSoonPlaque() {
  const tex = makeCanvasTexture(384, 144, (g, W, H) => {
    g.fillStyle = '#111427';
    g.fillRect(0, 0, W, H);
    g.strokeStyle = '#4c7b9e';
    g.lineWidth = 7;
    g.strokeRect(6, 6, W - 12, H - 12);
    g.strokeStyle = 'rgba(88, 196, 221, 0.35)';
    g.lineWidth = 2;
    g.strokeRect(16, 16, W - 32, H - 32);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#a8d8ee';
    g.font = `900 48px ${FONT}`;
    g.fillText('準備中', W / 2, H * 0.44);
    g.fillStyle = '#6c90ad';
    g.font = `700 22px ${FONT}`;
    g.fillText('COMING SOON', W / 2, H * 0.78);
  });
  const group = new THREE.Group();
  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(0.84, 0.31),
    new THREE.MeshBasicMaterial({ map: tex })
  );
  board.position.set(0, 1.05, 0.36);
  const bar = new THREE.Mesh(
    new THREE.BoxGeometry(1.16, 0.03, 0.03),
    new THREE.MeshBasicMaterial({ color: 0x3b4d6b })
  );
  bar.position.set(0, 1.05, 0.34);
  group.add(bar, board);
  return group;
}

// ゲートモデルを複製し、必要なら暗くし、看板文字を差し替える
function cloneGateModel(template, { active = true, signText = null, accent = '#58f3ff', soonPlaque = false } = {}) {
  const clone = template.clone(true);
  if (!active) {
    clone.traverse(o => {
      if (!o.isMesh) return;
      const dimOne = m => {
        const c = m.clone();
        const n = m.name || '';
        if (n === 'M_gate_portal') {
          c.map = null;
          c.color.setHex(0x13162b);
        } else if (n === 'M_gate_portal_glow') {
          c.visible = false;
        } else if (n.includes('glow') || n === 'M_gate_screen') {
          c.color.multiplyScalar(0.14);
        } else {
          c.color.multiplyScalar(0.28);
        }
        c.needsUpdate = true;
        return c;
      };
      o.material = Array.isArray(o.material) ? o.material.map(dimOne) : dimOne(o.material);
    });
  }
  if (signText) clone.add(makeGateSignPlate(signText, { active, accent }));
  if (soonPlaque) clone.add(makeSoonPlaque());
  return clone;
}

// 広場地面のテクスチャ（濃い紺のタイル＋紫・水色・ピンクのネオン線＋正面への光る道）
function makeFloorTexture() {
  return makeCanvasTexture(2048, 2048, (g, W, H) => {
    const cx = W / 2, cy = H / 2, pxPerM = W / (PLAZA_R * 2.2); // 直径 26.4m 相当
    g.fillStyle = '#0c1026';
    g.fillRect(0, 0, W, H);

    // さりげないタイル目地
    g.strokeStyle = 'rgba(65, 86, 155, 0.22)';
    g.lineWidth = 2;
    const step = pxPerM * 1.2;
    for (let x = cx % step; x < W; x += step) {
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
    }
    for (let y = cy % step; y < H; y += step) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
    }

    // 放射状のネオンライン（12本）
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      const colors = ['rgba(176, 86, 255, 0.42)', 'rgba(66, 232, 255, 0.38)', 'rgba(255, 82, 198, 0.38)'];
      g.strokeStyle = colors[i % 3];
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(cx + Math.sin(a) * pxPerM * 2.1, cy - Math.cos(a) * pxPerM * 2.1);
      g.lineTo(cx + Math.sin(a) * pxPerM * 11.7, cy - Math.cos(a) * pxPerM * 11.7);
      g.stroke();
    }

    // 同心円のネオンリング
    const rings = [
      [11.7, '#ff4fd8', 12],
      [11.35, '#42f2ff', 5],
      [8.6, '#9c5cff', 6],
      [5.4, '#42f2ff', 6],
      [2.2, '#ff4fd8', 9],
      [1.7, '#42f2ff', 4]
    ];
    for (const [r, col, lw] of rings) {
      g.save();
      g.strokeStyle = col;
      g.shadowColor = col;
      g.shadowBlur = 16;
      g.lineWidth = lw;
      g.beginPath();
      g.arc(cx, cy, r * pxPerM, 0, Math.PI * 2);
      g.stroke();
      g.restore();
    }

    // 正面のボス戦ゲートへ続く光る道（+Z の下側から -Z の上側へ）
    const pathW = pxPerM * 2.1;
    const pathTop = cy - 9.0 * pxPerM;
    const pathBot = cy + 8.8 * pxPerM;
    const roadGrad = g.createLinearGradient(cx, pathBot, cx, pathTop);
    roadGrad.addColorStop(0, 'rgba(66, 242, 255, 0.20)');
    roadGrad.addColorStop(0.5, 'rgba(168, 76, 255, 0.25)');
    roadGrad.addColorStop(1, 'rgba(255, 79, 216, 0.34)');
    g.fillStyle = roadGrad;
    g.fillRect(cx - pathW / 2, pathTop, pathW, pathBot - pathTop);

    // 道の両側のネオン縁線
    for (const side of [-1, 1]) {
      g.save();
      g.strokeStyle = '#53f3ff';
      g.shadowColor = '#53f3ff';
      g.shadowBlur = 14;
      g.lineWidth = 8;
      g.beginPath();
      g.moveTo(cx + side * pathW / 2, pathBot);
      g.lineTo(cx + side * pathW / 2, pathTop);
      g.stroke();
      g.restore();
    }

    // 道の途中に正面（-Z＝上）を向く光のシェブロン模様
    g.save();
    g.strokeStyle = 'rgba(255, 118, 232, 0.85)';
    g.shadowColor = '#ff52d8';
    g.shadowBlur = 12;
    g.lineWidth = 7;
    for (let z = 6.5; z >= -7.5; z -= 2.0) {
      const y = cy + z * pxPerM;
      g.beginPath();
      g.moveTo(cx - pathW * 0.3, y + pxPerM * 0.35);
      g.lineTo(cx, y - pxPerM * 0.25);
      g.lineTo(cx + pathW * 0.3, y + pxPerM * 0.35);
      g.stroke();
    }
    g.restore();

    // 中央の星形っぽいネオン装飾
    g.save();
    g.strokeStyle = '#6cf8ff';
    g.shadowColor = '#6cf8ff';
    g.shadowBlur = 14;
    g.lineWidth = 6;
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const r = (i % 2 === 0 ? 1.55 : 0.72) * pxPerM;
      const x = cx + Math.sin(a) * r, y = cy - Math.cos(a) * r;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath();
    g.stroke();
    g.restore();
  });
}

// 店のファサード用テクスチャアトラス（4種類を横に並べる）
function makeShopFacadeTexture() {
  const palettes = [
    { wall: '#171734', trim: '#ff4fd8', win1: '#53f3ff', win2: '#ff8be6', lower: '#101228' },
    { wall: '#141c38', trim: '#46f2ff', win1: '#ffe066', win2: '#b26bff', lower: '#0e1326' },
    { wall: '#1d1433', trim: '#b462ff', win1: '#ff69c8', win2: '#4ff2ff', lower: '#120e24' },
    { wall: '#122036', trim: '#ff70a6', win1: '#6cffd2', win2: '#ffd166', lower: '#0c1526' }
  ];
  return makeCanvasTexture(1024, 512, (g, W, H) => {
    const cw = W / 4;
    palettes.forEach((p, idx) => {
      const x0 = idx * cw;
      const grad = g.createLinearGradient(x0, 0, x0, H);
      grad.addColorStop(0, '#0c0e21');
      grad.addColorStop(0.55, p.wall);
      grad.addColorStop(1, p.lower);
      g.fillStyle = grad;
      g.fillRect(x0, 0, cw, H);

      // 壁の縦パネルライン
      g.strokeStyle = 'rgba(255,255,255,0.06)';
      g.lineWidth = 2;
      for (let x = x0 + 32; x < x0 + cw; x += 32) {
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
      }

      // 上階の光る窓（2段 × 3列）
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 3; col++) {
          const wx = x0 + 22 + col * 76, wy = 34 + row * 94, ww = 56, wh = 64;
          const lit = (idx + row + col) % 3 !== 0;
          g.fillStyle = lit ? (row === 0 ? p.win1 : p.win2) : '#0a0d1c';
          g.globalAlpha = lit ? 0.72 : 1;
          g.fillRect(wx, wy, ww, wh);
          g.globalAlpha = 1;
          // ブラインド・格子の線
          g.strokeStyle = 'rgba(10, 12, 28, 0.55)';
          g.lineWidth = 3;
          g.strokeRect(wx, wy, ww, wh);
          g.beginPath();
          g.moveTo(wx + ww / 2, wy); g.lineTo(wx + ww / 2, wy + wh);
          g.moveTo(wx, wy + wh / 2); g.lineTo(wx + ww, wy + wh / 2);
          g.stroke();
        }
      }

      // 1階のショーウィンドウ＋ネオン帯
      g.fillStyle = p.trim;
      g.fillRect(x0 + 6, 250, cw - 12, 8);
      g.fillStyle = '#090c1c';
      g.fillRect(x0 + 18, 288, cw - 36, 176);
      const winGrad = g.createLinearGradient(x0, 288, x0, 464);
      winGrad.addColorStop(0, p.win1);
      winGrad.addColorStop(1, p.trim);
      g.globalAlpha = 0.28;
      g.fillStyle = winGrad;
      g.fillRect(x0 + 24, 294, cw - 48, 164);
      g.globalAlpha = 1;
      g.strokeStyle = p.trim;
      g.lineWidth = 4;
      g.strokeRect(x0 + 18, 288, cw - 36, 176);

      // 店内の光るモニター風シルエット
      for (let k = 0; k < 3; k++) {
        g.fillStyle = k % 2 === 0 ? p.win1 : p.win2;
        g.globalAlpha = 0.45;
        g.fillRect(x0 + 36 + k * 64, 340, 44, 52);
      }
      g.globalAlpha = 1;
    });
  });
}

// ネオン看板アトラス（4×4 = 16種類の一般的な言葉、横長セルで文字の縦横比を自然に保つ）
function makeNeonSignAtlas(words) {
  const styles = [
    ['#ff4fd8', '#220b2e'],
    ['#46f2ff', '#091f30'],
    ['#ffd15c', '#291c09'],
    ['#b26bff', '#1b0d33'],
    ['#54ffb8', '#08261e'],
    ['#ff6b8b', '#2b0d18']
  ];
  return makeCanvasTexture(1024, 512, (g, W, H) => {
    const cw = W / 4, ch = H / 4;
    for (let i = 0; i < 16; i++) {
      const col = i % 4, row = Math.floor(i / 4);
      const x0 = col * cw, y0 = row * ch;
      const text = words[i % words.length];
      const [neon, bg] = styles[i % styles.length];
      g.fillStyle = bg;
      g.fillRect(x0 + 3, y0 + 3, cw - 6, ch - 6);
      g.save();
      g.strokeStyle = neon;
      g.shadowColor = neon;
      g.shadowBlur = 10;
      g.lineWidth = 6;
      g.strokeRect(x0 + 10, y0 + 10, cw - 20, ch - 20);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      fitText(g, text, 50, cw * 0.80, 900);
      g.fillStyle = '#ffffff';
      g.fillText(text, x0 + cw / 2, y0 + ch / 2 + 2);
      g.restore();
    }
  });
}

// 正面の上の大きなネオン看板「桃下ゲームハブ」
function makeHeroSign(title, glowTex) {
  const tex = makeCanvasTexture(1024, 256, (g, W, H) => {
    const bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#140c2e');
    bg.addColorStop(0.5, '#1d1042');
    bg.addColorStop(1, '#0e1b3b');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);

    // 外枠（シアン）と内枠（ピンク）の二重ネオン
    g.save();
    g.strokeStyle = '#4af4ff';
    g.shadowColor = '#4af4ff';
    g.shadowBlur = 18;
    g.lineWidth = 10;
    g.strokeRect(10, 10, W - 20, H - 20);
    g.strokeStyle = '#ff52db';
    g.shadowColor = '#ff52db';
    g.shadowBlur = 14;
    g.lineWidth = 5;
    g.strokeRect(24, 24, W - 48, H - 48);

    // タイトル文字
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    fitText(g, title, 104, W * 0.84, 900);
    g.shadowColor = '#ff52db';
    g.shadowBlur = 24;
    g.fillStyle = '#ffffff';
    g.fillText(title, W / 2, H * 0.46);

    g.shadowColor = '#4af4ff';
    g.shadowBlur = 12;
    g.fillStyle = '#9efaff';
    g.font = `700 30px ${FONT}`;
    g.fillText('NEON ARCADE PLAZA', W / 2, H * 0.80);
    g.restore();
  });

  const group = new THREE.Group();
  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(7.0, 1.78, 0.28),
    new THREE.MeshBasicMaterial({ color: 0x110e24 })
  );
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(6.8, 1.66),
    new THREE.MeshBasicMaterial({ map: tex })
  );
  face.position.z = 0.145;
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(9.6, 3.8),
    new THREE.MeshBasicMaterial({
      map: glowTex,
      color: 0xd94cff,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  glow.position.z = 0.12;
  group.add(frame, face, glow);
  return group;
}

// ゲーム機の筐体画面用テクスチャ
function makeCabinetScreenTexture() {
  return makeCanvasTexture(128, 128, (g, W, H) => {
    g.fillStyle = '#090d22';
    g.fillRect(0, 0, W, H);
    // ドット風のブロックと星（一般的な幾何学模様）
    const cols = ['#4df7ff', '#ff52db', '#ffe066', '#6dffb3'];
    for (let y = 14; y < 56; y += 14) {
      for (let x = 14; x < 114; x += 20) {
        g.fillStyle = cols[((x + y) / 2) % cols.length | 0];
        g.fillRect(x, y, 14, 8);
      }
    }
    g.fillStyle = '#ffffff';
    g.fillRect(58, 96, 12, 10);
    g.fillRect(52, 104, 24, 8);
    g.strokeStyle = 'rgba(77, 247, 255, 0.35)';
    g.lineWidth = 4;
    g.strokeRect(4, 4, W - 8, H - 8);
  });
}

// 広場全体と当たり判定用 solids を構築する
function buildPlaza({ world, data, template, room, camera, calm, say }) {
  const group = new THREE.Group();
  group.name = 'arcade-plaza';
  const solids = new THREE.Group();
  const glowTex = makeGlowTexture();

  // 1. 夜空のドーム（街のネオンの照り返しグラデーション＋星空）
  const skyTex = makeCanvasTexture(64, 256, (g, W, H) => {
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#060714');
    grad.addColorStop(0.55, '#0b0e24');
    grad.addColorStop(0.84, '#1b123b');
    grad.addColorStop(1, '#2b154d');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
  });
  const sky = new THREE.Mesh(
    new THREE.CylinderGeometry(20, 20, 22, 32, 1, true),
    new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide })
  );
  sky.position.set(CENTER.x, 10.5, CENTER.z);
  const lit = { value: LIT };            // 店と床の明かり（lightUp）
  group.add(sky);

  // 星の点（1ドローコール）
  const starPos = new Float32Array(180 * 3);
  for (let i = 0; i < 180; i++) {
    const a = (i * 2.39996) % (Math.PI * 2);
    const r = 4 + ((i * 73) % 150) / 10;
    const h = 10 + ((i * 37) % 100) / 10;
    starPos[i * 3] = CENTER.x + Math.cos(a) * r;
    starPos[i * 3 + 1] = h;
    starPos[i * 3 + 2] = CENTER.z + Math.sin(a) * r;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  group.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xdce8ff, size: 0.14 })));

  // 2. 地面（直径 24m + 縁まで 26.4m）
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(PLAZA_R * 1.1, 64).rotateX(-Math.PI / 2),
    lightUp(new THREE.MeshBasicMaterial({ map: makeFloorTexture() }), lit, 0.3, true)
  );
  floor.position.set(CENTER.x, 0, CENTER.z);
  group.add(floor);

  // 正面へ続く光の帯（加算合成）
  const beam = new THREE.Mesh(
    new THREE.PlaneGeometry(3.4, 17.4).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      map: glowTex,
      color: 0x6ceeff,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  beam.position.set(CENTER.x, 0.012, CENTER.z - 0.3);
  lightUp(beam.material, lit, 0, true);
  group.add(beam);

  // 3. 広場を隙間なく囲む店の並び（20棟、半径 12.1m、幅 4.3m で完全に隙間ゼロ）
  const shopCount = 20;
  const shopR = 12.1;
  const wallGeos = [], facadeGeos = [], awningGeos = [], signGeos = [], stripCyanGeos = [], stripPinkGeos = [];
  const glowMatrices = [], glowColors = [];
  const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), s3 = new THREE.Vector3(), p3 = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  // 念のための連続外周ベース壁（高さ 4.2m、隙間防止の二重保証）
  const backRing = new THREE.Mesh(
    new THREE.CylinderGeometry(12.8, 12.8, 4.2, 40, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x0b0e20, side: THREE.BackSide })
  );
  backRing.position.set(CENTER.x, 2.1, CENTER.z);
  group.add(backRing);

  const neonColors = [0xff4fd8, 0x46f2ff, 0xb462ff, 0xffd15c, 0x54ffb8];
  const heights = [5.4, 6.6, 4.8, 7.0, 5.8, 4.5, 6.4, 5.2, 6.8, 4.7];

  for (let i = 0; i < shopCount; i++) {
    const theta = (i * Math.PI * 2) / shopCount;
    const h = heights[i % heights.length];
    const w = 4.35;
    const d = 3.8;
    const cx = CENTER.x + Math.sin(theta) * (shopR + d / 2);
    const cz = CENTER.z - Math.cos(theta) * (shopR + d / 2);
    const yaw = -theta; // ローカル +Z が広場の中心を向く

    const xf = (geo, lx, ly, lz, rx = 0, ry = 0) => {
      if (rx) geo.rotateX(rx);
      if (ry) geo.rotateY(ry);
      geo.translate(lx, ly, lz);
      geo.rotateY(yaw);
      geo.translate(cx, 0, cz);
      return geo;
    };

    // 建物本体
    wallGeos.push(xf(new THREE.BoxGeometry(w, h, d), 0, h / 2, 0));

    // 正面ファサード（UV で4パターンの1つを切り出す）
    const fg = new THREE.PlaneGeometry(w - 0.1, h - 0.2);
    const uvAttr = fg.attributes.uv;
    const u0 = (i % 4) * 0.25 + 0.004, u1 = ((i % 4) + 1) * 0.25 - 0.004;
    for (let k = 0; k < uvAttr.count; k++) uvAttr.setX(k, uvAttr.getX(k) < 0.5 ? u0 : u1);
    facadeGeos.push(xf(fg, 0, h / 2, d / 2 + 0.02));

    // ひさし（高さ 2.75m、前に張り出す）
    awningGeos.push(xf(new THREE.BoxGeometry(w - 0.25, 0.14, 0.85), 0, 2.75, d / 2 + 0.36, 0.22, 0));

    // ひさし先端と屋上のネオンライン
    const stripTarget = i % 2 === 0 ? stripCyanGeos : stripPinkGeos;
    const stripOther = i % 2 === 0 ? stripPinkGeos : stripCyanGeos;
    stripTarget.push(xf(new THREE.BoxGeometry(w - 0.22, 0.06, 0.06), 0, 2.66, d / 2 + 0.78));
    stripOther.push(xf(new THREE.BoxGeometry(w - 0.12, 0.09, 0.09), 0, h - 0.08, d / 2 + 0.05));
    // 縦のネオンアクセント柱
    stripTarget.push(xf(new THREE.BoxGeometry(0.07, h - 0.4, 0.07), -w / 2 + 0.14, h / 2, d / 2 + 0.04));

    // ネオン看板（正面の0番はヒーロー看板と被らないよう横看板を低めかスキップ、他は1〜2枚配置）
    const addSign = (lx, ly, lz, sw, sh, ry, wordIdx) => {
      const sg = new THREE.PlaneGeometry(sw, sh);
      const u = sg.attributes.uv;
      const sc = wordIdx % 4, sr = Math.floor(wordIdx / 4) % 4;
      const su0 = sc * 0.25 + 0.006, su1 = (sc + 1) * 0.25 - 0.006;
      const sv0 = 1 - (sr + 1) * 0.25 + 0.006, sv1 = 1 - sr * 0.25 - 0.006;
      for (let k = 0; k < u.count; k++) {
        u.setXY(k, u.getX(k) < 0.5 ? su0 : su1, u.getY(k) < 0.5 ? sv0 : sv1);
      }
      signGeos.push(xf(sg, lx, ly, lz, 0, ry));

      // グロー板の行列を保存
      const gx = cx + lx * Math.cos(yaw) + lz * Math.sin(yaw);
      const gz = cz - lx * Math.sin(yaw) + lz * Math.cos(yaw);
      p3.set(gx, ly, gz);
      q4.setFromAxisAngle(up, yaw + ry);
      s3.set(sw * 1.45, sh * 1.65, 1);
      m4.compose(p3, q4, s3);
      glowMatrices.push(m4.clone());
      glowColors.push(new THREE.Color(neonColors[wordIdx % neonColors.length]));
    };

    if (i !== 0) {
      addSign(0, 3.5, d / 2 + 0.16, 2.35, 1.0, 0, i % 16);
      if (h >= 5.6) addSign((i % 2 ? 0.95 : -0.95), h - 0.95, d / 2 + 0.18, 1.55, 0.70, 0, (i * 3 + 5) % 16);
    }
  }

  group.add(
    new THREE.Mesh(mergeGeometries(wallGeos), new THREE.MeshBasicMaterial({ color: 0x0f1229 })),
    new THREE.Mesh(mergeGeometries(facadeGeos), lightUp(new THREE.MeshBasicMaterial({ map: makeShopFacadeTexture() }), lit, 0.1)),
    new THREE.Mesh(mergeGeometries(awningGeos), new THREE.MeshBasicMaterial({ color: 0x251a4a })),
    new THREE.Mesh(mergeGeometries(stripCyanGeos), lightUp(new THREE.MeshBasicMaterial({ color: 0x4df7ff }), lit, 0.1)),
    new THREE.Mesh(mergeGeometries(stripPinkGeos), lightUp(new THREE.MeshBasicMaterial({ color: 0xff52d8 }), lit, 0.1)),
    new THREE.Mesh(mergeGeometries(signGeos), lightUp(new THREE.MeshBasicMaterial({ map: makeNeonSignAtlas(data.neonWords || ['ARCADE', 'ゲーム']) }), lit, 0.1))
  );

  // 全看板の加算合成グローを1つの InstancedMesh で描画
  const glowInst = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      map: glowTex,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    }),
    glowMatrices.length
  );
  glowMatrices.forEach((mat, idx) => {
    glowInst.setMatrixAt(idx, mat);
    glowInst.setColorAt(idx, glowColors[idx]);
  });
  lightUp(glowInst.material, lit, 0);
  glowInst.instanceMatrix.needsUpdate = true;
  if (glowInst.instanceColor) glowInst.instanceColor.needsUpdate = true;
  group.add(glowInst);

  // 4. 正面の上の大きなネオン看板「桃下ゲームハブ」
  const hero = makeHeroSign(data.title || '桃下ゲームハブ', glowTex);
  hero.position.set(CENTER.x, 4.75, CENTER.z - 11.45);
  group.add(hero);

  // 5. 左右の店先のゲーム機筐体（合計12台、InstancedMesh）
  const cabAngles = [-92, -102, -112, -122, -132, -142, 92, 102, 112, 122, 132, 142];
  const cabR = 10.85;
  const cabCount = cabAngles.length;
  const cabBody = new THREE.InstancedMesh(new THREE.BoxGeometry(0.72, 1.72, 0.76), new THREE.MeshBasicMaterial({ color: 0xffffff }), cabCount);
  const cabScreen = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.54, 0.44), new THREE.MeshBasicMaterial({ map: makeCabinetScreenTexture() }), cabCount);
  const cabMarquee = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.62, 0.22), new THREE.MeshBasicMaterial({ color: 0xffffff }), cabCount);
  const cabDeck = new THREE.InstancedMesh(new THREE.BoxGeometry(0.70, 0.08, 0.34), new THREE.MeshBasicMaterial({ color: 0x2a2748 }), cabCount);
  const cabTrimL = new THREE.InstancedMesh(new THREE.BoxGeometry(0.04, 1.66, 0.04), new THREE.MeshBasicMaterial({ color: 0xffffff }), cabCount);
  const cabTrimR = new THREE.InstancedMesh(new THREE.BoxGeometry(0.04, 1.66, 0.04), new THREE.MeshBasicMaterial({ color: 0xffffff }), cabCount);

  const bodyCols = [0x1c1a3c, 0x16223d, 0x26163a, 0x142636];
  const marqueeCols = [0xff52db, 0x46f2ff, 0xffd15c, 0x6dffb3, 0xb462ff];
  for (const o of [cabScreen, cabMarquee, cabTrimL, cabTrimR]) lightUp(o.material, lit, 0.1);
  const cabs = { mesh: cabScreen, list: [] };   // 近づくと画面が明るくなる筐体（Arcade.stepCabinets）
  const solidMat = new THREE.MeshBasicMaterial();
  const baseMat = new THREE.Matrix4(), localMat = new THREE.Matrix4(), tmpMat = new THREE.Matrix4();

  cabAngles.forEach((deg, idx) => {
    const a = THREE.MathUtils.degToRad(deg);
    const x = CENTER.x + Math.sin(a) * cabR;
    const z = CENTER.z - Math.cos(a) * cabR;
    const yaw = -a; // 中心向き
    baseMat.makeRotationY(yaw);
    baseMat.setPosition(x, 0, z);

    const setPart = (inst, lx, ly, lz, rx = 0, col = null) => {
      localMat.makeRotationX(rx);
      localMat.setPosition(lx, ly, lz);
      tmpMat.multiplyMatrices(baseMat, localMat);
      inst.setMatrixAt(idx, tmpMat);
      if (col !== null) inst.setColorAt(idx, new THREE.Color(col));
    };

    setPart(cabBody, 0, 0.86, 0, 0, bodyCols[idx % bodyCols.length]);
    setPart(cabScreen, 0, 1.18, 0.39, -0.18, new THREE.Color().setScalar(CAB_DIM));
    cabs.list.push({ x, z, t: 0 });
    setPart(cabMarquee, 0, 1.57, 0.39, 0, marqueeCols[idx % marqueeCols.length]);
    setPart(cabDeck, 0, 0.86, 0.44, 0.18, null);
    const tc = marqueeCols[(idx + 1) % marqueeCols.length];
    setPart(cabTrimL, -0.35, 0.86, 0.38, 0, tc);
    setPart(cabTrimR, 0.35, 0.86, 0.38, 0, tc);

    // 当たり判定用の単純な箱
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.8, 0.92), solidMat);
    box.position.set(x + Math.sin(yaw) * 0.08, 0.9, z + Math.cos(yaw) * 0.08);
    box.rotation.y = yaw;
    solids.add(box);
  });

  for (const inst of [cabBody, cabScreen, cabMarquee, cabDeck, cabTrimL, cabTrimR]) {
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    group.add(inst);
  }

  // 6. 広場の縁の当たり判定（半径 11.55m、36枚の箱で隙間なく囲む）
  const rimSegs = 36;
  const rimR = 11.55;
  for (let i = 0; i < rimSegs; i++) {
    const a = (i * Math.PI * 2) / rimSegs;
    const wall = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.8, 0.5), solidMat);
    wall.position.set(CENTER.x + Math.sin(a) * (rimR + 0.25), 0.9, CENTER.z - Math.cos(a) * (rimR + 0.25));
    wall.rotation.y = -a;
    solids.add(wall);
  }

  // 7. ゲート（ゲーム用5つ＋戻るゲート1つ）
  // 手順5: ゲートごとに「見えない箱＋子のモデル」を作り、world に直接、実際の座標で置く
  const gateMap = new Map();
  const plazaInfo = {};
  const makeGateAnchor = (cfg, x, z, yaw, { active, soonPlaque }) => {
    const boxGeo = new THREE.BoxGeometry(2.2, 1.3, 0.61).translate(0, 1.5, 0.305);
    boxGeo.computeBoundingBox();
    const anchor = new THREE.Mesh(boxGeo, new THREE.MeshBasicMaterial({ visible: false }));
    anchor.name = cfg.id;
    anchor.position.set(x, 0, z);
    anchor.rotation.y = yaw;
    anchor.userData = { id: cfg.id, object: cfg.object, label: cfg.label, type: 'sign' };
    const gateModel = cloneGateModel(template, {
      active,
      signText: cfg.signText || cfg.label,
      accent: cfg.color || '#58f3ff',
      soonPlaque
    });
    anchor.add(gateModel);
    world.add(anchor);
    gateMap.set(cfg.id, anchor);
    plazaInfo[cfg.object] = { color: cfg.color || '#58c4dd', cards: cfg.cards || [] };
    return anchor;
  };

  // 通れるゲートの当たり判定（左右の柱＋奥）。戻るゲートと、遊べるゲートに使う
  const addOpenSolids = (x, z, yaw) => {
    const open = new THREE.Group();
    open.position.set(x, 0, z);
    open.rotation.y = yaw;
    const addPart = (w, d, lx, lz) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 1.8, d), solidMat);
      m.position.set(lx, 0.9, lz);
      open.add(m);
    };
    addPart(0.43, 0.61, -0.815, 0.305); // 左の柱 x -1.03〜-0.60, z 0〜0.61
    addPart(0.43, 0.61, 0.815, 0.305);  // 右の柱 x 0.60〜1.03, z 0〜0.61
    addPart(1.20, 0.20, 0, 0.10);       // 奥 x -0.60〜0.60, z 0〜0.20
    solids.add(open);
  };
  const playGates = [];                 // 遊べるゲート { gate, title, url, notes }

  for (const g of data.gates || []) {
    const rad = THREE.MathUtils.degToRad(g.angle);
    const gx = CENTER.x + Math.sin(rad) * GATE_R;
    const gz = CENTER.z - Math.cos(rad) * GATE_R;
    const gyaw = -rad;
    const gate = makeGateAnchor(g, gx, gz, gyaw, { active: !!g.active, soonPlaque: !g.active });

    // 遊ぶページの住所（play）があるゲートは、中に入れる
    const url = g.active ? playUrl(g.play) : null;
    if (url) {
      playGates.push({ gate, title: g.label, url, notes: Array.isArray(g.playNotes) ? g.playNotes : [] });
      addOpenSolids(gx, gz, gyaw);
      continue;
    }

    // ほかのゲーム用ゲートは全体を通れなくする
    const block = new THREE.Mesh(new THREE.BoxGeometry(2.06, 1.8, 0.61), solidMat);
    block.position.set(gx + Math.sin(gyaw) * 0.305, 0.9, gz + Math.cos(gyaw) * 0.305);
    block.rotation.y = gyaw;
    solids.add(block);
  }

  // 戻るゲート（背中側 (0, +9.5)、yaw π）
  const retCfg = data.returnGate || {
    id: 'gate_return',
    object: 'arcade_return',
    label: 'テクガレへ戻る',
    signText: 'テクガレへ戻る',
    color: '#4df7ff',
    cards: [{ title: 'テクガレへ戻る', body: 'このゲートに入ると、いつものテクガレの部屋へ戻ります。' }]
  };
  const returnGate = makeGateAnchor(retCfg, CENTER.x, CENTER.z + GATE_R, Math.PI, { active: true, soonPlaque: false });

  addOpenSolids(CENTER.x, CENTER.z + GATE_R, Math.PI);

  world.add(group);

  // 広場の設定（room.json と同じ速さ・目の高さ・体の幅、bounds と start だけ替え）
  const plazaRoom = {
    ...room,
    bounds: { minX: CENTER.x - PLAZA.half, maxX: CENTER.x + PLAZA.half, minZ: CENTER.z - PLAZA.half, maxZ: CENTER.z + PLAZA.half },
    start: { x: CENTER.x, z: CENTER.z + 7.6, yaw: 0, pitch: -0.04 }
  };
  const plazaGrid = buildGrid(solids, plazaRoom);

  // 広場用の説明カード
  const details = new Details({ world, furniture: gateMap, info: plazaInfo, camera, calm, say });

  // 大看板と、ゲートの文字板。1枚ずつ別の材質なので、明るさを js で変える
  const signs = [{ ink: hero.children[1].material, at: LIGHTS_HERO }, { ink: hero.children[2].material, at: LIGHTS_HERO }];
  for (const gate of gateMap.values()) gate.traverse(o => { if (o.userData.plate) signs.push({ ink: o.material, at: lightAt(gate.position.x - CENTER.x, gate.position.z - CENTER.z) }); });
  for (const s of signs) s.full = s.ink.color.clone();
  const setLights = t => { lit.value = t; for (const s of signs) s.ink.color.copy(s.full).multiplyScalar(0.06 + 0.94 * flick(t - s.at)); };

  return { group, plazaRoom, plazaGrid, returnGate, playGates, gateMap, details, cabs, setLights };
}

// ゲートのローカル座標（x, z）を得る。zOffset は看板メッシュの原点からゲート背面までの差
function toGateLocal(gate, x, z, zOffset = 0) {
  const s = Math.sin(gate.rotation.y), c = Math.cos(gate.rotation.y);
  const dx = x - gate.position.x, dz = z - gate.position.z;
  return { x: dx * c - dz * s, z: dx * s + dz * c - zOffset };
}

// ゲートの正面 1.2m 以内か（入口をふさがないため説明カードを消す判定）
function inGateClearZone(gate, pos, zOffset = 0) {
  if (!gate || !gate.visible) return false;
  const p = toGateLocal(gate, pos.x, pos.z, zOffset);
  return Math.abs(p.x) < 1.25 && p.z > 0 && p.z < 0.61 + CARD_CLEAR;
}

// ゲートのワープ発火領域（ローカル |x| < 0.42, 0 < z < 0.55）
function inGateTrigger(gate, pos, zOffset = 0) {
  if (!gate || !gate.visible) return false;
  const p = toGateLocal(gate, pos.x, pos.z, zOffset);
  return Math.abs(p.x) < 0.42 && p.z > 0 && p.z < 0.55;
}

// ゲームの画面が開くときの窓（枠と上の帯だけ。開いたあと、本物のゲートに入れ替わる）
function makeWindowTexture() {
  return makeCanvasTexture(512, 586, (g, W, H) => {
    g.fillStyle = 'rgba(16, 14, 52, 0.88)'; g.fillRect(0, 0, W, H);
    const bar = g.createLinearGradient(0, 0, W, 0);
    bar.addColorStop(0, '#7a4bff'); bar.addColorStop(1, '#ff6bf5');
    g.fillStyle = bar; g.fillRect(0, 0, W, 52);
    ['#ffffff', '#bff6ff', '#ffd1fb'].forEach((c, i) => { g.fillStyle = c; g.fillRect(W - 44 - i * 36, 16, 20, 20); });
    g.strokeStyle = '#7ff3ff'; g.lineWidth = 12; g.strokeRect(6, 6, W - 12, H - 12);
  });
}

// 部屋のゲームハブ。ふだんは筐体だけが見え、近づくと、後ろにゲートがゲームの画面のように開く
class RoomGate {
  constructor(model) {
    this.model = model;
    this.t = 0;            // 進み具合（秒）。0 で閉じ、GATE_TIME で開ききる
    this.fade = 0;         // 動きを減らす設定のときの、濃さ（0〜1）
    this.goal = false;
    this.warm = 2;         // 初めて開くときに引っかからないよう、部屋に入る前に、見えない濃さで一度だけ描いておく
    this.run = { value: 0 };
    const part = name => {
      const o = model.getObjectByName(name);
      if (!o?.isMesh) throw new Error(`${name} missing`);
      return o;
    };
    for (const name of ['cabinet_body', 'cabinet_controls']) part(name);
    this.screen = part('cabinet_screen').material;
    this.marquee = part('cabinet_marquee').material;
    this.parts = {};
    ['portal', 'frame', 'lines', 'sign', 'pad'].forEach((key, i) => {
      const o = this.parts[key] = part(`gate_${key}`);
      o.material.transparent = true;
      o.renderOrder = 1 + i;
    });
    this.portalTex = this.parts.portal.material.map;
    this.portalTex.center.set(0.5, 0.5);
    // 縁の線は、下から上へ光が走ったところまで見せる
    this.parts.lines.material.onBeforeCompile = shader => {
      shader.uniforms.uRun = this.run;
      shader.vertexShader = 'varying vec2 vEdge;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvEdge = position.xy;');
      shader.fragmentShader = 'varying vec2 vEdge;\nuniform float uRun;\n' + shader.fragmentShader.replace('#include <alphatest_fragment>', `
        float along = abs(atan(vEdge.x, 0.95 - vEdge.y)) / 3.14159;
        float head = uRun * 1.2 - 0.1;
        diffuseColor.a *= 1.0 - smoothstep(head, head + 0.05, along);
        diffuseColor.rgb += vec3(0.8) * smoothstep(0.16, 0.0, abs(along - head)) * step(uRun, 0.999);
        #include <alphatest_fragment>`);
    };
    this.parts.lines.material.customProgramCacheKey = () => 'gate-run';
    // 光の点・横線と、開く窓
    const plane = new THREE.PlaneGeometry(1, 1);
    const flat = options => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, ...options });
    this.beam = new THREE.Mesh(plane, flat({ color: 0xe9fdff }));
    this.window = new THREE.Mesh(plane, flat({ map: makeWindowTexture() }));
    for (const [o, order] of [[this.window, 6], [this.beam, 7]]) { o.position.set(0, 0.95, 0.215); o.renderOrder = order; model.add(o); }
    // カーペットにこぼれる光
    this.spill = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.5).rotateX(-Math.PI / 2), flat({ map: makeGlowTexture(), color: 0x86dcff, blending: THREE.AdditiveBlending }));
    this.spill.position.set(ROOM_GATE.x, 0.014, 0.95);
    model.add(this.spill);
    this.show();
  }

  get open() { return this.goal && this.t >= GATE_TIME; }

  // 演出なしで、開いた形か閉じた形にする
  snap(on) { this.goal = on; this.t = on ? GATE_TIME : 0; this.fade = on ? 1 : 0; this.show(); }

  // 動いているあいだ true
  step(dt, goal, calm) {
    if (this.warm) {
      this.warm--;
      for (const o of [...Object.values(this.parts), this.window, this.beam]) { o.frustumCulled = !this.warm; o.visible = true; o.material.opacity = 0.003; }
      if (!this.warm) this.show();
      return true;
    }
    this.goal = goal;
    if (calm) {
      const to = goal ? 1 : 0;
      this.t = goal ? GATE_TIME : 0;
      if (this.fade === to) return false;
      this.fade = goal ? Math.min(1, this.fade + dt / GATE_CALM) : Math.max(0, this.fade - dt / GATE_CALM);
      this.show(this.fade);
      return this.fade !== to;
    }
    const to = goal ? GATE_TIME : 0;
    if (this.t === to) return false;
    this.t = goal ? Math.min(to, this.t + dt) : Math.max(0, this.t - dt * GATE_SHUT);
    this.fade = this.t / GATE_TIME;
    this.show();
    return this.t !== to;
  }

  // calm を渡すと、全部をその濃さで重ねるだけにする
  show(calm = null) {
    const t = this.t, ramp = (a, b) => THREE.MathUtils.smoothstep(t, a, b);
    const { portal, frame, lines, sign, pad } = this.parts;
    const ink = (o, k) => { o.material.opacity = calm ?? k; o.visible = o.material.opacity > 0.002; };
    // 筐体の画面と上の板
    const lit = calm ?? ramp(0, 0.25);
    this.screen.color.setScalar(0.3 + lit * 0.7);
    this.marquee.color.setScalar(0.45 + lit * 0.55);
    // 光の点 → 横線 → 窓が縦に開く
    const wide = ramp(0.1, 0.28), tall = ramp(0.28, 0.52);
    this.beam.visible = calm === null && t > 0 && t < 0.6;
    this.beam.scale.set(0.05 + wide * 1.61, Math.max(0.05 - wide * 0.03, tall * 1.9), 1);
    this.beam.material.opacity = ramp(0, 0.06) * (1 - ramp(0.28, 0.56) * 0.85) * (1 - ramp(0.5, 0.6));
    this.window.scale.set(1.66, Math.max(0.02, tall * 1.9), 1);
    ink(this.window, ramp(0.28, 0.36) * (1 - ramp(0.56, 0.78)));
    if (calm !== null) this.window.visible = false;
    // 枠 → 縁に光が走る → 渦 → 看板 → コントローラー
    ink(frame, ramp(0.5, 0.7));
    this.run.value = calm === null ? THREE.MathUtils.clamp((t - 0.55) / 0.4, 0, 1) : 1;
    ink(lines, this.run.value > 0 ? 1 : 0);
    ink(portal, ramp(0.55, 0.8));
    ink(sign, ramp(0.86, 1.0));
    ink(this.spill, ramp(0.55, 1.1) * 0.5);
    if (calm !== null) this.spill.material.opacity *= 0.5;
    ink(pad, ramp(1.02, GATE_TIME));
  }
}

// 部屋のゲートの前の床の点（ゲートから見た位置）を、部屋の座標にする
const roomGatePoint = (sign, x, z) => {
  const s = Math.sin(sign.rotation.y), c = Math.cos(sign.rotation.y), gz = z + ROOM_GATE.z;
  return { x: sign.position.x + x * c + gz * s, z: sign.position.z - x * s + gz * c };
};

// ゲートのワープ発火領域。筐体の右の、渦に触れる所だけ
function inRoomGateTrigger(sign, pos) {
  const p = toGateLocal(sign, pos.x, pos.z, ROOM_GATE.z);
  return p.x > -0.42 && p.x < 0.54 && p.z > 0 && p.z < 0.42;
}

// 手順1: 部屋のゲートの当たり判定を grid.solid に足す（筐体、左右の枠、渦の奥）。閉じているときは近くに誰もいないので、いつも同じにしておく
export function blockRoomGate(grid, sign) {
  if (!sign || !sign.visible) return grid;
  const step = grid.cellSize * 0.5;
  const fill = (x0, x1, z0, z1) => {
    for (let lx = x0; lx <= x1 + 1e-6; lx += step) {
      for (let lz = z0; lz <= z1 + 1e-6; lz += step) {
        const p = roomGatePoint(sign, lx, lz), k = grid.index(p.x, p.z);
        if (k >= 0) grid.solid[k] = 1;
      }
    }
  };
  fill(-1.08, -0.42, 0, 0.96); // 筐体と、その裏の左の枠
  fill(0.60, 0.91, 0, 0.20);   // 右の枠
  fill(-0.42, 0.60, 0, 0.05);  // 渦の奥
  grid.finish();
  return grid;
}

const CAB_INK = new THREE.Color();

export class Arcade {
  static async load({ data, furniture }) {
    const sign = furniture.get('sign_game_01');
    if (!sign || !data) throw new Error('gate sign or arcade.json missing');
    const template = await loadModel(GATE_MODEL, () => {});
    const roomGate = new RoomGate(await loadModel(ROOM_GATE_MODEL, () => {}));
    // 渦テクスチャの回転中心を (0.5, 0.5) に設定
    let portalTex = null;
    template.traverse(o => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m.name === 'M_gate_portal' && m.map) {
          portalTex = m.map;
          portalTex.center.set(0.5, 0.5);
        }
      }
    });

    // 手順1: 部屋の看板の Mesh は残し、見えない箱＋子のゲートモデルに差し替える
    const oldGeo = sign.geometry, oldMaterial = sign.material;
    const boxGeo = new THREE.BoxGeometry(2.2, 1.3, ROOM_GATE.depth).translate(0, 1.5, ROOM_GATE.z + ROOM_GATE.depth / 2);
    boxGeo.computeBoundingBox();
    sign.geometry = boxGeo;
    sign.material = new THREE.MeshBasicMaterial({ visible: false });
    // 模様替えで壁に付けるときに使う（editor.js）。看板（厚さ0.05m）より厚い分に、壁の横レールや柱に食い込まないための、手前へ2cmを足す
    sign.userData.thick = ROOM_GATE.depth - 0.05 + 0.02 * 2;
    sign.userData.reach = 0.5;
    // 床に立つ物なので、高さは床のまま変えない（layout.js、editor.js）
    const oldY = sign.position.y;
    sign.userData.fixed = true;
    sign.position.y = 0;
    const undo = () => {
      sign.remove(roomGate.model);
      sign.geometry = oldGeo;
      sign.material = oldMaterial;
      delete sign.userData.thick;
      delete sign.userData.reach;
      sign.userData.fixed = false;
      sign.position.y = oldY;
      oldGeo.computeBoundingBox();
    };
    try {
      roomGate.model.position.set(0, 0, ROOM_GATE.z);
      sign.add(roomGate.model);
      return Object.assign(new Arcade({ data, sign, template, portalTex, roomGate }), { undo });   // undo：元の看板に戻す
    } catch (error) { undo(); throw error; }
  }

  constructor({ data, sign, template, portalTex, roomGate }) {
    Object.assign(this, { data, sign, template, portalTex, roomGate });
    this.inPlaza = false;
    this.warping = false;
    this.warp = null;
    this.cooldown = 0;
    this.details = null;
    this.plazaRoom = null;
    this.plazaGrid = null;
    this.returnGate = null;
    this.warpEl = document.getElementById('warp');
    this.hoops = Array.from({ length: 4 }, () => this.warpEl?.appendChild(document.createElement('i')));   // くぐるときに、手前へ通りすぎる光の枠
    this.lights = Infinity;        // 広場の明かりがつき始めてからの秒数。Infinity はつき終わり
  }

  // Walker・Sway・Details などが揃った後に広場と移動ハンドラをつなぐ
  attach(ctx) {
    this.ctx = ctx;
    const built = buildPlaza({
      world: ctx.world,
      data: this.data,
      template: this.template,
      room: ctx.room,
      camera: ctx.camera,
      calm: ctx.calm,
      say: ctx.say
    });
    Object.assign(this, built);
    if (this.playGates.length) this.play = new ArcadePlay({ controls: ctx.controls, onLeave: (game, played) => this.leavePlay(game, played) });
  }

  // 初めて広場に入るときに引っかからないよう、部屋にいるあいだに、絵と描き方を1つずつ間をあけて用意しておく
  async warm(renderer) {
    const { world, camera } = this.ctx, maps = new Set(), rest = () => new Promise(done => setTimeout(done, 60));
    for (const root of [this.group, ...this.gateMap.values()]) {
      root.traverse(o => { for (const m of [o.material].flat()) if (m?.map) maps.add(m.map); });
      await renderer.compileAsync(root, camera, world);
      await rest();
    }
    for (const map of maps) { if (this.inPlaza) return; renderer.initTexture(map); await rest(); }
  }

  // ゲームで遊んでいるあいだ true。部屋は描かない（main.js）
  get playing() { return !!this.play?.playing; }

  // 確認でやめたとき、ゲームから戻ったとき。ゲートの中にいるか、遊んだあとなら、ゲートの前に外向きで立つ
  leavePlay({ gate: at }, played) {
    const { walker, wake } = this.ctx;
    if (played || inGateTrigger(at, walker)) {
      const yaw = at.rotation.y;
      walker.place({ x: at.position.x + Math.sin(yaw) * 1.9, z: at.position.z + Math.cos(yaw) * 1.9, yaw: Math.atan2(-Math.sin(yaw), -Math.cos(yaw)), pitch: -0.04 });
    }
    this.cooldown = 0.5;
    wake();
  }

  // 近くにある、遊べるゲート。「遊ぶ」のボタンを出し、中に入ったら確認の画面を出す
  stepPlay(eye, ready) {
    if (!this.play || this.play.busy) return;
    let offer = null;
    if (ready) for (const game of this.playGates) {
      const { gate } = game, p = toGateLocal(gate, eye.x, eye.z), d = Math.hypot(p.x, p.z), turn = eye.yaw - gate.rotation.y;
      if (p.z <= 0 || d > PLAY_NEAR) continue;
      if (this.cooldown <= 0 && inGateTrigger(gate, eye)) { this.play.ask(game); return; }
      if ((Math.sin(turn) * p.x + Math.cos(turn) * p.z) / d > PLAY_FACE) offer = game;
    }
    this.play.near(offer);
  }

  block(grid) { return blockRoomGate(grid, this.sign); }

  // 部屋の渦の約1.8m手前に、ゲートを背にして立つ位置（開く距離の中、ワープする所の外）
  returnSpot() {
    const yaw = this.sign.rotation.y;
    const backYaw = Math.atan2(Math.sin(yaw + Math.PI), Math.cos(yaw + Math.PI));
    return {
      ...roomGatePoint(this.sign, ROOM_GATE.x, 1.9),
      yaw: backYaw,
      pitch: -0.04
    };
  }

  // 広場で、正面1.2m以内にいる、入れるゲート（なければ null）。入口をふさがないよう、説明カードを消す
  clearGate(pos) {
    return [this.returnGate, ...this.playGates.map(p => p.gate)].find(gate => inGateClearZone(gate, pos)) || null;
  }

  // 入れるゲートの正面1.2m以内か（部屋のゲートまたは広場の戻るゲート）
  nearEntrance(pos) {
    return this.inPlaza
      ? inGateClearZone(this.returnGate, pos, 0)
      : inGateClearZone(this.sign, pos, ROOM_GATE.z + ROOM_GATE.depth - 0.61);
  }

  // 広場に着く位置。戻るゲートの前の左右1mの中で、先にいる人からいちばん離れた所を選ぶ。混んでいるときは、1mずつ前の列に立つ
  arrivalSpot() {
    const { start } = this.plazaRoom, others = this.ctx.others('plaza');
    let best = null, wide = -1;
    for (let row = 0; row < 4 && wide < 0.9; row++) {
      for (let i = 0; i < 24; i++) {
        const x = start.x + Math.random() * 2 - 1, z = start.z - row;
        if (!this.plazaGrid.isFree(x, z)) continue;
        const gap = Math.min(1.1, ...others.map(p => Math.hypot(p.x - x, p.z - z)));
        if (gap > wide) { wide = gap; best = { x, z }; }
      }
    }
    return { ...start, ...best };
  }

  // 移動演出の開始
  startWarp(toPlaza) {
    if (this.warping || !this.ctx) return;
    const { controls, calm, wake } = this.ctx;
    this.warping = true;
    controls.release();
    controls.enabled = false;
    const total = calm.matches ? WARP_CALM_TOTAL : toPlaza ? WARP_TOTAL : BACK_TOTAL;
    const cover = calm.matches ? WARP_CALM_COVER : toPlaza ? WARP_COVER : BACK_COVER;
    this.warp = { toPlaza, t: 0, total, cover, swapped: false, calm: calm.matches };
    // 光は、画面の中で渦が見えている所から広がる
    const gate = toPlaza ? this.sign : this.returnGate, at = new THREE.Vector3(gate.position.x, 0.95, gate.position.z).project(this.ctx.camera), side = v => Math.max(15, Math.min(85, v));
    const seen = at.z < 1 && Math.abs(at.x) < 3;
    this.warpEl?.style.setProperty('--x', `${seen ? side(50 + at.x * 50) : 50}%`);
    this.warpEl?.style.setProperty('--y', `${seen ? side(50 - at.y * 50) : 50}%`);
    this.renderWarp();
    wake();
  }

  // 光の面。前半は渦の所から丸く広がり、後半はまん中が開いて先の景色が見える
  renderWarp() {
    const el = this.warpEl, w = this.warp;
    if (!el) return;
    el.hidden = !w;
    if (!w) return;
    const { smoothstep } = THREE.MathUtils, rush = (u, k = 3) => (Math.exp(k * Math.min(1, u)) - 1) / (Math.exp(k) - 1);   // 近づくほど速く大きくなる
    el.classList.toggle('calm', w.calm);
    if (w.calm) { el.style.opacity = (w.swapped ? 1 - smoothstep(w.t, w.cover, w.total) : smoothstep(w.t, 0, w.cover)).toFixed(3); return; }
    el.classList.toggle('open', w.swapped);
    el.style.opacity = w.swapped ? 1 : smoothstep(w.t, 0, 0.12).toFixed(3);
    el.style.setProperty('--r', `${((w.swapped ? rush((w.t - w.cover) / Math.min(WARP_OPEN, w.total - w.cover), 1.4) : 0.06 + 0.94 * rush(w.t / w.cover)) * 150).toFixed(2)}vmax`);
    this.hoops.forEach((hoop, i) => {
      const q = (w.t / w.cover * WARP_COVER - i * 0.12) / 0.26, on = q > 0 && q < 1;
      hoop.style.opacity = on ? Math.min(1, q * 4, (1 - q) * 3).toFixed(3) : 0;
      if (on) hoop.style.transform = `translate(-50%,-50%) scale(${(0.12 * Math.exp(3.4 * q)).toFixed(4)})`;
    });
  }

  swapWorld(toPlaza) {
    const { walker, room, getRoomGrid, world, page, sway, roomDetails, onSwap } = this.ctx;
    roomDetails.clear();
    this.details?.clear();
    sway.rest();

    this.inPlaza = toPlaza;
    if (toPlaza) {
      walker.grid = this.plazaGrid;
      walker.room = this.plazaRoom;
      walker.place(this.arrivalSpot());
      world.background.setHex(PLAZA_BG);
      page.add('in-arcade');
      if (!this.warp?.calm) { this.lights = -LIGHTS_WAIT; this.setLights(this.lights); }
    } else {
      walker.grid = getRoomGrid();
      walker.room = room;
      walker.place(this.returnSpot());
      this.roomGate.snap(true);   // 開いた状態のゲートから出てくる
      world.background.setHex(ROOM_BG);
      page.remove('in-arcade');
      this.lights = Infinity;
      this.setLights(LIT);
    }
    onSwap(toPlaza);
  }

  // 広場の明かりを、手前から順につける。つき終わるまで true
  stepLights(dt) {
    if (this.lights === Infinity) return false;
    const was = this.lights;
    this.lights += dt;
    if (was < 0 && this.lights >= 0) cue('plaza-lights', this.returnGate.position);
    if (this.lights >= LIGHTS_END) this.lights = Infinity;
    this.setLights(this.lights === Infinity ? LIT : this.lights);
    return true;
  }

  // 広場の筐体。いちばん近い1台だけ、画面が明るくなる
  stepCabinets(dt, eye) {
    let near = null, best = CAB_NEAR, busy = false;
    for (const c of this.cabs.list) { const d = Math.hypot(c.x - eye.x, c.z - eye.z); if (d < best) { best = d; near = c; } }
    this.cabs.list.forEach((c, i) => {
      const goal = c === near ? 1 : 0;
      if (goal && !c.on) cue('cabinet-on', c, { key: i });
      c.on = !!goal;
      if (c.t === goal) return;
      c.t = this.ctx.calm.matches ? goal : goal ? Math.min(1, c.t + dt / CAB_TIME) : Math.max(0, c.t - dt / CAB_TIME);
      this.cabs.mesh.setColorAt(i, CAB_INK.setScalar(CAB_DIM + (goal ? flick(c.t * 0.25) : c.t) * (1.15 - CAB_DIM)));
      this.cabs.mesh.instanceColor.needsUpdate = busy = true;
    });
    return busy;
  }

  // 毎フレーム呼ばれる。{ busy, wait } を返す
  step(dt, { eye, canWalk, view = null }) {
    let busy = false;
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);

    // 部屋のゲートの開け閉め。自分の距離だけで決める。「視点を選ぶ」でゲームを見ているあいだは、離れていても開けておく
    if (!this.inPlaza && !this.warping) {
      const far = Math.hypot(eye.x - this.sign.position.x, eye.z - this.sign.position.z);
      const goal = this.sign.visible && (view === this.sign.name || far < (this.roomGate.goal ? GATE_CLOSE : GATE_OPEN));
      busy = this.roomGate.step(dt, goal, !!this.ctx?.calm?.matches);
    }

    // 1. 移動の演出中
    if (this.warping && this.warp) {
      const w = this.warp;
      w.t += dt;
      if (!w.swapped && w.t >= w.cover) {
        w.swapped = true;
        this.swapWorld(w.toPlaza);
      }
      if (w.t >= w.total) {
        this.warping = false;
        this.warp = null;
        this.cooldown = 0.5;
        this.renderWarp();
        this.ctx.onWarpEnd();
      } else {
        this.renderWarp();
        busy = true;
      }
    } else if (canWalk && this.cooldown <= 0) {
      // 2. ゲートへ歩いて入ったか判定
      if (!this.inPlaza && this.sign.visible && this.roomGate.open && inRoomGateTrigger(this.sign, eye)) {
        this.startWarp(true);
        busy = true;
      } else if (this.inPlaza && inGateTrigger(this.returnGate, eye, 0)) {
        this.startWarp(false);
        busy = true;
      }
    }

    this.stepPlay(eye, this.inPlaza && canWalk && !this.warping);
    if (this.inPlaza) { busy = this.stepLights(dt) || busy; busy = this.stepCabinets(dt, eye) || busy; }

    // 3. 渦テクスチャの回転（prefers-reduced-motion では回さない）
    let wait = 0;
    const swirl = this.inPlaza ? this.portalTex : this.roomGate.t > 0 ? this.roomGate.portalTex : null;
    if (swirl && !this.ctx?.calm?.matches) {
      swirl.rotation = (swirl.rotation - dt * 0.9) % (Math.PI * 2);
      wait = PORTAL_WAIT;
    }

    return { busy, wait };
  }
}
