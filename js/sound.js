// 部屋と広場の効果音。音は sfx/sfx.aac に1本にまとめてある。読めないときは、音なしで部屋が動く。
// 鳴らし方は2つ：①合図 dispatchEvent(new CustomEvent('techgare-sfx', { detail: { name, x, z } }))、②この中で、部屋や画面の変化を見て鳴らす
const FILE = new URL('../sfx/sfx.aac', import.meta.url);
// 名前：[始まりの秒, 長さ, 大きさ]。名前_b などは、同じ場面でかわるがわる使う音
const AT = {
  step: [0.07, 0.16, 0.0708], floor: [0.275, 0.18, 0.1214], step_b: [0.5, 0.16, 0.0708], floor_b: [0.705, 0.18, 0.0893], step_c: [0.93, 0.16, 0.0708],
  floor_c: [1.1349, 0.18, 0.0922], step_d: [1.3599, 0.16, 0.0708], floor_d: [1.5649, 0.18, 0.1032], step_e: [1.7899, 0.16, 0.0708], floor_e: [1.9949, 0.18, 0.0982],
  press: [2.2199, 0.16, 0.2702], press_b: [2.4249, 0.16, 0.2614], press_c: [2.6299, 0.16, 0.3128], switch: [2.8349, 0.22, 0.2014], open: [3.0998, 0.42, 0.1413],
  close: [3.5648, 0.32, 0.1494], notice: [3.9298, 0.42, 0.196], chat: [4.3948, 0.34, 0.1659], deny: [4.7798, 0.3, 0.2507], enter: [5.1248, 1.55, 0.4268],
  join: [6.7198, 0.4, 0.1135], book: [7.1648, 0.75, 0.1585], bookshut: [7.9598, 0.42, 0.1928], page: [8.4247, 0.4, 0.1259], page_b: [8.8697, 0.4, 0.1259],
  paper: [9.3147, 0.5, 0.1413], board: [9.8597, 0.75, 0.1386], boardshut: [10.6547, 0.34, 0.0794], post: [11.0397, 1.35, 0.3891], postcalm: [12.4347, 0.55, 0.2701],
  take: [13.0297, 0.4, 0.1622], next: [13.4746, 0.26, 0.161], putback: [13.7796, 0.26, 0.1478], 'work-forward': [14.0846, 0.24, 0.0805], 'book-pull': [14.3696, 0.24, 0.0708],
  'post-slot': [14.6546, 0.34, 0.1816], 'calendar-lift': [15.0396, 0.78, 0.0708], 'cabinet-on': [15.8646, 0.5, 0.1483], lift: [16.4096, 0.55, 0.2496], put: [17.0046, 0.6, 0.5387],
  liftsmall: [17.6495, 0.3, 0.1468], putsmall: [17.9945, 0.3, 0.236], drag: [18.3395, 0.34, 0.0708], turn: [18.7245, 0.14, 0.2084], undo: [18.9095, 0.34, 0.1737],
  stow: [19.2945, 0.45, 0.2315], wave: [19.7895, 1.45, 0.1], jump: [21.2845, 0.42, 0.1122], land: [21.7495, 0.3, 0.1941], landfloor: [22.0944, 0.32, 0.2041],
  clap: [22.4594, 0.2, 0.2092], clap_b: [22.7044, 0.2, 0.2311], clap_c: [22.9494, 0.2, 0.2257], ask: [23.1944, 0.5, 0.1413], reply: [23.7394, 0.65, 0.1585],
  gateopen: [24.4344, 2.0, 0.6553], gateshut: [26.4794, 0.95, 0.3615], gatego: [27.4744, 2.2, 0.5012], lights: [29.7193, 2.3, 0.6155], gateback: [32.0643, 1.0, 0.6798],
  gatesoft: [33.1093, 0.55, 0.1752], coin: [33.7043, 0.95, 0.441], 'juke-open': [34.6993, 0.85, 0.3928], 'juke-flip': [35.5943, 0.2, 0.1312], 'juke-flip_b': [35.8393, 0.2, 0.1316],
  'juke-flip_c': [36.0842, 0.2, 0.1543], 'juke-pick': [36.3292, 0.42, 0.1754], 'juke-load': [36.7942, 1.15, 0.3698], 'juke-close': [37.9892, 0.8, 0.4898], air_room: [38.8342, 4.5, 0.0126],
  air_plaza: [43.3792, 7.5, 0.02]
};
const LOOPS = { air_room: 4, air_plaza: 7 }, SEAM = 0.25;     // 場所の空気。ひと回りの長さと、前後の予備（秒）
const VARY = { step: 0.12, floor: 0.12, press: 0.05, chat: 0.06, switch: 0.05, page: 0.08, clap: 0.08, wave: 0.08, drag: 0.15, turn: 0.06, put: 0.06, putsmall: 0.1, liftsmall: 0.1, next: 0.08, join: 0.1, 'juke-flip': 0.08 };   // 毎回変える高さの幅
const GAP = { join: 8, ask: 1, reply: 1, notice: 0.5, chat: 1.5, deny: 0.25, drag: 0.35, board: 0.6, boardshut: 0.6, 'work-forward': 0.3, 'book-pull': 0.3, 'post-slot': 1, 'calendar-lift': 1, 'cabinet-on': 0.5, 'juke-flip': 0.07, 'juke-open': 0.3, 'juke-close': 0.3 };   // 同じ音を続けて鳴らさない間（秒）。ほかは 0.05
const DRY = new Set(['press', 'switch', 'open', 'close', 'notice', 'chat', 'deny']);     // 画面の音。部屋のひびきを付けない
const MOST = 12, MOST_OTHERS = 4;                             // 同時に鳴らす数の上限（全部、ほかの人の音）
const SIGNALS = { 'plaza-lights': 'lights', 'post-drop': 'post' };               // 合図の名前と、音の名前
const LAND = { put: 0.1, putsmall: 0.1 };                     // 置く：家具が床に着くまでの時間（秒）
const WALK = 0.72, RUN = 1.05, FAST = 2.4;                    // 自分の足音の歩幅（m）と、走っているとみなす速さ（m/秒）
const NEAR_FEET = 4.5, FEET = 3;                              // ほかの人の足音が聞こえる距離（m）と、その人数

