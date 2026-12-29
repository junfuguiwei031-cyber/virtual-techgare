// 招待リンクでもらった札。マスコットとの会話（talk.js）と、アバターのやりとり（online.js）で使う
const PASS = 'techgare-talk-pass';   // localStorage に置く札（合言葉そのものは置かない）

// 入口のアドレスは https://<名前>.ts.net か、試験用の http://127.0.0.1:N・http://localhost:N だけ。ほかへは何も送らない
export const door = text => {
  try {
    const u = new URL(text);
    if (u.username || u.password || u.search || u.hash || u.pathname !== '/') return null;
    if (u.protocol === 'https:' && !u.port && /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+ts\.net$/.test(u.hostname)) return u.origin;
    if (u.protocol === 'http:' && u.port && /^(127\.0\.0\.1|localhost)$/.test(u.hostname)) return u.origin;
  } catch {}
  return null;
};

export const loadPass = () => {
  try {
    const p = JSON.parse(localStorage.getItem(PASS) || 'null');
    if (p && door(p.base) === p.base && typeof p.token === 'string' && p.exp * 1000 > Date.now()) return p;
  } catch {}
  return null;
};
// 札を付けて、会話サーバーに頼む（操作盤と掲示板で使う）
export const send = (pass, path, body, signal) => fetch(pass.base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pass.token}` }, body: JSON.stringify(body), signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
// 札が変わったら techgare-pass で知らせる（アバターのやりとりを始める、やめる）
const tell = () => dispatchEvent(new Event('techgare-pass'));
export const savePass = p => { localStorage.setItem(PASS, JSON.stringify(p)); tell(); };
export const dropPass = () => { try { localStorage.removeItem(PASS); } catch {} tell(); };
