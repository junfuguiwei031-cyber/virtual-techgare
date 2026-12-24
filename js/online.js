// 部屋にいる人どうしで、姿と位置だけをやりとりする。名前や写真は送らない。
// 1人分は「35,120,-340,90,7w」の形（種類と色、x cm、z cm、向き°、身ぶりの通し番号と種類）
const FORM = /^([0-5])([0-7]),(-?\d{1,4}),(-?\d{1,4}),(-?\d{1,3}),(\d{1,6})([nwjc])$/;
const BEAT = 25, GONE = 80;            // BEAT：動かなくても送り直す秒数、GONE：この秒数届かない人は、いなくなったとみなす
const RAD = Math.PI / 180;

export const pack = s => {
  const deg = Math.round(Math.atan2(Math.sin(s.yaw), Math.cos(s.yaw)) / RAD);
  return `${s.kind}${s.color},${Math.round(s.x * 100)},${Math.round(s.z * 100)},${deg},${s.seq % 1000000}${s.last || 'n'}`;
};
export const unpack = (text, b) => {
  const m = FORM.exec(text);
  if (!m) return null;
  const x = m[3] / 100, z = m[4] / 100;
  if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return null;
  return { kind: +m[1], color: +m[2], x, z, yaw: m[5] * RAD, seq: +m[6], act: m[7] };
};
// 人が多いほど送る間隔を広げ、通信量をおさえる
export const pace = people => (people < 15 ? 0.3 : people < 35 ? 0.45 : 0.65);

export class Online {
  constructor({ db, room, bounds, people, onChange }) {
    Object.assign(this, { url: `${db}/rooms/${room}`, bounds, people, onChange });
    this.id = Array.from(crypto.getRandomValues(new Uint8Array(10)), b => (b % 36).toString(36)).join('');
    this.seen = new Map();
    this.text = null; this.sent = null; this.sentAt = 0; this.sending = false;
    this.joined = false; this.state = 'connecting'; this.wait = 2;
    this.shift = null;                 // サーバーの時計との差（ミリ秒）。自分の書きこみが戻ってきたときにわかる
    this.listen();
    this.timer = setInterval(() => this.tick(), 100);
    addEventListener('pagehide', () => this.leave());
    addEventListener('pageshow', e => { if (e.persisted) { this.source?.close(); this.listen(); this.sent = null; } });
    // スマホは画面を閉じると通信も止まるので、その間は席を外したことにする
    if (matchMedia('(pointer: coarse)').matches) document.addEventListener('visibilitychange', () => { if (document.hidden) this.leave(); else this.sent = null; });
  }

  setState(state) { if (this.state !== state) { this.state = state; this.onChange(); } }

