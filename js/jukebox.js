import * as THREE from 'three';
import { notice } from './notice.js';
import { DRAWER, CASE, DISC, makeCases, shine } from './jukebox-body.js';

// 部屋のジュークボックス。近づくと「曲を選ぶ」が出て、押すと引き出しが開き、CDの箱を選べる。
// 「みんな」で聞く曲は、会話サーバーが持つ（js/online.js の /here に付いて届き、/juke でかける・止める）。this.ours がその様子、this.kind がいま入っている盤の種類
// 流れ（this.state）：rest 閉じている → open 引き出しが出る → pick 選ぶ → load 盤がプレーヤーへ飛ぶ → close 閉じる
const NEAR = 2.1, FACE = 0.7;                 // ボタンを出す距離（m）と、正面を向いている度合い
const FAR = 7, CLOSE = 3.2;                   // 再生中に描く距離（m）。CLOSE より遠いと、描く回数を減らす
const LOOK = 0.6, PICK = 0.36;                // 目線が寄る秒数、箱が持ち上がる秒数
const BIG = 1.4;                              // 持ち上げた箱の大きさ
// 盤をかける流れの時刻（秒）
const AT = { open: [0, 0.3], lidUp: [0.1, 0.42], old: [0.28, 0.84], fly: [0.32, 1.02], shut: [0.92, 1.2], lidDown: [1.04, 1.3], start: 1.28, back: 1.2, drawer: 1.54, eye: 1.5 };
const { clamp, lerp, smoothstep } = THREE.MathUtils;
const span = (t, [a, b]) => smoothstep(t, a, b);
const near = (angle, base) => base + Math.atan2(Math.sin(angle - base), Math.cos(angle - base));
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const WHO = 'techgare-juke-who';              // 前に選んだ「聞く人」
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const X = new THREE.Vector3(1, 0, 0), FLAT = new THREE.Quaternion().setFromAxisAngle(X, -Math.PI / 2);

export const readSongs = data => (Array.isArray(data?.songs) ? data.songs : []).map(s => ({ ...s, id: text(s?.id, 30), title: text(s?.title, 30), note: text(s?.note, 60), file: text(s?.file, 120), cover: text(s?.cover, 120) })).filter(s => s.id && s.title && s.file).slice(0, 7);

export class Jukebox {
  // ready：いま選び始めてよいか、pause：歩く操作を止める（返した関数で戻す）、redraw：描き直す
  constructor({ item, songs, music, canvas, camera, renderer, calm, ready, pause, redraw, screen, entered = () => true, ask = null }) {
    // entered：部屋に入ったか、ask：会話サーバーの /juke に頼む
    Object.assign(this, { item, songs, music, canvas, camera, calm, ready, pause, redraw, screen, entered, ask });
    this.kind = null;                          // 入っている盤。'self' 自分だけ、'all' みんな
    this.ours = null; this.shared = false;     // みんなの曲の様子、いま「みんな」を使えるか
    this.mute = false;                         // みんなの曲を、自分は聞かない
    try { this.all = localStorage.getItem(WHO) === 'all'; } catch { this.all = false; }
    this.parts = item.juke;
    const { list, covers, materials } = makeCases(item, songs.length);
    this.cases = list.map((c, i) => ({ ...c, tilt: -0.1, spin: 0, up: 0 }));
    this.covers = covers;
    try { shine(renderer, [[this.parts.paintMat, 0.3], [this.parts.steelMat, 0.9], [this.parts.clearMat, 1.3], [materials[0], 0.25], [materials[1], 0.7]]); } catch (error) { console.warn('jukebox', error); }
    this.state = 'rest';
    this.index = 0;                            // 選んでいる曲
    this.disc = null;                          // プレーヤーに入っている盤の番号
    this.playing = false;
    this.eye = 0; this.goEye = 0;              // 目線が寄っている度合い
    this.out = 0; this.run = 0; this.goOut = 0; // 引き出しの出ている度合いと速さ
    this.lean = 0; this.leanRun = 0;           // 詰め物の箱のゆれ
    this.side = 0; this.gaze = 0;              // 画面の欄をよける度合い、目線がプレーヤーへ上がる度合い
    this.turn = 0; this.angle = 0; this.glow = 0.5; this.beat = 0;
    this.shift = { x: 0, y: 0 };
    this.makePage();
    this.listen();
    this.pose();
    this.paintBulbs();
  }

  get busy() { return this.state !== 'rest'; }
  get song() { return this.playing ? this.songs[this.disc] : null; }

