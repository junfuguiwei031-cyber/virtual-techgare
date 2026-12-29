import * as THREE from 'three';
import { door, loadPass, savePass, dropPass } from './pass.js';

// マスコットとの会話。質問と返事は、同じ部屋を開いている全員に見える。
// 話せるのは、招待リンク（?mascot#join=…）を開いて札をもらった人だけ。札がない人には、会話の部品を出さず、通信もしない。
// ページを localhost か 127.0.0.1 で開いたときだけ、札がなくても、このPCの中の試作（8096、TRIAL=1）を使う
const PORT = 8096;
const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);

// 招待リンク・管理リンクの # を読み、すぐにアドレス欄から消す。#edit などほかの # には触らない
function takeInvite() {
  const m = /^#(join|admin)=(.*)$/s.exec(location.hash);
  if (!m) return null;
  history.replaceState(history.state, '', location.pathname + location.search);
  try {
    if (!/^[A-Za-z0-9_-]{10,800}$/.test(m[2])) throw 0;
    const d = JSON.parse(atob(m[2].replace(/-/g, '+').replace(/_/g, '/')));
    const base = door(d.u);
    if (!base || typeof d.k !== 'string' || !/^[A-Za-z0-9_-]{20,200}$/.test(d.k)) throw 0;
    return { base, code: d.k };
  } catch { return { bad: true }; }
}

// ページを開いてすぐ（部屋を読み込む前に）、アドレス欄から消す
let invite = takeInvite(), current = null;
addEventListener('hashchange', () => { const p = takeInvite(); if (!p) return; if (current) current.useInvite(p); else invite = p; });
const NEAR = 3.2;                 // 「話しかける」ボタンを出す距離（m）
const FAR = 8;                    // これより遠いと吹き出しを出さない（m）
const POLL = 1500, IDLE_POLL = 5000, NIGHT_POLL = 60000, MAX_RETRY = 60000;   // 問い合わせの間隔（ミリ秒）

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const FINE = 'AIの返事は間違うことがあります。悩みごとは、身近な人や相談窓口へ';
const shownFor = text => Math.min(20, Math.max(8, 6 + text.length * 0.1)) * 1000;   // 返事を見せておく時間（8〜20秒）

// ブラウザごとの番号（送りすぎを数えるためだけに使う）
const browserId = () => {
  try {
    let id = localStorage.getItem('techgare-talk-id');
    if (!id) localStorage.setItem('techgare-talk-id', id = crypto.randomUUID?.() || String(Math.random()).slice(2));
    return id;
  } catch { return ''; }
};

