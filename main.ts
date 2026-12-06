import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Two-phase Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261206.
// Written from scratch in this session (own implementation of Kociemba's
// two-phase idea; no code copied from the kit baseline or any other entry).
//
//   Phase 1 drives the cube into subgroup G1 (corners/edges oriented, slice
//   edges in the slice) using coordinates twist(2187) / flip(2048) /
//   slice(495), pruned by combined sliceFlip + sliceTwist tables.
//   Phase 2 solves inside G1 with the 10 quarter/half turns of U,D,R2,L2,F2,B2,
//   using cornerPerm(40320) / edgePerm(40320) / slicePerm(24) coordinates,
//   pruned by combined sliceCorner + sliceEdge tables.
//   Search is IDA* over phase-1 depth with a phase-2 IDA* at every G1 node,
//   anytime: it keeps the best solution found and only looks for shorter ones.
//   Every cube is also solved from its inverse and under three U/D axes
//   (whole-cube rotations), keeping the shortest answer.
//   All budgets are node counts (never the wall clock) so two runs write
//   identical bytes. All tables are generated at start-up by BFS; the
//   repository ships no lookup tables. Node 22, standard library only.

const FACES = 'URFDLB';
const POW = ['', '2', "'"];
const moveName = (m) => FACES[(m / 3) | 0] + POW[m % 3];

// ---- Basic quarter turns (clockwise, seen looking at the face) ----
// Corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR.
// cp[to]/ep[to] = which piece moves into slot `to`; co/eo = orientation added.
const BCP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const BCO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BEP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const BEO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// ---- 18-move cubie tables: move m = face*3 + pow (0 quarter, 1 half, 2 inverse) ----
const MCP = new Int8Array(18 * 8);
const MCO = new Int8Array(18 * 8);
const MEP = new Int8Array(18 * 12);
const MEO = new Int8Array(18 * 12);
{
  const cp = new Int8Array([0, 1, 2, 3, 4, 5, 6, 7]);
  const co = new Int8Array(8);
  const ep = new Int8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const eo = new Int8Array(12);
  const tCp = new Int8Array(8), tCo = new Int8Array(8), tEp = new Int8Array(12), tEo = new Int8Array(12);
  const applyBasic = (f) => {
    const p = BCP[f], o = BCO[f], q = BEP[f], r = BEO[f];
    for (let i = 0; i < 8; i++) { tCp[i] = cp[p[i]]; tCo[i] = (co[p[i]] + o[i]) % 3; }
    for (let i = 0; i < 12; i++) { tEp[i] = ep[q[i]]; tEo[i] = eo[q[i]] ^ r[i]; }
    cp.set(tCp); co.set(tCo); ep.set(tEp); eo.set(tEo);
  };
  for (let f = 0; f < 6; f++) {
    cp.set([0, 1, 2, 3, 4, 5, 6, 7]); co.fill(0);
    ep.set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]); eo.fill(0);
    for (let p = 0; p < 3; p++) {
      applyBasic(f);
      const m = f * 3 + p;
      MCP.set(cp, m * 8); MCO.set(co, m * 8); MEP.set(ep, m * 12); MEO.set(eo, m * 12);
    }
  }
}

