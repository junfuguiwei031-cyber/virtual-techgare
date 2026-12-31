// 広場のゲートから、別のページのゲームを遊ぶ部分。「遊ぶ」のボタン、確認の画面、ゲームの画面（iframe）と「広場にもどる」
const HOSTS = ['junfuguiwei031-cyber.github.io'];   // 開いてよい場所。ここにない住所は、「準備中」と同じ扱いにする
// ゲームに渡す許可。ゲームが使うものだけを書く（magnetometer は、ジャイロのない端末の方位センサー）
const ALLOW = 'camera; autoplay; gyroscope; accelerometer; magnetometer; xr-spatial-tracking';
const WAIT = 20000;                           // ゲームのページを待つ長さ（ms）。過ぎたら案内を出す
const TALL = 740, SMALL = 0.75;               // 縦の画面で、ゲームが必要とする高さ（px）と、縮める下限。低いと、ゲームの「次へ」が名前の枠に隠れる
const MARK = 'arcadePlay';                    // スマホの「戻る」で広場に戻れるよう、履歴に付ける印
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

const CSS = `
#play-bar{position:fixed;visibility:hidden;left:0;right:0;margin:auto;bottom:max(28px,env(safe-area-inset-bottom));width:fit-content;padding:6px;border-radius:6px;background:var(--paper)}
.inside.in-arcade #play-bar{visibility:visible}
#play-bar button{padding:0 16px;border-radius:4px;background:var(--go);color:#fff;font-weight:700;font-size:15px;white-space:nowrap}
#play-bar kbd{margin-left:8px;padding:1px 7px;border-radius:3px;background:rgba(255,255,255,.24);font:inherit;font-size:13px}
@media (hover:hover) and (pointer:fine){#play-bar{bottom:78px}}
/* 指で歩くときは、左下の丸をよけて右下に置く。身ぶりのボタンとは入れ替わりで出す */
@media (any-pointer:coarse){
  #play-bar{left:auto;right:max(16px,env(safe-area-inset-right));margin:0}
  .in-arcade:has(#play-bar:not([hidden])) #acts{visibility:hidden}
}
#play-ask{width:min(440px,calc(100% - 24px));max-width:none;max-height:calc(100dvh - 24px);padding:22px 24px 24px;border:0;border-radius:6px;background:var(--paper);color:var(--ink);overflow:auto;overscroll-behavior:contain}
#play-ask::backdrop{background:rgba(35,32,27,.6)}
#play-ask h2{margin:0;font-size:24px;line-height:1.4}
#play-ask ul{margin:12px 0 0;padding-left:1.3em;font-size:16px;line-height:1.7}
#play-ask li+li{margin-top:6px}
#play-ask .play-row{display:flex;gap:10px;margin-top:20px}
#play-ask button{flex:1;min-height:50px;border-radius:4px;background:#ece6d9;font-weight:700;font-size:17px}
#play-ask .play-go{background:var(--go);color:#fff}
/* ゲームのボタンと重ならないよう、「広場にもどる」はゲームの外（上の帯）に置く */
#play{position:fixed;inset:0;z-index:100;display:flex;flex-direction:column;background:#0f172a;color:#fff}
#play-top{flex:none;display:flex;align-items:center;gap:12px;padding:max(2px,env(safe-area-inset-top)) max(8px,env(safe-area-inset-right)) 2px max(8px,env(safe-area-inset-left))}
#play-top button,#play-note button{padding:0 16px;border-radius:4px;background:var(--paper);color:var(--ink);font-weight:700;font-size:15px;white-space:nowrap}
#play-top span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:15px;font-weight:700}
#play-body{position:relative;flex:1;min-height:0}
#play-body iframe{position:absolute;left:0;top:0;border:0;transform-origin:0 0}
#play-note{position:absolute;inset:0;display:grid;place-content:center;justify-items:center;gap:14px;padding:20px;background:#0f172a;text-align:center;font-size:17px}
#play-note p{margin:0}
`;

// arcade.json の play を調べる。https で、決めた場所の住所だけを返す。だめなら null
export function playUrl(text) {
  if (typeof text !== 'string' || !text) return null;
  let url = null;
  try { url = new URL(text); } catch { /* 下でまとめて断る */ }
  if (url?.protocol === 'https:' && HOSTS.includes(url.host) && !url.username && !url.password) return url.href;
  console.warn('arcade play', '開けない住所です', text);
  return null;
}

