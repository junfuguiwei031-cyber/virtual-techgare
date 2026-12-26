import { dropPass } from './pass.js';

// 招待リンクで入った人どうしで、アバターの姿と位置だけをやりとりする。名前や写真は送らない。相手は PC2 の会話サーバー（mascot/server.py の /here）
// 1人分は「35,120,-340,90,7w」の形（種類と色、x cm、z cm、向き°、身ぶりの通し番号と種類）
const FORM = /^([0-5])([0-7]),(-?\d{1,4}),(-?\d{1,4}),(-?\d{1,3}),(\d{1,6})([nwjc])$/;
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

const ALONE = 2, STILL = 1;            // だれもいないとき、だれも動いていないときの、やりとりの間隔（秒）
const PHONE = matchMedia('(pointer: coarse)');
const AWAY = 240;                      // PCで画面を隠したまま、この秒数たったら席を外す（そのあとはブラウザが通信を間引くため）

export class Online {
  constructor({ pass, bounds, people, onChange }) {
    Object.assign(this, { pass, bounds, people, onChange });
    this.tab = Array.from(crypto.getRandomValues(new Uint8Array(10)), b => (b % 36).toString(36)).join('');
    this.seen = new Map();             // いま見えている人の番号と、最後に届いた様子
    this.text = ''; this.sent = null; this.seq = null; this.movedAt = -1e9; this.fails = 0;
    this.joined = false; this.state = 'connecting'; this.off = new AbortController();
    const on = (target, name, act) => target.addEventListener(name, act, { signal: this.off.signal });
    on(window, 'pagehide', () => this.leave());
    on(window, 'pageshow', e => { if (e.persisted) this.soon(0); });
    // スマホは画面を閉じると通信も止まるので、その間は席を外したことにする
    on(document, 'visibilitychange', () => {
      clearTimeout(this.goAway);
      if (!document.hidden) { this.away = false; this.soon(0); return; }
      const go = () => { this.away = true; this.leave(); };
      if (PHONE.matches) go(); else this.goAway = setTimeout(go, AWAY * 1000);
    });
    this.soon(0);
  }

  setState(state) { if (this.state !== state) { this.state = state; this.onChange(); } }

  // いまの自分の様子。歩いたり身ぶりをしたりしたら、待たずに送る
  tell(state) {
    const text = pack(state);
    if (text === this.text) return;
    this.text = text;
    if (performance.now() - this.movedAt > 1000 || (this.seq !== null && state.seq !== this.seq)) this.soon(0);      // 止まっていた人が動き出した、または身ぶりをした
    this.seq = state.seq;
    this.movedAt = performance.now();
  }

  soon(seconds) {
    if (this.busy) { this.hurry ||= !seconds; return; }
    clearTimeout(this.timer);
    if (this.off.signal.aborted || this.away) return;
    const wait = Math.max(seconds * 1000, 120 - (performance.now() - (this.askedAt || -1e9)));
    this.timer = setTimeout(() => this.swap(), wait);
  }

  post(s, more) {
    return fetch(`${this.pass.base}/here`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.pass.token}` }, body: JSON.stringify({ tab: this.tab, s }), cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', ...more });
  }

  // 自分の様子を送り、ほかの人の様子を受け取る
  async swap() {
    this.busy = true; this.hurry = false; this.askedAt = performance.now();
    const stop = new AbortController(), late = setTimeout(() => stop.abort(), 6000);
    let next;
    try {
      const r = await this.post(this.joined ? this.text : '', { signal: stop.signal });
      if (r.status === 401) { this.close(); dropPass(); return; }
      if (!r.ok) throw new Error(r.status);
      const d = await r.json();
      if (this.off.signal.aborted || this.away) return;
      this.fails = 0;
      this.take(d.people || {});
      this.setState('open');
      const now = performance.now(), quick = pace(this.people.size);
      next = !this.seen.size ? ALONE : now - this.movedAt < 3000 || now - (this.stirAt || -1e9) < 3000 ? quick : STILL;
      this.people.delay = quick * 2 + 0.25;
    } catch (error) {
      if (this.off.signal.aborted) return;
      if (++this.fails === 3) { this.setState('closed'); this.take({}); console.warn('online', error); }
      next = Math.min(30, 1.5 ** this.fails) * (0.7 + Math.random() * 0.6);      // 失敗が続くときは間をあける
      this.hurry = false;
    } finally { clearTimeout(late); this.busy = false; }
    this.soon(this.hurry ? 0 : next);
  }

  take(all) {
    let changed = false;
    for (const id of [...this.seen.keys()]) if (!Object.hasOwn(all, id)) { this.seen.delete(id); this.people.leave(id); changed = true; }
    for (const [id, text] of Object.entries(all)) {
      const old = this.seen.get(id), s = typeof text === 'string' && unpack(text, this.bounds);
      if (!s) continue;
      if (old?.text !== text) { this.seen.set(id, { text, again: true }); this.stirAt = performance.now(); changed = true; }
      else if (old.again) old.again = false;       // 動き終わりは、もう一度だけ伝えて止める
      else continue;                               // 止まったままの人は、描き直さない
      this.people.update(id, s);
    }
    if (changed) this.onChange();
  }

  // 席を外す。戻ったら、また送り始める
  leave() { clearTimeout(this.timer); this.post('', { keepalive: true }).catch(() => {}); }

  // やりとりをやめる
  close() { this.off.abort(); clearTimeout(this.timer); clearTimeout(this.goAway); this.take({}); }
}

// つながる前や、重さを確かめるときに使う、自動で歩くお試しのアバター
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