// Scratch arrays for applying moves to cubie states.
const tCp = new Int8Array(8), tCo = new Int8Array(8), tEp = new Int8Array(12), tEo = new Int8Array(12);
function applyMove(cp, co, ep, eo, m) {
  const b8 = m * 8, b12 = m * 12;
  for (let i = 0; i < 8; i++) { tCp[i] = cp[MCP[b8 + i]]; tCo[i] = (co[MCP[b8 + i]] + MCO[b8 + i]) % 3; }
  for (let i = 0; i < 12; i++) { tEp[i] = ep[MEP[b12 + i]]; tEo[i] = eo[MEP[b12 + i]] ^ MEO[b12 + i]; }
  cp.set(tCp); co.set(tCo); ep.set(tEp); eo.set(tEo);
}
function applyMoves(cp, co, ep, eo, moves) { for (const m of moves) applyMove(cp, co, ep, eo, m); }
function isSolved(cp, co, ep, eo) {
  for (let i = 0; i < 8; i++) if (cp[i] !== i || co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (ep[i] !== i || eo[i] !== 0) return false;
  return true;
}

// ---- Facelet parsing (Kociemba order U,R,F,D,L,B, 9 facelets each) ----
const fidx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)], [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)], [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)], [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)], [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET = [
  [fidx('U', 6), fidx('R', 2)], [fidx('U', 8), fidx('F', 2)], [fidx('U', 4), fidx('L', 2)], [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)], [fidx('D', 2), fidx('F', 8)], [fidx('D', 4), fidx('L', 8)], [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)], [fidx('F', 4), fidx('L', 6)], [fidx('B', 6), fidx('L', 4)], [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Int8Array(8), co = new Int8Array(8), ep = new Int8Array(12), eo = new Int8Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}
function toFacelets(cp, co, ep, eo) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + co[i]) % 3]] = CORNER_COLOR[cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + eo[i]) % 2]] = EDGE_COLOR[ep[i]][n];
  return out.join('');
}

// ---- Coordinates ----
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) { CNK.push([]); for (let k = 0; k <= 4; k++) CNK[n].push(0); }
for (let n = 0; n <= 12; n++) { CNK[n][0] = 1; for (let k = 1; k <= Math.min(4, n); k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k]; }
const cnk = (n, k) => (k < 0 || k > n || n < 0 ? 0 : CNK[n][k]);

