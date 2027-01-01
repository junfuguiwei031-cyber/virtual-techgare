import * as THREE from 'three';
import { loadModel } from './room.js';

// 作品の展示。本の乗った棚の上に作品を並べ、押すと回して見られる。本を押すと資料の入口が開く。
// 並べる作品と本のリンク先は works.json に書く
const NEAR = 3.4, LOAD = 5.5;                 // この距離（m）で、ボタンを出す・作品を読み込む
const LIMIT = 512 * 1024;                     // 1作品の大きさの上限（0.5MB）
const FINE = 5 * 1024 * 1024;                 // 細かい版（works.json の fine）の上限。「作品を見る」で開いたときだけ読む
const TOP = 1.212, FRONT = 0.05;              // 棚の上の高さと、奥行きの中での位置（m）
const SPOTS = [0.69, 0.5, 0.31, 0.12];        // 作品を置く場所。左から順（m）
const BOOKS = { x: 0.04, y: 1.35, z: -0.4, w: 0.2, h: 0.3, d: 0.78 };
const TALL = 0.2, WIDE = 0.15;                // 棚に置くときの、高さと幅の上限（m）
const MOST = 0.19;                            // works.json の wide で広げられる幅の上限（m）。作品の間かくと同じなので、となりとぶつからない
const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'];

const PAGE = `
<div class="works-stage"><canvas tabindex="0" aria-label="作品の3Dモデル。ドラッグか左右の矢印キーで回せます"></canvas><p class="works-wait" aria-live="polite"></p>
<div class="works-zoom"><button type="button" data-zoom="0.8" aria-label="近づける">＋</button><button type="button" data-zoom="1.25" aria-label="遠ざける">−</button></div></div>
<div class="works-text"><p class="works-tag"></p><h2 id="works-title"></h2><p class="works-maker"></p><p class="works-summary"></p><p class="works-detail"></p>
<a class="works-link" target="_blank" rel="noopener noreferrer"></a>
</div>
<div class="works-foot"><div class="works-row"><button type="button" class="works-prev" aria-label="前の作品">前</button><span class="works-count"></span><button type="button" class="works-next" aria-label="次の作品">次</button></div>
<button type="button" class="works-close">閉じる</button></div>`;

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
function readLink(v) {
  try { const u = new URL(v); return u.protocol === 'https:' && u.hostname === 'drive.google.com' ? u.href : ''; } catch { return ''; }
}

