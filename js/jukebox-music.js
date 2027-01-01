// ジュークボックスの曲。選んだ1曲だけを読み、部屋の効果音（sound.js）と同じ出口から、小さめに鳴らす。
// 使い方：指で押した処理の中で play(song) → 盤が入ったら start() → 止めるときは stop()。描くたびに listen(camera, 広場にいるか)
// みんなで聞くとき：play(song, clock)。clock() は、かけてからの秒数。鳴り始めと戻った時に、そこへ合わせる
// 「音」の切、M、別のタブ、ゲートのゲーム中は、sound.js から sync() が呼ばれて止まり、戻ると続きから鳴る
const VOLUME = 0.1;                         // 曲の大きさ。ボタンや足音のじゃまをしない所（曲どうしの大きさは、ファイルの中でそろえてある）
const NEAR = 1.6, FAR = 0.3;                // この距離（m）までは、そのままの大きさ。離れても、部屋の中ではここまでしか小さくしない
const LATE = 1.5, CHECK = 2;                // 鳴っている間は、これよりずれた時だけ合わせ直す（秒）。調べる間かく（秒）
const IN = 0.25, OUT = 0.5, PLAZA = 1.2;    // 鳴り始め、止める、広場へ行くときの、消えるまでの秒数

export class JukeMusic {
  constructor({ sound, calm } = {}) {
    Object.assign(this, { sound, calm, song: null, state: 'idle' });      // state：idle 止まっている、ready 盤が入るのを待つ、playing 鳴っている（音の切などで休んでいる間も）、error 読めない
    this.at = null; this.away = false; this.near = 1; this.pan = 0; this.value = 0; this.usual = 0.1; this.up = false;
    if (sound) sound.music = this;
    // ブラウザの決まりで止められたときは、次にさわった時にもう一度鳴らす
    for (const name of ['pointerup', 'touchend', 'keydown']) addEventListener(name, () => { if (this.blocked) { this.blocked = false; this.sync(); } }, { passive: true });
  }

  get playing() { return this.state === 'playing'; }

  // 曲を決めて読み始める。まだ鳴らさない。スマホでは、押した処理の中で1度 play() した <audio> だけが、あとから鳴らせる
  play(song, clock = null) {
    if (!song?.file) return;
    clearTimeout(this.ending);
    if (window.AudioContext) this.sound?.start();
    const el = this.el ||= this.make();
    this.fade(0, 0.02); this.up = false;
    el.pause();
    this.clock = clock; this.quiet = false;
    this.song = song; this.turn = (this.turn || 0) + 1;
    el.src = new URL(`../${song.file}`, import.meta.url).href;
    this.change('ready');
    this.run();
  }

  // 盤が入った。ここで鳴り始める
  start() {
    if (this.state !== 'ready') return;
    this.change('playing');
    this.sync();
  }

  stop() {
    if (this.state === 'idle') return;
    this.change('idle'); this.song = null;
    this.sync();
  }

  place(x, z) { this.at = { x, z }; }

  // 聞く人の場所。離れると小さく、左右も少し変える。広場では消えていき、戻ると続きから
  listen(camera, inPlaza = false) {
    const p = camera?.position;
    if (p && this.at) {
      const dx = this.at.x - p.x, dz = this.at.z - p.z, d = Math.hypot(dx, dz), e = camera.matrixWorld?.elements;
      this.near = d <= NEAR ? 1 : Math.max(FAR, NEAR / d);
      this.pan = e ? 0.5 * Math.min(1, d / 2) * (dx * e[0] + dz * e[2]) / (d || 1) : 0;
    }
    if (inPlaza !== this.away) { this.away = inPlaza; this.sync(); }
    else if (this.up && !this.quiet && (Math.abs(this.near - this.set) > 0.01 || Math.abs(this.pan - this.side) > 0.01)) this.aim(0.12);
    if (this.clock && this.up && !this.quiet && performance.now() - (this.checked || 0) > CHECK * 1000) {
      this.checked = performance.now();
      if (Math.abs(this.drift()) > LATE) { this.fade(0, 0.04); this.quiet = true; setTimeout(() => this.join(), 160); }
    }
  }

  // ---- みんなの曲の、今の所に合わせる ----
  // 今あるべき所からのずれ（秒。遅れていると負）。くり返しのつなぎ目をまたいでも、近いほうで数える
  drift() {
    const n = this.el.duration;
    if (!this.clock || !(n > 0)) return 0;
    const d = (this.el.currentTime - this.clock()) % n;
    return d > n / 2 ? d - n : d < -n / 2 ? d + n : d;
  }