function twistOf(co) {
  let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
function flipOf(eo) {
  let f = 0; for (let i = 10; i >= 0; i--) f = (f << 1) | eo[i];
  return f;
}
// Combinadic rank of the 4 slice-edge slots among 12, flipped so that the
// solved cube (slice edges in slots 8..11) is 0: slice = 494 - rank.
function sliceOf(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  return 494 - (cnk(p[0], 1) + cnk(p[1], 2) + cnk(p[2], 3) + cnk(p[3], 4));
}
function lehmer(a, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0; for (let j = i + 1; j < n; j++) if (a[j] < a[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
const permOf = (cp) => lehmer(cp, 8);
function edgePermOf(ep) { const a = []; for (let i = 0; i < 8; i++) a.push(ep[i]); return lehmer(a, 8); }
function slicePermOf(ep) { const a = []; for (let i = 8; i < 12; i++) a.push(ep[i] - 8); return lehmer(a, 4); }

// Decode helpers (for building move tables).
function decodeTwist(t) {
  const co = new Int8Array(8); let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
function decodeFlip(f) {
  const eo = new Int8Array(12); let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = f & 1; s += eo[i]; f >>= 1; }
  eo[11] = s % 2;
  return eo;
}
function decodeSlice(s) {
  const pos = [0, 0, 0, 0]; let rem = 494 - s; // rank = 494 - slice
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (p + 1 <= 11 && cnk(p + 1, k) <= rem) p++;
    pos[k - 1] = p; rem -= cnk(p, k);
  }
  const ep = new Int8Array(12); let u = 0;
  const isSlice = new Set(pos);
  for (let i = 0; i < 12; i++) ep[i] = isSlice.has(i) ? 8 + pos.indexOf(i) : u++;
  return ep;
}
function decodePerm(idx, n) {
  const avail = []; for (let i = 0; i < n; i++) avail.push(i);
  const a = new Int8Array(n); let x = idx;
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const d = (x / f) | 0; x %= f; a[i] = avail.splice(d, 1)[0]; }
  return a;
}

// ---- Move tables for coordinates ----
let TW_MOVE, FL_MOVE, SL_MOVE, CP2_MOVE, EP2_MOVE, SP2_MOVE;
let TW_PRUN, SLFL_PRUN, EP_PRUN, SLCP_PRUN;
let SLTW_PRUN, SLED_PRUN;
function initTables() {
  TW_MOVE = new Uint16Array(2187 * 18);
  FL_MOVE = new Uint16Array(2048 * 18);
  SL_MOVE = new Uint16Array(495 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = decodeTwist(t);
    for (let m = 0; m < 18; m++) {
      let nt = 0;
      for (let i = 6; i >= 0; i--) nt = nt * 3 + ((co[MCP[m * 8 + i]] + MCO[m * 8 + i]) % 3);
      TW_MOVE[t * 18 + m] = nt;
    }
  }
  for (let f = 0; f < 2048; f++) {
    const eo = decodeFlip(f);
    for (let m = 0; m < 18; m++) {
      let nf = 0;
      for (let i = 10; i >= 0; i--) nf = (nf << 1) | (eo[MEP[m * 12 + i]] ^ MEO[m * 12 + i]);
      FL_MOVE[f * 18 + m] = nf;
    }
  }
  for (let s = 0; s < 495; s++) {
    const ep = decodeSlice(s);
    for (let m = 0; m < 18; m++) {
      const p = [];
      for (let i = 0; i < 12; i++) if (ep[MEP[m * 12 + i]] >= 8) p.push(i);
      SL_MOVE[s * 18 + m] = 494 - (cnk(p[0], 1) + cnk(p[1], 2) + cnk(p[2], 3) + cnk(p[3], 4));
    }
  }
  // Phase-2 move tables (10 moves: U U2 U' D D2 D' R2 L2 F2 B2).
  CP2_MOVE = new Uint16Array(40320 * 10);
  EP2_MOVE = new Uint16Array(40320 * 10);
  SP2_MOVE = new Uint8Array(24 * 10);
  for (let p = 0; p < 40320; p++) {
    const cp = decodePerm(p, 8);
    for (let i = 0; i < 10; i++) {
      const m = P2_MOVES[i]; const a = new Int8Array(8);
      for (let j = 0; j < 8; j++) a[j] = cp[MCP[m * 8 + j]];
      CP2_MOVE[p * 10 + i] = lehmer(a, 8);
    }
  }
  for (let p = 0; p < 40320; p++) {
    const e = decodePerm(p, 8);
    for (let i = 0; i < 10; i++) {
      const m = P2_MOVES[i]; const a = new Int8Array(8);
      for (let j = 0; j < 8; j++) a[j] = e[MEP[m * 12 + j]];
      EP2_MOVE[p * 10 + i] = lehmer(a, 8);
    }
  }
  for (let p = 0; p < 24; p++) {
    const s = decodePerm(p, 4);
    for (let i = 0; i < 10; i++) {
      const m = P2_MOVES[i]; const a = new Int8Array(4);
      for (let j = 0; j < 4; j++) a[j] = s[MEP[m * 12 + 8 + j] - 8];
      SP2_MOVE[p * 10 + i] = lehmer(a, 4);
    }
  }
  // ---- Pruning tables by BFS ----
  TW_PRUN = bfs('twist');
  SLFL_PRUN = bfs('flipSlice');
  SLTW_PRUN = bfs('twistSlice');
  EP_PRUN = bfs('edgePerm');
  SLCP_PRUN = bfs('sliceCorner');
  SLED_PRUN = bfs('sliceEdge');
}
function bfs(kind) {
  const N = {
    twist: 2187, flipSlice: 2048 * 495, twistSlice: 2187 * 495,
    edgePerm: 40320, sliceCorner: 24 * 40320, sliceEdge: 24 * 40320,
  }[kind];
  const dist = new Uint8Array(N);
  dist.fill(255);
  const q = new Int32Array(N);
  let head = 0, tail = 0;
  dist[0] = 0; q[tail++] = 0;
  if (kind === 'twist') {
    while (head < tail) {
      const s = q[head++]; const d = dist[s] + 1; const base = s * 18;
      for (let m = 0; m < 18; m++) { const ns = TW_MOVE[base + m]; if (dist[ns] === 255) { dist[ns] = d; q[tail++] = ns; } }
    }
  } else if (kind === 'flipSlice') {
    while (head < tail) {
      const s = q[head++]; const d = dist[s] + 1;
      const fl = (s / 495) | 0, sl = s % 495; const fb = fl * 18, sb = sl * 18;
      for (let m = 0; m < 18; m++) { const ns = FL_MOVE[fb + m] * 495 + SL_MOVE[sb + m]; if (dist[ns] === 255) { dist[ns] = d; q[tail++] = ns; } }
    }
  } else if (kind === 'twistSlice') {
    while (head < tail) {
      const s = q[head++]; const d = dist[s] + 1;
      const tw = (s / 495) | 0, sl = s % 495; const tb = tw * 18, sb = sl * 18;
      for (let m = 0; m < 18; m++) { const ns = TW_MOVE[tb + m] * 495 + SL_MOVE[sb + m]; if (dist[ns] === 255) { dist[ns] = d; q[tail++] = ns; } }
    }
  } else if (kind === 'edgePerm') {
    while (head < tail) {
      const s = q[head++]; const d = dist[s] + 1; const base = s * 10;
      for (let m = 0; m < 10; m++) { const ns = EP2_MOVE[base + m]; if (dist[ns] === 255) { dist[ns] = d; q[tail++] = ns; } }
    }
  } else if (kind === 'sliceCorner') {
    while (head < tail) {
      const s = q[head++]; const d = dist[s] + 1;
      const sp = (s / 40320) | 0, cp = s % 40320; const sb = sp * 10, cb = cp * 10;
      for (let m = 0; m < 10; m++) { const ns = SP2_MOVE[sb + m] * 40320 + CP2_MOVE[cb + m]; if (dist[ns] === 255) { dist[ns] = d; q[tail++] = ns; } }
    }
  } else { // sliceEdge
    while (head < tail) {
      const s = q[head++]; const d = dist[s] + 1;
      const sp = (s / 40320) | 0, ep = s % 40320; const sb = sp * 10, eb = ep * 10;
      for (let m = 0; m < 10; m++) { const ns = SP2_MOVE[sb + m] * 40320 + EP2_MOVE[eb + m]; if (dist[ns] === 255) { dist[ns] = d; q[tail++] = ns; } }
    }
  }
  return dist;
}
function tableStats() {
  const max = (a) => { let m = 0; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; };
  const unreached = (a) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] === 255) n++; return n; };
  return {
    twistMax: max(TW_PRUN), sliceFlipMax: max(SLFL_PRUN), sliceTwistMax: max(SLTW_PRUN),
    edgePermMax: max(EP_PRUN), sliceCornerMax: max(SLCP_PRUN), sliceEdgeMax: max(SLED_PRUN),
    unreached: { tw: unreached(TW_PRUN), sf: unreached(SLFL_PRUN), st: unreached(SLTW_PRUN), ep: unreached(EP_PRUN), sc: unreached(SLCP_PRUN), se: unreached(SLED_PRUN) },
  };
}

