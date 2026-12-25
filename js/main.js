import * as THREE from 'three';
import { loadRoom, buildGrid } from './room.js';
import { Walker } from './walker.js';
import { Controls } from './controls.js';
import { Editor } from './editor.js';
import { Tour } from './tour.js';
import { Sway } from './sway.js';
import { Details } from './details.js';
import { streak } from './streak.js';
import { Works } from './works.js';
import { connectLayout, readItems, applyItems } from './layout.js';

const $ = id => document.getElementById(id);
const canvas = $('view'), page = document.body.classList;

// 3Dの中の文字は画像として描くので、先に書体を読んでおく（遅いときは待たない）
function loadFonts(text) {
  const letters = `${text}活動の掲示板次の予定ゲームの壁作品の展示提案ポスト準備中`;
  const all = ['500', '700', '900'].map(w => document.fonts.load(`${w} 40px "Zen Kaku Gothic New"`, letters));
  return Promise.race([Promise.all(all).catch(() => {}), new Promise(done => setTimeout(done, 1800))]);
}

async function start(kept = {}) {
  // ?mascot のときは、会話の部分を先に読み込む（招待リンクの # を、部屋を読み込む前にアドレス欄から消すため）
  const talkLoad = new URLSearchParams(location.search).has('mascot') ? import('./talk.js') : null;
  talkLoad?.catch(() => {});
  const room = await (await fetch('room.json')).json();
  const info = await (await fetch(room.info)).json();
  await loadFonts(JSON.stringify(info));
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  const camera = new THREE.PerspectiveCamera(65, 1, 0.05, 40);
  camera.rotation.order = 'YXZ';
  const world = new THREE.Scene();
  world.background = new THREE.Color(0xd9d5cc);

  const { scene: model, furniture, list, ceiling } = await loadRoom(room, size => { $('progress').textContent = `部屋を読み込んでいます ${(size / 1048576).toFixed(1)}MB`; });
  world.add(model);
  // ?mascot のときだけ、マスコットを部屋の真ん中に出す（人は台ごと通り抜けられない）
  const mascot = new URLSearchParams(location.search).has('mascot') ? new (await import('./mascot.js')).Mascot({ world, x: 0, z: 0, calm: matchMedia('(prefers-reduced-motion: reduce)') }) : null;
  const Talk = mascot && (await talkLoad).Talk;
  const walkGrid = () => (mascot ? mascot.block(buildGrid(model, room)) : buildGrid(model, room));
  const walker = new Walker(walkGrid(), room);

  // 動きがあるときだけ描き、スマホの電池を節約する
  let running = false, last = 0, baseFov = 65, later = 0;
  const draw = () => {
    if (editor.active) { editor.look(); renderer.render(world, editor.camera); return; }
    const e = tour.active ? tour.eye : { x: walker.x, y: room.eyeHeight, z: walker.z, yaw: walker.yaw, pitch: walker.pitch };
    const fov = baseFov + (tour.active ? tour.rush * 16 : 0);
    if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
    camera.position.set(e.x, e.y, e.z);
    camera.rotation.set(e.pitch, e.yaw, e.roll || 0);
    renderer.render(world, camera);
  };
  const still = new THREE.Vector3();
  const tick = now => {
    if (editor.active) { running = false; return; }
    const dt = Math.min(tour.active ? 0.05 : 0.1, (now - last) / 1000);
    last = now;
    let busy = false;
    if (tour.active) busy = tour.step(dt);
    else {
      const input = controls.read(dt);
      walker.look(input.turnX, input.turnY);
      busy = walker.step(dt, input) || controls.active;
      details.near(walker);
    }
    if (!tour.calm.matches) busy = sway.step(dt, tour.active ? tour.velocity : still) || busy;
    busy = details.step(dt) || busy;
    works.near(tour.active ? tour.eye : walker, tour.active && !leaving ? tour.current : null);
    const wait = mascot ? mascot.step(now, tour.active ? tour.eye : walker, camera) : 0;
    draw();
    talk?.frame();
    if (busy) requestAnimationFrame(tick);
    else {
      running = false;
      // マスコットだけが動いているときは、間をあけて描く（毎秒20〜30回）
      if (wait) { clearTimeout(later); later = setTimeout(wake, wait); }
    }
  };
  const wake = () => {
    if (running) return;
    running = true;
    last = performance.now();
    requestAnimationFrame(tick);
  };
  const showHint = locked => {
    clearTimeout(showHint.timer);
    $('hint-look').textContent = locked ? 'Esc：マウスの矢印を戻す　V：視点を選ぶ' : '画面をクリックすると、マウスで見回せます';
    page.remove('quiet');
    if (locked) showHint.timer = setTimeout(() => page.add('quiet'), 5000);
  };
  const controls = new Controls(canvas, $('stick'), wake, showHint);
  showHint(false);

  // シンプル視点切り替えモード
  const sway = new Sway();
  sway.attach(model);
  const focusView = () => details.focus(furniture.get(tour.current) || null);
  const tour = new Tour({ room, world, furniture, camera, info, getGrid: () => walker.grid, onCut: move => {
    draw();                                       // 飛ぶ直前の画面を描き、
    streak($('ghost'), canvas, camera, move);     // 進む方向へ流れる残像にして重ねる
    sway.jump(tour.velocity);
    if (!leaving) focusView();
  } });
  const details = new Details({ world, furniture, info, sway, camera, calm: tour.calm, say: text => { $('info-text').textContent = text; } });
  // 作品の展示（棚の上の作品と本）。読めないときも、部屋はそのまま使える
  const works = new Works({
    furniture, canvas, camera, sign: 'sign_works', calm: tour.calm,
    ready: () => page.contains('inside') && !editor.active && !tour.move, locked: () => controls.locked, redraw: () => wake(),
    // 作品を見ているあいだは、歩く操作を止めてマウスの矢印を戻す。返した関数で、とじたときに元へ戻す
    pause: () => {
      const was = controls.locked;
      controls.release(); controls.free(); controls.enabled = false;
      return () => { controls.enabled = !editor.active && !tour.active; if (was) controls.capture({ pointerType: 'mouse' }); };
    }
  });
  works.open('works.json').then(() => wake()).catch(error => console.warn('works', error));
  const showViews = () => {
    const views = tour.list();
    if (tour.current && !views.some(v => v.id === tour.current)) tour.current = null;
    $('view-list').replaceChildren(...views.map(v => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = v.name;
      b.dataset.id = v.id;
      b.setAttribute('aria-pressed', v.id === tour.current);
      b.onclick = () => visit(v);
      return b;
    }));
  };
  const visit = view => {
    if (tour.current !== view.id) details.focus(null);
    tour.go(view);
    if (!tour.move || tour.move.short) focusView();
    for (const b of $('view-list').children) {
      const on = b.dataset.id === view.id;
      b.setAttribute('aria-pressed', on);
      if (on) $('view-list').scrollTo({ left: b.offsetLeft - ($('view-list').clientWidth - b.offsetWidth) / 2, behavior: tour.calm.matches ? 'auto' : 'smooth' });
    }
    wake();
  };
  const visitNext = step => {
    const views = tour.list(), i = views.findIndex(v => v.id === tour.current);
    visit(views[(i + step + views.length) % views.length]);
  };
  const showMode = () => {
    page.toggle('touring', tour.active && !leaving);
    $('mode-walk').setAttribute('aria-pressed', !tour.active || leaving);
    $('mode-tour').setAttribute('aria-pressed', tour.active && !leaving);
  };
  let leaving = false;
  let relock = false;   // 歩きに戻ったとき、マウスの見回しも元に戻す
  const startTour = () => {
    if (editor.active) return;
    leaving = false;
    controls.release();
    if (!tour.active) relock = controls.locked;
    controls.free();
    controls.enabled = false;
    if (!tour.active) tour.begin({ x: walker.x, y: room.eyeHeight, z: walker.z, yaw: walker.yaw, pitch: walker.pitch });
    showMode();
    showViews();
    visit(tour.list().find(v => v.id === tour.current) || tour.list()[0]);
  };
  // 今見ている場所から、そのまま歩き始める
  const stopTour = () => {
    if (!tour.active || leaving) return;
    leaving = true;
    details.focus(null);
    const e = tour.eye, spot = walker.grid.nearestFree(e.x, e.z);
    const finish = () => {
      walker.place({ x: tour.eye.x, z: tour.eye.z, yaw: tour.eye.yaw, pitch: tour.eye.pitch });
      tour.end();
      leaving = false;
      controls.enabled = !editor.active;
      if (relock) controls.capture({ pointerType: 'mouse' });
      showMode();
    };
    tour.travel({ x: spot.x, z: spot.z, y: room.eyeHeight, yaw: e.yaw, pitch: Math.max(-0.1, Math.min(0.1, e.pitch)) }, finish);
    showMode();
    wake();
    canvas.focus({ preventScroll: true });
  };
  const dropTour = () => {
    if (!tour.active) return;
    walker.place({ x: tour.eye.x, z: tour.eye.z, yaw: tour.eye.yaw, pitch: 0 });
    tour.end();
    leaving = false;
    showMode();
  };

  let store = { canSave: false }, saving = false;
  const showSave = () => {
    const dirty = editor.dirty;
    $('save').setAttribute('aria-disabled', !dirty || !store.canSave || saving);
    $('save').textContent = saving ? '保存しています' : '保存して反映';
    $('state').textContent = dirty ? '未保存の変更があります' : '保存した配置と同じです';
    $('edit').textContent = dirty ? '模様替えに戻る（未保存）' : '模様替え';
  };
  const editor = new Editor({ canvas, room, world, furniture, list, ceiling, draw, onChange: showSave });

  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = baseFov = tour.fov = w < h ? 78 : 65;
    camera.updateProjectionMatrix();
    editor.resize(w, h);
    if (page.contains('touring') && !tour.move) { const v = tour.list().find(q => q.id === tour.current); if (v) { Object.assign(tour.eye, tour.pose(v)); focusView(); } }
    draw();
    if (page.contains('inside')) wake();
  };
  // 家具の配置が変わったら、通れる場所を作り直す
  const rebuild = () => {
    walker.grid = walkGrid();
    walker.place({ x: walker.x, z: walker.z, yaw: walker.yaw, pitch: walker.pitch });
  };
  const setEditing = on => {
    if (on === editor.active) return;
    dropTour();
    if (on) talk?.close();
    controls.release();
    controls.free();
    controls.enabled = !on;
    page.toggle('editing', on);
    sway.rest();
    details.clear();
    if (on) editor.open(); else { editor.close(); rebuild(); }
    resize();
    showSave();
    canvas.focus({ preventScroll: true });
  };
  const enter = () => { page.add('inside'); wake(); canvas.focus({ preventScroll: true }); };
  // マスコットとの会話（吹き出し、入力欄、会話の一覧）
  const talk = Talk ? new Talk({ mascot, camera, wake, controls, canvas, eye: () => (tour.active ? tour.eye : walker), touring: () => tour.active }) : null;
  if (mascot) document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });

  addEventListener('resize', resize);
  canvas.addEventListener('webglcontextrestored', draw);
  $('home').onclick = () => { walker.reset(); wake(); canvas.focus({ preventScroll: true }); };
  $('enter').onclick = e => { enter(); controls.capture(e); };
  $('mode-walk').onclick = stopTour;
  $('mode-tour').onclick = startTour;
  $('view-prev').onclick = () => visitNext(-1);
  $('view-next').onclick = () => visitNext(1);
  addEventListener('keydown', e => {
    if (e.code === 'KeyV' && page.contains('inside') && !editor.active && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) { if (tour.active) stopTour(); else startTour(); return; }
    if (!page.contains('touring') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); visitNext(e.key === 'ArrowRight' ? 1 : -1); }
    else if (['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) stopTour();
  });
  $('edit').onclick = () => setEditing(true);
  $('walk').onclick = () => { setEditing(false); wake(); };
  $('save').onclick = async () => {
    if (!store.canSave) { editor.say('ここでは保存できません。「配置データをコピー」を使ってください。'); return; }
    if (saving || !editor.dirty) return;
    const items = readItems(furniture);
    saving = true; showSave();
    try { await store.save(items); editor.saved = items; editor.say('保存しました。ほかの人のページにも反映されます。'); }
    catch (error) { console.error(error); editor.say('保存できませんでした。通信を確かめて、もう一度押してください。'); }
    saving = false; showSave();
  };

  if (kept.at) walker.place(kept.at);
  resize();
  $('progress').textContent = '準備ができました';
  $('enter').hidden = false;
  if (kept.inside) enter();
  if (kept.draft) { applyItems(furniture, kept.draft); rebuild(); draw(); }
  if (kept.editing) setEditing(true);
  else if (kept.view) { tour.current = kept.view; startTour(); }
  showMode();
  showSave();

  window.claude?.hot?.snapshot(() => ({
    inside: page.contains('inside'),
    editing: editor.active,
    view: tour.active && !leaving ? tour.current : null,
    draft: editor.dirty ? readItems(furniture) : null,
    at: { x: walker.x, z: walker.z, yaw: walker.yaw, pitch: walker.pitch }
  }));
  window.techgare = { walker, room, furniture, draw, wake, controls, renderer, world, camera, editor, tour, sway, details, works, mascot, talk };

  connectLayout({
    onRemote(items) {
      const keep = editor.dirty ? readItems(furniture) : null;
      applyItems(furniture, editor.initial);
      applyItems(furniture, items);
      editor.saved = readItems(furniture);
      if (keep) applyItems(furniture, keep);   // 編集中の内容は上書きしない
      else if (!editor.active) rebuild();
      if (editor.active) editor.refresh();
      else {
        draw();
        if (page.contains('touring')) { showViews(); const v = tour.list().find(w => w.id === tour.current); if (v) visit(v); }
      }
      showSave();
    },
    onAccess(allowed, next) {
      store = next;
      $('edit').hidden = !allowed;
      if (!allowed && editor.active) setEditing(false);
      showSave();
    }
  }).catch(error => console.warn('layout', error));
}

const boot = data => start(data || {}).catch(error => {
  console.error(error);
  $('progress').textContent = '部屋を表示できませんでした。ページを読み込み直すか、別のブラウザで開いてください。';
});
if (window.claude?.hot?.ready) window.claude.hot.ready(boot); else boot(window.claude?.hot?.data);