const body = document.body, $ = id => document.getElementById(id);
const SCREEN = new URLSearchParams(location.search).has('screen');
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// ほかの js から鳴らすとき。at は場所（x, z を持つ物）
export const sfx = (name, at) => dispatchEvent(new CustomEvent('techgare-sfx', { detail: { name, x: at?.x, z: at?.z } }));
// 家具は、大きい物と小物で音を変える
export const sfxOf = (name, f) => {
  const { box, type } = f.userData, b = f.geometry.boundingBox;
  sfx(type !== 'sign' && type !== 'cord' && box.w * box.d * (b.max.y - b.min.y) > 0.08 ? name : `${name}small`, f.position);
};

class Sound {
  constructor() {
    this.on = !SCREEN;
    try { if (!SCREEN && localStorage.getItem('techgare-sound') === 'off') this.on = false; } catch { /* 覚えられなくても使える */ }
    this.ctx = this.buf = this.game = null;
    this.entered = this.playing = this.plaza = false;
    this.live = new Set(); this.last = {}; this.turn = {}; this.tone = {};
    this.feet = { x: null, z: null, sum: 0 };
    this.seen = new WeakMap();
    if (!window.AudioContext) return;
    this.makeButton();
    this.listen();
  }

  // ---- 始める・止める ----
  get wanted() { return this.on && !document.hidden && !this.playing && (this.entered || SCREEN || body.classList.contains('inside')); }

  load() {
    return this.loading ||= fetch(FILE).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
      .then(data => new OfflineAudioContext(2, 1, 44100).decodeAudioData(data)).then(buf => {
        // 頭に入れた目印の音を探す（圧縮で生まれるずれは、ブラウザごとにちがうため）
        const d = buf.getChannelData(0);
        let i = 0;
        while (i < 44100 && Math.abs(d[i]) < 0.35) i++;
        if (i >= 44100) throw new Error('目印がありません');
        this.lead = i / buf.sampleRate; this.buf = buf;
        this.air();
      }).catch(error => console.warn('sound', error));
  }