// ---- Search ----
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of f
let P1_ORDER = [0, 1, 2, 9, 10, 11, 3, 4, 5, 12, 13, 14, 6, 7, 8, 15, 16, 17]; // U D R L F B
// Face of each move in P1_ORDER (precomputed: avoids (m/3)|0 in the hot loop).
const P1_FACE = P1_ORDER.map((m) => (m / 3) | 0);
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2
{ P2_MOVES };
// Face of each phase-2 move (precomputed for the hot loop).
const P2_FACE = P2_MOVES.map((m) => (m / 3) | 0);

const BUDGET = Symbol('budget');
const P2CAP = Symbol('p2cap');

let nodes = 0, nodeLimit = 0, p2Deadline = 0;
let bestLen = 99, best = null, found2Len = 0;
let twist = 0, flip = 0, slice = 0;       // phase-1 coords
let cp2 = 0, ep2 = 0, sp2 = 0;            // phase-2 coords
let baseCp, baseCo, baseEp, baseEo;       // scrambled cubie (for replay at G1 nodes)
const path1 = new Int8Array(13);
const path2 = new Int8Array(19);
const wCp = new Int8Array(8), wCo = new Int8Array(8), wEp = new Int8Array(12), wEo = new Int8Array(12);

const USE_SLTW = true;
const USE_SLED = true;
const h1 = () => {
  const a = SLFL_PRUN[flip * 495 + slice];
  const b = USE_SLTW ? SLTW_PRUN[twist * 495 + slice] : TW_PRUN[twist];
  return a > b ? a : b;
};
const h2 = () => {
  const a = SLCP_PRUN[sp2 * 40320 + cp2];
  const b = USE_SLED ? SLED_PRUN[sp2 * 40320 + ep2] : EP_PRUN[ep2];
  return a > b ? a : b;
};

