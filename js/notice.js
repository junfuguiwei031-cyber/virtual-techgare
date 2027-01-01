// お知らせの札。左上の人数の下に出す。骨組み・場所・出す順番はここで決め、見た目は scene ごとに css/ui.css（.notice-<scene>）で決める
//   notice.show({ key, scene, title, text, say, image, on, actions: [{ label, name, key, act, main }], seconds })
//   notice.hide(key)
// key：同じ key は重ねず、中身を入れ替える。say：読み上げる文（なければ title と text）。image：絵の場所。on：点いている見た目にするか
// actions：ボタン。name は読み上げ用の名前、key は「L」のような1文字のキー、main は目立たせるボタン。押しても札は消えないので、消すときは act の中で hide する
// seconds：この秒数で消える。なければ hide するまで出す。出せない間に時間が切れた札は、出さない
const el = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });
const LOW = matchMedia('(max-height:500px)');             // 横向きのスマホ
const most = () => (LOW.matches ? 1 : 2);                 // 同時に出す数。残りは、空くまで待つ

class Notices {
  constructor() { this.items = new Map(); this.count = 0; }

  // 出してよいか。入る前、模様替え、大画面、曲を選んでいる途中、文字の入力中、ゲーム中は出さない
  get open() { return document.body.matches('.inside:not(.editing,.screen,.juking,.talk-typing)') && !document.getElementById('play'); }

  show(data) {
    this.start();
    const old = this.items.get(data.key), sign = JSON.stringify(data, (k, v) => (typeof v === 'function' ? undefined : v));
    if (old?.sign === sign) { old.data = data; return; }
    const item = old || { at: this.count++ };
    Object.assign(item, { data, sign });
    clearTimeout(item.timer);
    if (data.seconds) item.timer = setTimeout(() => this.hide(data.key), data.seconds * 1000);
    this.items.set(data.key, item);
    if (item.box) this.fill(item);
    this.place();
  }

  hide(key) {
    const item = this.items.get(key);
    if (!item) return;
    clearTimeout(item.timer);
    this.items.delete(key);
    this.take(item);
    this.place();
  }

  // ---- 中の仕組み ----
  start() {
    if (this.root) return;
    this.root = el('div', ''); this.root.id = 'notices';
    this.root.setAttribute('role', 'region'); this.root.setAttribute('aria-label', 'お知らせ');
    this.voice = el('p', 'notice-voice'); this.voice.setAttribute('aria-live', 'polite');
    document.body.append(this.root, this.voice);
    new MutationObserver(() => { if (this.open !== this.was) this.place(); }).observe(document.body, { attributes: true, attributeFilter: ['class'], childList: true });
    LOW.addEventListener('change', () => this.place());
    addEventListener('keydown', e => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || !this.open || document.querySelector('dialog[open]') || e.target.closest?.('input,textarea,select,[contenteditable]')) return;
      for (const { box, data } of this.items.values()) {
        const hit = box && data.actions?.find(a => a.key && e.code === `Key${a.key}`);
        if (hit) { hit.act(); return; }
      }
    });
  }

  // 時間の決まった札を先に、あとは届いた順に並べる
  place() {
    const open = this.was = this.open;
    this.root.classList.toggle('off', !open);
    if (!open) return;
    const list = [...this.items.values()].sort((a, b) => !!b.data.seconds - !!a.data.seconds || a.at - b.at);
    list.slice(most()).forEach(item => this.take(item));
    list.slice(0, most()).forEach((item, i) => {
      if (!item.box) { item.box = el('div', ''); item.box.setAttribute('role', 'group'); this.fill(item); }
      if (this.root.children[i] !== item.box) this.root.insertBefore(item.box, this.root.children[i] || null);
    });
  }

  fill(item) {
    const { box, data } = item;
    if (!item.title) {
      item.art = el('i', 'notice-art'); item.title = el('b', 'notice-title'); item.text = el('span', 'notice-text'); item.acts = el('div', 'notice-acts');
      const words = el('div', 'notice-words');
      words.append(item.title, item.text);
      box.append(item.art, words, item.acts);
    }
    box.className = `notice notice-${data.scene}${data.on ? ' on' : ''}`;
    box.setAttribute('aria-label', data.title);
    item.title.textContent = data.title; item.text.textContent = data.text || '';
    item.art.hidden = !data.image;
    item.art.style.backgroundImage = data.image ? `url("${data.image}")` : '';
    // ボタンは作り直さず書きかえる（選んでいるボタンが消えないように）
    const list = data.actions || [], old = item.acts.children;
    while (old.length > list.length) old[old.length - 1].remove();
    while (old.length < list.length) { const b = el('button', ''), n = old.length; b.type = 'button'; b.onclick = () => item.data.actions[n].act(); item.acts.append(b); }
    list.forEach((a, i) => {
      old[i].className = a.main ? 'main' : '';
      old[i].replaceChildren(a.label, ...(a.key ? [el('kbd', 'keys', a.key)] : []));
      old[i].setAttribute('aria-label', a.name || a.label);
    });
    const say = data.say || [data.title, data.text].filter(Boolean).join('。');
    if (item.said !== say) this.voice.textContent = item.said = say;
  }

  // 札を外す。中のボタンを選んでいたら、部屋の画面に戻す
  take(item) {
    if (!item.box) return;
    if (item.box.contains(document.activeElement)) document.getElementById('view')?.focus({ preventScroll: true });
    item.box.remove();
    item.box = item.title = null;
  }
}

export const notice = new Notices();
