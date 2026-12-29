import { loadPass } from './pass.js';

// 提案ポスト。近づくと「提案を書く」が出て、招待リンクで入った人だけが送れる。読めるのは管理する人だけ。
// 届いているかどうかは、アバターのやりとり（online.js）の返事にのって来る。ここから定期の通信はしない
export const LONG = 200;                      // 1件の長さ（mascot/server.py の POST_TEXT と同じ）
const NEAR = 2.2, FACE = 0.75;                // ボタンを出す距離（m）と、正面を向いている度合い
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

const CSS = `
#post-bar{position:fixed;visibility:hidden;left:0;right:0;margin:auto;bottom:max(28px,env(safe-area-inset-bottom));width:fit-content;padding:6px;border-radius:6px;background:var(--paper)}
.inside #post-bar{visibility:visible}.editing #post-bar,.in-arcade #post-bar{visibility:hidden!important}
.touring #post-bar{bottom:calc(max(18px,env(safe-area-inset-bottom)) + 68px)}
#post-bar button{padding:0 16px;border-radius:4px;background:var(--go);color:#fff;font-weight:700;font-size:15px;white-space:nowrap}
#post-bar kbd{margin-left:8px;padding:1px 7px;border-radius:3px;background:rgba(255,255,255,.24);font:inherit;font-size:13px}
/* となりの作品の棚のボタンと、同時に出さない */
body:has(#post-bar:not([hidden])) #works-bar{visibility:hidden!important}
@media (hover:hover) and (pointer:fine){body:not(.touring) #post-bar{bottom:78px}}
/* 指で歩くときは、左下の丸をよけて右下に置く。身ぶりのボタンとは入れ替わりで出す */
@media (any-pointer:coarse){
  body:not(.touring) #post-bar{left:auto;right:max(16px,env(safe-area-inset-right));margin:0}
  body:not(.touring):has(#talk-dock) #post-bar{bottom:calc(max(28px,env(safe-area-inset-bottom)) + 112px)}
  body:not(.touring):has(#post-bar:not([hidden])) #acts{visibility:hidden}
}
@media (max-width:640px){.touring:has(#talk-dock) #post-bar{bottom:calc(max(18px,env(safe-area-inset-bottom)) + 182px)}}
body:has(#talk-list:not([hidden])) #post-bar,.talk-typing #post-bar{visibility:hidden}
#post{width:min(480px,calc(100% - 24px));max-width:none;max-height:calc(100dvh - 24px);margin:max(12px,min(12vh,90px)) auto auto;padding:20px 22px 22px;border:0;border-radius:6px;background:var(--paper);color:var(--ink);overflow:auto;overscroll-behavior:contain}
#post::backdrop{background:rgba(35,32,27,.45)}
#post h2{margin:0;padding-right:52px;font-size:22px;line-height:1.4}
#post p{margin:8px 0 0;font-size:15px;line-height:1.6}
#post .post-who{padding:8px 12px;border-radius:4px;background:#e2efe9;font-weight:700}
#post textarea{display:block;width:100%;height:132px;margin-top:12px;padding:10px 12px;border:1px solid #cfc7b6;border-radius:4px;background:#fff;color:var(--ink);font:inherit;font-size:16px;line-height:1.6;resize:none;user-select:text;-webkit-user-select:text}
#post .post-row{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:10px}
#post .post-count{margin:0;color:var(--soft);font-variant-numeric:tabular-nums}
#post .post-count.over{color:#a3261c;font-weight:700}
#post .post-send{min-height:48px;padding:0 24px;border-radius:4px;background:var(--go);color:#fff;font-weight:700;font-size:16px}
#post .post-send:disabled{opacity:.5;cursor:default}
#post .post-why{color:#a3261c;font-weight:700}
#post .post-why:empty{display:none}
#post .post-x{position:absolute;top:12px;right:12px;width:44px;padding:0;border-radius:4px;background:#ece6d9;font-size:24px;line-height:1}
#post-said{position:fixed;left:0;right:0;top:calc(max(16px,env(safe-area-inset-top)) + 64px);margin:auto;width:fit-content;max-width:calc(100vw - 32px);padding:10px 16px;border-radius:8px;background:var(--ink);color:var(--paper);font-size:15px;font-weight:700;z-index:20;pointer-events:none}
@media (orientation:landscape) and (max-height:500px) and (any-pointer:coarse){
  body:not(.touring) #post-bar{bottom:max(12px,env(safe-area-inset-bottom));padding:4px}
  body:not(.touring):has(#talk-dock) #post-bar{bottom:calc(max(12px,env(safe-area-inset-bottom)) + 58px)}
  .touring #post-bar{left:auto;right:max(16px,env(safe-area-inset-right));margin:0;bottom:calc(max(10px,env(safe-area-inset-bottom)) + 64px);padding:4px}
  .touring:has(#talk-dock) #post-bar{bottom:calc(max(10px,env(safe-area-inset-bottom)) + 122px)}
  #post{width:min(620px,calc(100% - 2 * max(12px,env(safe-area-inset-left),env(safe-area-inset-right))));max-height:calc(100dvh - 12px);margin-top:6px;padding:10px 14px 12px}
  #post h2{font-size:18px}#post p{margin-top:4px;font-size:13px;line-height:1.45}#post .post-who{padding:4px 10px}
  #post textarea{height:76px;margin-top:6px;padding:6px 10px;line-height:1.45}
  #post .post-row{margin-top:6px}#post .post-send{min-height:44px}#post .post-x{top:6px;right:8px}
}
`;

