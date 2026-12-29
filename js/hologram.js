import * as THREE from 'three';

// 活動の掲示板。真ん中の机のノートPCから、光の板が浮かび上がる。載せる内容は activities.json に書く
const NAME = '活動の掲示板';
const OPEN = 2.2, CLOSE = 2.8;                 // 歩くとき、この距離（m）で開き、この距離で閉じる
const TIME = 0.8, SHUT = 2.2;                  // 開く秒数と、閉じるときの速さ（倍）
const DIM = 0.45, DIM_TIME = 0.3;              // 専用の視点で、板の後ろの部屋を暗くする濃さと秒数
const GLOW = 14;                               // 光のゆらぎを変える回数（1秒あたり）
const SMALL = [1.0, 0.6], BIG = [1.7, 1.05];   // 板の大きさ（m）。閉じているときと、開いたとき
const LIFT = 0.08;                             // 机から板の下端までの高さ（m）
const HINGE = -0.17, LEAN = 0.24, LID = 0.38;  // ノートPCの画面の付け根の位置、倒す角度、高さ
const CYAN = '#7FEBFF', RED = '#FF5A6E', PURPLE = '#B06BFF', WHITE = '#F4FAFF';
// ウィンドウの置き場所。[横, 高さ, 手前へ, 大きさ, 濃さ]。前の3つに並ぶのは最新が右（縦長の画面では上）で、
// 送ると1つずつ次の場所へ移る。前の3つの外は、半透明で後ろに控える場所と、その先の見えない場所
const FIRST = -2;                              // 下の並びの、最初の場所の番号。0が最新側、2が古い側
const PLACES = {
  wide: { size: [0.52, 0.52], at: [[0.1, 0.72, 0.01, 0.5, 0], [0.27, 0.73, 0.016, 0.62, 0.5], [0.503, 0.485, 0.055, 1, 1], [0, 0.445, 0.08, 1, 1], [-0.503, 0.5, 0.045, 1, 1], [-0.26, 0.72, 0.016, 0.62, 0.5], [-0.1, 0.72, 0.01, 0.5, 0]] },
  tall: { size: [1.5, 0.21], at: [[0, 0.75, 0.01, 0.88, 0], [0, 0.765, 0.016, 0.93, 0.5], [-0.025, 0.72, 0.045, 1, 1], [0.025, 0.525, 0.07, 1, 1], [-0.015, 0.33, 0.095, 1, 1], [0, 0.265, 0.016, 0.93, 0.5], [0, 0.28, 0.01, 0.88, 0]] }
};
const KINDS = { 学び舎: CYAN, 会議: PURPLE, 開発: CYAN, イベント: RED };
const FONT = '"Zen Kaku Gothic New","Hiragino Sans","Yu Gothic UI",Meiryo,sans-serif';

const clamp = v => Math.max(0, Math.min(1, v)), mix = (a, b, t) => a + (b - a) * t;
const span = (t, a, b) => { const u = clamp((t - a) / (b - a)); return 1 - (1 - u) ** 3; };     // a秒からb秒で 0→1
const cut = (v, max) => (typeof v === 'string' ? [...v.trim()].slice(0, max).join('') : '');
const dateText = d => { const [y, m, day] = d.split('-'); return `${y}年${+m}月${+day}日`; };

// 公開してよいものだけを、新しい順に
export function readActivities(data) {
  return (Array.isArray(data?.items) ? data.items : [])
    .filter(v => v?.public === true && KINDS[v.kind] && /^\d{4}-\d{2}-\d{2}$/.test(v.date))
    .map(v => ({ id: cut(v.id, 60), date: v.date, kind: v.kind, title: cut(v.title, 20), body: cut(v.body, 120) }))
    .filter(v => v.title)
    .sort((a, b) => b.date.localeCompare(a.date));
}

// ---- 絵。長さは 1mm = 1 で描く ----
function picture(w, h, density, paint) {
  const c = document.createElement('canvas'), k = density / 1000;
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  const g = c.getContext('2d');
  g.scale(k, k);
  g.lineCap = g.lineJoin = 'round';
  g.blur = v => { g.shadowBlur = v * k; };      // にじみだけは画素で決まるので、換算する
  paint(g, w, h);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}
const line = (...p) => { const q = new Path2D(); p.forEach(([x, y], i) => (i ? q.lineTo(x, y) : q.moveTo(x, y))); return q; };
const round = (x, y, w, h, r) => { const q = new Path2D(); q.roundRect(x, y, w, h, r); return q; };
const ring = (x, y, r) => { const q = new Path2D(); q.arc(x, y, r, 0, 7); return q; };
const bevel = (x, y, w, h, c) => { const q = line([x + c, y], [x + w - c, y], [x + w, y + c], [x + w, y + h - c], [x + w - c, y + h], [x + c, y + h], [x, y + h - c], [x, y + c]); q.closePath(); return q; };

// 光る線。外側のにじみ、色、白い芯の順に重ねる
function neon(g, path, color, width, blur = 26) {
  g.save();
  g.strokeStyle = g.shadowColor = color;
  g.lineWidth = width;
  g.globalAlpha = 0.75; g.blur(blur); g.stroke(path);
  g.globalAlpha = 1; g.blur(blur * 0.4); g.stroke(path);
  g.blur(0); g.strokeStyle = 'rgba(255,255,255,.62)'; g.lineWidth = width * 0.38; g.stroke(path);
  g.restore();
}
function fitFont(g, text, size, max, weight) { do { g.font = `${weight} ${size}px ${FONT}`; size *= 0.95; } while (g.measureText(text).width > max && size > 12); return size / 0.95; }
function wrap(g, text, max, count) {
  const words = 'Segmenter' in Intl ? [...new Intl.Segmenter('ja', { granularity: 'word' }).segment(text)].map(s => s.segment) : [...text], lines = [''];
  for (const word of words) {
    const now = lines[lines.length - 1];
    if (now && g.measureText(now + word).width > max && !/^[、。」』】）！？]/.test(word)) lines.push(word); else lines[lines.length - 1] += word;
  }
  if (lines.length > count) { lines.length = count; let s = lines[count - 1]; while (s && g.measureText(`${s}…`).width > max) s = s.slice(0, -1); lines[count - 1] = `${s}…`; }
  return lines;
}
function hexes(g, w, h, r, color) {
  g.strokeStyle = color; g.lineWidth = 2;
  const dx = r * Math.sqrt(3), dy = r * 1.5;
  for (let j = 0; j * dy < h + r; j++) for (let i = 0; i * dx < w + dx; i++) {
    const x = i * dx + (j % 2) * dx / 2, y = j * dy;
    g.stroke(line(...[-1, 0, 1, 2].map(k => [x + Math.sin(k * Math.PI / 3) * r, y - Math.cos(k * Math.PI / 3) * r])));   // 隣と重ならない3辺だけ
  }
}