export class ArcadePlay {
  // controls：歩く操作、onLeave(game, played)：確認でやめたとき・ゲームから戻ったとき（played：遊んだか）
  constructor({ controls, onLeave }) {
    Object.assign(this, { controls, onLeave });
    this.game = null;                          // 確認中か、遊んでいるゲーム { gate, title, url, notes }
    this.playing = false;
    this.offer = null;                         // 近くにいて、遊べるゲーム
    document.head.append(el('style', { textContent: CSS }));
    this.button = el('button', { type: 'button' });
    this.button.onclick = () => this.ask(this.offer);
    this.bar = el('div', { id: 'play-bar', hidden: true }, this.button);
    this.makeAsk();
    document.body.append(this.bar, this.box);
    addEventListener('keydown', e => {
      if (e.code !== 'KeyF' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || !this.offer || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      this.ask(this.offer);
    });
    addEventListener('resize', () => this.fit());
    addEventListener('popstate', () => { if (this.playing) this.leave(); });
    // 遊んでいるあいだは、押したキーを部屋に渡さない（ボタンを Enter で押すことはできる）
    this.hush = e => e.stopPropagation();
  }

  get busy() { return !!this.game; }

  makeAsk() {
    this.title = el('h2', { id: 'play-title' });
    this.list = el('ul');
    const no = el('button', { type: 'button', textContent: 'やめる' }), go = el('button', { type: 'button', className: 'play-go', textContent: '遊ぶ', autofocus: true });
    this.box = el('dialog', { id: 'play-ask' }, this.title, this.list, el('div', { className: 'play-row' }, no, go));
    this.box.setAttribute('aria-labelledby', 'play-title');
    no.onclick = () => this.box.close();
    go.onclick = () => { this.go = true; this.box.close(); };
    this.box.addEventListener('close', () => { if (this.go) this.open(); else this.finish(false); });
    for (const name of ['keydown', 'keyup']) this.box.addEventListener(name, e => e.stopPropagation());
  }

  // 近くのゲートのゲーム（なければ null）。ボタンを出し入れする
  near(game) {
    if (game === this.offer) return;
    this.offer = game;
    this.bar.hidden = !game;
    if (game) this.button.replaceChildren(`${game.title}を遊ぶ`, el('kbd', { className: 'keys', textContent: 'F' }));
  }

  // 確認の画面を出す。歩く操作は、戻ってくるまで止める
  ask(game) {
    if (this.busy || !game) return;
    this.game = game;
    this.go = false;
    this.near(null);
    this.locked = this.controls.locked;
    this.controls.release(); this.controls.free(); this.controls.enabled = false;
    this.title.textContent = game.title;
    this.list.replaceChildren(...game.notes.map(text => el('li', { textContent: text })));
    this.box.showModal();
  }

  open() {
    this.playing = true;
    const back = el('button', { type: 'button', textContent: '← 広場にもどる' });
    back.onclick = () => this.leave();
    this.note = el('div', { id: 'play-note' });
    this.note.setAttribute('role', 'status');
    this.body = el('div', { id: 'play-body' }, this.note);
    this.layer = el('div', { id: 'play' }, el('div', { id: 'play-top' }, back, el('span', { textContent: this.game.title })), this.body);
    // 後ろの部屋のボタンは、Tab でも押せないようにする
    this.behind = [...document.body.children].filter(e => !e.inert);
    for (const e of this.behind) e.inert = true;
    document.body.append(this.layer);
    for (const name of ['keydown', 'keyup']) addEventListener(name, this.hush, true);
    history.pushState({ ...history.state, [MARK]: true }, '');
    back.focus();
    this.load();
  }

  // 先にページがあるかを確かめてから、iframe で開く（別の場所のページは、iframe だけでは失敗が分からない）
  async load() {
    this.stop?.abort();
    const stop = this.stop = new AbortController();
    this.frame?.remove();
    this.note.replaceChildren(el('p', { textContent: '読み込んでいます' }));
    this.note.hidden = false;
    clearTimeout(this.late);
    this.late = setTimeout(() => { stop.abort(); this.fail(); }, WAIT);
    try {
      const r = await fetch(this.game.url, { method: 'HEAD', signal: stop.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!r.ok) throw new Error(r.status);
    } catch (error) {
      if (stop.signal.aborted) return;         // 広場に戻ったか、時間切れ
      console.warn('arcade play', error);
      this.fail();
      return;
    }
    if (stop.signal.aborted) return;
    const frame = this.frame = el('iframe', { title: this.game.title, allow: ALLOW, referrerPolicy: 'no-referrer', src: this.game.url });
    frame.onload = () => {
      clearTimeout(this.late);
      this.note.hidden = true;
      frame.focus();                           // キー操作をゲームに渡す
    };
    this.body.prepend(frame);
    this.fit();
  }

  // ゲームを、帯の下いっぱいに広げる。縦の画面の高さが足りないときは、少し縮めて全体を入れる
  fit() {
    if (!this.frame) return;
    const w = this.body.clientWidth, h = this.body.clientHeight, k = w < h ? Math.max(SMALL, Math.min(1, h / TALL)) : 1;
    Object.assign(this.frame.style, { width: `${w / k}px`, height: `${h / k}px`, transform: k < 1 ? `scale(${k})` : '' });
  }

  fail() {
    clearTimeout(this.late);
    this.frame?.remove();
    this.frame = null;
    const again = el('button', { type: 'button', textContent: 'もう一度' });
    again.onclick = () => this.load();
    this.note.replaceChildren(el('p', { textContent: 'ゲームを読み込めませんでした。通信を確かめてください。' }), again);
    this.note.hidden = false;
  }

  // 広場に戻る。iframe を外すと、ゲームのカメラと音も止まる
  leave() {
    if (!this.playing) return;
    this.stop.abort();
    clearTimeout(this.late);
    this.layer.remove();
    this.layer = this.body = this.note = this.frame = null;
    for (const e of this.behind) e.inert = false;
    for (const name of ['keydown', 'keyup']) removeEventListener(name, this.hush, true);
    this.playing = false;
    if (history.state?.[MARK]) history.back();  // 「もどる」のボタンで戻ったときは、付けた印を片付ける
    this.finish(true);
  }

  finish(played) {
    const game = this.game;
    this.game = null;
    this.controls.enabled = true;
    if (this.locked) this.controls.capture({ pointerType: 'mouse' });
    this.controls.surface.focus({ preventScroll: true });
    this.onLeave(game, played);
  }
}
