import { dropPass } from './pass.js';

// 招待リンクで入った人どうしで、アバターの姿と位置だけをやりとりする。名前や写真は送らない。相手は PC2 の会話サーバー（mascot/server.py の /here）
// 1人分は「35,120,-340,90,7w」の形（種類と色、x cm、z cm、向き°、身ぶりの通し番号と種類）
const FORM = /^([0-5])([0-7]),(-?\d{1,4}),(-?\d{1,4}),(-?\d{1,3}),(\d{1,6})([nwjc])$/;
const RAD = Math.PI / 180;
// ゲートの先の広場。中心は x、z（m）で、どの向きにも half まで。
// 送るときは広場の中心から見た位置にし、部屋と重ならないよう z を shift だけずらす（サーバーの形は x、z が4桁の cm まで）。
// 前の版のページは、部屋の外の位置を読まないので、広場の人を描かない
export const PLAZA = { x: 100, z: 0, half: 12.5, shift: -50 };

export const pack = (s, place = 'room') => {
  const deg = Math.round(Math.atan2(Math.sin(s.yaw), Math.cos(s.yaw)) / RAD);
  const x = place === 'plaza' ? s.x - PLAZA.x : s.x, z = place === 'plaza' ? s.z - PLAZA.z + PLAZA.shift : s.z;
  return `${s.kind}${s.color},${Math.round(x * 100)},${Math.round(z * 100)},${deg},${s.seq % 1000000}${s.last || 'n'}`;
};
export const unpack = (text, b) => {
  const m = FORM.exec(text);
  if (!m) return null;
  let place = 'room', x = m[3] / 100, z = m[4] / 100;
  if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) {
    if (Math.max(Math.abs(x), Math.abs(z - PLAZA.shift)) > PLAZA.half) return null;
    place = 'plaza'; x += PLAZA.x; z += PLAZA.z - PLAZA.shift;
  }
  return { place, kind: +m[1], color: +m[2], x, z, yaw: m[5] * RAD, seq: +m[6], act: m[7] };
};
// 人が多いほど送る間隔を広げ、通信量をおさえる
export const pace = people => (people < 15 ? 0.3 : people < 35 ? 0.45 : 0.65);

const ALONE = 2, STILL = 1;            // だれもいないとき、だれも動いていないときの、やりとりの間隔（秒）
const PHONE = matchMedia('(pointer: coarse)');
const AWAY = 240;                      // PCで画面を隠したまま、この秒数たったら席を外す（そのあとはブラウザが通信を間引くため）

export class Online {
  constructor({ pass, bounds, people, onChange, place = 'room', onNews = () => {} }) {
    Object.assign(this, { pass, bounds, people, onChange, place, onNews });   // place：自分がいる場所（room か plaza）
    this.tab = Array.from(crypto.getRandomValues(new Uint8Array(10)), b => (b % 36).toString(36)).join('');
    this.seen = new Map();             // いまいる人の番号と、最後に届いた様子（部屋と広場の両方）
    this.sentPlace = null;             // サーバーに置いてある自分の位置が、どちらの場所のものか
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

  // 自分のほかに、部屋と広場にいる人数
  get others() { return this.seen.size; }

  // その場所にいる、ほかの人の位置
  at(place) { return [...this.seen.values()].map(p => unpack(p.text, this.bounds)).filter(s => s.place === place); }

  // 部屋と広場を行き来した。描く人を、行った先の人に入れ替える
  move(place, state) {
    this.place = place;
    this.text = pack(state, place); this.seq = state.seq; this.movedAt = performance.now();
    this.people.reset();
    for (const [id, { text }] of this.seen) this.show(id, unpack(text, this.bounds));
    this.soon(0);
  }

  show(id, s) { if (s.place === this.place) this.people.update(id, s); else this.people.leave(id); }

  setState(state) { if (this.state !== state) { this.state = state; this.onChange(); } }

  // いまの自分の様子。歩いたり身ぶりをしたりしたら、待たずに送る
  tell(state) {
    const text = pack(state, this.place);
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
    // 場所を移ったときは、いちど席を外してから行った先に出る。番号が新しくなるので、前の版のページにも、前の場所に止まった姿が残らない
    const moving = this.sentPlace !== null && this.sentPlace !== this.place, spot = this.joined && !moving ? this.text : '';
    if (spot) this.sentPlace = this.place;
    let next;
    try {
      const r = await this.post(spot, { signal: stop.signal });
      if (r.status === 401) { this.close(); dropPass(); return; }
      if (!r.ok) throw new Error(r.status);
      const d = await r.json();
      if (this.off.signal.aborted || this.away) return;
      this.fails = 0;
      if (!spot) this.sentPlace = null;
      this.take(d.people || {});
      this.onNews(d, this.askedAt);               // サーバーからの知らせ（提案ポスト、みんなで聞いている曲など）。問い合わせた時刻も渡す
      this.setState('open');
      const now = performance.now(), quick = pace(this.others);
      next = moving ? 0 : !this.seen.size ? ALONE : now - this.movedAt < 3000 || now - (this.stirAt || -1e9) < 3000 ? quick : STILL;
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
      this.show(id, s);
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
    Object.assign(this, { people, onChange, walkerFor, state: 'open', joined: false });
    this.bots = Array.from({ length: Math.min(100, count) }, (_, i) => ({ id: `bot${i}`, w: walkerFor(), kind: i % 6, color: (i * 5 + (i / 8 | 0)) % 8, seq: 0, act: 'n', pause: Math.random() * 6, next: 0.3 + i * Math.min(0.25, 6 / count), goal: null }));
    this.at = performance.now();
    this.timer = setInterval(() => this.tick(), 100);
  }
  tell() {}
  get others() { return this.people.size; }
  at() { return []; }
  // 重さを広場でも確かめられるよう、いっしょに移る
  move(place) {
    this.plaza = place === 'plaza';
    this.people.reset();
    for (const b of this.bots) Object.assign(b, { w: this.walkerFor(), goal: null, on: false, dirty: true });
  }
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
        else b.goal = this.plaza ? { x: PLAZA.x + Math.random() * 16 - 8, z: PLAZA.z + Math.random() * 16 - 8, left: 8 } : { x: Math.random() * 5.4 - 2.7, z: Math.random() * 8.6 - 4.8, left: 5 };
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