const FILE = /^works\/[\w-]+\.glb$/;
// base は、3Dモデルが置いてある場所。空ならこのページと同じ場所。fine（細かい版）と wide（棚での幅）は、なくてよい
function readWorks(list, base = '') {
  return (Array.isArray(list) ? list : []).map(w => ({
    title: text(w?.title, 30), maker: text(w?.maker, 30), status: text(w?.status, 12), summary: text(w?.summary, 40), detail: text(w?.detail, 200), model: text(w?.model, 120),
    fine: FILE.test(text(w?.fine, 120)) ? base + text(w.fine, 120) : '', wide: Number.isFinite(w?.wide) ? Math.min(MOST, Math.max(WIDE, w.wide)) : WIDE
  })).filter(w => w.title && FILE.test(w.model)).map(w => ({ ...w, model: base + w.model, sample: !base && w.model.startsWith('works/sample_') }));
}
// 作品専用の置き場所から一覧を読む。読めなくても、部屋と見本はそのまま使える
async function readPublished(base) {
  if (!base) return [];
  try {
    const res = await fetch(`${base}works.json`, { cache: 'no-cache', signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(res.status);
    return readWorks((await res.json()).works, base);
  } catch (error) { console.warn('works', base, error); return []; }
}

export class Works {
  constructor({ furniture, sign, canvas, camera, calm, ready, locked, pause, redraw }) {
    Object.assign(this, { furniture, sign, canvas, camera, calm, ready, locked, pause, redraw });
    this.list = [];
    this.books = {};
    this.models = new Map();
    this.fines = new Map();
    this.queue = Promise.resolve();
    this.hits = [];
    this.close = false;
    this.aimed = null;                         // 印か矢印が合っている作品の番号（本は 'books'）。motion.js が使う
  }

  async open(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    const data = await res.json();
    this.shelf = [...this.furniture.values()].find(f => f.userData.object === data.shelf);
    if (!this.shelf) throw new Error(`棚が見つかりません: ${data.shelf}`);
    // 公開された作品を先に並べ、見本は棚に空きがあるときだけ残す
    const own = readWorks(data.works), more = await readPublished(data.published);
    const real = [...more, ...own.filter(w => !w.sample)];
    this.list = [...real, ...own.filter(w => w.sample).slice(0, Math.max(0, SPOTS.length - real.length))];
    this.books = { title: text(data.books?.title, 30), body: text(data.books?.body, 200), link: readLink(data.books?.link) };
    this.furnish();
    this.makeBar();
    this.makeDialog();
    this.listen();
  }

  // 台と、押せる範囲を棚に取り付ける。棚を動かすと一緒に動く
  furnish() {
    this.stand = new THREE.Group();
    const count = Math.min(this.list.length, innerWidth <= 640 ? 3 : SPOTS.length);   // スマホでは3つまで並べる
    const base = new THREE.BoxGeometry(0.16, 0.014, 0.16), wood = new THREE.MeshBasicMaterial({ color: 0xa8661a });
    const zone = (x, y, z, w, h, d, index) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d));
      m.position.set(x, y, z);
      m.visible = false;                         // 見えないが、押したかどうかの判定に使う
      m.userData.index = index;
      this.stand.add(m);
      this.hits.push(m);
    };
    this.spots = SPOTS.slice(0, count).map((z, i) => {
      const spot = new THREE.Group();
      spot.position.set(FRONT, TOP, z);
      spot.rotation.y = Math.PI / 2;
      const plate = new THREE.Mesh(base, wood);
      plate.position.y = 0.007;
      plate.scale.x = plate.scale.z = Math.min(0.186 / 0.16, this.list[i].wide / WIDE);   // となりの台と重ならない所まで
      spot.add(plate);
      this.stand.add(spot);
      zone(FRONT, TOP + 0.13, z, 0.2, 0.28, 0.188, i);
      return spot;
    });
    zone(BOOKS.x, BOOKS.y, BOOKS.z, BOOKS.w, BOOKS.h, BOOKS.d, 'books');
    this.shelf.add(this.stand);
  }

  // くわしく見る画面用の明かり。部屋の中では、アバター用の明かり（people.js）が作品も照らす
  lights() {
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(2, 3, 1.5);
    return [new THREE.HemisphereLight(0xffffff, 0xb5a994, 2.2), sun, sun.target];
  }

  makeBar() {
    this.bar = document.createElement('div');
    this.bar.id = 'works-bar';
    this.bar.setAttribute('role', 'group');
    this.bar.setAttribute('aria-label', '作品の展示');
    const add = (label, key, act) => {
      const b = document.createElement('button');
      b.type = 'button';
      const hint = document.createElement('kbd');
      hint.className = 'keys';
      hint.textContent = key;
      b.append(label, hint);
      b.onclick = act;
      this.bar.append(b);
    };
    if (this.list.length) add('作品を見る', 'F', () => this.show(0));
    add('本を開く', 'B', () => this.show('books'));
    this.bar.hidden = true;
    this.aim = document.createElement('i');      // マウスの矢印が消えているときの、画面の中央の印
    this.aim.id = 'works-aim';
    this.aim.hidden = true;
    document.body.append(this.bar, this.aim);
  }

  makeDialog() {
    const box = this.box = document.createElement('dialog');
    box.id = 'works';
    box.setAttribute('aria-labelledby', 'works-title');
    box.innerHTML = PAGE;
    document.body.append(box);
    const $ = this.$ = name => box.querySelector(`.works-${name}`);
    $('close').onclick = () => box.close();
    $('prev').onclick = () => this.show((this.index + this.list.length - 1) % this.list.length);
    $('next').onclick = () => this.show((this.index + 1) % this.list.length);
    box.addEventListener('click', e => { if (e.target === box) box.close(); });
    box.addEventListener('close', () => { cancelAnimationFrame(this.frame); this.frame = 0; this.resume?.(); this.resume = null; });
    // 開いているあいだ、部屋を歩く操作にキーを渡さない
    box.addEventListener('keydown', e => {
      e.stopPropagation();
      const turn = { ArrowLeft: -0.25, ArrowRight: 0.25 }[e.key];
      if (!turn || this.index === 'books') return;
      e.preventDefault();
      this.turn(turn, 0);
    });
    const view = $('stage').querySelector('canvas');
    let from = null;
    view.addEventListener('pointerdown', e => { from = [e.clientX, e.clientY]; view.setPointerCapture(e.pointerId); });
    view.addEventListener('pointermove', e => {
      if (!from) return;
      this.turn((e.clientX - from[0]) * 0.01, (e.clientY - from[1]) * 0.008);
      from = [e.clientX, e.clientY];
    });
    for (const name of ['pointerup', 'pointercancel']) view.addEventListener(name, () => { from = null; });
    view.addEventListener('wheel', e => { e.preventDefault(); this.zoom(e.deltaY > 0 ? 1.08 : 0.92); }, { passive: false });
    for (const b of box.querySelectorAll('[data-zoom]')) b.onclick = () => this.zoom(+b.dataset.zoom);
    addEventListener('resize', () => { if (box.open) this.paint(); });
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
      if (hit !== null) this.show(hit);
    });
    document.addEventListener('pointerlockchange', () => this.showAim());
    addEventListener('keydown', e => {
      if (!this.close || !this.ready() || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input,textarea')) return;
      if (e.code === 'KeyB') this.show('books');
      else if (e.code === 'KeyF') { const hit = this.locked() ? this.pick(this.center()) : null; if (hit !== null || this.list.length) this.show(hit ?? 0); }
    });
    this.canvas.addEventListener('pointermove', e => {
      if (e.pointerType !== 'mouse' || e.buttons || this.locked()) return;
      const was = this.aimed;
      this.aimed = this.pick(e);
      this.canvas.style.cursor = this.aimed !== null ? 'pointer' : '';
      if (this.aimed !== was) this.redraw();
    });
  }

  // 矢印が消えているときは、画面の中央にある物を調べる
  center() { const r = this.canvas.getBoundingClientRect(); return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }; }

  showAim() {
    this.aim.hidden = !this.close || !this.locked();
    if (!this.aim.hidden) this.aim.classList.toggle('on', (this.aimed = this.pick(this.center())) !== null);
    else if (!this.close || !matchMedia('(hover:hover)').matches) this.aimed = this.pick(this.center());   // 指で歩くときは、画面の中央にある物
  }

  pick(e) {
    if (!this.close || !this.ready() || !this.shelf.visible) return null;
    const r = this.canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), this.camera);
    const hit = ray.intersectObjects(this.hits, false)[0];
    if (!hit) return null;
    // 手前の家具に隠れているときは押せない
    const front = ray.intersectObjects([...this.furniture.values()].filter(f => f.visible && f !== this.shelf), false)[0];
    return front && front.distance < hit.distance ? null : hit.object.userData.index;
  }

  // 棚の近くにいるかを調べる。view は「視点を選ぶ」で見ている場所
  near(eye, view) {
    if (!this.shelf || !this.bar) return;
    const dx = this.shelf.position.x - eye.x, dz = this.shelf.position.z - eye.z, d = Math.hypot(dx, dz);
    const facing = (-Math.sin(eye.yaw) * dx - Math.cos(eye.yaw) * dz) / (d || 1);
    const here = view ? this.furniture.get(view)?.userData.object === this.sign : d < NEAR && facing > 0.6;
    this.close = this.shelf.visible && here;
    this.bar.hidden = !this.close;
    if (!this.close) this.canvas.style.cursor = '';
    this.showAim();
    if (this.shelf.visible && (here || d < LOAD) && !this.filled) this.fill();
  }

  fill() {
    this.filled = true;
    this.spots.forEach((spot, i) => this.model(i).then(m => {
      const item = m.clone(), size = m.userData.size;
      item.scale.setScalar(Math.min(TALL / size.y, this.list[i].wide / Math.max(size.x, size.z)));
      item.position.y = 0.014;
      spot.add(item);
      this.redraw();
    }).catch(error => console.warn('works', error)));
  }

  // 1つずつ順に読み、一度読んだものは使い回す。底の中心を原点にそろえる
  model(i) {
    if (this.models.has(i)) return this.models.get(i);
    const job = this.queue.then(() => this.read(this.list[i].model, LIMIT, '0.5MB'));
    this.queue = job.catch(() => {});
    this.models.set(i, job);
    return job;
  }

  async read(url, limit, label) {
    const raw = await loadModel(url, size => { if (size > limit) throw new Error(`${url}: ${label}を超えています`); });
    const b = new THREE.Box3().setFromObject(raw), c = b.getCenter(new THREE.Vector3()), whole = new THREE.Group();
    if (b.isEmpty()) throw new Error(`${url}: 形がありません`);
    raw.position.sub(new THREE.Vector3(c.x, b.min.y, c.z));
    whole.add(raw);
    whole.userData.size = b.getSize(new THREE.Vector3());
    return whole;
  }

  // 細かい版。棚の作品の読み込みとは別に読む。読めなかったときは、次に開いたときに読み直す
  fine(i) {
    if (this.fines.has(i)) return this.fines.get(i);
    const job = this.read(this.list[i].fine, FINE, '5MB').then(async m => {
      const maps = new Set();
      m.traverse(o => { for (const s of [].concat(o.material || [])) { s.metalness = Math.min(s.metalness, 0.4); for (const k of MAPS) if (s[k]) maps.add(s[k]); } });   // 映りこむ景色がないので、金属のままだと黒くなる
      // 画像の準備を1枚ずつ先に済ませ、入れ替わる瞬間に画面が止まらないようにする
      for (const t of maps) { await t.image?.decode?.().catch(() => {}); this.viewer.renderer.initTexture(t); await new Promise(done => setTimeout(done, 30)); }
      return m;
    });
    this.fines.set(i, job);
    job.catch(() => this.fines.delete(i));
    return job;
  }

  show(index) {
    const $ = this.$, books = index === 'books', w = books ? this.books : this.list[index];
    this.index = index;
    if (!this.box.open) this.resume = this.pause();
    this.box.classList.toggle('books', books);
    $('tag').textContent = books ? '本棚' : w.status;
    this.box.querySelector('h2').textContent = w.title;
    $('maker').textContent = !books && w.maker ? `作った人：${w.maker}` : '';
    $('summary').textContent = books ? w.body : w.summary;
    $('detail').textContent = books ? '' : w.detail;
    const link = $('link'), on = books && !!w.link;
    link.hidden = !books;
    link.textContent = on ? 'Google Driveを開く' : 'リンクは準備中です';
    link.toggleAttribute('data-off', !on);
    if (on) link.href = w.link; else link.removeAttribute('href');
    $('row').hidden = books || this.list.length < 2;
    $('count').textContent = books ? '' : `${index + 1} / ${this.list.length}`;
    if (!this.box.open) this.box.showModal();
    if (books) { cancelAnimationFrame(this.frame); this.frame = 0; } else this.stage(index);
  }

  async stage(index) {
    if (!this.viewer) {
      const renderer = new THREE.WebGLRenderer({ canvas: this.$('stage').querySelector('canvas'), antialias: true, alpha: true });
      const scene = new THREE.Scene(), pivot = new THREE.Group();
      scene.add(pivot, ...this.lights());
      this.viewer = { renderer, scene, pivot, camera: new THREE.PerspectiveCamera(32, 1, 0.01, 50) };
    }
    const v = this.viewer;
    v.pivot.clear();
    Object.assign(v, { yaw: -0.5, pitch: 0.25, far: 1, spin: !this.calm.matches });
    this.$('wait').textContent = '読み込んでいます';
    this.$('wait').classList.remove('more');
    this.paint();
    try {
      const turn = this.opened = {}, m = await this.model(index);
      if (this.index !== index || this.opened !== turn) return;
      this.put(m);
      this.$('wait').textContent = '';
      this.play();
      if (this.list[index].fine) this.refine(index, turn);
    } catch (error) {
      console.warn('works', error);
      if (this.index === index) this.$('wait').textContent = '3Dモデルを読み込めませんでした';
    }
  }

  put(m) {
    const item = m.clone(), size = m.userData.size, s = 1 / size.length();
    item.scale.setScalar(s);
    item.position.y = -size.y * s / 2;
    this.viewer.pivot.clear();
    this.viewer.pivot.add(item);
  }

  // 軽い版を見せたまま細かい版を読み、読めたら、向きと近さはそのままで入れ替える。読めなければ軽い版のまま
  async refine(index, turn) {
    const wait = this.$('wait'), here = () => this.index === index && this.opened === turn;
    wait.textContent = '細かい形を読み込んでいます';
    wait.classList.add('more');
    try {
      const m = await this.fine(index);
      if (here()) { this.put(m); if (this.box.open) this.paint(); }
    } catch (error) { console.warn('works', error); }
    if (here()) { wait.textContent = ''; wait.classList.remove('more'); }
  }

  // さわるまでは、ゆっくり回して見せる
  play() {
    cancelAnimationFrame(this.frame);
    let last = performance.now();
    const step = now => {
      const v = this.viewer;
      this.frame = 0;
      if (!this.box.open || this.index === 'books') return;
      if (v.spin) v.yaw += Math.min(0.1, (now - last) / 1000) * 0.5;
      last = now;
      this.paint();
      if (v.spin) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  turn(x, y) {
    const v = this.viewer;
    v.spin = false;
    v.yaw += x;
    v.pitch = Math.max(-0.6, Math.min(1.3, v.pitch + y));
    this.paint();
  }

  zoom(k) { this.viewer.far = Math.max(0.5, Math.min(1.6, this.viewer.far * k)); this.paint(); }

  paint() {
    const v = this.viewer, c = v?.renderer.domElement;
    if (!v || !c.clientWidth) return;
    v.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    v.renderer.setSize(c.clientWidth, c.clientHeight, false);
    v.camera.aspect = c.clientWidth / c.clientHeight;
    v.camera.position.z = 2.1 * v.far / Math.min(1, v.camera.aspect);
    v.camera.updateProjectionMatrix();
    v.pivot.rotation.set(v.pitch, v.yaw, 0);
    v.renderer.render(v.scene, v.camera);
  }
}