// 見た目。部屋に入っているときだけ出し、模様替え中は隠す
const CSS = `
/* 作品の展示のボタン（css/works.css）と重ならないようにする */
@media (any-pointer:coarse){body:not(.touring) #works-bar{bottom:calc(max(28px,env(safe-area-inset-bottom)) + 112px)}}
@media (max-width:640px){.touring #works-bar{bottom:calc(max(18px,env(safe-area-inset-bottom)) + 182px)}}
body:has(#talk-list:not([hidden])) #works-bar{visibility:hidden}
/* 身ぶりのボタンは、マスコットのボタンの上に置く。会話の一覧を開いているあいだは隠す */
#acts{bottom:calc(max(28px,env(safe-area-inset-bottom)) + 112px)}.touring #acts{bottom:calc(max(18px,env(safe-area-inset-bottom)) + 182px)}
body:has(#talk-list:not([hidden])) #acts{visibility:hidden}
#talk-bubble,#talk-dock,#talk-list,#talk-form{position:fixed;visibility:hidden}
.inside #talk-bubble,.inside #talk-dock,.inside #talk-list,.inside #talk-form{visibility:visible}
.editing #talk-bubble,.editing #talk-dock,.editing #talk-list,.editing #talk-form{visibility:hidden!important}
#talk-bubble{left:0;top:0;width:max-content;max-width:min(400px,calc(100vw - 24px));padding:10px 16px 12px;border-radius:10px;background:var(--paper);box-shadow:0 4px 18px rgba(35,32,27,.22);pointer-events:none;overflow-wrap:anywhere}
#talk-bubble.long{max-width:min(600px,calc(100vw - 24px))}
#talk-bubble::after{content:"";position:absolute;left:var(--tail,50%);bottom:-9px;margin-left:-10px;border:10px solid transparent;border-bottom:0;border-top-color:var(--paper)}
#talk-bubble p{margin:0}
.talk-who{font-size:13px;line-height:1.5;color:var(--soft);margin-bottom:4px!important;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.talk-say{font-size:19px;line-height:1.55;font-weight:500;color:var(--ink)}
#talk-bubble.thinking .talk-say{color:var(--soft)}
#talk-bubble.thinking .talk-say::after{content:"…";display:inline-block;animation:talk-dots 1.2s steps(4) infinite;width:1.2em;overflow:hidden;vertical-align:bottom;white-space:nowrap}
#talk-bubble.note .talk-say{font-size:16px;color:var(--soft)}
@keyframes talk-dots{from{width:0}to{width:1.2em}}
@media (prefers-reduced-motion:reduce){#talk-bubble.thinking .talk-say::after{animation:none}}
.talk-sr{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip-path:inset(50%)}
#talk-dock{right:max(16px,env(safe-area-inset-right));bottom:max(28px,env(safe-area-inset-bottom));display:flex;flex-direction:column;align-items:flex-end;gap:8px}
.touring #talk-dock{bottom:calc(max(18px,env(safe-area-inset-bottom)) + 70px)}
.in-arcade #talk-dock{display:none}
#talk-open{padding:0 20px;min-height:48px;border-radius:24px;background:var(--go);color:#fff;font-weight:700;font-size:16px;box-shadow:0 2px 10px rgba(35,32,27,.25)}
#talk-open kbd{display:none;margin-left:10px;padding:0 7px;border-radius:4px;background:rgba(255,255,255,.24);font:inherit;font-size:14px}
@media (hover:hover) and (pointer:fine){#talk-open kbd{display:inline-block}}
#talk-list-btn{position:relative;min-width:64px;padding:0 14px;border-radius:22px;background:var(--paper);font-weight:700;font-size:14px}
#talk-list-btn[aria-expanded=true]{background:var(--ink);color:var(--paper)}
.talk-badge{position:absolute;top:-6px;right:-6px;min-width:22px;height:22px;padding:0 6px;border-radius:11px;background:var(--go);color:#fff;font-size:12px;line-height:22px;text-align:center}
#talk-status{margin:0;padding:6px 12px;border-radius:16px;background:var(--paper);color:var(--soft);font-size:14px;font-weight:700}
#talk-list{right:max(16px,env(safe-area-inset-right));top:72px;bottom:calc(max(28px,env(safe-area-inset-bottom)) + 150px);width:min(360px,calc(100vw - 32px));display:flex;flex-direction:column;border-radius:8px;background:var(--paper);box-shadow:0 4px 18px rgba(35,32,27,.22);-webkit-user-select:text;user-select:text}
.touring #talk-list{bottom:calc(max(28px,env(safe-area-inset-bottom)) + 220px)}
#talk-list header,#talk-form header{display:flex;align-items:center;justify-content:space-between;gap:8px}
#talk-list header{padding:4px 4px 0 14px}
#talk-list h2{margin:0;font-size:16px}
.talk-note{margin:0;color:#1d6b4c;font-size:13px;font-weight:700}
#talk-list .talk-note{padding:0 14px 2px}
.talk-items{flex:1;overflow-y:auto;margin:0;padding:10px 14px;list-style:none;border-top:1px solid #ddd6c8}
.talk-items:empty::before{content:"まだ会話はありません";color:var(--soft);font-size:14px}
.talk-items li{margin:0 0 10px;padding:6px 10px;border-radius:6px;background:#ece6d9;font-size:15px;line-height:1.55;overflow-wrap:anywhere}
.talk-items li.ai{background:#e2efe9}.talk-items li.note{background:none;color:var(--soft)}
.talk-items[hidden]{display:none}
.talk-posts:empty::before{content:attr(data-none)}
.talk-posts li{white-space:pre-line}.talk-posts li.new{background:#fbeccb}
.talk-items small{display:block;color:var(--soft);font-size:12px}
.talk-x{width:44px;flex:none;background:none;font-size:22px;line-height:1}
#talk-form{left:0;right:0;top:72px;margin:auto;width:min(460px,calc(100vw - 24px));padding:8px 12px 10px;border-radius:8px;background:var(--paper);box-shadow:0 4px 18px rgba(35,32,27,.25);-webkit-user-select:text;user-select:text}
#talk-form input{font:inherit;font-size:16px;min-height:44px;min-width:0;padding:0 10px;border:1px solid #cfc7b6;border-radius:4px;background:#fff;color:var(--ink)}
.talk-name{display:flex;align-items:center;gap:8px;margin:4px 0 8px;font-size:14px;font-weight:700}.talk-name input{width:10em}
.talk-row{display:flex;gap:8px}.talk-row input{flex:1}
.talk-send{padding:0 18px;border-radius:4px;background:var(--go);color:#fff;font-weight:700}.talk-send:disabled{opacity:.5;cursor:default}
.talk-echo{margin:8px 0 0;padding:8px 10px 0;border-top:1px solid #ddd6c8;max-height:30vh;overflow-y:auto}.talk-echo p{margin:0}.talk-echo .talk-say{font-size:17px}.talk-echo.thinking .talk-say{color:var(--soft)}
.talk-wait{margin:6px 0 0;font-size:14px;color:var(--soft);min-height:1.4em}.talk-wait:empty{display:none}
.talk-fine{margin:6px 0 0;font-size:12px;line-height:1.45;color:var(--soft)}
#talk-list .talk-fine{margin:0;padding:0 14px 6px}
.talk-tools{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:0 14px 8px}
.talk-tools:empty{display:none}
.talk-act{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
.talk-tools button,.talk-act button{min-height:44px;padding:0 12px;border-radius:6px;background:#fff;border:1px solid #cfc7b6;font-size:14px;font-weight:700}
.talk-tools button.arm,.talk-act button.arm{background:#a3261c;border-color:#a3261c;color:#fff}
.talk-admin-note{margin:0;font-size:13px;color:#1d6b4c;font-weight:700}
.talk-admin-note:empty{display:none}
#talk-toast{position:fixed;left:0;right:0;top:calc(max(16px,env(safe-area-inset-top)) + 64px);margin:auto;width:fit-content;max-width:calc(100vw - 32px);padding:10px 16px;border-radius:8px;background:var(--ink);color:var(--paper);font-size:15px;font-weight:700;box-shadow:0 4px 18px rgba(35,32,27,.3);z-index:20}
@media (max-width:640px){#talk-form,#talk-list{top:calc(max(16px,env(safe-area-inset-top)) + 116px)}#talk-form .talk-name{margin:2px 0 6px}}
@media (max-height:560px){.talk-typing #stick,.talk-typing #talk-dock{visibility:hidden!important}}
@media (orientation:landscape) and (max-height:500px) and (any-pointer:coarse){
  #talk-dock{right:max(16px,calc(env(safe-area-inset-right) + 6px));bottom:max(12px,env(safe-area-inset-bottom));flex-direction:row;align-items:center;gap:8px;max-width:calc(100vw - max(24px,env(safe-area-inset-left)) - 136px - max(16px,calc(env(safe-area-inset-right) + 6px)))}
  .touring #talk-dock{bottom:calc(max(10px,env(safe-area-inset-bottom)) + 64px);max-width:calc(100vw - max(16px,env(safe-area-inset-left)) - max(16px,calc(env(safe-area-inset-right) + 6px)))}
  #talk-open,#talk-list-btn{flex:none}
  #talk-status{font-size:13px;padding:5px 10px;line-height:1.3;overflow-wrap:anywhere}
  #acts{bottom:calc(max(12px,env(safe-area-inset-bottom)) + 58px)}
  .touring #acts{bottom:calc(max(10px,env(safe-area-inset-bottom)) + 122px)}
  body:not(.touring) #works-bar{bottom:calc(max(12px,env(safe-area-inset-bottom)) + 58px)}
  .touring #works-bar{bottom:calc(max(10px,env(safe-area-inset-bottom)) + 122px)}
  #talk-list,.touring #talk-list{top:calc(env(safe-area-inset-top) + 8px);bottom:calc(env(safe-area-inset-bottom) + 8px);right:max(12px,env(safe-area-inset-right));width:min(420px,52vw);z-index:15}
  #talk-list header{padding:2px 4px 0 12px}
  #talk-list .talk-note{padding:0 12px 2px;font-size:12px}
  #talk-list .talk-fine{padding:0 12px 4px;font-size:11px;line-height:1.35}
  #talk-list .talk-tools{padding:0 12px 6px}
  #talk-list .talk-items{min-height:0;padding:8px 12px}
  body:has(#talk-list:not([hidden])) #talk-dock,body:has(#talk-list:not([hidden])) #tools,body:has(#talk-list:not([hidden])) #acts,body:has(#talk-list:not([hidden])) #works-bar,body:has(#talk-list:not([hidden])) #views{visibility:hidden!important}
  #talk-form{top:max(6px,env(safe-area-inset-top));left:max(12px,env(safe-area-inset-left));right:max(12px,env(safe-area-inset-right));width:min(560px,calc(100vw - max(12px,env(safe-area-inset-left)) - max(12px,env(safe-area-inset-right))));max-height:calc(var(--talk-vh,100dvh) - max(6px,env(safe-area-inset-top)) - 6px);overflow-y:auto;overscroll-behavior:contain;padding:6px 10px 8px;display:grid;grid-template-columns:auto minmax(0,1fr) 44px;gap:4px 8px;align-items:center;z-index:15}
  #talk-form header{display:contents}
  #talk-form .talk-name{grid-column:1;grid-row:1;margin:0;gap:6px;white-space:nowrap}
  #talk-form .talk-name input{width:7.5em}
  #talk-form .talk-note{grid-column:2;grid-row:1;font-size:12px;line-height:1.3;overflow-wrap:anywhere}
  #talk-form .talk-x{grid-column:3;grid-row:1}
  #talk-form .talk-row{grid-column:1/-1;grid-row:2}
  #talk-form .talk-fine{grid-column:1/-1;margin:2px 0 0}
  #talk-form .talk-wait{grid-column:1/-1;margin:2px 0 0}
  #talk-form .talk-echo{grid-column:1/-1;margin:4px 0 0;max-height:none;overflow:visible}
  #talk-bubble{max-width:min(380px,calc(100vw - max(24px,env(safe-area-inset-left) + env(safe-area-inset-right) + 24px)));padding:8px 12px 9px;scroll-margin-left:max(12px,env(safe-area-inset-left));scroll-margin-right:max(12px,env(safe-area-inset-right));scroll-margin-top:calc(max(12px,env(safe-area-inset-top)) + 52px);scroll-margin-bottom:calc(max(12px,env(safe-area-inset-bottom)) + 66px)}
  .touring #talk-bubble{scroll-margin-bottom:calc(max(10px,env(safe-area-inset-bottom)) + 68px)}
  #talk-bubble.long{max-width:min(480px,calc(100vw - max(24px,env(safe-area-inset-left) + env(safe-area-inset-right) + 24px)))}
  #talk-bubble .talk-who{font-size:12px;line-height:1.35;-webkit-line-clamp:1;margin-bottom:2px!important}
  #talk-bubble .talk-say{font-size:14px;line-height:1.45;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
  #talk-bubble.note .talk-say{font-size:13px}
  #talk-toast{left:max(16px,env(safe-area-inset-left));right:auto;top:max(8px,env(safe-area-inset-top));margin:0;max-width:min(480px,calc(100vw - max(16px,env(safe-area-inset-left)) - max(16px,env(safe-area-inset-right))));padding:4px 10px;font-size:13px;line-height:1.35;pointer-events:none}
  body.inside #talk-toast{top:calc(max(12px,env(safe-area-inset-top)) + 86px);max-width:min(460px,calc(100vw - max(16px,env(safe-area-inset-left)) - max(16px,env(safe-area-inset-right))))}
}
`;