  listen() {
    clearTimeout(this.retry);
    const es = this.source = new EventSource(`${this.url}.json`);
    let first = true;
    const read = e => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (!m) return;
      this.wait = 2;
      this.setState('open');
      const [id, key] = m.path.split('/').slice(1);
      if (key) return;
      if (id) this.take(id, m.data, false);
      else {
        const all = m.data || {};
        if (e.type === 'put') for (const old of [...this.seen.keys()]) if (!all[old]) this.drop(old);
        for (const [k, v] of Object.entries(all)) this.take(k, v, first);
        first = false;
      }
      this.onChange();
    };
    es.addEventListener('put', read);
    es.addEventListener('patch', read);
    const again = () => {
      this.setState('closed');
      if (es.readyState !== 2 && es === this.source) return;     // ブラウザが自分でつなぎ直す
      es.close();
      clearTimeout(this.retry);
      this.retry = setTimeout(() => this.listen(), this.wait * 1000 * (0.7 + Math.random() * 0.6));
      this.wait = Math.min(30, this.wait * 1.7);
    };
    es.addEventListener('cancel', () => { es.close(); again(); });
    es.onerror = again;
  }

  take(id, value, old) {
    if (id === this.id) { if (value?.t) this.shift = value.t - Date.now(); return; }
    if (!value) { this.drop(id); return; }
    const s = typeof value.s === 'string' && unpack(value.s, this.bounds);
    if (!s) return;
    // 前に閉じ忘れた人の残り。端末の時計は少しずれるので、余裕を見る
    if (old && Date.now() + (this.shift || 0) - value.t > (this.shift === null ? 240 : GONE) * 1000) { this.old = [...(this.old || []), id]; return; }
    this.seen.set(id, performance.now());
    this.people.update(id, s);
    this.people.delay = pace(this.people.size) + 0.22;
  }

  drop(id) { this.seen.delete(id); this.people.leave(id); }

  // いまの自分の様子を伝える。同じなら送らない
  tell(state) { this.text = pack(state); this.hurry = state.seq !== this.seq; this.seq = state.seq; if (this.hurry) this.urgent = true; }

  tick() {
    const now = performance.now();
    for (const [id, at] of this.seen) if (now - at > GONE * 1000) { this.drop(id); this.clean(id); this.onChange(); }
    if (this.old && this.shift !== null) { this.old.forEach(id => this.clean(id)); this.old = null; }
    if (!this.joined || !this.text || this.sending || this.state !== 'open' || document.hidden && matchMedia('(pointer: coarse)').matches) return;
    const age = (now - this.sentAt) / 1000;
    if (this.text === this.sent ? age < BEAT : age < (this.urgent ? 0.1 : pace(this.people.size))) return;
    this.send();
  }

  async send() {
    const text = this.text;
    this.sending = true; this.sentAt = performance.now(); this.urgent = false;
    const stop = new AbortController(), late = setTimeout(() => stop.abort(), 6000);
    try {
      const res = await fetch(`${this.url}/${this.id}.json?print=silent`, { method: 'PUT', signal: stop.signal, body: JSON.stringify({ s: text, t: { '.sv': 'timestamp' } }) });
      if (res.ok) { this.sent = text; this.fails = 0; } else throw new Error(res.status);
    } catch (error) {
      this.fails = (this.fails || 0) + 1;
      this.sentAt = performance.now() + Math.min(8000, 500 * 2 ** this.fails);   // 失敗が続くときは間をあける
      if (this.fails === 3) console.warn('online', error);
    }
    clearTimeout(late);
    this.sending = false;
  }

  clean(id) { if (this.joined) fetch(`${this.url}/${id}.json?print=silent`, { method: 'PUT', body: 'null' }).catch(() => {}); }

  leave() {
    if (!this.joined || !this.sent) return;
    this.sent = null;
    fetch(`${this.url}/${this.id}.json?print=silent`, { method: 'PUT', body: 'null', keepalive: true }).catch(() => {});
  }
}

// つながる前や、重さを確かめるときに使う、自動で歩くお試しの分身
export class Bots {
  constructor({ count, walkerFor, people, onChange }) {
    Object.assign(this, { people, onChange, state: 'open', joined: false });
    this.bots = Array.from({ length: Math.min(100, count) }, (_, i) => ({ id: `bot${i}`, w: walkerFor(), kind: i % 6, color: (i * 5 + (i / 8 | 0)) % 8, seq: 0, act: 'n', pause: Math.random() * 6, next: 0.3 + i * Math.min(0.25, 6 / count), goal: null }));
    this.at = performance.now();
    this.timer = setInterval(() => this.tick(), 100);
  }
  tell() {}
  tick() {
    const now = performance.now(), dt = Math.min(0.2, (now - this.at) / 1000);
    this.at = now;
    if (document.hidden) return;
    const gap = pace(this.bots.length);
    this.people.delay = gap + 0.22;
    for (const b of this.bots) {
      b.pause -= dt;
      if (!b.goal && b.pause < 0) {
        if (Math.random() < 0.45) { b.seq++; b.act = 'wjc'[Math.random() * 3 | 0]; b.pause = 2 + Math.random() * 5; b.dirty = true; }
        else b.goal = { x: Math.random() * 5.4 - 2.7, z: Math.random() * 8.6 - 4.8, left: 5 };
      }
      let go = 0;
      if (b.goal) {
        const dx = b.goal.x - b.w.x, dz = b.goal.z - b.w.z, want = Math.atan2(-dx, -dz), turn = Math.atan2(Math.sin(want - b.w.yaw), Math.cos(want - b.w.yaw));
        b.goal.left -= dt;
        if (Math.hypot(dx, dz) < 0.25 || b.goal.left < 0) { b.goal = null; b.pause = 1 + Math.random() * 7; } else { b.w.look(Math.max(-3.5 * dt, Math.min(3.5 * dt, turn)), 0); go = Math.abs(turn) < 1 ? 0.65 : 0; }
        b.dirty = true;
      }
      b.w.step(dt, { forward: go, right: 0, run: false });
      b.next -= dt;
      if (b.next > 0 || !b.dirty && b.on) continue;
      b.next = gap; b.dirty = false;
      this.people.update(b.id, { kind: b.kind, color: b.color, x: b.w.x, z: b.w.z, yaw: b.w.yaw, seq: b.seq, act: b.act });
      if (!b.on) { b.on = true; }
      this.onChange();
    }
  }
}
