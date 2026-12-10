// Deterministic PRNG helpers. Every level, avatar and dummy player in this game is
// derived from an integer seed, so a level looks identical on every device and the
// verifier in tools/verify-levels.mjs can prove things about all 500 of them without
// shipping level data.
//
// Nothing here is cryptographic - it is a game shuffle.

/** mulberry32: small, fast, good enough distribution for shuffling a board. */
function makeRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 32-bit integer hash of a string, used to derive seeds from names. */
function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Integer in [min, max] inclusive. */
function rngInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

/** Uniform element pick. */
function rngPick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

/** Fisher-Yates, in place, returns the array. */
function rngShuffle(rng, arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = arr[i];
    arr[i] = arr[j];
    arr[j] = t;
  }
  return arr;
}

/** True with probability p. */
function rngChance(rng, p) {
  return rng() < p;
}
