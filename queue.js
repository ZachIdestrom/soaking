// Play order: list of song indexes. Shuffle = random order, otherwise list order.
export function buildOrder(len, shuffle, startIndex = 0) {
  const order = [...Array(len).keys()];
  if (shuffle) {
    for (let i = len - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    // put the chosen song first so tapping a song plays it
    const at = order.indexOf(startIndex);
    if (at > 0) [order[0], order[at]] = [order[at], order[0]];
  }
  return order;
}

// Next position in order after a song ends, or -1 to stop.
export function nextPos(pos, len, loop) {
  if (pos + 1 < len) return pos + 1;
  return loop && len > 0 ? 0 : -1;
}
