import * as THREE from 'three';
import { door, loadPass, savePass, dropPass } from './pass.js';

// マスコットとの会話と、メンバー同士の chat。どちらも、招待された人の全員に見える。「みんな」に送った言葉は、AIに渡らない。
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
const TURNED = 15000;             // 返事のあと、マスコットがこちらを向いている時間（ミリ秒）
const POLL = 1500, IDLE_POLL = 5000, NIGHT_POLL = 60000, MAX_RETRY = 60000;   // 問い合わせの間隔（ミリ秒）

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const FINE = 'AIの返事は間違うことがあります。悩みごとは、身近な人や相談窓口へ';
const talkFor = text => Math.min(6000, 1500 + text.length * 60);   // マスコットが話す動きの長さ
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
#talk-bubble,#talk-dock,#talk-list{position:fixed;visibility:hidden}
.inside #talk-bubble,.inside #talk-dock,.inside #talk-list{visibility:visible}
.editing #talk-bubble,.editing #talk-dock,.editing #talk-list{visibility:hidden!important}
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
/* 広場にマスコットはいないので、chat だけを出す */
.in-arcade #talk-dock:not(.chat),.in-arcade #talk-status{display:none}
#talk-open{padding:0 20px;min-height:48px;border-radius:24px;background:var(--go);color:#fff;font-weight:700;font-size:16px;box-shadow:0 2px 10px rgba(35,32,27,.25)}
#talk-open kbd{display:none;margin-left:10px;padding:0 7px;border-radius:4px;background:rgba(255,255,255,.24);font:inherit;font-size:14px}
@media (hover:hover) and (pointer:fine){#talk-open kbd{display:inline-block}}
#talk-list-btn{position:relative;min-width:64px;padding:0 14px;border-radius:22px;background:var(--paper);font-weight:700;font-size:14px}
#talk-list-btn[aria-expanded=true]{background:var(--ink);color:var(--paper)}
.talk-badge{position:absolute;top:-6px;right:-6px;min-width:22px;height:22px;padding:0 6px;border-radius:11px;background:var(--go);color:#fff;font-size:12px;line-height:22px;text-align:center}
#talk-status{margin:0;padding:6px 12px;border-radius:16px;background:var(--paper);color:var(--soft);font-size:14px;font-weight:700;max-width:min(320px,calc(100vw - 184px));line-height:1.45}
#talk-list{right:max(16px,env(safe-area-inset-right));top:72px;bottom:calc(max(28px,env(safe-area-inset-bottom)) + 150px);width:min(360px,calc(100vw - 32px));display:flex;flex-direction:column;border-radius:8px;background:var(--paper);box-shadow:0 4px 18px rgba(35,32,27,.22);-webkit-user-select:text;user-select:text}
#talk-list h2{margin:0;font-size:16px}
.talk-items{flex:1;overflow-y:auto;margin:0;padding:10px 14px;list-style:none;border-top:1px solid #ddd6c8}
.talk-items:empty::before{content:"まだ言葉はありません";color:var(--soft);font-size:14px}
.talk-items li{margin:0 0 10px;padding:6px 10px;border-radius:6px;background:#ece6d9;font-size:15px;line-height:1.55;overflow-wrap:anywhere}
.talk-items li.ai,.talk-items li.human{border-left:4px solid var(--go)}.talk-items li.ai{background:#e2efe9}.talk-items li.mine{margin-left:28px;background:#fbf0d5}.talk-items li.note{background:none;color:var(--soft)}
.talk-items small{display:block;color:var(--soft);font-size:12px}
.talk-x{width:44px;flex:none;background:none;font-size:22px;line-height:1}
/* 書く所：宛て先、名前、言葉 */
#talk-write{display:grid;gap:8px;padding:10px 14px 12px;border-top:1px solid #ddd6c8}
#talk-write input:not([type=radio]){font:inherit;font-size:16px;min-height:44px;min-width:0;padding:0 10px;border:1px solid #cfc7b6;border-radius:4px;background:#fff;color:var(--ink)}
.talk-to{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;font-size:14px;font-weight:700}
.talk-dest{display:flex;align-items:center;gap:8px;margin:0;padding:0;border:0}
.talk-dest label{position:relative;display:grid;place-items:center;min-height:44px;padding:0 14px;border-radius:5px;background:#ece6d9;cursor:pointer}
.talk-dest label:has(:checked){background:var(--ink);color:var(--paper)}.talk-dest label:has(:focus-visible){outline:3px solid var(--ink);outline-offset:2px}
.talk-dest label[hidden]{display:none}.talk-dest input{position:absolute;inset:0;margin:0;opacity:0;cursor:pointer}
.talk-name{display:flex;align-items:center;gap:8px}.talk-name input{width:9em}
.talk-row{display:flex;gap:8px}.talk-row input{flex:1}
.talk-foot{display:flex;align-items:center;justify-content:space-between;gap:10px}
.talk-send{padding:0 18px;border-radius:4px;background:var(--go);color:#fff;font-weight:700}.talk-send:disabled{opacity:.5;cursor:default}
.talk-wait{margin:0;font-size:14px;color:var(--soft);min-height:1.4em}.talk-wait:empty{display:none}
.talk-fine{margin:0;font-size:12px;line-height:1.45;color:var(--soft)}
#talk-toast{position:fixed;left:0;right:0;top:calc(max(16px,env(safe-area-inset-top)) + 64px);margin:auto;width:fit-content;max-width:calc(100vw - 32px);padding:10px 16px;border-radius:8px;background:var(--ink);color:var(--paper);font-size:15px;font-weight:700;box-shadow:0 4px 18px rgba(35,32,27,.3);z-index:20}
/* せまい画面では、窓を下まで広げ、下のボタンと丸い操作部を隠す */
@media (max-width:640px),(orientation:landscape) and (max-height:500px) and (any-pointer:coarse){
  #talk-list{z-index:15}
  body:has(#talk-list:not([hidden])) :is(#talk-dock,#stick,#acts,#views,#play-bar,#tools){visibility:hidden!important}
}
/* 画面のキーボードが出ているとき：見えている範囲に収め、書く所を先に見せる */
:root #talk-list.keys{top:calc(var(--talk-top) + 4px)!important;bottom:auto!important;height:calc(var(--talk-vh) - 8px)}
#talk-list.keys :is(h2,.talk-foot){display:none!important}
#talk-list.keys #talk-write{padding-block:6px 8px;gap:6px}
#talk-list.keys:has(.talk-row input:focus) .talk-name{display:none}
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
  #talk-list{top:calc(env(safe-area-inset-top) + 8px);bottom:calc(env(safe-area-inset-bottom) + 8px);right:max(12px,env(safe-area-inset-right));width:min(520px,70vw);z-index:15}
  #talk-list .talk-items{min-height:0;padding:8px 12px}
  body:has(#talk-list:not([hidden])) #talk-dock,body:has(#talk-list:not([hidden])) #tools,body:has(#talk-list:not([hidden])) #acts,body:has(#talk-list:not([hidden])) #works-bar,body:has(#talk-list:not([hidden])) #views{visibility:hidden!important}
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
  // onBoard：掲示板の中身の印を受け取る（変わったら、main.js が読み直す）
  constructor({ mascot, camera, wake, controls, canvas, eye, touring, onBoard = () => {} }) {
    Object.assign(this, { mascot, camera, wake, controls, canvas, eye, touring, onBoard });
    this.near = false; this.seen = false; this.away = false; this.gen = 0;   // away：マスコットのいない、ゲートの先の広場にいる
    this.id = browserId();
    current = this;
    if (invite) { const p = invite; invite = null; this.useInvite(p); }
    this.connect();
  }

  // 札があれば招待の会話に、なければ（localhost のときだけ）試作に、どちらもなければ何もしない
  connect() {
    const pass = loadPass();
    this.conn = pass ? { base: pass.base, token: pass.token }
      : LOCAL ? { base: `http://${location.hostname}:${PORT}`, trial: true } : null;
    this.gen++;
    clearTimeout(this.timer);
    if (!this.conn) { if (this.form) this.stop(); return; }
    if (!this.form) this.build();
    this.clear();
    this.chat = null;             // メンバー同士の chat の様子 { on }。前のサーバーでは使えないので null
    this.unread = 0;
    this.bubble = null;           // いま吹き出しに出しているもの { qid, aid, name, q, a, until }
    this.retry = POLL; this.online = null; this.busy = false; this.asking = false;
    this.sending = {}; this.notes = {};   // 宛て先ごとの、送っている途中か、お知らせ
    this.dead = false;
    this.poll();
  }

  clear() {
    this.after = this.chatAfter = 0;   // 受け取った最後の番号（マスコットとの会話、メンバー同士の chat）
    this.items = [];
    this.logList.replaceChildren();
    this.first = true;            // 最初の受け取り（古い会話は一覧だけに出す）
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
      this.toast(d.role === 'admin' ? '管理する人として入りました。「操作盤」を使えます。' : '招待を受け取りました。マスコットと話せます。');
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
    this.chat = null; this.mascot.heed(0);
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
      this.show(true, 'ai');
    });
    // 窓を開いたまま画面を押したら、閉じて見回しに戻る
    document.addEventListener('pointerlockchange', () => { if (this.controls.locked) this.show(false); });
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
    this.listBtn = el('button', { id: 'talk-list-btn', type: 'button', hidden: true }, el('span', { textContent: 'chat' }), this.badge);
    this.listBtn.setAttribute('aria-expanded', 'false');
    this.listBtn.setAttribute('aria-controls', 'talk-list');
    this.status = el('p', { id: 'talk-status', role: 'status', hidden: true });
    this.dock = el('div', { id: 'talk-dock' }, this.status, this.open, this.listBtn);
    this.dock.setAttribute('role', 'group');
    this.dock.setAttribute('aria-label', 'chat とマスコット');

    // chat の窓（ふだんは畳む）：上に会話の流れ、下に書く所
    this.logList = el('ol', { className: 'talk-items', tabIndex: -1 });
    this.logList.setAttribute('aria-label', '会話の流れ');
    this.dest = {};
    const pick = (to, name) => {
      const radio = this.dest[to] = el('input', { type: 'radio', name: 'talk-to', value: to });
      radio.onchange = () => this.aim(to);
      return el('label', {}, radio, el('span', { textContent: name }));
    };
    this.nameIn = el('input', { id: 'talk-name', maxLength: 12, autocomplete: 'nickname', placeholder: 'ゲスト' });
    this.textIn = el('input', { id: 'talk-text', maxLength: 200, autocomplete: 'off', enterKeyHint: 'send' });
    this.send = el('button', { type: 'submit', className: 'talk-send', textContent: '送る' });
    this.closeBtn = el('button', { type: 'button', className: 'talk-x', textContent: '×' });
    this.closeBtn.setAttribute('aria-label', '閉じる');
    this.formNote = el('p', { className: 'talk-wait', role: 'status' });
    this.fine = el('p', { className: 'talk-fine' });
    const dest = el('fieldset', { className: 'talk-dest' }, el('span', { textContent: '宛て先' }), pick('all', 'みんな'), pick('ai', 'マスコット'));
    dest.setAttribute('aria-label', '宛て先');
    this.form = el('form', { id: 'talk-write', noValidate: true },
      el('div', { className: 'talk-to' }, dest, el('label', { className: 'talk-name' }, el('span', { textContent: '名前' }), this.nameIn)),
      el('div', { className: 'talk-row' }, this.textIn, this.send),
      this.formNote, el('div', { className: 'talk-foot' }, this.fine, this.closeBtn));
    this.list = el('section', { id: 'talk-list', hidden: true }, el('h2', { textContent: 'chat' }), this.logList, this.form);
    this.list.setAttribute('aria-label', 'chat');
    try { this.nameIn.value = localStorage.getItem('techgare-talk-name') || ''; } catch {}
    document.body.append(this.balloon, this.live, this.dock, this.list);

    this.open.onclick = () => this.show(true, 'ai');
    this.listBtn.onclick = () => this.show(this.list.hidden, 'all');
    this.closeBtn.onclick = () => this.show(false);
    this.form.onsubmit = e => { e.preventDefault(); this.submit(); };
    // 入力中のキーは、歩く操作や視点の切り替えに渡さない
    this.list.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); this.show(false); return; }
      // 日本語の変換を確定する Enter では送らない
      if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229)) { e.preventDefault(); return; }
      if (e.key === 'Enter' && e.target === this.nameIn) { e.preventDefault(); this.textIn.focus(); }
    });
    this.list.addEventListener('keyup', e => e.stopPropagation());
    this.listen();
  }

  // 窓を開く・閉じる。to：初めの宛て先（'all' みんな、'ai' マスコット）。閉じたら歩く操作に戻る
  show(on, to) {
    if (on === !this.list.hidden) { if (on) this.aim(to); return; }
    this.list.hidden = !on;
    this.listBtn.setAttribute('aria-expanded', on);
    document.body.classList.toggle('talk-typing', on);
    if (on) {
      if (this.toastEl) this.toastEl.hidden = true;   // お知らせが窓に重ならないようにする
      this.controls.release();
      this.relock = this.controls.locked;   // 閉じたら、見回しに戻す
      this.controls.free();
      this.unread = 0;
      this.aim(to);
      this.fitKeyboard();
      this.logList.scrollTop = this.logList.scrollHeight;
      // スマホで chat を開いたときは、まず読めるように、画面のキーボードを出さない
      (to === 'all' && this.touch.matches ? this.logList : this.nameIn.value ? this.textIn : this.nameIn).focus({ preventScroll: true });
      this.poll();
    } else {
      this.notes = {};
      this.canvas.focus({ preventScroll: true });
      if (this.relock) this.controls.capture({ pointerType: 'mouse' });
      this.relock = false;
    }
    this.mark();
    this.place();
  }

  close() { if (!this.form) return; this.relock = false; this.show(false); }

  // 宛て先を決める。使えない宛て先（前のサーバーの「みんな」、広場でのマスコット）は選べない
  aim(to = this.to) {
    this.to = !this.chat ? 'ai' : this.away ? 'all' : to || 'all';
    this.dest.all.parentElement.hidden = !this.chat;
    this.dest.ai.parentElement.hidden = this.away;
    this.dest[this.to].checked = true;
    const all = this.to === 'all';
    this.textIn.placeholder = all ? 'みんなに送る言葉' : 'マスコットに聞きたいこと';
    this.textIn.setAttribute('aria-label', all ? 'みんなに送る言葉' : 'マスコットへの質問');
    this.send.setAttribute('aria-label', all ? 'みんなに送る' : 'マスコットに送る');
    this.fine.textContent = all ? 'メンバーの全員に見えます。マスコットは答えません' : `メンバーの全員に見えます。${FINE}`;
    this.hint();
  }

  // 書く所のお知らせと、送れるか
  hint() {
    const why = this.to === 'all' ? (this.chat?.on === false ? 'chat は、いま止まっています' : '') : this.online ? '' : this.status.textContent;
    const text = this.notes[this.to] || why;
    if (this.formNote.textContent !== text) this.formNote.textContent = text;
    this.send.disabled = !!this.sending[this.to] || !!why;
  }

  // 画面のキーボードが出たら、見えている範囲に窓を収める
  fitKeyboard() {
    const v = visualViewport;
    this.list.classList.toggle('keys', !!v && this.touch.matches && v.scale < 1.1 && innerHeight - v.height > 120);
    if (!v) return;
    this.list.style.setProperty('--talk-top', `${Math.round(v.offsetTop)}px`);
    this.list.style.setProperty('--talk-vh', `${Math.floor(v.height)}px`);
    this.logList.scrollTop = this.logList.scrollHeight;
  }

  async submit() {
    const text = this.textIn.value.trim(), name = this.nameIn.value.trim(), to = this.to, ai = to === 'ai', gen = this.gen;
    if (!text || this.send.disabled) return;
    try { localStorage.setItem('techgare-talk-name', name); } catch {}
    this.sending[to] = true;
    this.notes[to] = ai ? '送りました。返事を待っています' : '';
    this.textIn.value = '';
    this.hint();
    if (ai) {
      this.mascot.heed(Infinity); this.wake();   // 送ったら、こちらを向く
      setTimeout(() => this.poll(), 250);   // 考え中になったことを、すぐに受け取る
    }
    let turned = 0, note = '';
    try {
      const r = await this.api(ai ? '/say' : '/chat', this.conn.trial ? { name, text, from: this.id } : { name, text });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || '送れませんでした。少し待ってから、もう一度送ってください。');
      if (d.who === 'note') note = d.text || 'マスコットはお休み中です。';
      else if (ai) turned = performance.now() + talkFor(d.text || '') + TURNED;
    } catch (error) {
      note = error.message && !/fetch/i.test(error.message) ? error.message : ai ? '送れませんでした。マスコットはお休み中かもしれません。' : '送れませんでした。つながりを確かめて、もう一度送ってください。';
      if (!this.textIn.value && this.to === to) this.textIn.value = text;
    }
    if (gen !== this.gen) return;
    if (ai) { this.mascot.heed(turned); this.wake(); }   // 返事のあと少しの間は向いたまま。送れなかったら、元の向きに戻る
    this.sending[to] = false;
    this.notes[to] = note;
    this.hint();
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
      const r = this.conn.trial ? await fetch(`${this.conn.base}/log?after=${this.after}&chat=${this.chatAfter}&me=${encodeURIComponent(this.id)}`, { cache: 'no-store' }) : await this.api('/log', { after: this.after, chat: this.chatAfter });
      if (!r.ok) throw new Error(r.status);
      const d = await r.json();
      if (gen !== this.gen) return;
      this.receive(d);
      this.retry = POLL;
      // 夜やAIの停止中も、chat が使えるあいだは読みに行く
      next = d.chat && !this.list.hidden ? POLL : d.open === false && !d.busy ? d.chat ? IDLE_POLL : NIGHT_POLL : d.ai === false ? IDLE_POLL : POLL;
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

  receive({ items, last, first, busy, ai, open, opens, gone = [], paused = false, notice = '', board, chat = null }) {
    if (last < Math.max(this.after, this.chatAfter)) this.clear();   // サーバーが動かし直された
    // 古くなった発言、夜に消えた発言、管理する人が消した発言は、一覧からも吹き出しからも消す
    const drop = new Set([...gone, ...(chat?.gone || [])]);
    for (const m of this.items) if (m.who === 'chat' ? !chat || m.id < chat.first : m.id < first) drop.add(m.id);
    if (drop.size) {
      this.items = this.items.filter(m => !drop.has(m.id));
      for (const li of [...this.logList.children]) if (drop.has(+li.dataset.id)) li.remove();
      const b = this.bubble;
      if (b && (drop.has(b.qid) || drop.has(b.aid))) { this.bubble = null; this.talkUntil = 0; }
    }
    const fresh = [...items.filter(m => m.id > this.after), ...(chat?.items || []).filter(m => m.id > this.chatAfter)].sort((a, b) => a.id - b.id);
    const low = this.logList.scrollHeight - this.logList.scrollTop - this.logList.clientHeight < 60;   // 上を読み返しているときは、動かさない
    let heard = false;            // ほかの人の chat が届いたか
    for (const m of fresh) {
      if (m.who === 'chat') this.chatAfter = m.id; else this.after = m.id;
      if (drop.has(m.id)) continue;
      this.items.push(m);
      this.logList.append(this.row(m));
      if (this.first) continue;    // 途中から入った人には、古い会話を吹き出しで再生しない
      if (m.who === 'chat') {      // メンバー同士の言葉では、マスコットは動かない
        if (m.mine) continue;
        heard = true;
        this.live.textContent = `${m.name}さん：${m.text}`;
        if (this.list.hidden) this.unread++;
        continue;
      }
      if (!this.away) this.live.textContent = m.who === 'human' ? `${m.name}さんの質問：${m.text}` : m.who === 'ai' ? `マスコット：${m.text}` : m.text;
      if (m.who === 'human') this.bubble = { qid: m.id, name: m.name, q: m.text, a: null, until: Infinity };
      else {
        const q = this.items.find(x => x.id === m.re) || (this.items.at(-2)?.who === 'human' ? this.items.at(-2) : null);
        this.bubble = { qid: q?.id, aid: m.id, name: q?.name, q: q?.text, a: m.text, note: m.who === 'note', until: performance.now() + shownFor(m.text) };
        this.talkUntil = m.who === 'ai' ? performance.now() + talkFor(m.text) : 0;
      }
      if (!this.seen && !m.mine && this.list.hidden) this.unread++;
    }
    if (heard) dispatchEvent(new CustomEvent('techgare-sfx', { detail: { name: 'chat' } }));
    if (fresh.length && (low || fresh.at(-1).mine)) this.logList.scrollTop = this.logList.scrollHeight;
    this.first = false;
    this.busy = busy;
    if (!chat && this.to === 'all' && !this.list.hidden) this.close();   // 「みんな」に書きかけた言葉を、マスコットに送らない
    this.chat = chat;
    this.dock.classList.toggle('chat', !!chat);
    this.aim();
    if (typeof board === 'string') this.onBoard(board);
    // 夜は会話を受けない。終わりの前に届いた質問の返事は、見せ終わってから休む
    const night = open === false && !busy && !(this.bubble && performance.now() < this.bubble.until);
    this.setOnline(paused ? false : open === false ? !night : ai !== false,
      paused ? notice || '会話は、いま止まっています' : night ? `おやすみ中です。${opens < 12 ? '朝' : ''}${opens}時にまた話そうね` : undefined);
    this.paint();
  }

  row(m) {
    const name = m.mine ? `あなた（${m.name}）` : `${m.name}さん`;
    const li = el('li', { className: m.mine ? `${m.who} mine` : m.who }, el('small', { textContent: m.who === 'ai' ? 'マスコット' : m.who === 'note' ? 'お知らせ' : m.who === 'chat' ? name : `${name} → マスコット` }), el('span', { textContent: m.text }));
    li.dataset.id = m.id;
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
    if (!on) { this.bubble = null; if (!this.sending.ai) this.mascot.heed(0); }
    this.hint();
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
      this.who.textContent = show.q ? `${show.name}さんの質問：${show.q}` : '';
      this.who.hidden = !show.q;
      this.say.textContent = show.a ?? '考えています';
      this.balloon.classList.toggle('thinking', !show.a);
      this.balloon.classList.toggle('note', !!show.note);
      this.balloon.classList.toggle('long', (show.a || '').length > 70);   // 長い返事は横に広げ、顔にかかりにくくする
    }
    this.place();
    this.mark();
  }

  mark() {
    this.badge.textContent = this.unread > 9 ? '9+' : this.unread;
    this.badge.hidden = !this.unread;
    this.listBtn.setAttribute('aria-label', this.unread ? `chat（新しい言葉 ${this.unread}件）` : 'chat');
    // スマホなどのタッチ画面では、離れていても話しかけられる。キーボードとマウスだけのPCでは、近くにいるときだけ
    this.open.hidden = !((this.near || this.touch.matches) && this.online && this.conn) || this.away || !this.list.hidden;
  }

  // 3Dを描くたびに呼ぶ。近いか、見えているかを調べ、吹き出しをマスコットの頭の上に置く
  frame() {
    // 広場にいる間は chat だけを使える。マスコットの吹き出しと「話しかける」は出さず、部屋に戻ったら新しい会話の数で知らせる
    const away = document.body.classList.contains('in-arcade');
    if (this.form && away !== this.away) {
      this.away = away;
      this.close();
      if (away) { this.near = this.seen = false; this.live.textContent = ''; this.mascot.heed(0); }
      this.aim(); this.mark(); this.place();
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
    const b = this.balloon, H = innerHeight, m = 12;
    // 窓を開いているときは、窓の左があいていれば、そこに収める（せまい画面では、返事は窓の中で読む）
    const W = this.list.hidden ? innerWidth : this.list.getBoundingClientRect().left;
    const on = !!this.bubble && this.seen && !!this.anchor && !document.body.classList.contains('editing') && (this.list.hidden || W > 480 && H > 500 && (this.anchor.x + 1) / 2 * innerWidth < W - 40);
    if (b.hidden === on) b.hidden = !on;
    if (!on) return;
    const land = this.touch.matches && W > H && H <= 500, cs = land ? getComputedStyle(b) : null;
    const ml = cs ? parseFloat(cs.scrollMarginLeft) || m : m, mr = cs ? parseFloat(cs.scrollMarginRight) || m : m;
    const top = cs ? parseFloat(cs.scrollMarginTop) || 64 : W < 640 ? 132 : 72;
    const bot = cs ? parseFloat(cs.scrollMarginBottom) || 78 : 150, h = b.offsetHeight;
    const w = b.offsetWidth;
    const x = Math.max(ml, Math.min(W - w - mr, (this.anchor.x + 1) / 2 * innerWidth - w / 2));
    const y = Math.max(top, Math.min(H - h - bot, (1 - this.anchor.y) / 2 * H - h - 14));
    b.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    // 吹き出しのしっぽは、マスコットの頭のほうへ向ける
    b.style.setProperty('--tail', `${Math.round(Math.max(18, Math.min(w - 18, (this.anchor.x + 1) / 2 * innerWidth - x)))}px`);
  }
}
