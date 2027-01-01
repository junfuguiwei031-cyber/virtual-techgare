import { send, dropPass } from './pass.js';

// 操作盤。管理リンクで入った人にだけ出す（main.js が、管理の札があるときだけ読み込む）。
// 本当の確かめはサーバーがする。ほかの人がこの画面を開いても、サーバーは何も返さず、何も変えない。
// 項目を足すときは、{ id, name, badge(state), make(admin) } を SECTIONS に足す。make は { box, open(), state(d), tick() } を返す
const EVERY = 5000;                           // 開いている間に、様子を聞き直す間隔（ミリ秒）
const REST_MAX = 40, TITLE_MAX = 20, BODY_MAX = 120;      // 長さの決まり（mascot/server.py と同じ）
const KINDS = ['学び舎', '会議', '開発', 'イベント'];

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const button = (text, run, className = '') => { const b = el('button', { type: 'button', textContent: text, className }); b.onclick = () => run(b); return b; };
const size = text => [...text].length;
const day = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const when = sec => new Date(sec * 1000).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
// 選ぶ欄（丸いボタンの並び）
const choice = (name, options, label) => {
  const group = el('div', { className: 'adm-choice' }, ...options.map(([value, text, hint]) => el('label', {},
    el('input', { type: 'radio', name, value }), el('span', {}, text, ...(hint ? [el('small', { textContent: hint })] : [])))));
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', label);
  return { group, get value() { return group.querySelector(':checked')?.value; }, set value(v) { for (const i of group.querySelectorAll('input')) i.checked = i.value === v; } };
};
// 字数の残りを出す入力欄
const field = (label, input, max) => {
  const left = el('small', { className: 'adm-left' });
  const box = el('label', { className: 'adm-field' }, el('span', {}, label, left), input);
  const show = () => { const n = size(input.value.trim()); left.textContent = n > max ? `${n - max}字多いです` : `あと${max - n}字`; left.classList.toggle('over', n > max); };
  input.addEventListener('input', show);
  show();
  return { box, show, get over() { return size(input.value.trim()) > max; } };
};