  // 押す・さわるなどの操作の中で呼ぶ（ブラウザの決まりで、操作があるまで音は出せない）
  start() {
    if (!this.wanted) return;
    this.load();
    if (!this.ctx) {
      try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch { /* iPhoneで、ほかのアプリの音楽を止めないため。なくてもよい */ }
      const c = this.ctx = new AudioContext();
      const gain = (v, to) => { const g = c.createGain(); g.gain.value = v; g.connect(to); return g; };
      // 重なっても割れないよう、大きい所だけをなだらかにおさえる（0.6までは、そのまま）
      const soft = c.createWaveShaper(), n = 2049, curve = new Float32Array(n);
      for (let i = 0; i < n; i++) { const v = (i / (n - 1) * 2 - 1) * 2, a = Math.abs(v); curve[i] = Math.sign(v) * (a < 0.6 ? a : 0.6 + 0.35 * Math.tanh((a - 0.6) / 0.35)); }
      soft.curve = curve; soft.connect(c.destination);
      this.master = gain(0, soft);
      this.half = gain(0.5, this.master);      // 上の曲線は、2までの大きさを半分にして受け取る
      this.dry = gain(1, this.half);
      this.world = gain(1, this.half);
      this.rooms = [this.echo(0.32, 2600, 0.2), this.echo(1.5, 1500, 0.42)];     // 部屋：カーペットと布の壁で短い。広場：広くて長い
      this.place(this.plaza, 0);
    }
    this.settle();
  }

  // 鳴らしてよいかどうかに合わせて、音を出す・休ませる。休むときは、少し待って消えてから止める
  settle(wait = 0.05) {
    const c = this.ctx;
    if (!c) return;
    clearTimeout(this.rest);
    const g = this.master.gain, want = this.wanted;
    if (want && c.state !== 'running') { this.woke = performance.now(); c.resume().catch(() => {}); }
    this.music?.sync();      // ジュークボックスの曲も、いっしょに休む・戻る
    if (want === this.up) return;
    this.up = want;
    const t = c.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    if (want) g.linearRampToValueAtTime(1, t + 0.02);
    else {
      g.setTargetAtTime(0, t + wait, 0.06);
      this.rest = setTimeout(() => { if (!this.wanted) c.suspend().catch(() => {}); }, wait * 1000 + 400);
    }
  }

  set(on) {
    if (on === this.on) return;
    this.on = on;
    if (!SCREEN) try { localStorage.setItem('techgare-sound', on ? 'on' : 'off'); } catch { /* 覚えられなくても使える */ }
    this.show();
    if (on) { this.start(); this.play('switch'); } else this.settle(0);
  }

