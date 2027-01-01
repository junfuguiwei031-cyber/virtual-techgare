import * as THREE from 'three';
import { loadRoom, buildGrid } from './room.js';
import { Walker } from './walker.js';
import { Controls } from './controls.js';
import { Editor } from './editor.js';
import { Carry, escape } from './carry.js';
import { Tour } from './tour.js';
import { Sway } from './sway.js';
import { Details } from './details.js';
import { streak } from './streak.js';
import { Works } from './works.js';
import { Motion } from './motion.js';
import { Hologram, readActivities } from './hologram.js';
import { People, KINDS, COLORS } from './people.js';
import { Online, Bots, PLAZA } from './online.js';
import { loadPass, door, send } from './pass.js';
import { Post } from './post.js';
import { connectLayout, readItems, applyItems } from './layout.js';
import { sound } from './sound.js';
import { Jukebox, readSongs } from './jukebox.js';
import { JukeMusic } from './jukebox-music.js';

const $ = id => document.getElementById(id);
const canvas = $('view'), page = document.body.classList;
const params = new URLSearchParams(location.search), SCREEN = params.has('screen');   // ?screen：実物の大スクリーンに映す画面

// 3Dの中の文字は画像として描くので、先に書体を読んでおく（遅いときは待たない）
function loadFonts(text) {
  const letters = [...new Set(`${text}活動の掲示板次の予定ゲームの壁作品の展示提案ポスト準備中最新押すと全文古い件へ戻る〜`)].join('');
  const all = ['500', '700', '900'].map(w => document.fonts.load(`${w} 40px "Zen Kaku Gothic New"`, letters));
  return Promise.race([Promise.all(all).catch(() => {}), new Promise(done => setTimeout(done, 1800))]);
}