export class Talk {
  constructor({ mascot, camera, wake, controls, canvas, eye, touring }) {
    Object.assign(this, { mascot, camera, wake, controls, canvas, eye, touring });
    this.near = false; this.seen = false; this.away = false; this.gen = 0;   // away：マスコットのいない、ゲートの先の広場にいる
    this.id = browserId();
    current = this;
    if (invite) { const p = invite; invite = null; this.useInvite(p); }
    this.connect();
  }

  // 札があれば招待の会話に、なければ（localhost のときだけ）試作に、どちらもなければ何もしない
  connect() {
    const pass = loadPass();
    this.conn = pass ? { base: pass.base, token: pass.token, admin: pass.role === 'admin' }
      : LOCAL ? { base: `http://${location.hostname}:${PORT}`, trial: true } : null;
    this.gen++;
    clearTimeout(this.timer);
    if (!this.conn) { if (this.form) this.stop(); return; }
    if (!this.form) this.build();
    this.after = 0;               // 受け取った最後の発言の番号
    this.items = [];
    this.logList.replaceChildren();
    this.first = true;            // 最初の受け取り（古い会話は一覧だけに出す）
    this.unread = 0;
    this.bubble = null;           // いま吹き出しに出しているもの { qid, aid, name, q, a, until }
    this.retry = POLL; this.online = null; this.busy = false; this.paused = false; this.asking = false;
    this.dead = false;
    this.adminBar();
    this.poll();
  }