const CSS = `
#tools #admin-open{background:var(--ink);color:var(--paper)}
#admin-open .adm-dot{display:inline-block;margin-left:8px;padding:0 8px;border-radius:10px;background:var(--go);color:#fff;font-size:12px;line-height:20px}
#admin-open kbd{margin-left:8px;padding:0 7px;border-radius:3px;background:rgba(255,255,255,.22);font:inherit;font-size:13px}
#admin{width:min(860px,calc(100% - 32px));height:min(680px,calc(100dvh - 32px));max-width:none;max-height:none;padding:0;border:0;border-radius:8px;background:var(--paper);color:var(--ink);overflow:hidden;user-select:text;-webkit-user-select:text}
#admin[open]{display:grid;grid-template:auto minmax(0,1fr)/190px minmax(0,1fr)}
#admin::backdrop{background:rgba(35,32,27,.45)}
#admin header{grid-column:1/-1;display:flex;align-items:center;justify-content:space-between;padding:8px 8px 8px 20px;border-bottom:1px solid #ddd6c8}
#admin h2{margin:0;font-size:20px;line-height:1.3}
#admin h3{margin:26px 0 8px;font-size:16px;line-height:1.4}
#admin button{border-radius:6px;font-weight:700}
#admin .adm-x{width:44px;padding:0;background:none;font-size:24px;line-height:1}
#admin nav{display:flex;flex-direction:column;gap:4px;padding:12px;border-right:1px solid #ddd6c8;background:#f6f1e6;overflow:auto}
#admin nav button{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 14px;background:none;font-size:15px;text-align:left;white-space:nowrap}
#admin nav [aria-selected=true]{background:var(--ink);color:var(--paper)}
#admin nav small{padding:0 8px;border-radius:10px;background:var(--go);color:#fff;font-size:12px;line-height:20px}
#admin main{min-width:0;overflow:auto;overscroll-behavior:contain;padding:18px 22px 24px}
#admin p{margin:0;overflow-wrap:anywhere}
.adm-note{position:sticky;top:-18px;z-index:2;margin:-18px -22px 14px!important;padding:10px 22px;background:#e2efe9;color:#1d5a41;font-weight:700;font-size:15px}
.adm-note.bad{background:#fbe3dd;color:#98241a}
.adm-note:empty{display:none}
.adm-now{padding:14px 16px;border-radius:6px;background:#e2efe9}
.adm-now strong{display:block;font-size:19px;line-height:1.4}
.adm-now.off{background:#fbeccb}
.adm-now p+p,.adm-now strong+p{margin-top:4px}
.adm-soft{color:var(--soft);font-size:14px}
.adm-choice{display:flex;flex-wrap:wrap;gap:8px}
.adm-choice label{display:flex;align-items:center;gap:10px;min-height:48px;padding:6px 16px 6px 12px;border:1px solid #cfc7b6;border-radius:6px;background:#fff;font-weight:700;font-size:15px;line-height:1.35;cursor:pointer}
.adm-choice label:has(:checked){border-color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink)}
.adm-choice input,.adm-check input{flex:none;width:20px;height:20px;margin:0;accent-color:var(--go)}
.adm-choice small{display:block;color:var(--soft);font-weight:500;font-size:13px}
.adm-field{display:block;margin-top:14px;font-weight:700;font-size:15px}
.adm-field>span{display:flex;justify-content:space-between;gap:10px}
.adm-left{color:var(--soft);font-weight:500;font-variant-numeric:tabular-nums}
.adm-left.over{color:#98241a;font-weight:700}
#admin input:not([type=radio]):not([type=checkbox]),#admin textarea,#admin select{display:block;width:100%;min-height:44px;margin-top:4px;padding:8px 10px;border:1px solid #cfc7b6;border-radius:4px;background:#fff;color:var(--ink);font:inherit;font-size:16px}
#admin textarea{height:132px;resize:none}
.adm-pair{display:grid;grid-template-columns:1fr 1fr;gap:0 14px}
.adm-check{display:flex;align-items:center;gap:10px;min-height:48px;margin-top:8px;font-weight:700;font-size:15px;cursor:pointer}
.adm-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:14px}
.adm-row button,.adm-list button{padding:0 16px;background:#fff;border:1px solid #cfc7b6;font-size:15px}
.adm-list button{padding:0 12px;font-size:14px}
#admin .adm-main{background:var(--go);border-color:var(--go);color:#fff}
#admin .arm{background:#98241a;border-color:#98241a;color:#fff}
#admin button:disabled{opacity:.5;cursor:default}
.adm-list{margin:14px 0 0;padding:0;list-style:none}
.adm-list li{margin:0 0 10px;padding:10px 14px;border-radius:6px;background:#f1ebde;overflow-wrap:anywhere;white-space:pre-line;line-height:1.55}
.adm-list li.new{background:#fbeccb}.adm-list li.ai{background:#e2efe9}
.adm-list li.hide{background:none;box-shadow:inset 0 0 0 1px #cfc7b6;color:var(--soft)}
.adm-list small{display:block;color:var(--soft);font-size:13px}
.adm-list b{display:block}
.adm-list .adm-row{margin-top:8px}
.adm-list:empty::before{content:attr(data-none);color:var(--soft);font-size:15px}
.adm-undo{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-top:14px;padding:6px 6px 6px 14px;border-radius:6px;background:#fbeccb;font-size:15px}
.adm-undo button{padding:0 16px;background:#fff;border:1px solid #cfc7b6}
@media (max-width:640px){
  #admin{width:100%;height:100dvh;border-radius:0;margin:0}
  #admin[open]{grid-template:auto auto minmax(0,1fr)/minmax(0,1fr)}
  #admin header{padding:max(6px,env(safe-area-inset-top)) 6px 6px 16px}
  #admin nav{flex-direction:row;padding:6px 10px;border-right:0;border-bottom:1px solid #ddd6c8;overflow-x:auto;scrollbar-width:none}
  #admin nav button{flex:none;padding:0 12px}
  #admin main{padding:16px 16px max(24px,env(safe-area-inset-bottom))}
  .adm-note{top:-16px;margin:-16px -16px 14px!important;padding:10px 16px}
  .adm-choice label{flex:1 1 100%}
  #admin textarea{height:112px}
}
@media (orientation:landscape) and (max-height:500px){
  #admin{width:100%;height:100dvh;border-radius:0;margin:0;padding:0 env(safe-area-inset-right) 0 env(safe-area-inset-left)}
  #admin[open]{grid-template:auto minmax(0,1fr)/176px minmax(0,1fr)}
  #admin header{padding:0 4px 0 14px}
  #admin h2{font-size:17px}
  #admin nav{padding:8px}
  #admin nav button{padding:0 10px;font-size:14px}
  #admin main{padding:12px 16px 16px}
  .adm-note{top:-12px;margin:-12px -16px 12px!important;padding:8px 16px}
  #admin textarea{height:84px}
}
`;