const PAD = 60;       // 光のにじみが切れないように、線の絵のまわりに空ける幅
function paintGlass(g, w, h) {
  g.clip(round(0, 0, w, h, 95));
  const f = g.createLinearGradient(0, 0, w, h);
  f.addColorStop(0, 'rgba(9,20,48,.76)'); f.addColorStop(0.5, 'rgba(8,14,38,.7)'); f.addColorStop(1, 'rgba(24,12,46,.76)');
  g.fillStyle = f; g.fillRect(0, 0, w, h);
  for (const [x, y, c] of [[0, h * 0.5, 'rgba(255,90,110,.2)'], [w, h * 0.5, 'rgba(176,107,255,.2)'], [w * 0.5, 0, 'rgba(127,235,255,.17)'], [w * 0.5, h, 'rgba(255,90,110,.16)']]) {
    const r = g.createRadialGradient(x, y, 0, x, y, 520);
    r.addColorStop(0, c); r.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = r; g.fillRect(0, 0, w, h);
  }
  hexes(g, w, h, 62, 'rgba(127,205,255,.13)');
  // 斜めに入る、ガラスの照り
  const s = g.createLinearGradient(0, 0, w * 0.75, h);
  s.addColorStop(0.2, 'rgba(255,255,255,0)'); s.addColorStop(0.32, 'rgba(255,255,255,.07)'); s.addColorStop(0.36, 'rgba(255,255,255,.02)'); s.addColorStop(0.5, 'rgba(255,255,255,0)');
  g.fillStyle = s; g.fillRect(0, 0, w, h);
}
function paintLines(g, W, H) {
  const w = W - PAD * 2, h = H - PAD * 2;
  g.translate(PAD, PAD);
  const e = g.createLinearGradient(0, 0, w, h);
  e.addColorStop(0, CYAN); e.addColorStop(0.55, '#8fa4ff'); e.addColorStop(1, PURPLE);
  g.save(); g.strokeStyle = e; g.shadowColor = '#6fc8ff'; g.blur(20); g.lineWidth = 5; g.stroke(round(3, 3, w - 6, h - 6, 93)); g.restore();
  // 角の太い線
  const a = 52, r = 62, long = 175, tall = 150;
  for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const X = v => (sx > 0 ? v : w - v), Y = v => (sy > 0 ? v : h - v), q = new Path2D();
    q.moveTo(X(a), Y(a + r + tall)); q.lineTo(X(a), Y(a + r)); q.quadraticCurveTo(X(a), Y(a), X(a + r), Y(a)); q.lineTo(X(a + r + long), Y(a));
    neon(g, q, CYAN, 12, 34);
    const px = X(118), py = Y(122);
    neon(g, line([px - 19, py], [px + 19, py]), PURPLE, 5, 14); neon(g, line([px, py - 19], [px, py + 19]), PURPLE, 5, 14);
  }
  // 左右の赤い線と、回路のような線
  for (const s of [1, -1]) {
    const X = v => (s > 0 ? v : w - v);
    neon(g, line([X(52), 360], [X(52), h - 350]), RED, 11, 34);
    neon(g, line([X(46), 296], [X(46), 318], [X(78), 352], [X(78), h - 342], [X(46), h - 308], [X(46), h - 286]), RED, 5, 18);
    neon(g, ring(X(46), 288, 8), RED, 5, 14); neon(g, ring(X(46), h - 278, 8), RED, 5, 14);
    neon(g, line([X(306), 58], [X(352), 58], [X(384), 92], [X(452), 92]), RED, 6, 18); neon(g, ring(X(296), 58, 9), RED, 5, 14);
    neon(g, line([X(210), 146], [X(330), 146], [X(364), 118], [X(452), 118]), PURPLE, 6, 18); neon(g, ring(X(200), 146, 9), PURPLE, 5, 14);
  }
  neon(g, line([430, h - 46], [w - 430, h - 46]), RED, 10, 34);
  neon(g, line([330, h - 84], [430, h - 84], [470, h - 46]), PURPLE, 6, 18); neon(g, ring(320, h - 84, 9), PURPLE, 5, 14);
  neon(g, line([w - 330, h - 84], [w - 430, h - 84], [w - 470, h - 46]), PURPLE, 6, 18); neon(g, ring(w - 320, h - 84, 9), PURPLE, 5, 14);
}
function paintTitle(g, W, H) {
  const m = 45, w = W - m * 2, h = H - m * 2;
  g.translate(m, m);
  g.fillStyle = 'rgba(8,16,44,.93)'; g.fill(bevel(0, 0, w, h, 34));
  const f = g.createLinearGradient(0, 0, 0, h);
  f.addColorStop(0, 'rgba(127,235,255,.2)'); f.addColorStop(0.5, 'rgba(127,235,255,.03)'); f.addColorStop(1, 'rgba(255,90,110,.16)');
  g.fillStyle = f; g.fill(bevel(0, 0, w, h, 34));
  neon(g, bevel(4, 4, w - 8, h - 8, 32), RED, 5, 22);
  // 上下の線は、まん中だけ水色に切り替わる
  for (const y of [4, h - 4]) {
    g.fillStyle = '#0a1430'; g.fillRect(w * 0.25, y - 8, w * 0.5, 16);
    neon(g, line([w * 0.29, y], [w * 0.71, y]), CYAN, 7, 24);
    for (const x of [w * 0.27, w * 0.73]) neon(g, ring(x, y, 2), RED, 4, 12);
  }
  for (const [x, y] of [[40, 40], [w - 40, 40], [40, h - 40], [w - 40, h - 40]]) { neon(g, line([x - 9, y], [x + 9, y]), CYAN, 3, 8); neon(g, line([x, y - 9], [x, y + 9]), CYAN, 3, 8); }
  g.textAlign = 'center'; g.textBaseline = 'middle';
  fitFont(g, NAME, 108, w - 130, 900);
  g.fillStyle = g.shadowColor = CYAN;
  g.globalAlpha = 0.85; g.blur(38); g.fillText(NAME, w / 2, h * 0.53);
  g.globalAlpha = 1; g.blur(12); g.fillText(NAME, w / 2, h * 0.53);
  g.blur(0); g.fillStyle = '#E6FCFF'; g.fillText(NAME, w / 2, h * 0.53);
}
// 小さな窓の形。上に細い帯がある
function paintWindow(g, w, h, color, bar, solid) {
  const box = round(3, 3, w - 6, h - 6, 24);
  g.save(); g.clip(box);
  const f = g.createLinearGradient(0, 0, w, h);
  f.addColorStop(0, `rgba(44,70,112,${solid})`); f.addColorStop(0.5, `rgba(24,38,78,${solid})`); f.addColorStop(1, `rgba(34,30,78,${solid})`);
  g.fillStyle = f; g.fillRect(0, 0, w, h);
  const s = g.createLinearGradient(0, 0, w, h);           // ガラスの照り
  s.addColorStop(0.1, 'rgba(255,255,255,0)'); s.addColorStop(0.3, 'rgba(255,255,255,.1)'); s.addColorStop(0.34, 'rgba(255,255,255,.02)'); s.addColorStop(0.6, 'rgba(255,255,255,0)');
  g.fillStyle = s; g.fillRect(0, 0, w, h);
  g.globalAlpha = 0.26; g.fillStyle = color; g.fillRect(0, 0, w, bar);
  g.globalAlpha = 0.8; g.fillRect(0, bar - 2, w, 3);
  g.restore();
  g.save(); g.strokeStyle = color; g.shadowColor = color; g.blur(12); g.lineWidth = 4; g.stroke(box); g.restore();
  g.strokeStyle = 'rgba(255,255,255,.3)'; g.lineWidth = 2; g.stroke(round(9, 9, w - 18, h - 18, 19));      // ガラスの厚み
  g.save(); g.fillStyle = g.shadowColor = color; g.blur(10); g.globalAlpha = 0.8;                          // 右下の、紙の角の折れ
  g.fill(line([w - 38, h - 12], [w - 12, h - 38], [w - 38, h - 38])); g.restore();
  const y = bar / 2, r = Math.min(9, bar * 0.2), pin = g.createRadialGradient(w / 2 + 28, y - 4, 1, w / 2 + 32, y, 13);
  pin.addColorStop(0, '#fff'); pin.addColorStop(0.5, '#a9b4c6'); pin.addColorStop(1, '#4a5368');           // 留め具
  g.fillStyle = pin; g.fill(ring(w / 2 + 32, y, 11));
  g.strokeStyle = CYAN; g.lineWidth = 3;
  g.stroke(line([w - 104, y + r * 0.6], [w - 88, y + r * 0.6])); g.strokeRect(w - 72, y - r, r * 2, r * 2);
  g.strokeStyle = RED; g.stroke(line([w - 38, y - r], [w - 38 + r * 2, y + r])); g.stroke(line([w - 38 + r * 2, y - r], [w - 38, y + r]));
}
function paintCard(item, wide, first) {
  return (g, w, h) => {
    const color = KINDS[item.kind], bar = wide ? 58 : 56, x = wide ? 48 : 34, max = w - x * 2;
    paintWindow(g, w, h, color, bar, 0.88);
    g.textBaseline = 'middle';
    g.font = `900 ${wide ? 32 : 38}px ${FONT}`;
    const tag = g.measureText(item.kind).width;
    g.fillStyle = color; g.fill(round(22, 10, tag + 32, bar - 20, 10));
    g.fillStyle = '#0a1330'; g.fillText(item.kind, 38, bar / 2 + 2);
    g.fillStyle = WHITE; g.font = `700 ${wide ? 28 : 36}px ${FONT}`; g.fillText(item.date.slice(5).replace('-', '/'), tag + 74, bar / 2 + 2);
    if (first) {
      g.fillStyle = RED; g.fill(round(w / 2 + 52, 12, 76, bar - 24, 8));
      g.fillStyle = '#fff'; g.font = `900 28px ${FONT}`; g.fillText('最新', w / 2 + 62, bar / 2 + 2); g.fillStyle = WHITE;
    }
    g.shadowColor = 'rgba(127,235,255,.6)';
    if (!wide) { fitFont(g, item.title, 76, max, 900); g.blur(10); g.fillText(item.title, x, bar + (h - bar) / 2 + 2); return; }
    g.textBaseline = 'top';
    g.font = `900 48px ${FONT}`; g.blur(9);
    const title = wrap(g, item.title, max, 3);
    title.forEach((t, i) => g.fillText(t, x, bar + 28 + i * 60));
    g.blur(0);
    const y = bar + 42 + title.length * 60;
    g.fillStyle = color; g.fillRect(x, y, 90, 4);
    g.font = `500 32px ${FONT}`; g.fillStyle = '#D5E3F5';
    wrap(g, item.body, max, Math.max(1, Math.floor((h - y - 90) / 46))).forEach((t, i) => g.fillText(t, x, y + 22 + i * 46));
    g.textAlign = 'right'; g.font = `700 26px ${FONT}`; g.fillStyle = color; g.fillText('押すと全文 ›', w - x, h - 46);
  };
}
function paintBlank(g, w, h) {
  paintWindow(g, w, h, CYAN, 64, 0.93);
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = WHITE; g.font = `900 100px ${FONT}`; g.fillText('準備中', w / 2, h / 2 + 30);
}
// 奥に置く飾りの窓。文字やグラフに見えるものは描かない
const paintDecor = color => (g, w, h) => {
  paintWindow(g, w, h, color, 40, 0.5);
  neon(g, ring(w / 2, h / 2 + 20, Math.min(w, h) * 0.2), color, 4, 12);
  for (const s of [-1, 1]) neon(g, line([w / 2 + s * 24, h / 2 + 20], [w / 2 + s * w * 0.36, h / 2 + 20]), color, 3, 9);
};
// 板の下に並ぶボタンと、何件目かの表示。まわりの EDGE は、光がにじむ分と、押しやすくするための余白
const EDGE = 25;
const paintButton = (text, color, size) => (g, W, H) => {
  g.translate(EDGE, EDGE);
  const w = W - EDGE * 2, h = H - EDGE * 2;
  g.fillStyle = 'rgba(10,20,50,.94)'; g.fill(bevel(0, 0, w, h, 22));
  neon(g, bevel(3, 3, w - 6, h - 6, 20), color, 5, 18);
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = WHITE; g.shadowColor = color; g.blur(10);
  fitFont(g, text, size, w - 30, 900); g.fillText(text, w / 2, h / 2 + 3);
};
const paintCount = (text, back, size) => (g, W, H) => {
  g.fillStyle = 'rgba(10,20,50,.94)'; g.fill(bevel(EDGE, EDGE - 6, W - EDGE * 2, H - EDGE * 2 + 12, 18));      // 後ろの赤い線と重ならないように
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = WHITE; g.shadowColor = CYAN; g.blur(8);
  fitFont(g, text, size, W - 30, 700); g.fillText(text, W / 2, back ? H * 0.36 : H / 2);
  if (back) { fitFont(g, '最新へ戻る', size * 0.86, W - 30, 900); g.fillStyle = CYAN; g.fillText('最新へ戻る', W / 2, H * 0.7); }
};
function paintNews(item) {
  return (g, w, h) => {
    g.textAlign = 'center'; g.textBaseline = 'middle';
    if (!item) { g.fillStyle = WHITE; g.font = `900 110px ${FONT}`; g.fillText('準備中', w / 2, h / 2); return; }
    g.font = `900 40px ${FONT}`;
    g.fillStyle = RED; g.fill(round(w / 2 - 66, 0, 132, 58, 12));
    g.fillStyle = '#fff'; g.fillText('最新', w / 2, 31);
    g.font = `900 78px ${FONT}`; g.shadowColor = 'rgba(127,235,255,.7)'; g.blur(12); g.fillStyle = WHITE;
    const lines = wrap(g, item.title, w - 20, 2);
    lines.forEach((t, i) => g.fillText(t, w / 2, 58 + (h - 58) / 2 + (i - (lines.length - 1) / 2) * 98));
  };
}
// 机やキーボードに落ちる、水色と赤紫の光
function shine(g, w, h, strength) {
  for (const [x, y, r, c] of [[0.27, 0.45, 0.33, '127,235,255'], [0.5, 0.75, 0.3, '255,90,140'], [0.74, 0.5, 0.33, '190,107,255']]) {
    g.save(); g.translate(x * w, y * h); g.scale(1, h / w * 1.5);
    const f = g.createRadialGradient(0, 0, 0, 0, 0, r * w);
    f.addColorStop(0, `rgba(${c},${strength})`); f.addColorStop(1, `rgba(${c},0)`);
    g.fillStyle = f; g.fillRect(-w, -w * 2, w * 2, w * 4); g.restore();
  }
}
function paintBase(g, w, h) {
  const f = g.createLinearGradient(0, 0, w, h);
  f.addColorStop(0, '#b9bec6'); f.addColorStop(0.5, '#d5d9df'); f.addColorStop(1, '#a4a9b3');
  g.fillStyle = f; g.fillRect(0, 0, w, h);
  g.fillStyle = '#22252c'; g.fill(round(42, 34, w - 84, 178, 10));
  const rows = [14, 14, 13, 12], left = 50, width = w - 100;
  rows.forEach((n, j) => { for (let i = 0; i < n; i++) { const k = width / n; g.fillStyle = '#0b0d12'; g.fill(round(left + i * k + 2, 41 + j * 33, k - 4, 28, 5)); g.fillStyle = 'rgba(255,255,255,.09)'; g.fillRect(left + i * k + 6, 43 + j * 33, k - 12, 2); } });
  [1, 1, 1.3, 5.6, 1.3, 1, 1, 1].reduce((x, k) => { const u = width / 13.2; g.fillStyle = '#0b0d12'; g.fill(round(x + 2, 173, k * u - 4, 30, 5)); return x + k * u; }, left);
  g.fillStyle = 'rgba(80,86,98,.35)'; g.fill(round(w / 2 - 112, 232, 224, 142, 12));
  g.fillStyle = '#c6cbd2'; g.fill(round(w / 2 - 110, 234, 220, 138, 11));
}
function paintScreen(g, w, h) {
  g.fillStyle = '#07090f'; g.fillRect(0, 0, w, h);
  g.clip(round(14, 14, w - 28, h - 28, 8));
  const f = g.createLinearGradient(0, 0, 0, h);
  f.addColorStop(0, '#132a55'); f.addColorStop(0.6, '#1c2a66'); f.addColorStop(1, '#4a2a72');
  g.fillStyle = f; g.fillRect(0, 0, w, h);
  hexes(g, w, h, 34, 'rgba(127,205,255,.2)');
  shine(g, w, h * 1.2, 0.35);
}

