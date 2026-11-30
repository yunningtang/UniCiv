// Tiny observable app state shared by map, panels, explorer and advisors.
export const state = {
  year: 2026,
  lens: 'civ',
  sel: null,        // {type:'city', id} | {type:'civ', id: ISO2} | null
  hover: null,      // university id hovered on map / explorer
  playing: false,
  zoomBucket: 0,
  lang: 'zh',       // mirrors i18n.lang; changing it re-renders everything
  view: 'map',      // 'map' | 'people' | 'wonders' | 'alliances'
  group: null,      // {kind:'alliance'|'wonder', id, ids:Set, label} highlighted on the map
};

const listeners = new Set();
export function on(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function set(patch) {
  const prev = { ...state };
  let changed = false;
  for (const k in patch) if (state[k] !== patch[k]) { state[k] = patch[k]; changed = true; }
  if (changed) for (const fn of listeners) fn(state, prev);
}
export const selKey = (s = state.sel) => (s ? s.type + ':' + s.id : '');
