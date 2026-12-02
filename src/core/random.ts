/** Local PRNG: generation never changes Math.random or depends on wall-clock time. */
export function createRandom(seed: string | number): () => number {
  const text = `${typeof seed}:${seed}`;
  let state = 2166136261;
  for (let i = 0; i < text.length; i++) {
    state = Math.imul(state ^ text.charCodeAt(i), 16777619);
  }
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}