  // 音を出さずに今の所へ動かし、合ってから鳴らす。読みこみで遅れた分は、次の1回で先回りする
  join() {
    clearTimeout(this.joining);
    const el = this.el, turn = this.turn;
    let tries = 0, lead = 0;
    this.quiet = true;
    const look = () => {
      if (turn !== this.turn || !this.up) { this.quiet = false; return; }
      if (el.readyState >= 3 && !el.seeking && !el.paused) {
        const d = this.drift();
        if (Math.abs(d) < 0.12 || tries >= 4) { this.quiet = false; this.checked = performance.now(); this.aim(IN / 3); return; }
        if (tries++) lead = Math.max(0, Math.min(2, lead - d));
        el.currentTime = (this.clock() + lead) % el.duration;
      }
      this.joining = setTimeout(look, 120);
    };
    look();
  }

  // 0〜1。電球を明るくするための、今の音の大きさ。速く点滅しないよう、ゆっくり下がる
  level() {
    const now = performance.now(), dt = Math.min(0.1, (now - (this.read || now)) / 1000);
    this.read = now;
    let to = 0;
    if (this.up && !this.quiet && this.ear && this.el && !this.el.paused) {
      if (this.calm?.matches ?? this.calm) to = 0.5;
      else {
        this.ear.getFloatTimeDomainData(this.wave);
        let sum = 0;
        for (const v of this.wave) sum += v * v;
        // その曲のふだんの大きさとくらべて、大きい所で明るく、小さい所で暗く
        const loud = Math.sqrt(sum / this.wave.length);
        this.usual += (loud - this.usual) * (1 - Math.exp(-dt / 3));
        to = Math.max(0, Math.min(1, 0.5 + 0.9 * (loud / Math.max(0.01, this.usual) - 1))) * Math.min(1, this.usual * 12);
      }
    }
    this.value += (to - this.value) * (1 - Math.exp(-dt / (to > this.value ? 0.08 : 0.35)));
    return this.value < 0.002 ? 0 : this.value;
  }

  // ---- 中の仕組み ----
  make() {
    const el = new Audio();
    el.loop = true; el.preload = 'auto';
    el.addEventListener('error', () => { if (!this.song || !el.error) return; console.warn('jukebox', this.song.id, el.error.message); this.song = null; this.up = false; this.change('error'); });
    return el;
  }

  // 音の出口につなぐ。「音」が切のまま選んだときは、入にした時につなぐ
  wire() {
    const c = this.sound?.ctx;
    if (this.gain || !c || !this.el) return !!this.gain;
    const from = c.createMediaElementSource(this.el);
    this.ear = c.createAnalyser(); this.ear.fftSize = 1024; this.wave = new Float32Array(1024);
    this.gain = c.createGain(); this.gain.gain.value = 0;
    this.pans = c.createStereoPanner?.();
    from.connect(this.ear); from.connect(this.gain);
    if (this.pans) { this.gain.connect(this.pans); this.pans.connect(this.sound.half); } else this.gain.connect(this.sound.half);
    return true;
  }

  // 鳴らしてよいかどうかに合わせて、鳴らす・休ませる。sound.js も、音の入・切や別のタブのときに呼ぶ
  sync() {
    const want = this.state === 'playing' && !this.away && !!this.sound?.wanted;
    if (!this.el || want === this.up) return;
    clearTimeout(this.ending);
    if (want) { if (!this.wire()) return; this.up = true; this.run(); if (this.clock) this.join(); else this.aim(IN / 3); return; }
    this.up = false;
    const wait = !this.sound?.wanted ? 0.2 : this.state === 'playing' ? PLAZA : OUT;
    this.fade(0, wait / 4);
    this.ending = setTimeout(() => { if (!this.up && this.state !== 'ready') this.el.pause(); }, wait * 1000);
  }

  // <audio> を動かす。まだ鳴らさないときは、動くことだけ確かめて、頭で止めておく
  run() {
    const el = this.el, turn = this.turn;
    this.wire();
    const mute = !this.gain;
    if (mute) el.muted = true; else el.muted = false;
    el.play().then(() => { if (turn === this.turn && !this.up) el.pause(); }).catch(error => { if (turn === this.turn && error.name === 'NotAllowedError') this.blocked = true, this.up = false; });
  }

  aim(time) { this.set = this.near; this.side = this.pan; this.fade(VOLUME * this.near, time); if (this.pans) this.pans.pan.setTargetAtTime(this.pan, this.sound.ctx.currentTime, 0.1); }

  fade(to, time) {
    if (!this.gain) return;
    const g = this.gain.gain, t = this.sound.ctx.currentTime;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.setTargetAtTime(to, t, time);
  }

  // 画面に今の様子を知らせる（曲名を出す、読めなかった時に言葉を出す、など）
  change(state) { this.state = state; dispatchEvent(new CustomEvent('techgare-juke', { detail: { state, song: this.song } })); }
}