// ---- AIとの会話：止める、再開する、発言を消す、人を止める ----
const chat = {
  id: 'chat', name: 'AIとの会話', badge: d => (d.paused ? '停止中' : ''),
  make(admin) {
    const title = el('strong'), more = el('p'), warn = el('p'), ai = el('p', { className: 'adm-soft' });
    const now = el('div', { className: 'adm-now' }, title, more, warn);
    const till = choice('adm-till', [['forever', '再開するまで'], ['morning', '明日の朝まで', '次の朝に、自動で再開します']], '止める期間');
    till.value = 'forever';
    const words = el('input', { autocomplete: 'off' }), text = field('止めている間の案内文', words, REST_MAX);
    const list = el('ol', { className: 'adm-list' }), rows = new Map();
    list.dataset.none = 'まだ会話はありません';
    let first = true, paused = false;
    const act = async (body, done) => {
      const d = await admin.ask('/admin/pause', body);
      if (!d) return;
      admin.take(d);
      admin.say(d.paused && !d.saved ? '止めましたが、保存できませんでした。サーバーを動かし直すと解けるので、もう一度止めてください。' : done, d.paused && !d.saved);
      admin.changed();
    };
    const stop = button('会話を止める', b => { if (text.over) { admin.say(`案内文は${REST_MAX}字までです。`, true); return; } admin.confirm(b, 'もう一度押すと止めます', () => act({ on: true, till: till.value, text: words.value.trim() }, 'AIとの会話を止めました。')); });
    const start = button('会話を再開する', b => admin.confirm(b, 'もう一度押すと再開します', () => act({ on: false }, 'AIとの会話を再開しました。')), 'adm-main');
    // メンバー同士の chat の入・切。前のサーバーでは出さない
    const lineNow = el('p', { className: 'adm-soft' });
    const turn = async on => { const d = await admin.ask('/admin/chat', { on }); if (!d) return; admin.take(d); admin.say(on ? 'メンバー同士の chat を再開しました。' : d.chat.saved ? 'メンバー同士の chat を止めました。' : '止めましたが、保存できませんでした。もう一度止めてください。', !on && !d.chat.saved); admin.changed(); };
    const lineStop = button('chat を止める', b => admin.confirm(b, 'もう一度押すと止めます', () => turn(false)));
    const lineStart = button('chat を再開する', b => admin.confirm(b, 'もう一度押すと再開します', () => turn(true)), 'adm-main');
    const line = el('div', { hidden: true }, el('h3', { textContent: 'メンバー同士の chat' }), lineNow, el('div', { className: 'adm-row' }, lineStart, lineStop));
    const row = m => {
      const among = m.who === 'chat';
      const acts = el('div', { className: 'adm-row' }), change = (path, done) => async () => { if (await admin.ask(path, { id: m.id }, 'その発言は、もうありません。')) { admin.say(done); admin.changed(); } talk(); };
      acts.append(button('消す', b => admin.confirm(b, among ? 'もう一度押すと、この言葉を消します' : 'もう一度押すと、質問と返事を消します', change('/admin/delete', among ? '言葉を消しました。' : '質問と返事を消しました。'))));
      if (among || m.who === 'human') acts.append(button('この人を止める', b => admin.confirm(b, 'もう一度押すと、この人を止めます', change('/admin/block', `${m.name}さんの発言を止めました。`))));
      return el('li', { className: m.who }, el('small', { textContent: m.who === 'ai' ? 'マスコット' : m.who === 'note' ? 'お知らせ' : `${m.name}さん${among ? '（みんなへ）' : ''}` }), el('span', { textContent: m.text }), acts);
    };
    // 押しかけのボタンが消えないよう、増えた発言だけを足し、なくなった発言だけを外す
    const talk = async () => {
      const d = await admin.ask('/log', { after: 0, chat: 0 }, '', true);
      if (!d) return;
      const all = [...d.items, ...(d.chat?.items || [])].sort((a, b) => a.id - b.id), live = new Set(all.map(m => m.id));
      for (const [id, li] of rows) if (!live.has(id)) { li.remove(); rows.delete(id); }
      for (const m of all) if (!rows.has(m.id)) { const li = row(m); rows.set(m.id, li); list.prepend(li); }   // 新しい順
    };
    const box = el('div', {}, now, ai, el('h3', { textContent: '会話を止める' }), till.group, text.box, el('div', { className: 'adm-row' }, start, stop),
      el('p', { className: 'adm-soft', textContent: '止めている間も、歩くこと、アバター、メンバー同士の chat、広場、提案ポスト、この操作盤は使えます。' }),
      line, el('h3', { textContent: 'いまの会話' }), list);
    ai.style.marginTop = '8px'; box.querySelector('.adm-row+p').style.marginTop = '10px';
    return {
      box, open: talk, tick: talk,
      state(d) {
        ({ paused } = d);
        now.classList.toggle('off', paused || !d.open);
        title.textContent = paused ? '会話を止めています' : d.open ? '会話できます' : 'いまは夜のお休みの時間です';
        const hours = d.opens === 0 && d.closes === 24 ? '' : `話せるのは${d.opens}時から${d.closes}時までです。`;
        more.textContent = paused ? `${d.until ? `${when(d.until)}に、自動で再開します。` : '再開するまで続きます。'}案内文：${d.text}` : hours;
        warn.textContent = d.broken ? '停止の記録を読めなかったので、念のため止めています。再開するか、止め直してください。' : !d.saved ? '停止を保存できていません。もう一度止めてください。' : '';
        warn.style.color = '#98241a';
        line.hidden = !d.chat;
        if (d.chat) {
          lineNow.textContent = d.chat.broken ? '記録を読めなかったので、念のため止めています。' : d.chat.on ? '夜も、AIとの会話を止めている間も使えます。言葉は毎朝消えます。' : '止めています。再開するまで、だれも送れません。';
          lineStart.hidden = d.chat.on; lineStop.hidden = !d.chat.on;
        }
        ai.textContent = `AI本体：${d.ai ? '動いています' : '動いていません'}（ここからは止められません）`;
        start.hidden = !paused;
        if (!stop.classList.contains('arm')) stop.textContent = paused ? 'この内容で止め直す' : '会話を止める';
        stop.classList.toggle('adm-main', !paused);
        if (first) { first = false; words.value = d.text; if (d.until) till.value = 'morning'; text.show(); }
      }
    };
  }
};

