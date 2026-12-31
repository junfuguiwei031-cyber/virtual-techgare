// 画面の部品の動き。3Dの部屋とは別に動く（動きの長さと形は css/ui.css とそろえる）
const $ = id => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// 用意ができたら（「中に入る」が出たら）、部屋の明かりをつける
const ready = () => { if ($('enter').hidden) return false; $('veil').classList.add('lit'); setTimeout(() => $('veil').remove(), 500); return true; };
if (!ready()) new MutationObserver((_, watch) => { if (ready()) watch.disconnect(); }).observe($('enter'), { attributes: true, attributeFilter: ['hidden'] });

// 名札に、選んだアバターの種類と色を写す
const tag = $('my-tag');
const copyLook = () => {
  const kind = document.querySelector('#kinds [aria-checked=true]'), color = document.querySelector('#colors [aria-checked=true]');
  if (kind) for (const s of tag.querySelectorAll('small')) s.textContent = kind.textContent;
  if (color) tag.style.setProperty('--c', color.style.getPropertyValue('--c'));
};
new MutationObserver(copyLook).observe($('look'), { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-checked'] });

// 見せ場：中に入ると、名札が「不在」から「在室」に裏返り、左上の人数の所へ行く。待たせないよう、部屋にはすぐ入れる
$('enter').addEventListener('click', () => {
  const from = tag.getBoundingClientRect(), fly = tag.cloneNode(true);
  if (!from.width) return;
  fly.id = 'tag-fly';
  document.body.append(fly);
  const card = fly.firstElementChild, at = (x, y, s = 1) => `translate(${x}px,${y}px) scale(${s})`;
  const done = () => fly.remove();
  if (calm.matches) {
    card.style.transform = 'rotateX(180deg)';
    fly.style.transform = at(from.x, from.y);
    fly.animate([{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration: 900, fill: 'forwards' }).onfinish = done;
    return;
  }
  const seat = $('modes').getBoundingClientRect(), x = innerWidth / 2 - from.width / 2, y = innerHeight * 0.36;
  card.animate([{ transform: 'rotateX(0)' }, { transform: 'rotateX(0)', offset: 0.2 }, { transform: 'rotateX(200deg)', offset: 0.8 }, { transform: 'rotateX(180deg)' }], { duration: 620, easing: 'ease-in-out', fill: 'forwards' });
  fly.animate([
    { transform: at(from.x, from.y), easing: 'cubic-bezier(.2,.8,.3,1)' },
    { transform: at(x, y, 1.7), offset: 0.3 },
    { transform: at(x, y, 1.7), opacity: 1, offset: 0.7, easing: 'cubic-bezier(.6,0,.8,.4)' },
    { transform: at(seat.x, seat.bottom + 6, 0.5), opacity: 0 }
  ], { duration: 1500, fill: 'both' }).onfinish = done;
}, { capture: true });

// 右下の会話のボタン（talk.js）の大きさを測り、身ぶりなどがその上に来るようにする。使わないときは 0
const root = document.documentElement.style;
const size = new ResizeObserver(([{ target }]) => {
  const { offsetWidth: w, offsetHeight: h } = target;
  root.setProperty('--dock', h ? `${h + 14}px` : '0px');
  root.setProperty('--dock-w', w ? `${w + 10}px` : '0px');
});
const findDock = () => { const dock = $('talk-dock'); if (dock) size.observe(dock); return !!dock; };
if (!findDock()) new MutationObserver((_, watch) => { if (findDock()) watch.disconnect(); }).observe(document.body, { childList: true });