// ---- 材質 ----
const flat = (map, more = {}) => new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, ...more });
// 枠の線。下のまん中から両側へ、光が走る。裏から見たときは薄くする
const lineMaterial = map => new THREE.ShaderMaterial({
  uniforms: { map: { value: map }, run: { value: 0 }, rest: { value: 0.7 }, power: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D map; uniform float run, rest, power; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(map, vUv);
      float s = abs(atan(vUv.x - 0.5, 0.5 - vUv.y)) / 3.14159265;
      float head = run * 1.25, on = smoothstep(head, head - 0.12, s), hot = run > 0.0 && run < 1.0 ? exp(-pow((s - head + 0.06) * 14.0, 2.0)) : 0.0;
      float a = mix(rest, 1.0, on) * power * (gl_FrontFacing ? 1.0 : 0.5);
      gl_FragColor = vec4(mix(c.rgb, vec3(1.0), hot * 0.6), c.a * min(1.0, a + hot * 0.5));
      #include <colorspace_fragment>
    }`,
  transparent: true, depthWrite: false, side: THREE.DoubleSide
});
const slab = (w, d, h, r) => {          // 角の丸い薄い板。上の面が y=h
  const s = new THREE.Shape(), x = w / 2, y = d / 2;
  s.moveTo(-x + r, -y); s.lineTo(x - r, -y); s.quadraticCurveTo(x, -y, x, -y + r); s.lineTo(x, y - r); s.quadraticCurveTo(x, y, x - r, y);
  s.lineTo(-x + r, y); s.quadraticCurveTo(-x, y, -x, y - r); s.lineTo(-x, -y + r); s.quadraticCurveTo(-x, -y, -x + r, -y);
  return new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 5 }).rotateX(-Math.PI / 2);
};
const plain = color => new THREE.MeshBasicMaterial({ color });

const PAGE = '<p class="board-tag"></p><h2 id="board-title"></h2><p class="board-date"></p><p class="board-body"></p><button type="button" class="board-close" aria-label="とじる">×</button>';

export class Hologram {
  constructor({ world, table, items, canvas, camera, furniture, calm, ready, locked, pause, redraw, say }) {
    Object.assign(this, { table, items, canvas, camera, furniture, calm, ready, locked, pause, redraw, say });
    this.t = 0; this.dim = 0; this.open = false; this.clock = 0; this.sets = {};
    this.shift = this.to = 0;                  // いくつ古いほうへ送ったか。今の位置と、行き先
    this.last = Math.max(0, items.length - 3);
    this.group = new THREE.Group();            // 机の子にすると、歩ける場所の計算に入ってしまうので、部屋に直接置いて机に合わせる
    this.group.name = 'activity-board';
    world.add(this.group);
    this.top = table.geometry.boundingBox.max.y;
    this.makeLaptop();
    this.makeBoard();
    this.makeDim();
    this.makeDialog();
    this.listen();
    this.follow();
    this.place();
  }

  // 載せる内容を入れ替える（操作盤で書いた記事が届いたとき）。作ってあったウィンドウは片づけ、次に開くときに作り直す
  change(items) {
    if (JSON.stringify(items) === JSON.stringify(this.items)) return;
    this.items = items;
    this.last = Math.max(0, items.length - 3);
    this.shift = this.to = 0;
    for (const set of Object.values(this.sets)) {
      set.traverse(o => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
      this.group.remove(set);
    }
    this.sets = {};
    if (this.set) { this.set = this.cards(this.camera.aspect > 1); this.fill(this.set); this.count(this.set); }   // 開いているときは、すぐに作り直す
    this.news.material.map.dispose();
    this.news.material.map = picture(880, 300, 1100, paintNews(items[0]));
    this.place();
    if (this.open) this.tell();
    this.redraw();
  }

  add(parent, geometry, material, order = 0, at = [0, 0, 0]) {
    const m = new THREE.Mesh(geometry, material);
    m.renderOrder = order; m.position.set(...at);
    parent.add(m);
    return m;
  }

  makeLaptop() {
    const g = this.laptop = new THREE.Group(), face = paint => new THREE.MeshBasicMaterial({ map: paint });
    this.add(g, slab(0.6, 0.4, 0.014, 0.022), [plain('#aab0ba'), plain('#7d838e')], 0, [0, 0.003, 0]);
    // 上の面は、銀色の板、キー、照り返しを1枚の絵にまとめる
    this.add(g, new THREE.PlaneGeometry(0.584, 0.384).rotateX(-Math.PI / 2), face(picture(584, 384, 1500, paintBase)), 0, [0, 0.0185, 0]);
    this.keyShine = this.add(g, new THREE.PlaneGeometry(0.584, 0.384).rotateX(-Math.PI / 2), flat(picture(584, 384, 500, (c, w, h) => shine(c, w, h, 0.62))), 11, [0, 0.02, 0]);
    const lid = this.lid = new THREE.Group();
    lid.position.set(0, 0.016, HINGE);
    lid.rotation.x = -LEAN;
    this.add(lid, slab(0.6, LID, 0.009, 0.022).rotateX(Math.PI / 2), [plain('#9ba1ac'), plain('#747a85')], 0, [0, LID / 2, 0]);
    this.screen = this.add(lid, new THREE.PlaneGeometry(0.586, LID - 0.014), face(picture(586, 366, 1200, paintScreen)), 0, [0, LID / 2, 0.011]);
    g.add(lid);
    // 机に落ちる光と、影
    const w = 1.74, d = 0.58;
    this.add(this.group, new THREE.PlaneGeometry(0.78, 0.54).rotateX(-Math.PI / 2), flat(picture(780, 540, 250, (c, W, H) => { c.fillStyle = 'rgba(20,22,40,.42)'; c.shadowColor = 'rgba(20,22,40,.6)'; c.blur(70); c.fill(round(110, 90, W - 220, H - 180, 30)); })), 10.2, [0, 0.0015, 0]);
    this.deskShine = this.add(this.group, new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), flat(picture(w * 1000, d * 1000, 400, (c, W, H) => shine(c, W, H, 0.6))), 10.4, [0, 0.0025, 0]);
    // 専用の視点では、白い机も少し暗くして、照り返しを見せる
    this.deskShade = this.add(this.group, new THREE.PlaneGeometry(1.8, 0.6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x0b0f22, transparent: true, opacity: 0, depthWrite: false }), 10.1, [0, 0.001, 0]);
    // マウスとノート
    this.add(this.group, new THREE.SphereGeometry(1, 16, 7, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ map: picture(100, 100, 640, (c, W, H) => { const f = c.createLinearGradient(0, 0, 0, H); f.addColorStop(0, '#f7f8fb'); f.addColorStop(0.55, '#dfe2ea'); f.addColorStop(1, '#8f94a6'); c.fillStyle = f; c.fillRect(0, 0, W, H); }) }), 0, [0.45, 0.001, 0.1]).scale.set(0.034, 0.026, 0.056);
    const note = this.add(this.group, slab(0.17, 0.23, 0.014, 0.008), [plain('#4b5570'), plain('#e9e6dc')], 0, [0.68, 0.001, 0.02]);
    note.rotation.y = -0.2;
    this.group.add(g);
  }

  makeBoard() {
    const [w, h] = BIG, p = PAD / 1000 * 2;
    this.panel = new THREE.Group();
    this.group.add(this.panel);
    this.glass = this.add(this.panel, new THREE.PlaneGeometry(w, h), flat(picture(w * 1000, h * 1000, 700, paintGlass), { side: THREE.DoubleSide }), 12);
    this.lines = this.add(this.panel, new THREE.PlaneGeometry(w + p, h + p), lineMaterial(picture((w + p) * 1000, (h + p) * 1000, 1050, paintLines)), 14, [0, 0, 0.004]);
    this.title = this.add(this.group, new THREE.PlaneGeometry(0.89, 0.29), flat(picture(890, 290, 1500, paintTitle)), 20);
    this.news = this.add(this.group, new THREE.PlaneGeometry(0.88, 0.3), flat(picture(880, 300, 1100, paintNews(this.items[0]))), 15);
    // ノートPCの画面から、板の下端へ伸びる光
    const beam = new THREE.BufferGeometry(), y0 = 0.05, y1 = LIFT + 0.34;
    beam.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.26, y0, HINGE, 0.26, y0, HINGE, -0.8, y1, 0.01, 0.8, y1, 0.01]), 3));
    const c = new THREE.Color(CYAN), q = new THREE.Color(PURPLE);
    beam.setAttribute('color', new THREE.BufferAttribute(new Float32Array([c.r, c.g, c.b, 0.75, q.r, q.g, q.b, 0.75, c.r, c.g, c.b, 0, q.r, q.g, q.b, 0]), 4));
    beam.setIndex([0, 1, 2, 2, 1, 3]);
    this.beam = this.add(this.group, beam, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }), 11.5);
  }

  // ウィンドウの入れ物。横長の画面では3枚を横に、縦長では縦に、少しずつ重ねて並べる。重なるのは文字のない端だけ
  cards(wide) {
    const key = wide ? 'wide' : 'tall';
    if (this.sets[key]) return this.sets[key];
    const set = new THREE.Group(), [w, h] = PLACES[key].size;
    set.userData = { key, wide, cards: new Map(), decor: [], nav: [], geometry: new THREE.PlaneGeometry(w, h) };
    this.group.add(set);
    if (!this.items.length) {
      const m = this.add(set, new THREE.PlaneGeometry(0.8, 0.42), flat(picture(800, 420, 1200, paintBlank)), 16);
      m.userData = { x: 0, y: 0.46, z: 0.05, late: 0.36, alpha: 1 };
      set.userData.decor.push(m);
    }
    if (this.last) this.makeNav(set);
    else (wide ? [[-0.24, 0.72, 0.4, 0.26, PURPLE], [0.27, 0.74, 0.36, 0.24, CYAN], [0.25, 0.2, 0.38, 0.22, PURPLE]] : [[-0.55, 0.62, 0.42, 0.3, PURPLE], [0.56, 0.36, 0.42, 0.32, CYAN]]).forEach(([x, y, dw, dh, color], i) => {
      const m = this.add(set, new THREE.PlaneGeometry(dw, dh), flat(picture(dw * 1000, dh * 1000, 700, paintDecor(color))), 13);
      m.userData = { x, y, z: 0.014 + i * 0.005, late: 0.3, alpha: 0.55 };
      set.userData.decor.push(m);
    });
    return (this.sets[key] = set);
  }

  // 件数が増えても重くならないよう、今の場所の前後にあるウィンドウだけを作り、離れたものは片づける
  fill(set) {
    const { cards, wide, key, geometry } = set.userData, [w, h] = PLACES[key].size;
    for (const [i, m] of cards) if (i < this.shift - 4 || i > this.shift + 7) {
      m.material.map.dispose(); m.material.dispose(); set.remove(m); cards.delete(i);
    }
    for (let i = Math.max(0, Math.ceil(this.shift + FIRST)); i <= Math.min(this.items.length - 1, this.shift + 4); i++) {
      if (cards.has(i)) continue;
      const m = this.add(set, geometry, flat(picture(w * 1000, h * 1000, 1200, paintCard(this.items[i], wide, i === 0))));
      m.userData = { item: this.items[i] };
      this.renderer?.initTexture(m.material.map);
      cards.set(i, m);
    }
  }

  // 左のボタンで新しいほうへ、右のボタンで古いほうへ送る。まん中は何件目かの表示で、押すと最新へ戻る
  makeNav(set) {
    const { wide, nav } = set.userData, size = wide ? 46 : 64, [w, h, x, middle] = wide ? [0.37, 0.15, 0.39, 0.38] : [0.52, 0.2, 0.56, 0.6], e = EDGE;
    const put = (dw, dx, paint, data) => {
      const m = this.add(set, new THREE.PlaneGeometry(dw, h), flat(picture(dw * 1000, h * 1000, wide ? 1400 : 1000, paint)), 19);
      m.userData = { x: dx, y: 0.1, z: 0.06, late: 0.5, ...data };
      nav.push(m);
      return m;
    };
    put(w, -x, paintButton('‹ 新しい', CYAN, size), { by: -1 });
    put(w, x, paintButton('古い ›', CYAN, size), { by: 1 });
    set.userData.count = put(middle, 0, () => {}, { by: 0, size: [middle * 1000, h * 1000, size * 0.8] });
  }

  // 何件目かの表示を、送った先に合わせて書きなおす
  count(set) {
    const m = set.userData.count;
    if (!m || m.userData.at === this.to) return;
    m.userData.at = this.to;
    const [w, h, size] = m.userData.size;
    m.material.map.dispose();
    m.material.map = picture(w, h, set.userData.wide ? 1400 : 1000, paintCount(`${this.to + 1}〜${this.to + 3} / 全${this.items.length}件`, this.to > 0, size));
  }

  // by だけ送る。0 は最新へ戻る
  slide(by) {
    const to = by ? Math.max(0, Math.min(this.last, this.to + by)) : 0;
    if (to === this.to) return;
    // 遠くから最新へ戻るときは、途中を全部通らず、近くから滑りこませる
    if (!by && this.shift > 6) this.shift = 6;
    this.to = to;
    this.tell();
    this.redraw();
  }

  tell() {
    const list = this.items.slice(this.to, this.to + 3);
    this.say(`${NAME}。${list.length ? `全${this.items.length}件。${list.map(v => `${v.kind}。${v.title}。${v.body}`).join(' ')}` : '準備中'}`);
  }

  // 専用の視点で部屋を暗く見せる面。板の後ろの壁に、床と天井の分をつなげて、境目が見えないようにする
  makeDim() {
    const y = -this.top, shape = [[y + 0.02, 1.9, 0], [y + 0.02, -0.36, 1], [y + 2.68, -0.36, 1], [y + 2.68, 2.6, 0]], at = [], color = [], index = [];
    shape.forEach(([py, pz, a], i) => { for (const x of [-9, 9]) { at.push(x, py, pz); color.push(0.01, 0.012, 0.03, a); } if (i) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1); });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(color, 4)); g.setIndex(index);
    this.shade = this.add(this.group, g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }), 10);
    this.shade.frustumCulled = false;
  }

  makeDialog() {
    const box = this.box = document.createElement('dialog');
    box.id = 'board';
    box.setAttribute('aria-labelledby', 'board-title');
    box.innerHTML = PAGE;
    this.aim = document.createElement('i');    // マウスの矢印が消えているときの、画面の中央の印
    this.aim.id = 'board-aim';
    this.aim.hidden = true;
    document.body.append(box, this.aim);
    box.querySelector('.board-close').onclick = () => box.close();
    box.addEventListener('click', e => { if (e.target === box) box.close(); });
    box.addEventListener('keydown', e => e.stopPropagation());       // 部屋を歩く操作にキーを渡さない
    box.addEventListener('close', () => { this.resume?.(); this.resume = null; });
  }

  show(item) {
    const $ = name => this.box.querySelector(name);
    $('.board-tag').textContent = item.kind;
    this.box.style.setProperty('--tag', KINDS[item.kind]);
    $('h2').textContent = item.title;
    $('.board-date').textContent = dateText(item.date);
    $('.board-body').textContent = item.body;
    if (this.box.open) return;
    this.resume = this.pause();
    this.box.showModal();
  }

  // 見回すドラッグと区別し、ほとんど動かさずに押したときだけ開く
  listen() {
    let down = null;
    this.canvas.addEventListener('pointerdown', e => { down = { id: e.pointerId, x: e.clientX, y: e.clientY, at: performance.now(), locked: this.locked() }; });
    this.canvas.addEventListener('pointerup', e => {
      const d = down;
      down = null;
      if (!d || d.id !== e.pointerId || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8 || performance.now() - d.at > 500) return;
      const hit = this.pick(d.locked ? this.center() : e);
      if (hit?.item) this.show(hit.item); else if (hit) this.slide(hit.by);
    });
    this.canvas.addEventListener('pointermove', e => {
      if (e.pointerType !== 'mouse' || e.buttons || this.locked()) return;
      const on = !!this.pick(e);
      if (on !== this.over) { this.over = on; this.canvas.style.cursor = on ? 'pointer' : ''; }
    });
    document.addEventListener('pointerlockchange', () => this.showAim());
  }

  center() { const r = this.canvas.getBoundingClientRect(); return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }; }

  showAim() {
    this.aim.hidden = !(this.open && this.items.length && this.locked());
    if (!this.aim.hidden) this.aim.classList.toggle('on', !!this.pick(this.center()));
  }

  pick(e) {
    if (!this.open || this.t < TIME * 0.7 || !this.group.visible || !this.ready()) return null;
    const r = this.canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), this.camera);
    const { cards, nav } = this.set.userData, able = m => m.visible && m.material.opacity > 0.1 && !(m.userData.by === 0 && !this.to) && !m.userData.off;
    const hit = ray.intersectObjects([...nav, ...cards.values()].filter(able), false)[0];
    if (!hit) return null;
    const front = ray.intersectObjects([...this.furniture.values()].filter(f => f.visible), false)[0];
    if (front && front.distance < hit.distance) return null;
    const { item, by, spot } = hit.object.userData;
    // 後ろに控えている半透明のウィンドウを押したときは、そちらを前へ出す
    return !item ? { by } : spot < -0.5 ? { by: -1 } : spot > 2.5 ? { by: 1 } : { item };
  }

  // 机の今の位置と向きに合わせる
  follow() {
    const { table, group } = this;
    group.visible = table.visible;
    group.position.set(table.position.x, table.position.y + this.top, table.position.z);
    group.rotation.y = table.rotation.y;
  }

  // 「視点を選ぶ」に出す場所。板が画面に収まり、部屋からはみ出さない立ち位置を、押されるたびに計算する
  view(fov, bounds, isFree) {
    if (!this.table.visible) return null;
    this.follow();
    const { x, y: top, z } = this.group.position, tan = Math.tan(THREE.MathUtils.degToRad(fov / 2)), aspect = this.camera.aspect, look = top + 0.55;
    const far = Math.max(aspect > 1 ? 0.84 / tan : 0, (aspect > 1 ? 0.98 : 0.9) / (tan * aspect)) + 0.05;
    let best = null, score = Infinity;
    for (const turn of [0, 0.2, -0.2, 0.4, -0.4]) for (const k of [1, 0.92, 1.12, 0.84, 0.75, 0.65]) {
      const a = this.table.rotation.y + turn, px = x + Math.sin(a) * far * k, pz = z + Math.cos(a) * far * k;
      if (px < bounds.minX + 0.2 || px > bounds.maxX - 0.2 || pz < bounds.minZ + 0.2 || pz > bounds.maxZ - 0.2) continue;
      const s = Math.abs(turn) * 1.5 + Math.abs(Math.log(k)) * 3 + (isFree(px, pz) ? 0 : 0.12);
      if (s < score) { score = s; best = { x: px, z: pz }; }
    }
    best ||= { x: x + Math.sin(this.table.rotation.y) * far * 0.6, z: z + Math.cos(this.table.rotation.y) * far * 0.6 };
    const dx = x - best.x, dz = z - best.z, y = top + 0.72;
    return { id: 'board', name: NAME, x: best.x, y, z: best.z, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(look - y, Math.hypot(dx, dz)) };
  }

  // 近くて、正面に見えているか。開く境目と閉じる境目をずらし、境目で開閉をくり返さないようにする
  near(eye) {
    const { x, z } = this.group.position, a = this.group.rotation.y, dx = x - eye.x, dz = z - eye.z, d = Math.hypot(dx, dz) || 1;
    const front = -(Math.sin(a) * dx + Math.cos(a) * dz) / d, facing = (-Math.sin(eye.yaw) * dx - Math.cos(eye.yaw) * dz) / d;
    return this.open ? d < CLOSE && front > 0 : d < OPEN && front > 0.2 && facing > 0.6;
  }

  // 模様替えのときなど、すぐに閉じた形へ戻す
  rest() { this.t = this.dim = this.shift = this.to = 0; this.setOpen(false); this.place(); }

  setOpen(on) {
    if (on === this.open) return;
    this.open = on;
    if (!on) { this.canvas.style.cursor = ''; this.over = false; }
    if (on) this.tell(); else this.say('');
  }

  // view：専用の視点なら 'on'、ほかの視点なら 'off'、歩いているときは null
  // 2：動いている、1：光のゆらぎだけ、0：描き直さなくてよい
  step(dt, { eye, view, active }) {
    this.follow();
    this.setOpen(active && this.group.visible && (view ? view === 'on' : this.near(eye)));
    this.showAim();
    const wide = this.camera.aspect > 1, dark = this.open && view === 'on' ? 1 : 0, goal = this.open ? TIME : 0;
    if (this.t !== goal) this.t = this.calm.matches ? goal : this.open ? Math.min(goal, this.t + dt) : Math.max(0, this.t - dt * SHUT);
    if (this.dim !== dark) this.dim = this.calm.matches ? dark : dark ? Math.min(1, this.dim + dt / DIM_TIME) : Math.max(0, this.dim - dt / DIM_TIME);
    this.clock = Math.floor(performance.now() / 1000 * GLOW) / GLOW;
    if (!this.t) this.shift = this.to = 0;       // 閉じたら、次は最新から
    if (this.shift !== this.to) {
      this.shift += (this.to - this.shift) * (this.calm.matches ? 1 : 1 - Math.exp(-dt * 9));
      if (Math.abs(this.to - this.shift) < 0.003) this.shift = this.to;
    }
    if (this.t > 0) { this.set = this.cards(wide); this.fill(this.set); this.count(this.set); }
    this.place();
    if (this.t !== goal || this.dim !== dark || this.shift !== this.to) return 2;
    return this.open && !this.calm.matches ? 1 : 0;
  }

  // 初めて開くときに引っかからないよう、部屋を読みこむあいだに、絵と描き方を用意しておく
  warm(renderer, scene) {
    this.renderer = renderer;
    const set = this.cards(this.camera.aspect > 1);
    this.fill(set); this.count(set);
    this.group.traverse(o => { for (const m of [o.material].flat()) { const map = m?.map || m?.uniforms?.map.value; if (map) renderer.initTexture(map); } });
    renderer.compile(this.group, this.camera, scene);
    this.place();
  }

  // 今の進みぐあい（t 秒）の形にする
  place() {
    const t = this.t, still = this.calm.matches || t === 0;
    const wave = still ? 1 : 0.94 + Math.sin(this.clock * 2.6) * 0.035 + Math.sin(this.clock * 7.1 + 1) * 0.025;
    const lit = span(t, 0, 0.16), grow = span(t, 0.1, 0.42), run = clamp((t - 0.16) / 0.36), name = span(t, 0.28, 0.5), all = clamp(t / TIME);
    const w = mix(SMALL[0], BIG[0], grow), h = mix(SMALL[1], BIG[1], grow), z = mix(-0.07, 0.005, grow);
    this.screen.material.color.setScalar(mix(0.62, 1.5, lit) * wave);
    this.keyShine.material.opacity = mix(0.45, 0.9, lit) * wave;
    this.deskShine.material.opacity = mix(0.4, 0.9, lit) * wave;
    this.beam.material.opacity = (mix(0.2, 0.28, lit) + Math.sin(clamp(t / 0.5) * Math.PI) * 0.7) * wave;
    this.panel.position.set(0, LIFT + h / 2, z);
    this.panel.scale.set(w / BIG[0], h / BIG[1], 1);
    const u = this.lines.material.uniforms;
    u.run.value = run; u.power.value = wave;
    this.title.position.set(0, mix(LIFT + 0.505, LIFT + 0.965, grow), z + mix(0.03, 0.05, name));
    this.title.scale.setScalar(mix(0.78, 0.9, grow));
    this.title.material.color.setScalar(1 + Math.sin(name * Math.PI) * 0.5);
    this.news.position.set(0, LIFT + mix(0.24, 0.45, grow), z + 0.02);
    this.news.material.opacity = 1 - span(t, 0, 0.14);
    this.news.visible = this.news.material.opacity > 0;
    this.shade.material.opacity = this.dim * DIM;
    this.deskShade.material.opacity = this.dim * 0.42;
    this.shade.visible = this.deskShade.visible = this.dim > 0;
    for (const set of Object.values(this.sets)) {
      set.visible = set === this.set && all > 0;
      const { cards, decor, nav, key } = set.userData, at = PLACES[key].at, few = this.items.length === 1 ? 1 : 0;
      const show = (m, x, y, z, late, scale, alpha) => {
        const k = span(t, late, late + 0.24);
        m.visible = k * alpha > 0;
        m.material.opacity = k * alpha;
        m.position.set(x * mix(0.8, 1, k), LIFT + mix(0.4, y, k), mix(-0.03, z, k));
        m.scale.setScalar(scale * mix(0.7, 1, k));
      };
      for (const m of decor) { const d = m.userData; show(m, d.x, d.y, d.z, d.late, 1, d.alpha); }
      for (const m of nav) {
        const d = m.userData;
        d.off = d.by < 0 ? this.to === 0 : d.by > 0 && this.to === this.last;       // その先がないときは、暗くして押せなくする
        m.material.color.setScalar(d.off ? 0.35 : 1);
        show(m, d.x, d.y, d.z, d.late, 1, 1);
      }
      for (const [i, m] of cards) {
        // 隣り合う2つの場所のあいだを、送りぐあいに合わせて動かす
        const spot = i - this.shift + few, f = Math.max(0, Math.min(at.length - 1, spot - FIRST)), a = at[Math.floor(f)], b = at[Math.ceil(f)], v = a.map((n, j) => mix(n, b[j], f % 1));
        m.userData.spot = spot;
        m.renderOrder = v[2] < 0.03 ? 13 + v[2] : 16 + v[2] * 20;                       // 手前のものほど、あとに描く
        show(m, v[0], v[1], v[2], spot < -0.5 || spot > 2.5 ? 0.3 : 0.36 + (set.userData.wide ? 2 - spot : spot) * 0.08, v[3], v[4]);
      }
    }
  }
}