function dfs2(depth, maxDepth, lastFace) {
  if (++nodes > nodeLimit) throw BUDGET;
  if (nodes > p2Deadline) throw P2CAP;
  if (cp2 === 0 && ep2 === 0 && sp2 === 0) { found2Len = depth; return true; }
  const h = h2();
  if (h > maxDepth - depth) return false;
  if (depth === maxDepth) return false;
  // Hoist the table row bases (same idea as dfs1).
  const cb = cp2 * 10, eb = ep2 * 10, sb = sp2 * 10;
  for (let i = 0; i < 10; i++) {
    const m = P2_MOVES[i];
    const f = P2_FACE[i];
    if (f === lastFace) continue;
    if (lastFace >= 0 && OPP[f] === lastFace && f < lastFace) continue;
    const oc = cp2, oe = ep2, os = sp2;
    cp2 = CP2_MOVE[cb + i]; ep2 = EP2_MOVE[eb + i]; sp2 = SP2_MOVE[sb + i];
    path2[depth] = m;
    if (dfs2(depth + 1, maxDepth, f)) return true;
    cp2 = oc; ep2 = oe; sp2 = os;
  }
  return false;
}

// Try to finish from the current G1 node (phase-1 path of length depth1).
// Returns the phase-2 moves, or null.
function tryPhase2(depth1, lim2, p2Cap) {
  wCp.set(baseCp); wCo.set(baseCo); wEp.set(baseEp); wEo.set(baseEo);
  for (let i = 0; i < depth1; i++) applyMove(wCp, wCo, wEp, wEo, path1[i]);
  cp2 = permOf(wCp); ep2 = edgePermOf(wEp); sp2 = slicePermOf(wEp);
  const h = h2();
  if (h > lim2) return null;
  p2Deadline = nodes + p2Cap;
  try {
    for (let d = h; d <= lim2; d++) {
      if (dfs2(0, d, -1)) return Array.from(path2.slice(0, found2Len));
    }
  } catch (e) {
    if (e === P2CAP) return null;
    throw e;
  }
  return null;
}

function dfs1(depth, maxDepth, lastFace, p2Cap) {
  if (++nodes > nodeLimit) throw BUDGET;
  if (twist === 0 && flip === 0 && slice === 0) {
    const lim2 = bestLen - 1 - depth;
    if (lim2 >= 0) {
      const s2 = tryPhase2(depth, Math.min(12, lim2), p2Cap);
      if (s2 !== null) {
        const sol = Array.from(path1.slice(0, depth)).concat(s2);
        if (sol.length < bestLen) { best = sol; bestLen = sol.length; }
      }
    }
  }
  if (depth >= bestLen - 1) return;
  const h = h1();
  if (h > maxDepth - depth) return;
  if (depth === maxDepth) return;
  // Hoist the table row bases: the same three multiplications were
  // recomputed for every one of the 18 successor moves.
  const tb = twist * 18, fb = flip * 18, sb = slice * 18;
  for (let i = 0; i < 18; i++) {
    const m = P1_ORDER[i];
    const f = P1_FACE[i];
    if (f === lastFace) continue;
    if (lastFace >= 0 && OPP[f] === lastFace && f < lastFace) continue;
    const ot = twist, of = flip, os = slice;
    twist = TW_MOVE[tb + m]; flip = FL_MOVE[fb + m]; slice = SL_MOVE[sb + m];
    path1[depth] = m;
    dfs1(depth + 1, maxDepth, f, p2Cap);
    twist = ot; flip = of; slice = os;
  }
}