  cue(name) { const { x, z } = this.item.position; dispatchEvent(new CustomEvent('techgare-sfx', { detail: { name, x, z } })); }

  // ---- 画面の部品 ----
  makePage() {
    const button = (label, act, props = {}) => { const b = el('button', { type: 'button', onclick: act, ...props }); b.append(...[].concat(label)); return b; };
    const key = k => el('kbd', { className: 'keys', textContent: k });
    this.bar = el('div', { id: 'juke-bar', hidden: true },
      button(['曲を選ぶ', key('J')], () => this.show()), this.stopButton = button(['止める', key('K')], () => this.stop(), { className: 'juke-stop', hidden: true }));
    this.stopText = this.stopButton.firstChild;
    this.bar.setAttribute('role', 'group'); this.bar.setAttribute('aria-label', 'ジュークボックス');
    // 左上の札：自分の曲。みんなの曲は、お知らせの札（notice.js）で出す
    this.name = el('p', { id: 'juke-now', hidden: true });
    this.name.setAttribute('role', 'status');
    this.whoButtons = [['自分だけ', false], ['みんな', true]].map(([label_, all]) => button([el('i', { className: 'juke-bulbs' }), label_], () => this.setWho(all)));
    this.who = el('div', { className: 'juke-who', hidden: true }, ...this.whoButtons);
    this.who.setAttribute('role', 'group'); this.who.setAttribute('aria-label', '聞く人');
    this.count = el('p', { className: 'juke-count' });
    this.title = el('h2', { id: 'juke-title' });
    this.note = el('p', { className: 'juke-note' });
    const label = el('div', { className: 'juke-label' }, this.count, this.title, this.note);
    label.setAttribute('aria-live', 'polite');
    const prev = button('', () => this.flip(-1), { className: 'juke-prev' }), next = button('', () => this.flip(1), { className: 'juke-next' });
    prev.setAttribute('aria-label', '前の曲'); next.setAttribute('aria-label', '次の曲');
    this.go = button('この曲をかける', () => this.load(), { className: 'juke-go' });
    this.page = el('div', { id: 'juke', hidden: true }, prev, label, next, this.who, button('閉じる', () => this.close(), { className: 'juke-close' }), this.go, el('small', { textContent: '曲と絵：Geminiで生成' }));
    this.page.setAttribute('role', 'dialog'); this.page.setAttribute('aria-labelledby', 'juke-title');
    document.body.append(this.bar, this.name, this.page);
  }