  // ---- ひびきと、場所の空気 ----
  // だんだん暗くなって消える雑音を、ひびきの形に使う
  echo(seconds, bright, level) {
    const c = this.ctx, n = Math.floor(seconds * c.sampleRate), ir = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      let low = 0, deep = 0;
      for (let i = 0; i < n; i++) {
        const k = i / n, cut = 1 - Math.exp(-2 * Math.PI * bright * (1 - k * 0.6) / c.sampleRate);
        low += (Math.random() * 2 - 1 - low) * cut; deep += (low - deep) * 0.012;
        d[i] = (low - deep) * 10 ** (-3 * k) * Math.min(1, i / (c.sampleRate * 0.004));
      }
    }
    const node = c.createConvolver(), out = c.createGain();
    node.buffer = ir; out.gain.value = 0; node.connect(out); out.connect(this.half);
    return { node, out, level, seconds };
  }

  // 部屋と広場を入れ替える。使わないほうのひびきは、消えてからつなぎを外す（計算を減らす）
  place(plaza, fade = 0.12) {
    this.plaza = plaza;
    const c = this.ctx;
    if (!c) return;
    const [now, old] = plaza ? [this.rooms[1], this.rooms[0]] : this.rooms, t = c.currentTime;
    if (!now.on) { this.world.connect(now.node); now.on = true; }
    now.out.gain.cancelScheduledValues(t); now.out.gain.setTargetAtTime(now.level, t, fade / 3 + 0.001);
    old.out.gain.cancelScheduledValues(t); old.out.gain.setTargetAtTime(0, t, fade / 3 + 0.001);
    clearTimeout(this.swap);
    this.swap = setTimeout(() => { if (old.on) { this.world.disconnect(old.node); old.on = false; } }, 600);
    this.air();
  }

  air() {
    const c = this.ctx, name = this.plaza ? 'air_plaza' : 'air_room';
    if (!c || !this.buf || this.tone.name === name || !AT[name]) return;
    const t = c.currentTime, [at, , level] = AT[name], old = this.tone;
    if (old.s) { old.g.gain.cancelScheduledValues(t); old.g.gain.setTargetAtTime(0, t, 0.15); old.s.stop(t + 1); }
    const s = c.createBufferSource(), g = c.createGain();
    s.buffer = this.buf; s.loop = true; s.loopStart = this.lead + at + SEAM; s.loopEnd = s.loopStart + LOOPS[name];
    g.gain.value = 0; g.gain.setTargetAtTime(level, t, 0.5);
    s.connect(g); g.connect(this.dry);
    s.start(t, s.loopStart + Math.random() * LOOPS[name]);
    this.tone = { name, s, g };
  }

  // ---- 1つ鳴らす ----
  // at：場所（なければ、まん中で鳴る）、gain：大きさ、wait：待つ秒数、from：途中から、flat：離れても小さくしない、other：ほかの人の音
  play(name, { at, gain = 1, wait = 0, from = 0, flat = false, other = false } = {}) {
    const c = this.ctx, first = AT[name];
    if (!first || !this.up || !this.buf || (c.state !== 'running' && performance.now() - this.woke > 600)) return null;
    const t = c.currentTime + wait, key = other ? `${name}*` : name;
    if (t - (this.last[key] ?? -99) < (GAP[name] ?? 0.05) || [...this.live].filter(v => v.from <= t && v.to > t).length >= MOST || (other && [...this.live].filter(v => v.other && v.from <= t && v.to > t).length >= MOST_OTHERS)) return null;
    let pan = 0;
    if (Number.isFinite(at?.x) && Number.isFinite(at?.z) && this.ear) {
      const dx = at.x - this.ear.x, dz = at.z - this.ear.z, d = Math.hypot(dx, dz);
      if (!flat) gain *= d < 1.5 ? 1 : 1.5 / d;
      if (d > 12) return null;
      pan = 0.7 * Math.min(1, d) * (dx * Math.cos(this.ear.yaw) - dz * Math.sin(this.ear.yaw)) / (d || 1);
    }
    this.last[key] = t;
    // 同じ音が続かないよう、かわるがわる使う
    const all = this.kinds ||= Object.keys(AT).reduce((m, k) => { const q = k.replace(/_[b-e]$/, ''); (m[q] ||= []).push(k); return m; }, {});
    const set = all[name] || [name];
    let i = Math.floor(Math.random() * set.length);
    if (i === this.turn[name]) i = (i + 1) % set.length;
    this.turn[name] = i;
    const [start, length, level] = AT[set[i]], s = c.createBufferSource(), g = c.createGain(), v = VARY[name] || 0;
    s.buffer = this.buf;
    s.playbackRate.value = 1 + (Math.random() - 0.5) * v;
    g.gain.value = level * gain * (v ? 0.85 + Math.random() * 0.15 : 1);
    s.connect(g);
    let out = g;
    if (pan && c.createStereoPanner) { out = c.createStereoPanner(); out.pan.value = pan; g.connect(out); }
    out.connect(DRY.has(name) ? this.dry : this.world);
    const voice = { name, s, g, other, from: t, to: t + length - from };
    this.live.add(voice);
    s.onended = () => { this.live.delete(voice); out.disconnect(); };
    s.start(t, this.lead + start + from, length - from);
    this.heard?.({ name, pick: set[i], gain: g.gain.value, pan, wait, other });      // 確かめるとき用
    return voice;
  }

  stop(name) {
    const t = this.ctx?.currentTime;
    for (const v of this.live) if (v.name === name) { v.g.gain.setTargetAtTime(0, t, 0.05); v.s.stop(t + 0.3); }
  }

  // ---- 画面の操作を見て鳴らす ----
  makeButton() {
    const tools = $('tools');
    if (!tools) return;
    const style = document.createElement('style');
    const icon = d => `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23000' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z${d}'/%3E%3C/svg%3E")`;
    style.textContent = `#sound{--i:${icon('M15.5 9.2a4 4 0 0 1 0 5.6M18 6.5a8 8 0 0 1 0 11')}}#sound[aria-pressed=false]{--i:${icon('M16 9.5l5 5M21 9.5l-5 5')};color:var(--soft)}@media (max-width:640px){#tools{gap:6px}#tools #sound{min-width:50px}}`;
    document.head.append(style);
    const b = this.button = document.createElement('button'), key = document.createElement('kbd');
    b.id = 'sound'; b.type = 'button'; b.title = '音の入・切（M）';
    key.className = 'keys'; key.textContent = 'M';
    b.append('', key);
    b.onclick = () => { this.set(!this.on); $('view')?.focus({ preventScroll: true }); };
    tools.append(b);
    this.show();
  }

  show() {
    const b = this.button;
    if (!b) return;
    b.firstChild.data = this.on ? '音 入' : '音 切';
    b.setAttribute('aria-label', '音');
    b.setAttribute('aria-pressed', this.on);
  }

  listen() {
    // 「中に入る」が出てから、手のあいたときに読む（部屋の用意を遅らせない）
    const enter = $('enter'), idle = window.requestIdleCallback || (f => setTimeout(f, 300));
    const ready = () => { if (!enter || enter.hidden) return false; if (this.on) idle(() => this.load()); return true; };
    if (enter && !ready()) new MutationObserver((_, watch) => { if (ready()) watch.disconnect(); }).observe(enter, { attributes: true, attributeFilter: ['hidden'] });
    enter?.addEventListener('click', () => {
      this.entered = true;
      const at = performance.now();
      this.start();
      // まだ読めていないときは、少しだけ待つ。おくれたら鳴らさない
      if (this.buf) this.play('enter'); else this.loading?.then(() => { if (performance.now() - at < 300) this.play('enter'); });
      this.since = at;
    }, { capture: true });
    for (const name of ['pointerup', 'touchend', 'click', 'keydown']) addEventListener(name, () => { if (!this.ctx || this.ctx.state !== 'running' || !this.up) this.start(); }, { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => this.settle());
    addEventListener('pagehide', () => this.ctx?.suspend().catch(() => {}));
    addEventListener('keydown', e => {
      if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || this.playing || e.target.closest?.('input,textarea,select,[contenteditable]') || !(SCREEN || body.classList.contains('inside'))) return;
      this.set(!this.on);
      if ($('info-text')) $('info-text').textContent = this.on ? '音を入れました' : '音を切りました';
    });
    addEventListener('click', e => this.press(e), { capture: true });
    addEventListener('techgare-sfx', e => this.signal(e.detail || {}));
    new MutationObserver(list => this.changed(list)).observe(body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'hidden'] });
  }

  signal({ name, x, z, calm: still }) {
    if (name === 'post-drop') { this.posted = performance.now(); if (still) { this.play('postcalm', { at: { x, z }, flat: true }); return; } }
    const flat = name in SIGNALS;
    this.play(SIGNALS[name] || name, { at: { x, z }, flat, wait: calm.matches ? 0 : LAND[name] || 0 });
  }

  // ボタン。開け閉めや家具の操作のように、別の音が鳴るものでは鳴らさない
  press(e) {
    const b = e.target.closest?.('button,summary,a');
    if (!b || !body.classList.contains('inside')) return;
    const is = q => b.matches(q);
    if (b.getAttribute('aria-disabled') === 'true' || b.hasAttribute('data-off')) { this.play('deny'); return; }
    if (is('.play-go')) { this.coin = performance.now(); this.play('coin'); return; }
    if (b.closest('[id^=juke]')) return;      // ジュークボックス。juke-* の合図で鳴る
    if (is('.works-prev,.works-next')) { this.play('next'); return; }
    if (is('#modes button,#views button,#kinds button,#colors button,summary,#admin nav button')) { this.play('switch'); return; }
    if (is('#enter,#sound,#acts button,#works-bar button,#post-bar button,#play-bar button,#play-ask button,#admin-open,#talk-open,#talk-list-btn,.post-x,.talk-x,.adm-x,.board-close,.works-close,#place-list,#place-acts button,#turn-left,#turn-right,#turn-quarter,#rise,#sink,#stow,#undo,#redo,#revert')) return;
    if (is('#to-walk,#panel .item') && body.classList.contains('listing')) return;
    this.play('press');
  }

  // 窓の開け閉め、お知らせ、できなかった時の言葉、ゲームの画面
  changed(list) {
    for (const { type, target: o, attributeName: name } of list) {
      if (type === 'childList') {
        if (o === body) { const on = !!$('play'); if (on !== this.playing) { this.playing = on; this.settle(0.9); if (!on) this.play('close'); } }
        else if ((o.matches?.('.post-why,.adm-note.bad') && o.textContent) || (o.matches?.('#note,.talk-wait') && /ません|休み中/.test(o.textContent))) this.play('deny');
      } else if (name === 'open' && o.tagName === 'DIALOG') {
        const books = o.classList.contains('books');
        if (o.open) this.play(o.id === 'works' ? (books ? 'book' : 'take') : o.id === 'board' ? 'paper' : 'open');
        else if (o.id === 'works') this.play(books ? 'bookshut' : 'putback');
        else if (!(o.id === 'play-ask' && performance.now() - this.coin < 400) && !(o.id === 'post' && $('post-said')?.hidden === false)) this.play('close');
      } else if (name === 'hidden') {
        if (o.id === 'talk-form' || o.id === 'talk-list') this.play(o.hidden ? 'close' : 'open');
        else if (o.id === 'talk-toast' && !o.hidden) this.play('notice');
        // 提案を送れた時だけ出るお知らせ。紙の動きの合図（post-drop）が来ないときは、ここで鳴らす
        else if (o.id === 'post-said' && !o.hidden) { const now = performance.now(); setTimeout(() => { if (!(this.posted > now - 1500)) this.play(calm.matches ? 'postcalm' : 'post'); }, 200); }
      }
    }
  }

  // ---- 部屋の様子を見て鳴らす ----
  watch(game) { this.game = game; }

  // 部屋を描くたびに呼ぶ（main.js）。描くのを休んでいるときは呼ばれない。音のために描かせることもしない
  step() {
    if (!this.game || this.broken) return;
    try { this.look(this.game); } catch (error) { this.broken = true; console.warn('sound', error); }
  }

  look({ camera, walker, people, me, arcade, mascot, board, editor, tour }) {
    this.ear = { x: camera.position.x, z: camera.position.z, yaw: camera.rotation.y };
    const inside = body.classList.contains('inside'), was = this.was ||= {}, still = calm.matches;
    if (!inside && !SCREEN) { for (const p of people.all.values()) this.note(p); this.note(me); return; }

    // ゲート
    if (arcade) {
      const gate = arcade.roomGate, sign = arcade.sign.position;
      if (arcade.warping && !was.warp) {
        this.stop('gateopen');
        this.play(still ? 'gatesoft' : arcade.warp?.toPlaza ? 'gatego' : 'gateback');
      }
      was.warp = arcade.warping;
      if (arcade.inPlaza !== this.plaza) { this.place(arcade.inPlaza); this.moved = performance.now(); was.goal = gate.goal; }
      if (!arcade.inPlaza && !arcade.warping && gate.goal !== was.goal) {
        if (gate.goal) this.play(still ? 'gatesoft' : 'gateopen', { at: sign, flat: true, from: still ? 0 : Math.min(1, Math.max(0, gate.t - 0.05)) });
        else if (was.goal) { this.stop('gateopen'); this.play(still ? 'gatesoft' : 'gateshut', { at: sign, gain: Math.min(1, 0.3 + gate.t) }); }
        was.goal = gate.goal;
      }
    }

    // 自分の足音
    const f = this.feet, step = Math.hypot(walker.x - f.x, walker.z - f.z);
    if (f.x !== null && !tour.active && !editor.top && !arcade?.warping && step < 0.7) {
      const speed = Math.hypot(walker.vx, walker.vz), run = speed > FAST, stride = run ? RUN : WALK;
      if (step < 0.001) f.sum = stride * 0.6;                 // 歩き始めの1歩は、早めに鳴らす
      else if ((f.sum += step) >= stride) { f.sum %= stride; if (!(me.y > 0.06)) this.play(this.hard(me) ? 'floor' : 'step', { gain: run ? 1.3 : 1 }); }
    }
    f.x = walker.x; f.z = walker.z;

    // ほかの人。足音は近い人だけ。身ぶりと、入ってきた音は場所も分かるように
    const close = [];
    const fresh = performance.now() - Math.max(this.since || 0, this.moved || 0) > 4000;     // 自分が来たばかりのときは、いる人ぜんぶが「来た」ことになるので鳴らさない
    for (const p of people.all.values()) {
      const old = this.seen.get(p), now = this.note(p);
      if (!old) { if (fresh) this.play('join', { at: p, other: true }); continue; }
      if (p.out) continue;
      const d = Math.hypot(p.x - this.ear.x, p.z - this.ear.z);
      if (d < NEAR_FEET && p.speed > 0.3) close.push([d, p, now.foot !== old.foot && !p.act]);
      if (p.act && now.act !== old.act && d < 7) this.gesture(p, true);
    }
    close.sort((a, b) => a[0] - b[0]).slice(0, FEET).forEach(([, p, down]) => { if (down) this.play(this.hard(p) ? 'floor' : 'step', { at: p, gain: 0.6, other: true }); });
    const mine = this.seen.get(me), act = this.note(me).act;
    if (mine && me.act && act !== mine.act) this.gesture(me, false);

    // マスコット：質問が届いた時と、返事が来た時
    if (mascot && mascot.state !== was.mascot) {
      if (was.mascot && !this.plaza) { if (mascot.state === 'thinking') this.play('ask', { at: mascot }); else if (mascot.state === 'talking') this.play('reply', { at: mascot }); }
      was.mascot = mascot.state;
    }
    // 掲示板：開く、閉じる、送る
    if (board) {
      const at = board.group.position;
      if (board.open !== was.board) { if (was.board !== undefined) this.play(board.open ? 'board' : 'boardshut', { at }); was.board = board.open; }
      else if (board.open && board.to !== was.page) this.play('page', { at });
      was.page = board.to;
    }
    // 模様替え：大きい家具を運んでいる間と、一覧の開け閉め
    const hand = editor.hand, held = hand?.held;
    if (held && held === was.held) {
      was.drag += Math.hypot(held.position.x - was.hx, held.position.z - was.hz);
      if (was.drag > 0.6) { was.drag = 0; const { box } = held.userData; if (box.w * box.d > 0.25) this.play('drag', { at: held.position }); }
    } else was.drag = 0;
    was.held = held;
    if (held) { was.hx = held.position.x; was.hz = held.position.z; }
    if (hand && hand.listing !== was.list) { if (was.list !== undefined && editor.active && !held) this.play(hand.listing ? 'open' : 'close'); was.list = hand.listing; }
  }

  // 足もとがかたい床か。広場と、部屋の手前の木の床。部屋の奥（z が -0.5 より小さい所）だけが緑のカーペット
  hard(p) { return this.plaza || p.z > -0.506; }

  // 足の運びの数と、身ぶりの始まりを覚える
  note(p) { const now = { foot: Math.floor(p.stride / Math.PI), act: p.act ? p.actAt : null }; this.seen.set(p, now); return now; }

  // 身ぶりの音は、people.js の動きの時刻に合わせる
  gesture(p, other) {
    const at = other ? p : undefined, late = Math.max(0, p.actAt - this.game.people.clock), gain = other ? 0.6 : 1;
    const go = (name, wait) => this.play(name, { at, gain, other, wait: late + wait });
    if (p.act === 'w') go('wave', 0);
    else if (p.act === 'j') { go('jump', 0.13); go(this.hard(p) ? 'landfloor' : 'land', 0.76); }
    else if (p.act === 'c') for (let i = 1; i <= 6; i++) go('clap', i * 1.7 / 7);
  }
}

export const sound = new Sound();