// ---- 届いた提案 ----
const posts = {
  id: 'posts', name: '届いた提案', badge: d => (d.mail ? '新着' : ''),
  make(admin) {
    const list = el('ol', { className: 'adm-list' });
    let shown = '', mail = null;
    const load = async () => {
      const d = await admin.ask('/admin/posts', {});
      if (!d || shown === JSON.stringify(d.posts)) return;
      shown = JSON.stringify(d.posts);
      list.dataset.none = '提案はまだありません';
      list.replaceChildren(...d.posts.map(row));
    };
    const act = async (path, id, done) => { if (await admin.ask(path, { id }, 'その提案は、もうありません。')) admin.say(done); await load(); admin.refresh(); };
    const row = p => {
      const acts = el('div', { className: 'adm-row' });
      if (!p.read) acts.append(button('読んだ', () => act('/admin/read', p.id, '読んだ印を付けました。')));
      acts.append(button('消す', b => admin.confirm(b, 'もう一度押すと消します', () => act('/admin/drop', p.id, '提案を消しました。'))));
      return el('li', { className: p.read ? '' : 'new' }, el('small', { textContent: `${when(p.at)}　${p.read ? '読みました' : 'まだ読んでいません'}` }), el('span', { textContent: p.text }), acts);
    };
    return {
      box: el('div', {}, el('p', { className: 'adm-soft', textContent: '提案は、管理する人だけに見えます。全部読むと、ポストの旗が下がります。' }), list),
      open: load, state(d) { if (mail !== null && d.mail !== mail) load(); mail = d.mail; }
    };
  }
};