// Search one cube with a node budget. Returns { moves, nodes }.
function searchCube(cubie, limit, p2Cap) {
  nodes = 0; nodeLimit = limit; bestLen = 99; best = null;
  baseCp = cubie.cp; baseCo = cubie.co; baseEp = cubie.ep; baseEo = cubie.eo;
  twist = twistOf(cubie.co); flip = flipOf(cubie.eo); slice = sliceOf(cubie.ep);
  const h1init = h1();
  try {
    for (let maxD = h1init; maxD <= Math.min(12, bestLen - 1); maxD++) {
      dfs1(0, maxD, -1, p2Cap);
    }
  } catch (e) {
    if (e !== BUDGET) throw e;
  }
  return { moves: best, nodes };
}

function inverseCubie(c) {
  const cp = new Int8Array(8), co = new Int8Array(8), ep = new Int8Array(12), eo = new Int8Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let j = 0; j < 12; j++) { ep[c.ep[j]] = j; eo[c.ep[j]] = c.eo[j]; }
  return { cp, co, ep, eo };
}
function invertMoves(moves) {
  const out = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i];
    out.push(((m / 3) | 0) * 3 + (m % 3 === 0 ? 2 : m % 3 === 2 ? 0 : 1));
  }
  return out;
}

// ---- Whole-cube rotations (physical: permute the 54 facelets by 3D geometry) ----
// Each facelet slot has a 3D position (x=right, y=up, z=front) and an outward
// normal, derived from the net layout (U up with F at the bottom of its
// picture, D with F at the top, R/L/B as seen from outside). A rotation moves
// each facelet to the slot with the rotated position and normal.
const SLOT_POS = [], SLOT_NRM = [];
{
  for (let idx = 0; idx < 54; idx++) {
    const face = (idx / 9) | 0, r = ((idx % 9) / 3) | 0, c = idx % 3;
    let p, n;
    if (face === 0) { p = [c - 1, 1, r - 1]; n = [0, 1, 0]; }        // U
    else if (face === 1) { p = [1, 1 - r, 1 - c]; n = [1, 0, 0]; }  // R
    else if (face === 2) { p = [c - 1, 1 - r, 1]; n = [0, 0, 1]; }  // F
    else if (face === 3) { p = [c - 1, -1, 1 - r]; n = [0, -1, 0]; } // D
    else if (face === 4) { p = [-1, 1 - r, c - 1]; n = [-1, 0, 0]; } // L
    else { p = [1 - c, 1 - r, -1]; n = [0, 0, -1]; }                 // B
    SLOT_POS.push(p); SLOT_NRM.push(n);
  }
}
const SLOT_BY_PN = new Map();
for (let i = 0; i < 54; i++) SLOT_BY_PN.set(SLOT_POS[i] + '|' + SLOT_NRM[i], i);
function rotateString(s, rotFn) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const p = rotFn(SLOT_POS[i]), n = rotFn(SLOT_NRM[i]);
    out[SLOT_BY_PN.get(p + '|' + n)] = s[i];
  }
  return out.join('');
}
// ROT2: about the F-B axis, U->R (new U/D axis = old R/L). ROT3: about the
// R-L axis, U->F (new U/D axis = old F/B).
const ROT2_FN = (v) => [v[1], -v[0], v[2]];
const ROT3_FN = (v) => [v[0], -v[2], v[1]];

