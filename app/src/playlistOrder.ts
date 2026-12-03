/**
 * The order a playlist is put in.
 *
 * The client sends the whole order rather than a move, because a move is only
 * meaningful against the list the reader was looking at: two tabs, or a video
 * added while one of them was open, and "third from the top" is somewhere else
 * by the time it arrives. A whole order says what it wants without depending
 * on what was there a moment ago.
 *
 * What it may not do is add or drop anything. Anything the playlist holds and
 * the order does not name keeps its place at the end, in the order it already
 * had — a video added in another tab is not thrown away by a reorder that
 * never knew about it.
 */
export function orderedPlaylistVideoIds(asked: readonly unknown[], held: readonly string[]): string[] {
  return orderedIds(asked, held);
}

/**
 * The order a profile's playlists are listed in ("My playlists" on every
 * screen), by the same rule: the whole order is sent, it can name only the
 * profile's own playlists, and one it does not name keeps its place after them.
 */
export function orderedPlaylistIds(asked: readonly unknown[], held: readonly number[]): number[] {
  return orderedIds(asked, held);
}

function orderedIds<T extends string | number>(asked: readonly unknown[], held: readonly T[]): T[] {
  const inList = new Set<unknown>(held);
  const placed: T[] = [];
  const seen = new Set<unknown>();
  for (const candidate of asked) {
    if (!inList.has(candidate) || seen.has(candidate)) continue;
    seen.add(candidate);
    placed.push(candidate as T);
  }
  for (const id of held) if (!seen.has(id)) placed.push(id);
  return placed;
}