  write() {
    const s = this.songs[this.index], on = this.playing && this.disc === this.index;
    this.count.textContent = `${this.index + 1} / ${this.songs.length}${on ? '　再生中' : ''}`;
    this.title.textContent = s.title;
    this.note.textContent = s.note;
    const all = this.forAll;
    this.go.textContent = all ? 'みんなでかける' : on && this.kind === 'self' ? 'はじめからかける' : 'この曲をかける';
    this.who.hidden = !this.shared;
    this.page.classList.toggle('with-who', this.shared);
    this.whoButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(all === !!i)));
  }

  writeNow() {
    const s = this.song, mine = s && this.kind === 'self', o = this.ours?.song, hearing = this.hearing;
    if (!this.telling) { this.name.hidden = !mine; this.name.textContent = mine ? s.title : ''; }
    const label = this.kind === 'all' ? 'みんなの曲を止める' : '止める';
    this.stopButton.hidden = !s || (this.kind === 'all' && !this.shared);
    if (this.stopText.data !== label) this.stopText.data = label;
    this.stopButton.disabled = !!this.asking;
    this.stopButton.classList.toggle('juke-all', this.kind === 'all');
    // みんなの曲。広場では聞こえないので、札も出さない
    if (!o || this.plaza || !this.item.visible) { notice.hide('juke'); return; }
    notice.show({
      key: 'juke', scene: 'juke', title: o.title, text: hearing ? 'みんなで聞いています' : 'みんなの曲がかかっています', say: hearing ? `みんなで「${o.title}」を聞いています` : `みんなの曲「${o.title}」がかかっています`,
      image: o.cover, on: hearing, actions: [{ label: hearing ? '聞かない' : '聞く', name: hearing ? '自分は聞かない' : 'みんなの曲を聞く', key: 'L', main: !hearing, act: () => this.choose(!this.hearing) }]
    });
  }

  // 短い知らせを、左上の札に5秒だけ出す
  say(words) {
    clearTimeout(this.telling);
    this.name.hidden = false; this.name.textContent = words;
    this.telling = setTimeout(() => { this.telling = 0; this.writeNow(); }, 5000);
  }

  // ---- みんなで聞く ----
  get forAll() { return this.all && this.shared; }
  get hearing() { return this.kind === 'all' && this.playing && !this.mute; }

  setWho(all) {
    this.all = all;
    try { localStorage.setItem(WHO, all ? 'all' : 'self'); } catch {}
    this.write();
  }

  // 会話サーバーとつながっているか。切れても、かかっている曲はそのまま
  reach(open) {
    const on = !!open && !!this.known && !this.screen;
    if (on === this.shared) return;
    this.shared = on;
    if (this.busy) { this.write(); this.measure(); }
    this.writeNow();
  }

  // サーバーから届いた、みんなの曲の様子。askedAt は問い合わせた時刻。何もなければ、みんなで聞けないサーバーか、招待が切れた
  hear(d, askedAt = 0) {
    if (this.screen) return;
    if (d === undefined || d === null) { this.known = false; this.ours = null; this.reach(false); this.follow(); return; }
    if (this.asking || askedAt < (this.askedAt || 0)) return;      // かける・止めるの返事より前の様子は使わない
    this.take(d, askedAt);
  }

  take(d, askedAt) {
    if (typeof d !== 'object' || typeof d.n !== 'string' || !d.n || d.n.length > 64 || typeof d.id !== 'string') return;
    const now = performance.now(), trip = (now - askedAt) / 1000, song = this.songs.find(s => s.id === d.id), old = this.ours;
    if (d.id && !(Number.isFinite(d.s) && d.s >= 0)) return;
    const base = now / 1000 - (d.s || 0) - trip / 2;               // 曲の頭が鳴った時刻（このページの時計）
    // 同じ曲の間は、いちばん早く往復できた時の値を使う（通信の遅れで、合わせる所がふらつかない）
    if (old && old.n === d.n) { if (trip < old.trip) Object.assign(old, { base, trip }); }
    else this.ours = { n: d.n, song, base, trip };
    this.known = true;
    this.reach(true);
    this.follow();
  }

  // みんなの曲に、盤と音を合わせる。選んでいる途中と、自分の曲を聞いている間は、変えずに待つ
  follow() {
    if (this.screen) return;
    this.later = false;
    if (this.busy || this.asking || !this.entered() || !this.item.visible) { this.later = true; this.writeNow(); return; }
    const o = this.ours;
    if (!(this.playing && this.kind === 'self')) {
      if (!o?.song) { if (this.kind === 'all') this.halt(); }
      else if (this.failed !== o.n && !(this.kind === 'all' && this.playing && this.on === o.n)) {
        this.disc = this.songs.indexOf(o.song); this.kind = 'all'; this.on = o.n; this.playing = true; this.broken = false;
        this.sing();
        this.pose(); this.redraw();
      }
    }
    this.writeNow();
  }

  // みんなの曲が始まってからの秒数
  beatClock = () => performance.now() / 1000 - (this.ours?.base ?? 0);

  // みんなの曲を鳴らす。「聞かない」の間は、読みこみもしない
  sing() {
    if (this.mute) { this.music.stop(); return; }
    this.music.play(this.ours.song, this.beatClock);
    this.music.start();
  }

  // 「聞く」「聞かない」
  choose(hear) {
    if (!this.ours?.song || this.busy || this.asking) return;
    this.mute = !hear;
    if (hear) this.failed = null;
    if (hear && this.playing && this.kind === 'self') this.halt();
    else if (this.kind === 'all' && this.playing) this.sing();
    this.follow();
  }

  // サーバーに、かける・止めるを頼む
  async tell(body, sorry) {
    const at = performance.now();
    this.asking = true;
    this.writeNow();
    let why = '', d = null;
    try {
      const r = await this.ask(body);
      d = await r.json().catch(() => ({}));
      if (!r.ok || !d.juke) { why = text(d.error, 60) || sorry; d = null; }
    } catch { why = sorry; }
    this.asking = false; this.askedAt = performance.now();
    if (d) {
      const mine = body.id && d.juke.id === body.id && this.kind === 'all' && this.playing;
      if (mine) this.on = d.juke.n;                // もう鳴らし始めているので、かけ直さない
      this.ours = null;
      this.take(d.juke, at);
    } else { this.ours = this.before; notice.show({ key: 'juke-sorry', scene: 'juke', title: sorry, text: why === sorry ? '通信を確かめて、もう一度押してください' : why, seconds: 6 }); }
    this.follow();
    this.redraw();  }

  listen() {
    const typing = e => e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input,textarea,select,[contenteditable]');
    addEventListener('keydown', e => {
      if (typing(e)) return;
      if (!this.busy) {
        if (e.repeat || this.bar.hidden || !this.ready() || document.querySelector('dialog[open]')) return;
        if (e.code === 'KeyJ') this.show(); else if (e.code === 'KeyK' && !this.stopButton.hidden) this.stop();
        return;
      }
      const way = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (way) this.flip(way);
      else if (e.key === 'Escape' || ['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) this.close();
      else if (e.key === 'Enter' && !e.target.closest?.('#juke button')) { if (!e.repeat) this.load(); }
      else return;
      e.preventDefault(); e.stopImmediatePropagation();   // 「視点を選ぶ」の矢印キーなどに渡さない
    }, { capture: true });
    // 横になぞると1枚ずつめくる。ほとんど動かさずに離したら、そこにある箱を選ぶ
    let from = null;
    this.canvas.addEventListener('pointerdown', e => { from = this.state === 'pick' || this.state === 'open' ? { id: e.pointerId, x: e.clientX, y: e.clientY, far: false } : null; });
    this.canvas.addEventListener('pointermove', e => {
      if (!from || from.id !== e.pointerId) return;
      const d = e.clientX - from.x;
      if (Math.abs(d) > 44) { this.flip(d < 0 ? 1 : -1); from.x = e.clientX; from.far = true; }
    });
    this.canvas.addEventListener('pointerup', e => { const f = from; from = null; if (f && f.id === e.pointerId && !f.far && Math.hypot(e.clientX - f.x, e.clientY - f.y) < 10) { const i = this.hit(e); if (i !== null) this.select(i); } });
    this.canvas.addEventListener('pointercancel', () => { from = null; });
    let wheel = 0;
    this.canvas.addEventListener('wheel', e => { if (this.state !== 'pick') return; e.preventDefault(); const now = performance.now(); if (now - wheel > 130 && Math.abs(e.deltaY) > 3) { wheel = now; this.flip(e.deltaY > 0 ? 1 : -1); } }, { passive: false });
    addEventListener('resize', () => this.measure());
    // 曲が読めなかった（jukebox-music.js からの知らせ）。盤はそのままで、回転を止めて知らせる
    addEventListener('techgare-juke', e => {
      if (e.detail?.state !== 'error') return;
      this.broken = true; this.playing = false;
      if (this.kind === 'all') this.failed = this.on || this.ours?.n;      // 同じ曲を、何度も読み直さない
      this.writeNow();
      this.say('曲を読み込めませんでした');
      this.redraw();
    });
  }

  hit(e) {
    const r = this.canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), this.camera);
    const found = ray.intersectObjects(this.cases.map(c => c.box), true)[0];
    return found ? this.cases.findIndex(c => { let o = found.object; while (o && o !== c.box) o = o.parent; return !!o; }) : null;
  }

  // ---- 始める、選ぶ、かける、閉じる ----
  // ジュークボックスの近くで、そちらを向いているかを調べる。view は「視点を選ぶ」で見ている場所
  near(eye, view) {
    const p = this.item.position, dx = p.x - eye.x, dz = p.z - eye.z, d = Math.hypot(dx, dz), facing = (-Math.sin(eye.yaw) * dx - Math.cos(eye.yaw) * dz) / (d || 1);
    const front = Math.sin(this.item.rotation.y) * -dx + Math.cos(this.item.rotation.y) * -dz > 0;      // 裏からは使わない
    const here = !this.screen && !this.busy && this.item.visible && (view ? view === this.item.name : d < NEAR && facing > FACE && front);
    if (this.bar.hidden === here) this.bar.hidden = !here;
    if (d < FAR && !this.drawn) { this.drawn = true; this.covers.load(this.songs.map(s => s.cover)).then(() => this.redraw()); }
  }

  show() {
    if (this.busy || this.screen || !this.item.visible || !this.ready()) return;
    this.resume = this.pause();
    this.bar.hidden = true;
    if (this.disc !== null) this.index = this.disc;
    this.state = 'open'; this.clock = 0; this.mark = null;
    this.goEye = 1; this.goOut = 0; this.opened = false;
    document.body.classList.add('juking');
    this.page.hidden = false;
    this.write();
    this.measure();
    this.go.focus({ preventScroll: true });
    if (this.calm.matches) { this.cue('juke-open'); this.opened = true; this.state = 'pick'; this.eye = this.side = this.out = this.goOut = 1; this.cases[this.index].up = 1; }
    this.redraw();
  }

  flip(way) { this.select((this.index + way + this.songs.length) % this.songs.length); }

  select(i) {
    if ((this.state !== 'pick' && this.state !== 'open') || i === this.index) return;
    this.index = i;
    this.cue('juke-flip');
    this.write();
    this.redraw();
  }

  load() {
    if (this.state !== 'pick' && this.state !== 'open') return;
    const i = this.index, same = this.disc === i;
    this.broken = false; this.going = this.forAll ? 'all' : 'self';
    if (this.going === 'all') this.mute = false;
    this.music.play(this.songs[i]);             // 音を出す許しは、押した処理の中でしか取れない
    this.playing = false;
    if (same || this.calm.matches) { this.settle(i); this.close(); return; }
    this.state = 'load'; this.clock = 0; this.old = this.disc; this.disc = null; this.next = i; this.from = null; this.done = new Set();
    this.cases[i].up = Math.max(this.cases[i].up, 0.6);
    this.goOut = 1;
    this.cue('juke-pick');
    this.leave();
    this.redraw();
  }

  // 盤が入った。ここから曲が鳴る
  settle(i) {
    this.disc = i; this.next = this.old = null;
    this.playing = !this.broken;
    this.kind = this.going;
    if (!this.playing) return;
    if (this.kind === 'all') {
      // ここから、みんなの画面でも鳴り始める
      this.before = this.ours; this.on = null; this.failed = null;
      this.ours = { n: '', song: this.songs[i], base: performance.now() / 1000, trip: Infinity };
      this.music.clock = this.beatClock;
      this.music.start();
      this.tell({ id: this.songs[i].id }, 'みんなにかけられませんでした');
      return;
    }
    this.music.start();
    this.writeNow();
  }

  leave() {
    if (this.page.contains(document.activeElement)) this.canvas.focus({ preventScroll: true });
    this.page.hidden = true;
  }

  close() {
    if (!this.busy || this.state === 'close') return;
    if (this.next != null) this.settle(this.next);
    this.leave();
    if (this.calm.matches) { this.rest(); return; }
    this.state = 'close'; this.clock = 0;
    this.goEye = 0;
    this.redraw();
  }

  // 「止める」ボタン。みんなの曲は、サーバーに頼んで全員の分を止める
  stop() {
    if (this.kind !== 'all') { this.halt(); this.follow(); return; }
    if (this.asking || !this.shared || !this.ours?.n) return;
    this.before = this.ours;
    this.tell({ id: '', n: this.ours.n }, '止められませんでした');
  }

  // この画面の曲を止める
  halt() {
    this.music.stop();
    this.playing = false; this.kind = null;
    this.writeNow();
    this.redraw();
  }

  // 模様替え、視点の切り替え、広場への移動など。途中でも、すぐに元の形と目線に戻す
  rest() {
    if (!this.busy) return;
    if (this.next != null) this.settle(this.next);
    this.leave();
    if (this.opened) this.cue('juke-close');
    Object.assign(this, { state: 'rest', eye: 0, goEye: 0, out: 0, run: 0, goOut: 0, lean: 0, leanRun: 0, side: 0, gaze: 0, opened: false });
    for (const c of this.cases) Object.assign(c, { tilt: -0.1, spin: 0, up: 0 });
    this.pose();
    this.frame(this.camera);
    this.finish();
  }

  finish() {
    document.body.classList.remove('juking');
    this.state = 'rest'; this.opened = false; this.later = true;
    this.resume?.(); this.resume = null;
    this.redraw();
  }

  // ---- 1こまごと ----
  // mark：今の見方（歩く・視点・模様替え・広場）を表す文字。選んでいる途中で変わったら、元に戻す。返す wait は、次に描くまでの時間（ms。0 は描かなくてよい）
  step(dt, { eye, mark, inPlaza }) {
    const { x, z } = this.item.position;
    this.music.place(x, z);
    this.music.listen(this.camera, inPlaza);
    if (this.plaza !== inPlaza) { this.plaza = inPlaza; this.writeNow(); }
    if (!this.item.visible && (this.playing || this.busy)) { this.rest(); this.halt(); }
    if (this.later && !this.busy && !this.asking && this.item.visible && this.entered()) this.follow();      // 待っていた、みんなの曲に合わせる
    let moving = false;
    if (this.busy) {
      this.mark ??= { mark, x: eye.x, z: eye.z };
      if (this.mark.mark !== mark || Math.hypot(eye.x - this.mark.x, eye.z - this.mark.z) > 0.5) this.rest();
      else moving = this.act(dt);
    }
    // 盤の回転と電球
    const spin = this.playing && !this.calm.matches ? 7.5 : 0;
    this.turn += (spin - this.turn) * (1 - Math.exp(-dt / (spin ? 0.5 : 0.35)));
    if (!spin && this.turn < 0.06) this.turn = 0;
    this.angle = (this.angle + this.turn * dt) % (Math.PI * 2);
    if (this.playing && !this.calm.matches) this.beat += (clamp(this.music.level() || 0, 0, 1) - this.beat) * (1 - Math.exp(-dt / 0.16)); else this.beat = 0;
    const goal = this.playing ? 0.72 + this.beat * 0.34 : 0.5, gap = goal - this.glow;
    this.glow = this.calm.matches || Math.abs(gap) < 0.004 ? goal : this.glow + gap * (1 - Math.exp(-dt / 0.22));
    const changing = this.turn > 0 || this.glow !== goal || (this.playing && !this.calm.matches);
    if (moving || changing) { this.pose(); this.paintBulbs(); }
    return { busy: moving, wait: changing && !inPlaza ? this.pace(eye) : 0 };
  }

  // 画面に入っていない時や遠い時は、再生中でも描かない
  pace(eye) {
    const p = this.item.position, d = Math.hypot(p.x - eye.x, p.z - eye.z);
    if (d > FAR) return 0;
    const c = this.camera, ball = this.ball ||= new THREE.Sphere(), cone = this.cone ||= new THREE.Frustum(), m = this.view_ ||= new THREE.Matrix4();
    ball.center.set(p.x, p.y + 0.7, p.z); ball.radius = 0.85;
    c.updateMatrixWorld();
    if (!cone.setFromProjectionMatrix(m.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse)).intersectsSphere(ball)) return 0;
    return d < CLOSE ? 28 : 80;
  }

  act(dt) {
    const was = this.clock;
    this.clock += dt;
    const t = this.clock, once = at => was < at && t >= at;
    if (this.state === 'open') {
      if (once(0.24)) { this.goOut = 1; this.opened = true; this.cue('juke-open'); }
      if (this.out > 0.96 && t > 0.5) this.state = 'pick';
    } else if (this.state === 'load') {
      if (once(AT.fly[1] - 0.06)) this.cue('juke-load');
      if (t >= AT.start && this.next !== null) this.settle(this.next);
      if (t >= AT.eye) this.goEye = 0;
      if (once(AT.drawer)) { this.goOut = 0; this.cue('juke-close'); }
    } else if (this.state === 'close' && this.opened && once(0.2)) { this.goOut = 0; this.cue('juke-close'); }
    // 目線
    const pace = dt / LOOK;
    this.eye = clamp(this.eye + Math.sign(this.goEye - this.eye) * Math.min(pace, Math.abs(this.goEye - this.eye)), 0, 1);
    const side = this.page.hidden ? 0 : 1;
    this.side += (side - this.side) * (1 - Math.exp(-dt / 0.13));
    if (Math.abs(side - this.side) < 0.002) this.side = side;
    const gaze = this.state === 'load' ? span(t, [0.25, 0.85]) : 0;
    this.gaze += (gaze - this.gaze) * (1 - Math.exp(-dt / 0.08));
    // 引き出し：出る時は少し行きすぎて止まり、しまう時はぶつかって止まる。箱は、その勢いで前後にゆれる
    const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n, lifted = this.state === 'pick' || (this.state === 'load' && t < AT.back) ? this.index : -1;
    let busy = this.eye !== this.goEye || this.side !== side || this.state !== 'pick';
    for (let k = 0; k < n; k++) {
      const open = this.goOut > 0, w = open ? 11.5 : 13;
      let pull = w * w * (this.goOut - this.out) - 2 * (open ? 0.66 : 0.8) * w * this.run;
      this.run += pull * h; this.out += this.run * h;
      if (this.out < 0) { pull = -this.run / h * 0.12; this.out = 0; this.run = 0; }
      const push = clamp(-pull * DRAWER.out * 1.3, -60, 60);
      this.leanRun += (push * 0.8 - 400 * this.lean - 9 * this.leanRun) * h; this.lean += this.leanRun * h;
      this.cases.forEach((c, i) => {
        const s = 15 + (i * 2.3) % 4, pick = lifted < 0 ? -0.1 : i === lifted ? -0.1 : i < lifted ? 0.46 : -0.16;   // 手前の箱は前へ倒れる
        c.spin += (push - s * s * (c.tilt - pick) - 2 * 0.34 * s * c.spin) * h;
        c.tilt += c.spin * h;
        if (c.tilt < -0.26) { c.tilt = -0.26; c.spin *= -0.3; } else if (c.tilt > 0.6) { c.tilt = 0.6; c.spin *= -0.3; }
      });
    }
    if (Math.abs(this.run) + Math.abs(this.goOut - this.out) < 0.002) { this.out = this.goOut; this.run = 0; } else busy = true;
    if (Math.abs(this.lean) + Math.abs(this.leanRun) * 0.05 < 0.0006) this.lean = this.leanRun = 0; else busy = true;
    this.cases.forEach((c, i) => {
      if (Math.abs(c.spin) > 0.02) busy = true;
      const goal = i === lifted ? 1 : 0;
      if (c.up !== goal) { c.up = clamp(c.up + Math.sign(goal - c.up) * dt / (goal ? PICK : PICK * 0.8), 0, 1); busy = true; }
    });
    if ((this.state === 'close' || this.state === 'load') && this.goEye === 0 && this.eye === 0 && this.out < 0.01 && this.goOut === 0 && this.next == null) {
      this.out = this.run = this.lean = this.leanRun = 0;
      for (const c of this.cases) Object.assign(c, { tilt: -0.1, spin: 0, up: 0 });
      this.side = this.gaze = 0;
      this.pose();
      this.finish();
    }
    return busy;
  }

  // 今の値から、すべての部品の形を決める
  pose() {
    const { drawer, fill, lid, sheen } = this.parts, t = this.clock, load = this.state === 'load', slide = this.out * DRAWER.out, open = this.busy && (this.out > 0.002 || this.goOut > 0);
    drawer.position.z = slide;
    fill.visible = open;
    // 詰め物は、底を支えにまとめて傾ける（ずらすだけの変形）
    const k = clamp(this.lean, -0.25, 0.25);
    fill.matrix.set(1, 0, 0, 0, 0, 1, 0, 0, 0, k, 1, -k * DRAWER.floor, 0, 0, 0, 1);
    fill.matrixWorldNeedsUpdate = true;
    const gap = Math.min(0.06, (DRAWER.front - DRAWER.back) / Math.max(1, this.cases.length - 1)), eye = this.seat().at;
    this.cases.forEach((c, i) => {
      const { box, disc } = c, z = DRAWER.front - gap * i + slide, up = smoothstep(c.up, 0, 0.62), turn = smoothstep(c.up, 0.25, 1);
      box.visible = open;
      const hy = DRAWER.floor + 0.2, hz = lerp(DRAWER.front - 0.14, DRAWER.front - gap * i, 0.3) + slide + 0.03;
      box.position.set(0, lerp(DRAWER.floor, hy, up), lerp(z, hz, turn));
      box.rotation.x = lerp(c.tilt, -Math.atan2(eye.y - hy - 0.09, eye.z - hz) * 0.86, turn);
      box.scale.setScalar(lerp(1, BIG, turn));
      const shown = load && i === this.index ? span(t, AT.open) - span(t, AT.shut) : 0;
      c.lid.rotation.y = -shown * 2.05;
      disc.visible = open && shown > 0.02 && this.disc !== i && this.next !== null;
      if (load && (i === this.old || i === this.next)) this.inCase(c, disc);
    });
    if (load && this.next != null) {
      const fly = span(t, AT.fly), c = this.cases[this.next];
      if (fly > 0) c.disc.visible = true;
      if (fly > 0) this.toss(c.disc, c.disc.position.clone(), c.disc.quaternion.clone(), c.disc.scale.x, fly, 0.05);
      // 前の盤は、入れかわりに自分の箱へ帰る
      if (this.old != null) {
        const o = this.cases[this.old], back = span(t, AT.old);
        o.disc.visible = back < 1;
        this.toss(o.disc, o.disc.position.clone(), o.disc.quaternion.clone(), 1, 1 - back, -0.2);
      }
    }
    if (this.disc !== null) {
      const d = this.cases[this.disc].disc;
      d.visible = true; d.scale.setScalar(1); d.position.copy(DISC);
      d.quaternion.copy(FLAT).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -this.angle));
    }
    sheen.visible = this.disc !== null;
    lid.rotation.x = -(load ? span(t, AT.lidUp) - span(t, AT.lidDown) : 0) * 1.12;
  }

  // 箱の中の盤の位置と向き
  inCase({ box }, disc) {
    box.updateMatrix();
    disc.position.set(0.006, CASE.h / 2, 0.0022).applyMatrix4(box.matrix);
    disc.quaternion.copy(box.quaternion);
    disc.scale.copy(box.scale);
  }

  // u：0 箱の中、1 プレーヤーの中。弧をえがき、途中で1回転する
  toss(disc, from, turn, size, u, wide) {
    const a = (1 - u) ** 2, b = 2 * u * (1 - u), c = u * u, top = Math.max(from.y, DISC.y) + 0.34;
    disc.position.set(from.x * a + (from.x + DISC.x + wide) * 0.5 * b + DISC.x * c, from.y * a + top * b + DISC.y * c, from.z * a + lerp(DISC.z, from.z, 0.62) * b + DISC.z * c);
    disc.quaternion.copy(turn).slerp(FLAT, smoothstep(u, 0.2, 0.95)).multiply(new THREE.Quaternion().setFromAxisAngle(X, smoothstep(u, 0.08, 0.86) * Math.PI * 2));
    disc.scale.setScalar(lerp(size, 1, u));
  }

  paintBulbs() {
    const { bulbs, halo } = this.parts, k = this.glow;
    bulbs.material.color.setRGB(1, 0.56 + k * 0.2, 0.16 + k * 0.26).multiplyScalar(0.55 + k * 0.5);
    halo.material.opacity = k * 0.85;
    halo.material.size = 0.075 + k * 0.05;
  }

  // ---- 目線 ----
  // のぞく位置（本体の中での座標）。縦長の画面では少し離れる
  seat() {
    const tall = this.camera.aspect < 1, low = !tall && this.canvas.clientHeight < 500;
    return tall ? { at: { y: 1.44, z: 1.2 }, to: { y: 0.84, z: 0.42 }, zoom: 1.22 } : low ? { at: { y: 1.4, z: 1.06 }, to: { y: 0.86, z: 0.4 }, zoom: 1.3 } : { at: { y: 1.4, z: 1.1 }, to: { y: 0.84, z: 0.4 }, zoom: 1.34 };
  }

  // 歩く目線（base）から、のぞく目線へ寄せる
  look(base) {
    if (!this.eye) return base;
    const u = this.eye * this.eye * (3 - 2 * this.eye), { at, to } = this.seat(), g = this.gaze, f = this.item, s = Math.sin(f.rotation.y), c = Math.cos(f.rotation.y);
    const ty = lerp(to.y, 0.93, g), tz = lerp(to.z, 0.2, g);
    return {
      x: lerp(base.x, f.position.x + s * at.z, u), y: lerp(base.y, f.position.y + at.y, u), z: lerp(base.z, f.position.z + c * at.z, u),
      yaw: lerp(near(base.yaw, f.rotation.y), f.rotation.y, u), pitch: lerp(base.pitch, Math.atan2(ty - at.y, at.z - tz), u), roll: lerp(base.roll || 0, 0, u)
    };
  }

  // 画面の欄に隠れないよう、空いている所のまん中に引き出しを映す
  measure() {
    if (this.page.hidden) return;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight, r = this.page.getBoundingClientRect(), beside = r.height > h * 0.6;
    this.shift = beside ? { x: w / 2 - r.left / 2, y: 0 } : { x: 0, y: h / 2 - r.top / 2 };
  }
  frame(camera) {
    const u = this.eye * this.eye * (3 - 2 * this.eye), k = this.side * u;
    camera.zoom = lerp(1, this.seat().zoom, u);
    if (u > 0.001) { const w = this.canvas.clientWidth, h = this.canvas.clientHeight; camera.setViewOffset(w, h, this.shift.x * k, this.shift.y * k, w, h); this.shifted = true; }
    else if (this.shifted) { camera.zoom = 1; camera.clearViewOffset(); this.shifted = false; }
  }

  // 「視点を選ぶ」の一覧に足す場所
  place(isFree) {
    if (!this.item.visible) return null;
    const { position: p, rotation: { y: a } } = this.item;
    for (const d of [1.7, 1.5, 1.95, 1.3]) { const x = p.x + Math.sin(a) * d, z = p.z + Math.cos(a) * d; if (isFree(x, z)) return { id: this.item.name, name: 'ジュークボックス', x, y: 1.35, z, yaw: a, pitch: Math.atan2(p.y + 0.86 - 1.35, d) }; }
    return null;
  }
}
