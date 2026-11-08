import { MATH, revealEgg } from '../../shared/config.js';

/* =============================================================================
 * PROVABLY FAIR  —  commit / reveal seeds (HMAC-SHA256) that anyone can check.
 *
 *   server seed : 32 random bytes as hex. Its SHA-256 hash is shown BEFORE any
 *                 bet (the commitment); the seed stays secret while in use.
 *   client seed : chosen by the player and mixed into every result.
 *   nonce       : round counter for the current seed pair (0, 1, 2 …).
 *
 *   digest(cursor) = HMAC_SHA256(key = server seed, msg = `${client}:${nonce}:${cursor}`)
 *   Each 32-byte digest yields 8 floats in [0, 1), 4 bytes each:
 *       f = b0/256 + b1/256² + b2/256³ + b3/256⁴
 *   The engine draws them in order; every egg uses 3: type, jump size, catch roll.
 *
 * Changing seeds reveals the old server seed, so any past round can be replayed
 * through the same engine code (revealEgg) and compared with what happened.
 * SHA-256 and HMAC are implemented synchronously here, so the engine's
 * nextFloat() stays synchronous and it also works outside secure contexts.
 * NOTE: this demo keeps the house's server seed in the page. A live deployment
 * keeps it on the server and runs the same derivation there.
 * ========================================================================== */

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** SHA-256 of a byte array → 32-byte Uint8Array. */
function sha256(msg) {
  const len = msg.length, padded = ((len + 9 + 63) >> 6) << 6;
  const m = new Uint8Array(padded);
  m.set(msg); m[len] = 0x80;
  const dv = new DataView(m.buffer);
  dv.setUint32(padded - 8, Math.floor(len / 0x20000000));   // bit length, high word
  dv.setUint32(padded - 4, (len << 3) >>> 0);                // bit length, low word
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  for (let o = 0; o < padded; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2];
      w[i] = (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) +
             (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)) + w[i - 16] + w[i - 7];
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + SHA256_K[i] + w[i]) | 0;
      const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32), odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) odv.setUint32(i * 4, H[i]);
  return out;
}

/** HMAC-SHA256(key, msg) over byte arrays → 32-byte Uint8Array. */
function hmacSha256(key, msg) {
  if (key.length > 64) key = sha256(key);
  const inner = new Uint8Array(64 + msg.length), outer = new Uint8Array(96);
  for (let i = 0; i < 64; i++) { const k = key[i] || 0; inner[i] = k ^ 0x36; outer[i] = k ^ 0x5c; }
  inner.set(msg, 64);
  outer.set(sha256(inner), 64);
  return sha256(outer);
}

const TEXT_ENC = new TextEncoder();
const utf8 = (s) => TEXT_ENC.encode(String(s));
const toHex = (bytes) => Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('');
const CLIENT_SEED_RE = /^[A-Za-z0-9_-]{1,32}$/;

/** The float stream for one round: HMAC digests cut into 4-byte floats. */
function fairStream(serverSeed, clientSeed, nonce) {
  const key = utf8(serverSeed);
  let cursor = 0, buf = null, i = 8;
  return function nextFloat() {
    if (i >= 8) { buf = hmacSha256(key, utf8(`${clientSeed}:${nonce}:${cursor++}`)); i = 0; }
    const o = 4 * i++;
    return buf[o] / 256 + buf[o + 1] / 65536 + buf[o + 2] / 16777216 + buf[o + 3] / 4294967296;
  };
}

/**
 * Replay a round from its seeds through the SAME engine function the game uses
 * (revealEgg), drawing floats in the same order as gameState.revealNextEgg:
 * type + jump inside revealEgg, then the catch roll.
 */
function replayRound(serverSeed, clientSeed, nonce, reveals) {
  const rng = { nextFloat: fairStream(serverSeed, clientSeed, nonce) };
  const eggs = [];
  let m = MATH.BASE_MULT;
  for (let level = 1; level <= reveals; level++) {
    const e = revealEgg(m, level, rng, MATH);
    const caught = rng.nextFloat() < e.pSurvive;
    eggs.push({ level, cls: e.cls, fromMult: m, toMult: e.toMult, pSurvive: e.pSurvive, caught, isMaxWin: e.isMaxWin });
    if (!caught || e.isMaxWin) break;
    m = e.toMult;
  }
  return eggs;
}


export { replayRound, sha256, utf8, toHex };