// ---- Axis relabeling (solve with a different face pair as U/D) ----
// ROT maps an old face letter to its new label; a physical rotation is a
// symmetry of the cube group, so a solution of the rotated cube maps back
// by the inverse relabeling, with length preserved.
const AXES = [
  { name: 'UD', rot: { U: 'U', R: 'R', F: 'F', D: 'D', L: 'L', B: 'B' }, rotFn: (v) => v },
  { name: 'RL', rot: { U: 'R', R: 'D', D: 'L', L: 'U', F: 'F', B: 'B' }, rotFn: ROT2_FN },
  { name: 'FB', rot: { U: 'F', F: 'D', D: 'B', B: 'U', R: 'R', L: 'L' }, rotFn: ROT3_FN },
];
function invertRot(rot) { const o = {}; for (const k in rot) o[rot[k]] = k; return o; }
// T(c) = rename_rot(rotate_rot(c)): a physical rotation composed with the
// same color rename. It is a group automorphism (face map = rot) that keeps
// the standard center convention, so its output parses. Solving T(c) with
// the standard U/D phase-1 axis is solving c with the rot-preimage axis.
function relabelCubie(cubie, axis) {
  const s = toFacelets(cubie.cp, cubie.co, cubie.ep, cubie.eo);
  const rotated = rotateString(s, axis.rotFn);
  const renamed = [...rotated].map((ch) => axis.rot[ch]).join('');
  return fromFacelets(renamed);
}
function unmapMoves(moves, rotInv) {
  return moves.map((m) => FACES.indexOf(rotInv[FACES[(m / 3) | 0]]) * 3 + (m % 3));
}

// Node budget per cube: 60,000,000 (20M per axis x 3 axes). At ~20M nodes/s
// this is ~28s for a 10-cube set on this machine, inside the 60s wall with
// headroom; the count, not the clock, decides when to stop, so the output
// is deterministic.
const NODES_PER_CUBE = 60000000;

// Full solve: forward + inverse, split budget, over the chosen axes.
// Returns { moves, nodes }.
function solveCube(cubie, budget) {
  const p2Cap = 40000;
  const fwdFrac = 0.55;
  const skipInvAt = 16;
  const breakAt = Number(process.env.BREAKAT ?? 16);
  const nAxes = 3;
  let best = null, bestLen = 99, used = 0;
  const perAxis = Math.floor(budget / nAxes);
  for (let a = 0; a < nAxes; a++) {
    const axisBudget = a === nAxes - 1 ? budget - used : perAxis;
    if (axisBudget <= 0) break;
    const rot = AXES[a].rot;
    const rotInv = invertRot(rot);
    const target = a === 0 ? cubie : relabelCubie(cubie, AXES[a]);
    if (!target) continue;
    const b1 = Math.floor(axisBudget * fwdFrac);
    const fwd = searchCube(target, b1, p2Cap);
    used += fwd.nodes;
    let cand = fwd.moves, candLen = cand ? cand.length : 99;
    if (candLen > skipInvAt) {
      const invBudget = (axisBudget - b1) + (b1 - fwd.nodes);
      const inv = searchCube(inverseCubie(target), invBudget, p2Cap);
      used += inv.nodes;
      if (inv.moves) {
        const m2 = invertMoves(inv.moves);
        if (m2.length < candLen) { cand = m2; candLen = m2.length; }
      }
    }
    if (cand && candLen < bestLen) {
      best = a === 0 ? cand : unmapMoves(cand, rotInv);
      bestLen = candLen;
    }
    if (bestLen <= breakAt) break; // cannot do much better than par on these scrambles
  }
  return { moves: best, nodes: used };
}

// ---- Entry point: read every /input/<id>/cube.txt, write /output/<id>/solution.txt ----
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
for (const id of readdirSync(I).sort()) {
  let moves = null;
  try {
    const cubie = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cubie !== null) moves = solveCube(cubie, NODES_PER_CUBE).moves;
  } catch {
    moves = null;
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