export class Post {
  // sign：ポストの看板（furniture の中の物）、ready：いま開いてよいか、pause：歩く操作を止める、sent：送れたときに呼ぶ
  constructor({ sign, ready, pause, sent }) {
    Object.assign(this, { sign, ready, pause, sent });
    this.open = false;                         // サーバーが提案を受け取れるか。古いサーバーや、招待のない人では false のまま
    document.head.append(el('style', { textContent: CSS }));
    this.button = el('button', { type: 'button' }, '提案を書く', el('kbd', { className: 'keys', textContent: 'P' }));
    this.button.onclick = () => this.show();
    this.bar = el('div', { id: 'post-bar', hidden: true }, this.button);
    this.said = el('p', { id: 'post-said', hidden: true });
    this.said.setAttribute('role', 'status');
    this.makeBox();
    document.body.append(this.bar, this.said, this.box);
    addEventListener('keydown', e => {
      if (e.code !== 'KeyP' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || this.bar.hidden || !this.ready() || document.querySelector('dialog[open]')) return;
      e.preventDefault();                      // 押した「p」が入力欄に入らないようにする
      this.show();
    });
  }

  makeBox() {
    this.text = el('textarea', { placeholder: 'ほしい機能、直したいところ、思いつき' });
    this.text.setAttribute('aria-label', '提案');
    this.text.setAttribute('aria-describedby', 'post-who');
    this.count = el('p', { className: 'post-count' });
    this.send = el('button', { type: 'submit', className: 'post-send', textContent: '送る' });
    this.why = el('p', { className: 'post-why' });
    this.why.setAttribute('role', 'alert');
    const close = el('button', { type: 'button', className: 'post-x', textContent: '×' });
    close.setAttribute('aria-label', '閉じる');
    const form = el('form', { noValidate: true },
      el('h2', { id: 'post-title', textContent: '提案ポスト' }),
      el('p', { id: 'post-who', className: 'post-who', textContent: '管理する人だけが読みます。ほかの人には、届いていることだけが見えます。' }),
      el('p', { textContent: 'だれが送ったかは記録しません。返事がほしいときは、文の中に名前を書いてください。' }),
      this.text, el('div', { className: 'post-row' }, this.count, this.send), this.why);
    this.box = el('dialog', { id: 'post' }, form, close);
    this.box.setAttribute('aria-labelledby', 'post-title');
    close.onclick = () => this.box.close();
    form.onsubmit = e => { e.preventDefault(); this.submit(); };
    this.text.oninput = () => { this.why.textContent = ''; this.measure(); };
    this.box.addEventListener('close', () => { this.resume?.(); this.resume = null; });
    // 入力中のキーは、歩く操作や身ぶりに渡さない
    for (const name of ['keydown', 'keyup']) this.box.addEventListener(name, e => e.stopPropagation());
    this.measure();
  }

  get size() { return [...this.text.value.trim()].length; }

  measure() {
    const n = this.size;
    this.count.textContent = n > LONG ? `${n - LONG}字多いです` : `あと${LONG - n}字`;
    this.count.classList.toggle('over', n > LONG);
    this.send.disabled = !!this.busy || !n || n > LONG;
  }

  // サーバーから届いた様子。true / false：受け取れる（値は、読んでいない提案があるか）、それ以外：使えない
  set(mail) {
    this.open = typeof mail === 'boolean';
    if (!this.open) this.bar.hidden = true;
  }

  // ポストの近くで、そちらを向いているかを調べる。view は「視点を選ぶ」で見ている場所
  near(eye, view) {
    const s = this.sign, dx = s.position.x - eye.x, dz = s.position.z - eye.z, d = Math.hypot(dx, dz);
    const facing = (-Math.sin(eye.yaw) * dx - Math.cos(eye.yaw) * dz) / (d || 1);
    const here = this.open && s.visible && (view ? view === s.name : d < NEAR && facing > FACE);
    if (this.bar.hidden === here) this.bar.hidden = !here;
  }

  show() {
    if (this.box.open || !this.ready()) return;
    this.said.hidden = true;
    this.resume = this.pause();
    this.box.showModal();
    this.text.focus();
  }

  async submit() {
    const pass = loadPass(), text = this.text.value.trim();
    if (this.busy || !text || this.size > LONG) return;
    if (!pass) { this.why.textContent = '招待リンクを開き直してください。書いた文は残っています。'; return; }
    this.busy = true; this.text.readOnly = true; this.why.textContent = ''; this.send.textContent = '送っています'; this.measure();
    const stop = new AbortController(), late = setTimeout(() => stop.abort(), 10000);
    let why = '';
    try {
      const r = await fetch(`${pass.base}/post`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pass.token}` }, body: JSON.stringify({ text }), signal: stop.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      const d = await r.json().catch(() => ({}));
      // 前に送ったときの返事だけが届かなかったなら、「もう届いています」は送れたのと同じ
      if (!r.ok && !(r.status === 409 && this.unsure === text)) why = d.error || (r.status === 404 ? 'いまは、ポストを使えません。' : '送れませんでした。時間をおいて、もう一度送ってください。');
      this.unsure = null;
    } catch {
      this.unsure = text;
      why = 'サーバーから返事がありません。書いた文は残っています。時間をおいて、もう一度送ってください。';
    }
    clearTimeout(late);
    this.busy = false; this.text.readOnly = false; this.send.textContent = '送る';
    if (why) { this.why.textContent = why; this.measure(); return; }
    this.text.value = '';
    this.measure();
    this.box.close();
    this.say('提案を送りました。ありがとうございます。');
    this.sent();
  }

  say(text) {
    this.said.textContent = text;
    this.said.hidden = false;
    clearTimeout(this.hush);
    this.hush = setTimeout(() => { this.said.hidden = true; }, 5000);
  }
}