async function start(kept = {}) {
  // ?mascot のときは、会話の部分を先に読み込む（招待リンクの # を、部屋を読み込む前にアドレス欄から消すため）
  const talkLoad = new URLSearchParams(location.search).has('mascot') ? import('./talk.js') : null;
  talkLoad?.catch(() => {});
  const room = await (await fetch('room.json')).json();
  const info = await (await fetch(room.info)).json();
  const net = await (await fetch('online.json')).json();
  const botCount = Math.min(100, +(params.get('bots') ?? net.bots) || 0);   // ?bots=30：自動で歩くお試しのアバター
  // 活動の掲示板の内容。読めないときは「準備中」と出し、部屋はそのまま使える
  const news = await fetch('activities.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(readActivities).catch(error => { console.warn('activities', error); return []; });
  // ゲートの先の広場のデータを読み、書体にも文字を渡す
  const arcadeData = await fetch('arcade.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).catch(error => { console.warn('arcade', error); return null; });
  // 下の組み立ての途中で待つと、その間に描画が始まって失敗するので、ここで読んでおく
  const jukeData = await fetch('jukebox.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).catch(error => { console.warn('jukebox', error); return null; });
  await loadFonts(JSON.stringify([info, news, arcadeData || '']));
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  const camera = new THREE.PerspectiveCamera(65, 1, 0.05, 40);
  camera.rotation.order = 'YXZ';
  const world = new THREE.Scene();
  world.background = new THREE.Color(0xd9d5cc);

  const { scene: model, furniture, list, ceiling, mail } = await loadRoom(room, size => { $('progress').textContent = `部屋を読み込んでいます ${(size / 1048576).toFixed(1)}MB`; });
  world.add(model);
  // 部屋の看板をゲートに差し替える（読めないときは元の看板のまま使う）
  let arcade = null;
  if (arcadeData) {
    try { arcade = await (await import('./arcade.js')).Arcade.load({ data: arcadeData, furniture }); }
    catch (error) { console.warn('arcade', error); }
  }
  // ?mascot のときだけ、マスコットを部屋の真ん中に出す（人は台ごと通り抜けられない）
  const mascot = new URLSearchParams(location.search).has('mascot') ? new (await import('./mascot.js')).Mascot({ world, x: 0, z: 0, calm: matchMedia('(prefers-reduced-motion: reduce)') }) : null;
  const Talk = mascot && (await talkLoad).Talk;
  let juke = null;                              // ジュークボックス（下で作る）
  const walkGrid = () => {
    juke?.rest();                               // 出ている引き出しを、じゃまな物として数えない
    let grid;
    if (arcade) {
      const shown = arcade.sign.visible;
      arcade.sign.visible = false;
      grid = buildGrid(model, room);
      arcade.sign.visible = shown;
      arcade.block(grid);
    } else {
      grid = buildGrid(model, room);
    }
    return mascot ? mascot.block(grid) : grid;
  };
  let roomGrid = walkGrid();
  const walker = new Walker(roomGrid, room);

  // みんなのアバター
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const people = new People({ world, camera, calm }), me = people.me;
  let online = null, clock = 0;
  const inside = () => page.contains('inside');
  const eyeNow = () => {
    if (SCREEN) { const a = calm.matches ? 0 : clock * 0.11; return { x: 0.14 + Math.sin(a) * 1.0, y: 1.95, z: -5.15, yaw: Math.PI + Math.sin(a) * 0.17, pitch: -0.2 }; }
    if (!inside()) return camera.aspect > 1 ? { x: -0.42, y: 0.95, z: -1.5, yaw: 0, pitch: -0.1 } : { x: 0, y: 1.05, z: -1.35, yaw: 0, pitch: -0.62 };
    if (tour.active) return tour.eye;
    return { x: walker.x, y: room.eyeHeight + me.y * 0.8, z: walker.z, yaw: walker.yaw, pitch: walker.pitch };
  };

  // 動きがあるときだけ描き、スマホの電池を節約する
  let running = false, last = 0, baseFov = 65, board = null, later = 0;
  const draw = () => { motion.before(); paint(); motion.after(); };   // 持ち上げた家具などの見た目のずれは、描くあいだだけ付ける
  const paint = () => {
    board?.follow();
    if (editor.top) { editor.look(); renderer.render(world, editor.camera); return; }
    const e = juke ? juke.look(eyeNow()) : eyeNow();
    const fov = baseFov + (tour.active ? tour.rush * 16 : 0);
    if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
    camera.position.set(e.x, e.y, e.z);
    camera.rotation.set(e.pitch, e.yaw, e.roll || 0);
    juke?.frame(camera);
    // 歩く視点の模様替えでは、浮かぶ板が家具を隠さないようにする。机の上のノートPCは、物を置く目安になるので残す
    const hide = board && editor.walking ? board.group.children.filter(o => o !== board.laptop && o.visible) : [];
    for (const o of hide) o.visible = false;
    renderer.render(world, camera);
    for (const o of hide) o.visible = true;
  };
  const still = new THREE.Vector3();
  const tick = now => {
    if (editor.top || arcade?.playing) { running = false; return; }
    const dt = Math.min(tour.active ? 0.05 : 0.1, (now - last) / 1000);
    last = now;
    clock += dt;
    let busy = SCREEN;
    if (SCREEN || !inside() || arcade?.warping) { /* 入る前・大スクリーン・ワープ演出中は、歩く操作を受けつけない */ }
    else if (tour.active) busy = tour.step(dt);
    else {
      const input = controls.read(dt);
      walker.look(input.turnX, input.turnY);
      busy = walker.step(dt, input) || controls.active;
      if (editor.active) hand.step();             // 歩く視点の模様替え。説明カードは出さない
      else if (arcade?.inPlaza) {
        arcade.details.near(walker, arcade.clearGate(walker));
      } else {
        details.near(walker, arcade?.nearEntrance(walker) ? arcade.sign : null);
      }
    }
    const arcadeState = arcade ? arcade.step(dt, {
      eye: tour.active ? tour.eye : walker,
      canWalk: inside() && !SCREEN && !editor.active && !tour.active,
      view: tour.active && !leaving ? tour.current : null
    }) : { busy: false, wait: 0 };
    if (arcadeState.busy) busy = true;
    if (!tour.calm.matches) busy = sway.step(dt, tour.active ? tour.velocity : still) || busy;
    busy = details.step(dt) || busy;
    busy = motion.step(dt, { editing: editor.active, held: hand.held }) || busy;
    if (mail) busy = mail.step(dt, calm.matches) || busy;
    if (arcade?.details) busy = arcade.details.step(dt) || busy;
    works.near(tour.active ? tour.eye : walker, tour.active && !leaving ? tour.current : null);
    post?.near(tour.active ? tour.eye : walker, tour.active && !leaving ? tour.current : null);
    juke?.near(tour.active ? tour.eye : walker, tour.active && !leaving ? tour.current : null);
    const tune = juke ? juke.step(dt, { eye: tour.active ? tour.eye : walker, mark: [inside(), tour.active && !leaving ? tour.current : '', editor.active, arcadeBusy()].join(), inPlaza: !!arcade?.inPlaza }) : { busy: false, wait: 0 };
    if (tune.busy) busy = true;
    const shine = board ? board.step(dt, {
      eye: tour.active ? tour.eye : walker, active: inside() && !SCREEN && !editor.active,
      view: !tour.active || leaving ? null : tour.current === 'board' && (!tour.move || tour.move.cut || tour.move.short) ? 'on' : 'off'
    }) : 0;
    if (shine === 2) busy = true;
    if (inside()) {
      if (!tour.active) Object.assign(me, { x: walker.x, z: walker.z, yaw: walker.yaw });
      online?.tell(me);
    }
    people.showMe = !SCREEN && (tour.active || !inside());
    people.clear = !SCREEN && !inside() ? 2.7 : juke?.busy ? 1.35 : tour.active && tour.current !== 'all' ? 1.35 : 0.8;   // 目印を見るときは、手前の人で隠れないようにする
    const crowd = people.step(dt);
    if (!people.showMe && me.act) people.pose(me, 0, false);
    const wait = mascot ? mascot.step(now, tour.active ? tour.eye : walker, camera) : 0;
    draw();
    sound.step();
    talk?.frame();
    if (busy || crowd === 2 || me.act) requestAnimationFrame(tick);
    else {
      running = false;
      // 呼吸だけ・掲示板の光のゆらぎ・マスコット・ゲートの渦だけが動いているときは、間をあけて描く
      const rest = Math.min(crowd === 1 ? 55 : Infinity, shine === 1 ? 70 : Infinity, wait || Infinity, arcadeState.wait || Infinity, tune.wait || Infinity);
      if (rest < Infinity) { clearTimeout(later); later = setTimeout(() => { if (running) return; running = true; requestAnimationFrame(tick); }, rest); }
    }
  };
  const wake = () => {
    if (running || arcade?.playing) return;   // ゲームで遊んでいるあいだは、部屋を描かない
    clearTimeout(later);
    running = true;
    last = performance.now();
    requestAnimationFrame(tick);
  };
  const showHint = locked => {
    clearTimeout(showHint.timer);
    $('hint-look').textContent = locked ? 'Esc：マウスの矢印を戻す　1・2・3：身ぶり　V：視点を選ぶ' : '画面をクリックすると、マウスで見回せます';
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
  const details = new Details({ world, furniture, info, camera, calm: tour.calm, ceiling: room.ceilingHeight, say: text => { $('info-text').textContent = text; } });
  // 作品や記事を見ているあいだは、歩く操作を止めてマウスの矢印を戻す。返した関数で、とじたときに元へ戻す
  const pause = () => {
    const was = controls.locked;
    controls.release(); controls.free(); controls.enabled = false;
    return () => { controls.enabled = !editor.active && !tour.active; if (was) controls.capture({ pointerType: 'mouse' }); };
  };
  const ready = () => page.contains('inside') && !editor.active && !tour.move && !juke?.busy;
  // 作品の展示（棚の上の作品と本）。読めないときも、部屋はそのまま使える
  const works = new Works({
    furniture, canvas, camera, sign: 'sign_works', calm: tour.calm,
    ready, pause, locked: () => controls.locked, redraw: () => wake()
  });
  const motion = new Motion({ world, furniture, sway, works, calm, details });
  works.open('works.json').then(() => wake()).catch(error => console.warn('works', error));
  // 提案ポスト。旗と鳥が付いたポストのときだけ、提案を書けるようにする
  const post = mail ? new Post({ sign: furniture.get('sign_ideas_01'), ready, pause, sent: () => { online?.soon?.(0); motion.send(); wake(); } }) : null;
  // 活動の掲示板（真ん中の机のノートPCと、浮かぶ板）。「視点を選ぶ」では、部屋全体の次に並べる
  const desk = furniture.get('white_table_01');
  if (desk) {
    board = new Hologram({ world, table: desk, items: news, furniture, canvas, camera, calm, ready, pause, redraw: () => wake(), locked: () => controls.locked, say: text => { $('info-text').textContent = text; } });
    const list_ = tour.list.bind(tour);
    tour.list = () => { const view = board.view(tour.fov, room.bounds, (x, z) => walker.grid.isFree(x, z)), all = list_(); if (view) all.splice(1, 0, view); return all; };
  }
  // ジュークボックス。読めないときは、飾りとして置いたままにする
  const jukeItem = furniture.get('jukebox_01');
  if (jukeItem) {
    try {
      const songs = readSongs(jukeData);
      if (songs.length) {
        juke = new Jukebox({ item: jukeItem, songs, music: new JukeMusic({ sound, calm }), canvas, camera, renderer, calm, ready: () => ready() && !arcadeBusy(), pause, redraw: () => wake(), screen: SCREEN,
          entered: () => inside(), ask: body => send(loadPass(), '/juke', body, AbortSignal.timeout(8000)) });
        const list_ = tour.list.bind(tour);
        tour.list = () => { const view = juke.place((x, z) => walker.grid.isFree(x, z)), all = list_(); if (view) all.push(view); return all; };
      }
    } catch (error) { console.warn('jukebox', error); }
  }
  // 掲示板の内容。会話サーバーに記事があればそれを、なければ（読めないときも）activities.json を出す。
  // 招待のない人は、online.json の board に入口が書いてあるときだけ、「だれでも」の記事を読む
  const boardDoor = door(net.board || '');
  let boardTry = 0, boardRead = false, boardMark;
  const loadBoard = async () => {
    const turn = ++boardTry, pass = loadPass(), stop = new AbortController(), late = setTimeout(() => stop.abort(), 6000);
    let items = pass || boardDoor ? null : [];
    try {
      if (!items) {
        const r = await (pass ? send(pass, '/board', {}, stop.signal) : fetch(`${boardDoor}/board`, { signal: stop.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' }));
        if (r.ok) items = readActivities(await r.json());
      }
    } catch { /* つながらないときは、今出ているままにする */ }
    clearTimeout(late);
    if (turn !== boardTry) return;
    boardRead = !!items;
    if (!items || !board) return;
    if (items.length) await loadFonts(JSON.stringify(items));
    if (turn === boardTry) board.change(items.length ? items : news);
  };
  const onBoard = mark => { if (!boardRead || (boardMark !== undefined && mark !== boardMark)) loadBoard(); boardMark = mark; };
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
    page.toggle('reading', view.id !== 'all');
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
  let leaving = false, relock = false;   // relock：歩きに戻ったとき、マウスの見回しも元に戻す
  const arcadeBusy = () => !!(arcade?.inPlaza || arcade?.warping);
  const startTour = () => {
    if (editor.active || arcadeBusy()) return;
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
  const editor = new Editor({ canvas, room, world, furniture, list, ceiling, draw, onChange: () => { showSave(); if (editor.walking) rebuild(); } });
  // 歩く視点での模様替え。一覧を開いているあいだは、歩く操作を止める
  const hand = editor.hand = new Carry({
    editor, walker, controls, canvas, world, room, wake: () => wake(), onLift: () => rebuild(), extras: board ? [{ thing: board.laptop, of: desk }] : [],
    onList: (on, e) => {
      page.toggle('listing', on);
      controls.release();
      controls.enabled = !on;
      if (on) { controls.free(); editor.refresh(); } else { controls.capture(e); canvas.focus({ preventScroll: true }); }
    }
  });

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
    if (!inside()) gatePlace();
    wake();
  };
  // 家具の配置が変わったら、通れる場所を作り直す
  const rebuild = () => {
    const held = hand.held;                       // 持っている家具にはぶつからない
    if (held) held.visible = false;
    roomGrid = walkGrid();
    if (held) held.visible = true;
    if (arcade?.inPlaza) return;
    walker.grid = roomGrid;
    const out = editor.active ? escape(roomGrid, walker.x, walker.z) : null;   // 置いた家具に閉じこめられたら、外へ出す
    walker.place({ ...(out || { x: walker.x, z: walker.z }), yaw: walker.yaw, pitch: walker.pitch });
  };
  // 歩く視点と上からの図の切り替え
  const setPlacing = on => {
    hand.stop();
    controls.release();
    if (!on) controls.free();
    controls.enabled = on;
    page.toggle('placing', on);
    people.group.visible = on;
    $('to-walk').textContent = on ? '一覧を閉じる' : '歩く視点で置く';
    editor.open(on);
    resize();
    if (on) hand.start();
    canvas.focus({ preventScroll: true });
  };
  const setEditing = on => {
    if (on === editor.active || (on && arcadeBusy())) return;
    juke?.rest();
    dropTour();
    if (on) talk?.close();
    page.toggle('editing', on);
    sway.rest();
    motion.rest();
    details.clear();
    board?.rest();
    if (on) setPlacing(true);
    else {
      hand.stop();
      controls.release();
      controls.free();
      controls.enabled = true;
      page.remove('placing');
      people.group.visible = true;
      rebuild();
      editor.close();
      // ゲートの中に立ったまま終えたときは、手前へ出す（そのまま広場へ移ってしまわないように）
      const gate = arcade?.sign;
      if (gate?.visible && Math.hypot(walker.x - gate.position.x, walker.z - gate.position.z) < 0.75) { const { x, z } = arcade.returnSpot(); walker.place({ x, z, yaw: walker.yaw, pitch: walker.pitch }); }
      resize();
    }
    showSave();
    canvas.focus({ preventScroll: true });
  };
  // 重ならない場所を選んで、部屋に登場する
  const spawn = () => {
    let best = null, room_ = -1;
    for (let i = 0; i < 40; i++) {
      const x = Math.random() * 4.4 - 2.2, z = Math.random() * 4.9 - 4.3;
      if (!walker.grid.isFree(x, z)) continue;
      const gap = Math.min(1.2, ...[...people.all.values()].map(p => Math.hypot(p.x - x, p.z - z)));
      if (gap > room_) { room_ = gap; best = { x, z }; }
    }
    if (best) walker.place({ ...best, yaw: Math.random() * 0.8 - 0.4, pitch: -0.04 });
  };
  const enter = () => {
    if (online && !kept.at) spawn();
    page.add('inside');
    Object.assign(me, { x: walker.x, z: walker.z, yaw: walker.yaw, y: 0, act: null });
    if (online) online.joined = true;
    showPeople();
    wake();
    canvas.focus({ preventScroll: true });
  };

  // アバターを選ぶ（この端末に覚えておく）
  // 入る前は、選ぶ欄に隠れない側に立つ
  const gatePlace = () => {
    if (camera.aspect <= 1) { Object.assign(me, { x: 0, z: -3.2, yaw: Math.PI }); return; }
    const w = canvas.clientWidth, side = ($('gate').getBoundingClientRect().right || 0) / w;   // 欄の右から画面の端までの、まん中
    const x = side * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect * 1.85;
    Object.assign(me, { x: -0.42 + x, z: -3.35, yaw: Math.PI - Math.atan2(x, 1.85) * 0.8 });
  };
  const setLook = (kind, color, hello = true) => {
    me.kind = kind; me.color = color;
    try { localStorage.setItem('techgare-look', `${kind}${color}`); } catch { /* 覚えられなくても使える */ }
    [...$('kinds').children].forEach((b, i) => b.setAttribute('aria-checked', i === kind));
    [...$('colors').children].forEach((b, i) => b.setAttribute('aria-checked', i === color));
    if (hello) { me.pop = 0.35; people.act(me, 'w', 0.15); }
    wake();
  };
  const option = (label, act) => {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-label', label); b.onclick = act;
    return b;
  };
  $('kinds').replaceChildren(...KINDS.map((name, i) => { const b = option(name, () => setLook(i, me.color)); b.textContent = name; return b; }));
  $('colors').replaceChildren(...COLORS.map(([name, hex], i) => { const b = option(name, () => setLook(me.kind, i)); b.style.setProperty('--c', hex); return b; }));

  // 身ぶり
  me.seq = Math.floor(Math.random() * 900);
  const gesture = act => {
    if (!inside() || editor.active || me.act) return;
    me.seq++;
    people.act(me, act);
    me.last = act;
    if (!tour.active) people.burst(walker.x - Math.sin(walker.yaw) * 1.1, 1.05, walker.z - Math.cos(walker.yaw) * 1.1, me.color, 14, 0.8);
    wake();
  };
  for (const b of $('acts').children) b.onclick = () => { gesture(b.dataset.act); canvas.focus({ preventScroll: true }); };
  addEventListener('keydown', e => {
    if (e.code === 'KeyV' && inside() && !editor.active && !arcadeBusy() && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) { if (tour.active) stopTour(); else startTour(); return; }
    const act = { Digit1: 'w', Digit2: 'j', Digit3: 'c' }[e.code];
    if (act && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) gesture(act);
  });

  const showGate = () => { $('progress').textContent = online && !botCount ? 'アバターを選んでください。招待された人どうしで、姿と位置だけが見えます。' : 'アバターを選んでください。'; };
  const showPeople = () => {
    const others = online?.others ?? 0, n = others + (online?.joined ? 1 : 0);   // 部屋と広場を合わせた人数
    const text = !online ? '' : online.state === 'open' ? (botCount ? `お試しのアバター ${others}人` : `いま ${n}人`) : online.state === 'closed' ? 'つなぎ直しています' : 'つないでいます';
    if ($('people').textContent !== text) $('people').textContent = text;
    $('people').hidden = !online;
    $('big-count').textContent = others;
  };
  const onChange = () => { juke?.reach(online?.state === 'open'); showPeople(); if (!editor.active) wake(); };

  // マスコットとの会話（吹き出し、入力欄、会話の一覧）
  const talk = Talk ? new Talk({ mascot, camera, wake, controls, canvas, eye: () => (tour.active ? tour.eye : walker), touring: () => tour.active, onBoard }) : null;
  if (mascot) document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });

  addEventListener('resize', resize);
  canvas.addEventListener('webglcontextrestored', draw);
  $('home').onclick = () => { if (arcade?.warping) return; walker.reset(); wake(); canvas.focus({ preventScroll: true }); };
  $('enter').onclick = e => { enter(); controls.capture(e); };
  $('mode-walk').onclick = stopTour;
  $('mode-tour').onclick = startTour;
  $('view-prev').onclick = () => visitNext(-1);
  $('view-next').onclick = () => visitNext(1);
  addEventListener('keydown', e => {
    if (!page.contains('touring') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); visitNext(e.key === 'ArrowRight' ? 1 : -1); }
    else if (['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) stopTour();
  });
  $('edit').onclick = e => { setEditing(true); if (editor.active) controls.capture(e); };
  $('walk').onclick = $('place-end').onclick = () => { setEditing(false); wake(); };
  $('place-view').onclick = () => setPlacing(false);
  $('to-walk').onclick = e => { if (editor.walking) hand.list(false, e); else { setPlacing(true); controls.capture(e); } };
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
  if (botCount) online = new Bots({ count: botCount, people, onChange, walkerFor: () => { const w = new Walker(walker.grid, walker.room), yaw = Math.random() * 6; w.place(arcade?.inPlaza ? { x: PLAZA.x + Math.random() * 16 - 8, z: PLAZA.z + Math.random() * 16 - 8, yaw } : { x: Math.random() * 5 - 2.5, z: Math.random() * 8 - 4.6, yaw }); return w; } });
  const setMail = on => { mail?.set(on); wake(); };   // 提案ポストに届いているか（true / false）。旗と鳥が切り替わる
  // サーバーから、届いているかどうかが来た。変わったときだけ伝える。何も付いていないときは、提案を受け取れないサーバー
  let mailNow, admin = null;                    // admin：操作盤
  const onMail = on => {
    if (on === mailNow) return;
    mailNow = on;
    post?.set(on);
    admin?.setMail(on);
    setMail(on === true);
  };
  // サーバーからの知らせを配る所。新しい知らせは、ここに1行足す。古いサーバーが付けない物と、招待が切れた時は undefined になる
  const onNews = (d = {}, askedAt) => {
    onMail(d.mail);
    juke?.hear(d.juke, askedAt);
  };
  // 招待リンクで入った人は、アバターの位置をやりとりする。札をもらったときに始め、使えなくなったらやめる
  const connect = () => {
    const pass = loadPass();
    if (botCount || pass?.token === online?.pass.token) return;
    online?.close();
    if (online) onNews();
    online = pass && new Online({ pass, bounds: room.bounds, people, onChange, onNews, place: arcade?.inPlaza ? 'plaza' : 'room' });
    if (online && inside()) { online.joined = true; online.tell(me); }
    showPeople(); showGate();
  };
  connect();
  addEventListener('techgare-pass', connect);
  // 操作盤。管理リンクで入った人のときだけ読み込む
  const manage = async () => {
    const isAdmin = () => loadPass()?.role === 'admin';
    if (isAdmin() && !admin) {
      const { Admin } = await import('./admin.js');
      admin ??= new Admin({ ready, pause, guests: !!boardDoor, changed: () => { talk?.poll(); loadBoard(); } });
      admin.setMail(mailNow);
    }
    admin?.use(isAdmin() ? loadPass() : null);
  };
  const onPass = () => { loadBoard(); manage().catch(error => console.warn('admin', error)); };
  onPass();
  addEventListener('techgare-pass', onPass);
  try { arcade?.attach({
    world, room, walker, controls, sway, camera, calm, page,
    roomDetails: details,
    getRoomGrid: () => roomGrid,
    others: place => online?.at(place) || [],
    say: text => { $('info-text').textContent = text; },
    wake,
    onSwap: toPlaza => {
      Object.assign(me, { x: walker.x, z: walker.z, yaw: walker.yaw });
      online?.move(toPlaza ? 'plaza' : 'room', me);
      showPeople();
    },
    onWarpEnd: () => {
      controls.enabled = !editor.active && !tour.active;
      wake();
    }
  }); } catch (error) {
    // 広場を組み立てられないときは、元の看板に戻し、部屋だけで使う
    console.warn('arcade', error);
    arcade.undo();
    arcade = null;
    rebuild();
  }
  page.toggle('screen', SCREEN);
  resize();
  board?.warm(renderer, world);
  arcade?.warm(renderer).catch(error => console.warn('arcade warm', error));
  if (!inside()) gatePlace();
  let look = null;
  try { look = /^([0-5])([0-7])$/.exec(localStorage.getItem('techgare-look')); } catch { /* 読めないときは、でたらめに選ぶ */ }
  setLook(look ? +look[1] : Math.random() * 6 | 0, look ? +look[2] : Math.random() * 8 | 0);
  showPeople();
  showGate();
  $('look').hidden = false;
  $('enter').hidden = false;
  if (!inside()) gatePlace();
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
    at: arcade?.inPlaza ? arcade.returnSpot() : { x: walker.x, z: walker.z, yaw: walker.yaw, pitch: walker.pitch }
  }));
  window.techgare = { setMail, people, me, get online() { return online; }, gesture, walker, room, furniture, draw, wake, controls, renderer, world, camera, editor, tour, sway, details, works, motion, board, juke, mascot, talk, arcade, get admin() { return admin; } };
  sound.watch(window.techgare);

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
