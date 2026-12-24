// 配置の保存と読み込み。保存先がない場所（GitHub Pages など）では、最初の配置のまま動く
const PATH = 'layout/current';
const number = v => typeof v === 'number' && Number.isFinite(v);

export const readItems = furniture => Object.fromEntries([...furniture].map(([id, f]) => [id, {
  x: +f.position.x.toFixed(4), z: +f.position.z.toFixed(4), yaw: +f.rotation.y.toFixed(4), shown: f.visible
}]));

export function applyItems(furniture, items) {
  for (const [id, p] of Object.entries(items || {})) {
    const f = furniture.get(id);
    if (!f || !p || !number(p.x) || !number(p.z) || !number(p.yaw)) continue;
    f.position.x = p.x;
    f.position.z = p.z;
    f.rotation.y = p.yaw;
    f.visible = p.shown === true;
  }
}

// onRemote：保存済みの配置が届いたとき。onAccess：模様替えできる人かどうかがわかったとき
export async function connectLayout({ onRemote, onAccess }) {
  const store = { canSave: false, async save() { throw new Error('no store'); } };
  if (!window.claude?.use) {
    onAccess(location.hash === '#edit', store);
    return store;
  }
  const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
  const owner = (await user?.isOwner()) ?? false;
  onAccess(owner, store);
  if (!db) return store;
  const doc = db.doc(PATH);
  store.save = items => doc.set({ items, savedAt: Date.now() });
  doc.onSnapshot(snap => {
    if (!snap.metadata?.fromCache && !store.canSave) { store.canSave = owner; onAccess(owner, store); }
    if (snap.exists) onRemote(snap.data().items);
  }, error => console.warn('layout', error));
  return store;
}
