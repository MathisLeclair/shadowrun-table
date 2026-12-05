// Structural sharing of the game state between two syncs (client/lib/net.ts): the server sends the whole view after
// every action, so without this every object is new, every useMemo([map, actors…]) recomputes (fog decoding, vision,
// light and fog layers…) and nothing can skip a render even when the action changed one chat line. sharePrev() keeps
// the previous object wherever the new one holds the same data: a changed subtree gets new objects, the rest keeps its
// identity. Pure (no DOM): tools/test-share.ts.

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * `next` with every subtree equal to the same place in `prev` replaced by prev's object (deep equality on JSON data).
 * Returns `prev` itself when nothing changed. `next` is modified in place (a freshly parsed state, owned by the caller).
 */
export function sharePrev<T>(prev: unknown, next: T): T {
  if (prev === next) return next;
  if (Array.isArray(next)) {
    if (!Array.isArray(prev)) return next;
    let same = prev.length === next.length;
    for (let i = 0; i < next.length; i++) {
      const v = i < prev.length ? sharePrev(prev[i], next[i]) : next[i];
      if (v !== next[i]) next[i] = v;
      if (same && v !== prev[i]) same = false;
    }
    return (same ? prev : next) as T;
  }
  if (isObj(next)) {
    if (!isObj(prev)) return next;
    const obj: Record<string, unknown> = next;
    const keys = Object.keys(obj);
    let same = keys.length === Object.keys(prev).length;
    for (const k of keys) {
      const p = prev[k];
      const v = p === undefined && !(k in prev) ? obj[k] : sharePrev(p, obj[k]);
      if (v !== obj[k]) obj[k] = v;
      if (same && (v !== p || !(k in prev))) same = false;
    }
    return (same ? prev : next) as T;
  }
  return (Object.is(prev, next) ? prev : next) as T;
}