// ---- 活動の掲示板：書く、直す、隠す、消す、元に戻す ----
const board = {
  id: 'board', name: '掲示板',
  make(admin) {
    const list = el('ol', { className: 'adm-list' }), undo = el('div', { className: 'adm-undo', hidden: true }), empty = el('p', { className: 'adm-soft' });
    const show = d => {
      list.dataset.none = '記事はまだありません';
      list.replaceChildren(...d.items.map(row));
      undo.hidden = !d.trash;
      undo.replaceChildren(el('span', { textContent: `最後に消した記事：「${d.trash}」` }), button('元に戻す', () => act('/admin/board/undo', {}, '消した記事を、元に戻しました。')));
      empty.textContent = d.items.some(p => p.show) ? '' : '出す記事が1件もないあいだは、見本の記事が掲示板に出ます。';
    };
    const load = async () => { const d = await admin.ask('/admin/board', {}); if (d) show(d); };
    // できたら true。だめなときは、書いた内容をそのまま残す
    const act = async (path, body, done) => {
      const d = await admin.ask(path, body);
      if (!d) return false;
      show(d); admin.say(done); admin.changed();
      return true;
    };
    const pick = p => ({ id: p.id, rev: p.rev, date: p.date, kind: p.kind, title: p.title, body: p.body, to: p.to, show: p.show });
    const row = p => el('li', { className: p.show ? '' : 'hide' },
      el('small', { textContent: `${p.date.replaceAll('-', '/')}　${p.kind}　${p.show ? (p.to === 'all' ? 'だれでも' : '招待された人だけ') : '隠しています'}` }),
      el('b', { textContent: p.title }), el('span', { textContent: p.body }),
      el('div', { className: 'adm-row' }, button('直す', () => edit(p)),
        button(p.show ? '隠す' : '出す', () => act('/admin/board/save', { ...pick(p), show: !p.show }, p.show ? '掲示板から隠しました。' : '掲示板に出しました。')),
        button('消す', b => admin.confirm(b, 'もう一度押すと消します', () => act('/admin/board/drop', { id: p.id }, '記事を消しました。1回だけ元に戻せます。')))));

    // 書く・直す画面
    const date = el('input', { type: 'date', min: '2000-01-01', max: '2099-12-31' }), kind = el('select', {}, ...KINDS.map(k => el('option', { textContent: k })));
    const title = el('input', { autocomplete: 'off' }), body = el('textarea'), titleBox = field('題名', title, TITLE_MAX), bodyBox = field('本文', body, BODY_MAX);
    const to = choice('adm-to', [['members', '招待された人だけ'], ['all', 'だれでも', admin.guests ? '' : '招待のない人に見せるしくみは、まだつながっていません']], '見せる相手');
    const on = el('input', { type: 'checkbox' }), head = el('h3'), past = el('div');
    let target = null;
    const save = button('保存する', async () => {
      if (!date.value) { admin.say('日付を選んでください。', true); return; }
      if (!title.value.trim()) { admin.say('題名を書いてください。', true); title.focus(); return; }
      if (titleBox.over || bodyBox.over) { admin.say('長すぎるところを、短くしてください。', true); return; }
      save.disabled = true;
      const good = await act('/admin/board/save', { ...(target ? { id: target.id, rev: target.rev } : {}), date: date.value, kind: kind.value, title: title.value.trim(), body: body.value.trim(), to: to.value, show: on.checked }, target ? '記事を直しました。' : '記事を足しました。');
      save.disabled = false;
      if (good) shut();
    }, 'adm-main');
    const fill = p => { date.value = p.date; kind.value = p.kind; title.value = p.title; body.value = p.body; titleBox.show(); bodyBox.show(); };
    const edit = p => {
      target = p;
      head.textContent = p ? '記事を直す' : '記事を書く';
      fill(p || { date: day(Date.now()), kind: KINDS[0], title: '', body: '' });
      to.value = p?.to || 'members'; on.checked = p ? p.show : true;
      past.replaceChildren(...(p?.past.length ? [el('h3', { textContent: '直す前の内容' }), el('ol', { className: 'adm-list' }, ...p.past.map(q => el('li', {},
        el('small', { textContent: `${q.date.replaceAll('-', '/')}　${q.kind}` }), el('b', { textContent: q.title }), el('span', { textContent: q.body }),
        el('div', { className: 'adm-row' }, button('この内容を入れる', () => { fill(q); admin.say('前の内容を入れました。「保存する」を押すと、掲示板に出ます。'); title.focus(); })))))] : []));
      view.hidden = true; form.hidden = false;
      admin.say(''); admin.top(); title.focus({ preventScroll: true });
    };
    const shut = () => { form.hidden = true; view.hidden = false; admin.top(); };
    const form = el('div', { hidden: true }, head, el('div', { className: 'adm-pair' }, el('label', { className: 'adm-field' }, el('span', { textContent: '日付' }), date), el('label', { className: 'adm-field' }, el('span', { textContent: '種類' }), kind)),
      titleBox.box, bodyBox.box, el('h3', { textContent: '見せる相手' }), to.group, el('label', { className: 'adm-check' }, on, '掲示板に出す'),
      el('div', { className: 'adm-row' }, save, button('やめる', () => { admin.say(''); shut(); load(); })), past);
    head.style.marginTop = '0';
    const view = el('div', {}, el('p', { className: 'adm-soft', textContent: '真ん中の机の上に浮かぶ掲示板に出る記事です。' }), el('div', { className: 'adm-row' }, button('記事を書く', () => edit(null), 'adm-main')), undo, empty, list);
    empty.style.marginTop = '14px';
    return { box: el('div', {}, view, form), open() { if (form.hidden) load(); }, state() {} };
  }
};