  // 招待リンクで札をもらう。入口のアドレスが正しくないときは、どこにも送らない
  async useInvite(p) {
    if (p.bad) { this.toast('招待リンクの形が正しくありません。もらったリンクをそのまま開いてください。'); return; }
    try {
      const r = await fetch(`${p.base}/join`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: p.code }), cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || typeof d.token !== 'string') { this.toast(d.error || '招待リンクが使えませんでした。'); return; }
      try { savePass({ base: p.base, token: d.token, role: d.role === 'admin' ? 'admin' : 'member', exp: d.exp }); }
      catch { this.toast('このブラウザでは、招待を覚えておけません（保存が止められています）。'); return; }
      this.toast(d.role === 'admin' ? '管理する人として入りました。' : '招待を受け取りました。マスコットと話せます。');
      this.connect();
    } catch { this.toast('マスコットのサーバーにつながりません。時間をおいて、招待リンクを開き直してください。'); }
  }

  toast(text) {
    if (!this.toastEl) {
      this.toastEl = el('p', { id: 'talk-toast', role: 'status', hidden: true });
      document.body.append(this.toastEl);
    }
    this.toastEl.textContent = text;
    this.toastEl.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.toastEl.hidden = true; }, 7000);
  }

  // 札が使えなくなった（401）。札を消し、入り直しを頼む
  expire() {
    dropPass();
    this.gen++;
    clearTimeout(this.timer);
    this.conn = null;
    this.stop('招待リンクを開き直してください');
  }

  // 会話をやめ、部品を隠す。理由があれば、それだけを右下に出す
  stop(why) {
    this.close();
    this.dead = true; this.bubble = null; this.online = false;
    this.status.textContent = why || '';
    this.status.hidden = !why;
    this.listBtn.hidden = true;
    this.adminBar();
    this.mark(); this.place();
    if (this.mascot.state !== 'idle') { this.mascot.state = 'idle'; this.wake(); }
  }

  async api(path, body) {
    const c = this.conn, gen = this.gen;
    const headers = { 'Content-Type': 'application/json' };
    if (c.token) headers.Authorization = `Bearer ${c.token}`;
    const r = await fetch(c.base + path, { method: 'POST', headers, body: JSON.stringify(body), cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (r.status === 401 && c.token && gen === this.gen) { this.expire(); throw new Error('招待リンクを開き直してください。'); }
    return r;
  }

  listen() {
    document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(this.timer); else if (this.conn) this.poll(); });
    addEventListener('resize', () => this.fitKeyboard());
    // 見回し中は矢印がなくボタンを押せないので、T でも話しかけられるようにする
    addEventListener('keydown', e => {
      if (e.code !== 'KeyT' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || !this.conn || this.away || this.open.hidden || !document.body.classList.contains('inside') || document.body.classList.contains('editing') || document.querySelector('dialog[open]')) return;
      e.preventDefault();         // 押した「t」が入力欄に入らないようにする
      this.show(true);
    });
    // 入力欄や一覧を開いたまま画面を押したら、閉じて見回しに戻る
    document.addEventListener('pointerlockchange', () => { if (this.controls.locked) { this.show(false); this.toggleList(false); } });
    visualViewport?.addEventListener('resize', () => this.fitKeyboard());
    visualViewport?.addEventListener('scroll', () => this.fitKeyboard());
  }

  build() {
    this.touch = matchMedia('(any-pointer: coarse)');
    document.head.append(el('style', { textContent: CSS }));
    // 頭の上の吹き出し（マスコットの位置に合わせて動く）
    this.who = el('p', { className: 'talk-who' });
    this.say = el('p', { className: 'talk-say' });
    this.balloon = el('div', { id: 'talk-bubble', hidden: true }, this.who, this.say);
    // 読み上げソフトに伝える所（吹き出しは位置が動くので、別に置く）
    this.live = el('p', { id: 'talk-live', className: 'talk-sr', role: 'status' });
    this.live.setAttribute('aria-live', 'polite');

    // 右下の2つのボタン
    this.open = el('button', { id: 'talk-open', type: 'button', hidden: true }, '話しかける', el('kbd', { textContent: 'T' }));
    this.open.setAttribute('aria-label', '話しかける');
    this.open.setAttribute('aria-keyshortcuts', 'T');
    this.badge = el('span', { className: 'talk-badge', hidden: true });
    this.listBtn = el('button', { id: 'talk-list-btn', type: 'button' }, el('span', { textContent: '会話' }), this.badge);
    this.listBtn.setAttribute('aria-expanded', 'false');
    this.listBtn.setAttribute('aria-controls', 'talk-list');
    this.status = el('p', { id: 'talk-status', role: 'status', hidden: true });
    this.dock = el('div', { id: 'talk-dock' }, this.status, this.open, this.listBtn);
    this.dock.setAttribute('role', 'group');
    this.dock.setAttribute('aria-label', 'マスコットとの会話');

    // 会話の一覧（ふだんは畳む）
    this.logList = el('ol', { className: 'talk-items' });
    this.closeList = el('button', { type: 'button', className: 'talk-x', textContent: '×' });
    this.closeList.setAttribute('aria-label', '会話の一覧を閉じる');
    this.tools = el('div', { className: 'talk-tools' });       // 管理する人だけ：会話を止める／再開する
    this.listHead = el('h2', { textContent: 'マスコットとの会話' });
    this.listNote = el('p', { className: 'talk-note', textContent: '会話は、部屋にいる全員に見えます' });
    this.listFine = el('p', { className: 'talk-fine', textContent: FINE });
    this.list = el('section', { id: 'talk-list', hidden: true }, el('header', {}, this.listHead, this.closeList), this.listNote, this.listFine, this.tools, this.logList);
    this.list.setAttribute('aria-label', 'マスコットとの会話の一覧');

    // 名前と質問の入力欄（画面のキーボードに隠れにくいよう、上のほうに出す）
    this.nameIn = el('input', { id: 'talk-name', maxLength: 12, autocomplete: 'nickname', placeholder: 'ゲスト' });
    this.textIn = el('input', { id: 'talk-text', maxLength: 200, autocomplete: 'off', placeholder: 'マスコットに聞きたいこと', enterKeyHint: 'send' });
    this.send = el('button', { type: 'submit', className: 'talk-send', textContent: '送る' });
    this.closeForm = el('button', { type: 'button', className: 'talk-x', textContent: '×' });
    this.closeForm.setAttribute('aria-label', '閉じる');
    this.formNote = el('p', { className: 'talk-wait', role: 'status' });
    // 頭の上に吹き出しを置く場所がないときは、入力欄の中に返事を出す（読み上げは talk-live で伝える）
    this.echoWho = el('p', { className: 'talk-who' });
    this.echoSay = el('p', { className: 'talk-say' });
    this.echo = el('div', { className: 'talk-echo', hidden: true }, this.echoWho, this.echoSay);
    this.echo.setAttribute('aria-hidden', 'true');
    this.form = el('form', { id: 'talk-form', hidden: true, noValidate: true },
      el('header', {}, el('p', { className: 'talk-note', textContent: '会話は、部屋にいる全員に見えます' }), this.closeForm),
      el('label', { className: 'talk-name' }, el('span', { textContent: '名前' }), this.nameIn),
      el('div', { className: 'talk-row' }, this.textIn, this.send),
      el('p', { className: 'talk-fine', textContent: FINE }),
      this.formNote, this.echo);
    this.form.setAttribute('aria-label', 'マスコットに話しかける');
    this.textIn.setAttribute('aria-label', '質問');
    try { this.nameIn.value = localStorage.getItem('techgare-talk-name') || ''; } catch {}
    document.body.append(this.balloon, this.live, this.dock, this.list, this.form);

    this.open.onclick = () => this.show(true);
    this.closeForm.onclick = () => this.show(false);
    this.listBtn.onclick = () => this.toggleList();
    this.closeList.onclick = () => this.toggleList(false);
    this.form.onsubmit = e => { e.preventDefault(); this.submit(); };
    // 入力中のキーは、歩く操作や視点の切り替えに渡さない
    for (const box of [this.form, this.list]) {
      box.addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); box === this.form ? this.show(false) : this.toggleList(false); return; }
        // 日本語の変換を確定する Enter では送らない
        if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229)) { e.preventDefault(); return; }
        if (e.key === 'Enter' && e.target === this.nameIn) { e.preventDefault(); this.textIn.focus(); }
      });
      box.addEventListener('keyup', e => e.stopPropagation());
    }
    this.listen();
  }

  // 入力欄を開く・閉じる。閉じたら歩く操作に戻る
  show(on) {
    if (on === !this.form.hidden) return;
    this.form.hidden = !on;
    document.body.classList.toggle('talk-typing', on);
    if (on) {
      if (this.toastEl) this.toastEl.hidden = true;   // お知らせが入力欄に重ならないようにする
      this.controls.release();
      this.relock = this.controls.locked;   // 閉じたら、見回しに戻す
      this.controls.free();
      this.toggleList(false);
      this.fitKeyboard();
      (this.nameIn.value ? this.textIn : this.nameIn).focus();
    } else {
      this.formNote.textContent = '';
      this.echo.hidden = true;
      this.canvas.focus({ preventScroll: true });
      if (this.relock) this.controls.capture({ pointerType: 'mouse' });
      this.relock = false;
    }
    this.mark();
    this.place();
  }

  close() { if (!this.form) return; this.relock = false; this.show(false); this.toggleList(false); }

  // 管理する人の道具。押し間違えないよう、2回目に押したときだけ実行する
  confirm(button, ask, run) {
    if (button.classList.contains('arm')) {
      clearTimeout(button.disarm);
      button.classList.remove('arm'); button.textContent = button.dataset.label;
      run();
      return;
    }
    button.dataset.label = button.textContent;
    button.classList.add('arm');
    button.textContent = ask;
    button.disarm = setTimeout(() => { button.classList.remove('arm'); button.textContent = button.dataset.label; }, 5000);
  }

  async admin(path, body, done) {
    try {
      const r = await this.api(path, body);
      this.adminNote.textContent = r.ok ? done : r.status === 404 ? 'その発言は、もうありません。' : 'うまくいきませんでした。';
    } catch (error) { this.adminNote.textContent = error.message.includes('招待') ? error.message : 'サーバーにつながりませんでした。'; }
    this.poll();
  }

  adminBar() {
    const on = !!this.conn?.admin && !this.dead;
    if (!on) { this.tools.replaceChildren(); if (this.posts && !this.posts.hidden) this.showPosts(false); return; }
    if (!this.pauseBtn) {
      this.pauseBtn = el('button', { type: 'button' });
      this.pauseBtn.onclick = () => this.confirm(this.pauseBtn, this.paused ? 'もう一度押すと再開します' : 'もう一度押すと止めます',
        () => this.admin('/admin/pause', { on: !this.paused }, this.paused ? '会話を再開しました。' : '会話を止めました。'));
      this.adminNote = el('p', { className: 'talk-admin-note', role: 'status' });
    }
    if (!this.pauseBtn.classList.contains('arm')) this.pauseBtn.textContent = this.paused ? '会話を再開する' : '会話を止める';
    if (!this.postsBtn) {
      this.postsBtn = el('button', { type: 'button' });
      this.postsBtn.onclick = () => this.showPosts(this.posts.hidden);
      this.posts = el('ol', { className: 'talk-items talk-posts', hidden: true });
      this.posts.setAttribute('aria-label', '届いた提案');
      this.logList.after(this.posts);
    }
    this.postsBtn.hidden = typeof this.mail !== 'boolean';   // 提案を受け取れないサーバーでは出さない
    this.postsBtn.textContent = !this.posts.hidden ? '会話に戻る' : this.mail ? '届いた提案（新着あり）' : '届いた提案';
    if (!this.tools.firstChild) this.tools.append(this.pauseBtn, this.postsBtn, this.adminNote);
  }

  // 提案ポストに、読んでいない提案があるか（online.js の返事から。true / false、使えないときは undefined）
  setMail(on) {
    this.mail = on;
    if (!this.form) return;
    this.adminBar();
    if (this.posts && !this.posts.hidden && this.conn?.admin) { if (typeof on === 'boolean') this.loadPosts(); else this.showPosts(false); }
  }

  // 管理する人だけ：会話の一覧の所に、届いた提案を出す
  showPosts(on) {
    if (!this.posts) return;
    this.posts.hidden = !on;
    this.logList.hidden = this.listFine.hidden = on;
    this.listHead.textContent = on ? '届いた提案' : 'マスコットとの会話';
    this.listNote.textContent = on ? '提案は、管理する人だけに見えます' : '会話は、部屋にいる全員に見えます';
    this.adminNote.textContent = '';
    if (on) this.loadPosts(); else this.posts.replaceChildren();
    this.adminBar();
  }

  async loadPosts() {
    const gen = this.gen;
    try {
      const r = await this.api('/admin/posts', {}), d = await r.json();
      if (gen !== this.gen || this.posts.hidden) return;
      if (!r.ok) throw new Error();
      this.posts.dataset.none = '提案はまだありません';
      this.posts.replaceChildren(...d.posts.map(p => this.postRow(p)));
    } catch { if (gen === this.gen) this.adminNote.textContent = '提案を読めませんでした。時間をおいて、もう一度開いてください。'; }
  }

  // 提案の文は、必ずただの文字として入れる
  postRow(p) {
    const when = new Date(p.at * 1000).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const act = el('div', { className: 'talk-act' }), del = el('button', { type: 'button', textContent: '消す' });
    if (!p.read) {
      const read = el('button', { type: 'button', textContent: '読んだ' });
      read.onclick = () => this.postAct('/admin/read', p.id, '読んだ印を付けました。');
      act.append(read);
    }
    del.setAttribute('aria-label', 'この提案を消す');
    del.onclick = () => this.confirm(del, 'もう一度押すと消します', () => this.postAct('/admin/drop', p.id, '提案を消しました。'));
    act.append(del);
    return el('li', { className: p.read ? '' : 'new' }, el('small', { textContent: `${when}${p.read ? '　読みました' : '　まだ読んでいません'}` }), el('span', { textContent: p.text }), act);
  }

  async postAct(path, id, done) {
    try {
      const r = await this.api(path, { id });
      this.adminNote.textContent = r.ok ? done : r.status === 404 ? 'その提案は、もうありません。' : 'うまくいきませんでした。';
    } catch (error) { this.adminNote.textContent = error.message.includes('招待') ? error.message : 'サーバーにつながりませんでした。'; return; }
    await this.loadPosts();
  }

  toggleList(on = this.list.hidden) {
    if (on === !this.list.hidden) return;
    this.list.hidden = !on;
    this.listBtn.setAttribute('aria-expanded', on);
    this.place();
    if (on) {
      if (this.toastEl) this.toastEl.hidden = true;
      this.show(false);
      this.controls.release();
      this.unread = 0;
      this.mark();
      this.logList.scrollTop = this.logList.scrollHeight;
      this.closeList.focus();
    } else if (this.form.hidden) this.canvas.focus({ preventScroll: true });
  }

  // 画面のキーボードが出たら、見えている範囲の上に入力欄を置く
  fitKeyboard() {
    const v = visualViewport;
    this.form.style.transform = v && v.offsetTop > 0 ? `translateY(${v.offsetTop}px)` : '';
    this.form.style.setProperty('--talk-vh', v ? `${Math.floor(v.height)}px` : '100dvh');
  }

  async submit() {
    const text = this.textIn.value.trim(), name = this.nameIn.value.trim();
    if (!text || this.waiting) return;
    if (!this.online) { this.formNote.textContent = `${this.status.textContent || 'マスコットはお休み中です'}。`; return; }
    try { localStorage.setItem('techgare-talk-name', name); } catch {}
    this.waiting = true;
    this.send.disabled = true;
    this.formNote.textContent = '送りました。返事を待っています';
    this.textIn.value = '';
    setTimeout(() => this.poll(), 250);   // 考え中になったことを、すぐに受け取る
    try {
      const r = await this.api('/say', this.conn.trial ? { name, text, from: this.id } : { name, text });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || '送れませんでした。少し待ってから、もう一度送ってください。');
      this.formNote.textContent = d.who === 'note' ? 'マスコットはお休み中です。' : '';
    } catch (error) {
      this.formNote.textContent = error.message && !/fetch/i.test(error.message) ? error.message : '送れませんでした。マスコットはお休み中かもしれません。';
      if (!this.textIn.value) this.textIn.value = text;
    }
    this.waiting = false;
    this.send.disabled = false;
    if (this.conn) this.poll();
  }

  // 新しい発言と、今の様子を問い合わせる。画面が裏にあるときは問い合わせない
  async poll() {
    clearTimeout(this.timer);
    if (document.hidden || !this.conn) return;
    if (this.asking) { this.again = true; return; }   // 問い合わせ中なら、終わってからもう一度
    this.asking = true;
    const gen = this.gen;
    let next;
    try {
      // 招待の会話では、札を付けて POST で聞く（アドレスが毎回同じなので、送る前の問い合わせが少なくて済む）
      const r = this.conn.trial ? await fetch(`${this.conn.base}/log?after=${this.after}`, { cache: 'no-store' }) : await this.api('/log', { after: this.after });
      if (!r.ok) throw new Error(r.status);
      const d = await r.json();
      if (gen !== this.gen) return;
      this.receive(d);
      this.retry = POLL;
      next = d.open === false && !d.busy ? NIGHT_POLL : d.ai === false ? IDLE_POLL : POLL;
    } catch {
      if (gen !== this.gen) { this.asking = false; return; }
      this.setOnline(false);
      next = this.retry;
      this.retry = Math.min(MAX_RETRY, this.retry * 2);   // つながらないときは、間隔を少しずつ延ばす
    }
    this.asking = false;
    if (this.again) { this.again = false; next = Math.min(next, 200); }
    clearTimeout(this.timer);
    if (!document.hidden && this.conn) this.timer = setTimeout(() => this.poll(), next);
  }

  receive({ items, last, first, busy, ai, open, opens, gone = [], paused = false }) {
    if (last < this.after) { this.after = 0; this.items = []; this.logList.replaceChildren(); this.first = true; }   // サーバーが動かし直された
    // 古くなった発言、夜に消えた発言、管理する人が消した発言は、一覧からも吹き出しからも消す
    const drop = new Set(gone);
    for (const m of this.items) if (m.id < first) drop.add(m.id);
    if (drop.size) {
      this.items = this.items.filter(m => !drop.has(m.id));
      for (const li of [...this.logList.children]) if (drop.has(+li.dataset.id)) li.remove();
      const b = this.bubble;
      if (b && (drop.has(b.qid) || drop.has(b.aid))) { this.bubble = null; this.talkUntil = 0; }
    }
    for (const m of items) {
      if (m.id <= this.after) continue;
      this.after = m.id;
      if (drop.has(m.id)) continue;
      this.items.push(m);
      this.logList.append(this.row(m));
      if (this.first) continue;    // 途中から入った人には、古い会話を吹き出しで再生しない
      if (!this.away) this.live.textContent = m.who === 'human' ? `${m.name}さんの質問：${m.text}` : m.who === 'ai' ? `マスコット：${m.text}` : m.text;
      if (m.who === 'human') this.bubble = { qid: m.id, name: m.name, q: m.text, a: null, until: Infinity };
      else {
        const q = this.items.find(x => x.id === m.re) || (this.items.at(-2)?.who === 'human' ? this.items.at(-2) : null);
        this.bubble = { qid: q?.id, aid: m.id, name: q?.name, q: q?.text, a: m.text, note: m.who === 'note', until: performance.now() + shownFor(m.text) };
        this.talkUntil = m.who === 'ai' ? performance.now() + Math.min(6000, 1500 + m.text.length * 60) : 0;
      }
      if (!this.seen && this.list.hidden) this.unread++;
    }
    if (items.length && !this.list.hidden) this.logList.scrollTop = this.logList.scrollHeight;
    this.first = false;
    this.busy = busy;
    if (this.paused !== paused) { this.paused = paused; this.adminBar(); }
    // 夜は会話を受けない。終わりの前に届いた質問の返事は、見せ終わってから休む
    const night = open === false && !busy && !(this.bubble && performance.now() < this.bubble.until);
    this.setOnline(paused ? false : open === false ? !night : ai !== false,
      paused ? '会話は、いま止まっています' : night ? `おやすみ中です。${opens < 12 ? '朝' : ''}${opens}時にまた話そうね` : undefined);
    this.paint();
  }

  row(m) {
    const li = el('li', { className: m.who }, el('small', { textContent: m.who === 'ai' ? 'マスコット' : m.who === 'note' ? 'お知らせ' : `${m.name}さん` }), el('span', { textContent: m.text }));
    li.dataset.id = m.id;
    if (this.conn?.admin) {       // 管理する人だけ：消す、この人を止める
      const del = el('button', { type: 'button', textContent: '消す' });
      del.setAttribute('aria-label', m.who === 'human' ? 'この質問と返事を消す' : 'この返事と質問を消す');
      del.onclick = () => this.confirm(del, 'もう一度押すと消します', () => this.admin('/admin/delete', { id: m.id }, '消しました。'));
      const act = el('div', { className: 'talk-act' }, del);
      if (m.who === 'human') {
        const stop = el('button', { type: 'button', textContent: 'この人を止める' });
        stop.onclick = () => this.confirm(stop, 'もう一度押すと止めます', () => this.admin('/admin/block', { id: m.id }, `${m.name}さんの発言を止めました。`));
        act.append(stop);
      }
      li.append(act);
    }
    return li;
  }

  setOnline(on, why = 'マスコットはお休み中です') {
    if (this.dead) return;
    this.listBtn.hidden = false;
    const text = on ? '' : why;
    if (this.online === on && this.status.textContent === text) return;
    this.online = on;
    this.status.textContent = text;
    this.status.hidden = on;
    if (!on) this.bubble = null;
    this.paint();
  }

  // マスコットの表情と、吹き出しの中身を決める
  paint() {
    const now = performance.now(), b = this.bubble;
    if (b && now > b.until) this.bubble = null;
    const state = this.dead ? 'idle' : !this.online ? 'resting' : this.busy && (!b || !b.a) ? 'thinking' : now < (this.talkUntil || 0) ? 'talking' : 'idle';
    if (this.mascot.state !== state) { this.mascot.state = state; this.wake(); }
    clearTimeout(this.later);
    const ends = [this.bubble?.until, this.talkUntil].filter(t => t > now && t < Infinity);
    if (ends.length) this.later = setTimeout(() => this.paint(), Math.min(...ends) - now + 30);
    const show = this.bubble;
    if (show) {
      for (const [who, say, box] of [[this.who, this.say, this.balloon], [this.echoWho, this.echoSay, this.echo]]) {
        who.textContent = show.q ? `${show.name}さんの質問：${show.q}` : '';
        who.hidden = !show.q;
        say.textContent = show.a ?? '考えています';
        box.classList.toggle('thinking', !show.a);
        box.classList.toggle('note', !!show.note);
      }
      this.balloon.classList.toggle('long', (show.a || '').length > 70);   // 長い返事は横に広げ、顔にかかりにくくする
    }
    this.place();
    this.mark();
  }

  mark() {
    this.badge.textContent = this.unread > 9 ? '9+' : this.unread;
    this.badge.hidden = !this.unread;
    this.listBtn.setAttribute('aria-label', this.unread ? `会話の一覧（新しい会話 ${this.unread}件）` : '会話の一覧');
    // スマホなどのタッチ画面では、離れていても話しかけられる。キーボードとマウスだけのPCでは、近くにいるときだけ
    this.open.hidden = !((this.near || this.touch.matches) && this.online && this.conn) || !this.form.hidden;
  }

  // 3Dを描くたびに呼ぶ。近いか、見えているかを調べ、吹き出しをマスコットの頭の上に置く
  frame() {
    // 広場にいる間は、会話の部品を出さない。受け取りは続け、部屋に戻ったら新しい会話の数で知らせる
    const away = document.body.classList.contains('in-arcade');
    if (this.form && away !== this.away) {
      this.away = away;
      if (away) { this.close(); this.near = this.seen = false; this.live.textContent = ''; this.mark(); this.place(); }
    }
    if (away) return;
    if (!this.form || !this.conn) { if (this.form && !this.balloon.hidden) this.place(); return; }
    const e = this.eye(), d = Math.hypot(e.x - this.mascot.x, e.z - this.mascot.z);
    this.camera.updateMatrixWorld();
    const p = this.mascot.top.clone().project(this.camera), c = new THREE.Vector3(this.mascot.x, this.mascot.top.y * 0.6, this.mascot.z).project(this.camera);
    const inView = [p, c].some(v => v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1.05);
    const near = d < NEAR && (!this.touring() || inView);
    this.seen = inView && d < FAR;
    this.anchor = p;
    if (near !== this.near) { this.near = near; this.mark(); }
    this.place();
  }

  place() {
    const b = this.balloon, typing = !this.form.hidden;
    let on = !!this.bubble && this.seen && this.list.hidden && !!this.anchor && !document.body.classList.contains('editing');
    if (b.hidden === on) b.hidden = !on;
    const W = innerWidth, H = innerHeight, m = 12;
    let x = 0, y = 0, w = 0;
    if (on) {
      const land = this.touch.matches && W > H && H <= 500, cs = land ? getComputedStyle(b) : null;
      const ml = cs ? parseFloat(cs.scrollMarginLeft) || m : m, mr = cs ? parseFloat(cs.scrollMarginRight) || m : m;
      const top = typing ? this.form.getBoundingClientRect().bottom + 10 : cs ? parseFloat(cs.scrollMarginTop) || 64 : W < 640 ? 132 : 72;
      const bot = cs ? parseFloat(cs.scrollMarginBottom) || 78 : 150, h = b.offsetHeight;
      w = b.offsetWidth;
      x = Math.max(ml, Math.min(W - w - mr, (this.anchor.x + 1) / 2 * W - w / 2));
      y = (1 - this.anchor.y) / 2 * H - h - 14;
      // 入力中で、頭の上に入りきらないときは、顔に重ねずに入力欄の中に出す
      if (typing && y < top) { on = false; b.hidden = true; }
      y = Math.max(top, Math.min(H - h - bot, y));
    }
    const echo = typing && !!this.bubble && !on;
    if (this.echo.hidden === echo) this.echo.hidden = !echo;
    if (!on) return;
    b.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    // 吹き出しのしっぽは、マスコットの頭のほうへ向ける
    b.style.setProperty('--tail', `${Math.round(Math.max(18, Math.min(w - 18, (this.anchor.x + 1) / 2 * W - x)))}px`);
  }
}