const SECTIONS = [chat, posts, board];

export class Admin {
  // ready：いま開いてよいか、pause：歩く操作を止める、changed：何かを変えたときに呼ぶ、guests：招待のない人も掲示板を読めるか
  constructor({ ready, pause, changed, guests = false }) {
    Object.assign(this, { ready, pause, changed, guests });
    document.head.append(el('style', { textContent: CSS }));
    this.dot = el('span', { className: 'adm-dot', hidden: true });
    this.opener = el('button', { id: 'admin-open', type: 'button', hidden: true }, '操作盤', this.dot, el('kbd', { className: 'keys', textContent: 'O' }));
    this.opener.onclick = () => this.show();
    document.getElementById('tools').append(this.opener);
    this.note = el('p', { className: 'adm-note' });
    this.note.setAttribute('role', 'status');
    this.main = el('main', { id: 'admin-main' }, this.note);
    this.main.setAttribute('role', 'tabpanel');
    this.main.addEventListener('input', () => { if (this.note.classList.contains('bad')) this.say(''); });   // 直し始めたら、だめだった理由を消す
    this.nav = el('nav');
    this.nav.setAttribute('role', 'tablist');
    this.nav.setAttribute('aria-label', '操作盤の項目');
    const close = button('×', () => this.box.close(), 'adm-x');
    close.setAttribute('aria-label', '操作盤を閉じる');
    this.box = el('dialog', { id: 'admin' }, el('header', {}, el('h2', { id: 'admin-title', textContent: '操作盤' }), close), this.nav, this.main);
    this.box.setAttribute('aria-labelledby', 'admin-title');
    this.box.addEventListener('close', () => { clearTimeout(this.timer); this.resume?.(); this.resume = null; });
    // 入力中のキーは、歩く操作や身ぶりに渡さない
    for (const name of ['keydown', 'keyup']) this.box.addEventListener(name, e => e.stopPropagation());
    document.body.append(this.box);
    this.items = SECTIONS.map(s => {
      const mark = el('small', { hidden: true }), tab = button(s.name, () => this.choose(s.id));
      tab.append(mark);
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', 'admin-main');
      this.nav.append(tab);
      return { ...s, tab, mark, part: null };
    });
    addEventListener('keydown', e => {
      if (e.code !== 'KeyO' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || this.opener.hidden || !this.ready() || document.querySelector('dialog[open]') || e.target.closest?.('input,textarea,select')) return;
      e.preventDefault();
      this.show();
    });
  }

  // 管理の札を受け取る。null なら、ボタンごと隠す
  use(pass) {
    this.pass = pass;
    this.opener.hidden = !pass;
    if (pass) return;
    if (this.box.open) this.box.close();
    for (const s of this.items) { s.part?.box.remove(); s.part = null; }   // 読んだ内容を、画面に残さない
    this.last = null;
    this.setMail(false);
  }

  // 提案ポストに、読んでいない提案があるか（online.js の返事から）
  setMail(on) { this.dot.textContent = '新着'; this.dot.hidden = on !== true; }

  show() {
    if (!this.pass || this.box.open || !this.ready()) return;
    this.resume = this.pause();
    this.box.showModal();
    this.say('');
    this.choose(this.now || this.items[0].id);
    this.refresh();
  }

  choose(id) {
    if (this.now !== id) this.say('');
    this.now = id;
    for (const s of this.items) {
      const on = s.id === id;
      s.tab.setAttribute('aria-selected', on);
      if (on && !s.part) { s.part = s.make(this); this.main.append(s.part.box); if (this.last) s.part.state(this.last); }
      if (s.part) s.part.box.hidden = !on;
      if (on) { s.part.open(); s.tab.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    }
    this.top();
  }

  top() { this.main.scrollTop = 0; }

  // 押し間違えないよう、2回目に押したときだけ実行する
  confirm(b, ask, run) {
    if (b.classList.contains('arm')) { clearTimeout(b.disarm); b.classList.remove('arm'); b.textContent = b.dataset.label; run(); return; }
    b.dataset.label = b.textContent;
    b.classList.add('arm');
    b.textContent = ask;
    b.disarm = setTimeout(() => { b.classList.remove('arm'); b.textContent = b.dataset.label; }, 5000);
  }

  say(text, bad = false) { this.note.textContent = text; this.note.classList.toggle('bad', bad); }

  // サーバーに頼む。だめなときは理由を出して null を返す。quiet は、うまくいかなくても何も出さない
  async ask(path, body, gone = '', quiet = false) {
    const pass = this.pass, stop = new AbortController(), late = setTimeout(() => stop.abort(), 10000);
    if (!pass) return null;
    try {
      const r = await send(pass, path, body, stop.signal), d = await r.json().catch(() => ({}));
      if (pass !== this.pass) return null;
      if (r.ok) return d;
      if (r.status === 401) { dropPass(); return null; }
      if (!quiet) this.say(d.error || (r.status === 403 ? '管理リンクで入り直してください。' : (r.status === 404 && gone) || 'うまくいきませんでした。'), true);
    } catch {
      this.lost = true;
      if (pass === this.pass) this.say('サーバーにつながりません。時間をおいて、もう一度押してください。', true);
    } finally { clearTimeout(late); }
    return null;
  }

  // 今の様子を聞き直し、開いている間は続ける
  async refresh() {
    clearTimeout(this.timer);
    if (!this.box.open) return;
    if (!document.hidden) { const d = await this.ask('/admin/state', {}, '', !!this.last); if (d) { if (this.lost) { this.lost = false; this.say(''); } this.take(d); } }
    clearTimeout(this.timer);
    if (this.box.open) this.timer = setTimeout(() => { if (!document.hidden) this.items.find(s => s.id === this.now)?.part?.tick?.(); this.refresh(); }, EVERY);
  }

  take(d) {
    this.last = d;
    this.setMail(d.mail);
    for (const s of this.items) {
      const text = s.badge?.(d) || '';
      s.mark.textContent = text; s.mark.hidden = !text;
      s.part?.state(d);
    }
  }
}
