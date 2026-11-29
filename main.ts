// rubiks-solver — a two-phase solver for the 3x3x3 cube, written from scratch.
//
// Idea (Herbert Kociemba's two-phase algorithm, reimplemented here in my own
// code): phase 1 drives the cube into the subgroup <U, D, R2, F2, L2, B2>
// where every corner and edge is oriented and the four middle-slice edges sit
// in the slice; phase 2 finishes inside that subgroup. Both phases are
// iterative-deepening depth-first searches guided by pruning tables that are
// built deterministically at startup, and the search keeps going after its
// first solution until a fixed node budget is spent, so it returns the
// shortest solution it can find within that budget.
//
// Coordinates (all values are plain integers, looked up in tables):
//   twist   0..2186   corner orientations, base 3 of co[0..6]
//   flip    0..2047   edge orientations, base 2 of eo[0..10]
//   slice   0..494    which 4 of the 12 edge slots hold the slice edges
//   frtobr  0..11879  slice positions (495) x slice-edge order (24)
//   corner6 0..20159  the 6 corners URF..DLF: their slots (28) x order (720)
//   edge6   0..20159  the 6 edges UR..DF among the 8 non-slice slots x order
//   parity  0..1      corner permutation parity (flips on quarter turns)
// Pruning tables pair a coordinate with the slice and take the max, which
// stays an admissible lower bound. The search counts nodes, never the clock,
// so two runs on the same set write identical bytes.
//
// Entry point: node main.ts reads /input/<id>/cube.txt (or MAKEFUN_INPUT_DIR)
// and writes /output/<id>/solution.txt (or MAKEFUN_OUTPUT_DIR), one line of
// space-separated moves in the half-turn metric.

import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// ------------------------------------------------------------------ the cube

const FACE = 'URFDLB'; // face index: U=0 R=1 F=2 D=3 L=4 B=5
// move m = face*3 + power; power 0 = clockwise quarter, 1 = half, 2 = counter.
// Cubie slots: corners URF UFL ULB UBR DFR DLF DBL DRB (0..7),
// edges UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// A quarter turn t sends the cubie at slot t.cp[i] to slot i, twisting it by
// t.co[i] (corners) / t.eo[i] (edges). These six turns are the definition of
// the puzzle's moves; everything else below is built from them.
const TURNS = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

const moveName = (m) => FACE[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Kociemba facelet order: faces U R F D L B, nine facelets each, row by row.
// Facelet indices of each cubie slot, in the order the cubie's colours are
// named (primary face first: U/D for corners, U/D — F/B for slice edges).
const CORNER_FACELETS = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELETS = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLORS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLORS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// A cube as four plain arrays. `fresh()` is the solved cube.
function freshCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// Applies one quarter turn of face f to cube c, in place.
function quarterTurn(c, f) {
  const t = TURNS[f];
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    cp[i] = c.cp[t.cp[i]];
    co[i] = (c.co[t.cp[i]] + t.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = c.ep[t.ep[i]];
    eo[i] = (c.eo[t.ep[i]] + t.eo[i]) % 2;
  }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}

// Applies move m (face*3 + power) to cube c, in place.
function applyMove(c, m) {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) quarterTurn(c, f);
}

// Reads a 54-letter facelet string into cubie form, or null when it names no
// reachable cube. Orientation of a corner is the slot its U/D colour sits in;
// an edge is flipped when its colours come in the opposite order.
function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACE[i]) return null;
  const c = freshCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    const fl = CORNER_FACELETS[i];
    let ori = 0;
    while (ori < 3 && s[fl[ori]] !== 'U' && s[fl[ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const piece =
      s[fl[ori]] + s[fl[(ori + 1) % 3]] + s[fl[(ori + 2) % 3]];
    const j = CORNER_COLORS.indexOf(piece);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const fl = EDGE_FACELETS[i];
    const a = s[fl[0]];
    const b = s[fl[1]];
    let j = EDGE_COLORS.indexOf(a + b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLORS.indexOf(b + a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ------------------------------------------------------- combinatorial tools

// Binomial coefficients C[n][k] for n <= 12.
const C = Array.from({ length: 13 }, (_, n) =>
  Array.from({ length: 13 }, (_, k) => {
    if (k < 0 || k > n) return 0;
    let r = 1;
    for (let i = 1; i <= k; i++) r = (r * (n - i + 1)) / i;
    return r;
  }),
);
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040];

// Rank of k ascending positions among n slots: sum of C[pos[i]][i+1].
function combRank(pos, k) {
  let r = 0;
  for (let i = 0; i < k; i++) r += C[pos[i]][i + 1];
  return r;
}

// Inverse of combRank: the k ascending positions of a rank among n slots.
function combUnrank(rank, k, n) {
  const pos = [];
  let x = k;
  for (let s = n - 1; s >= 0 && x > 0; s--) {
    const c = C[s][x];
    if (rank >= c) {
      pos.push(s);
      rank -= c;
      x--;
    }
  }
  return pos.reverse();
}

// Lehmer rank of an ordering: values listed in slot order, ranked against the
// sorted list of the same values.
function lehmerRank(order, values) {
  const rest = values.slice();
  let r = 0;
  const n = order.length;
  for (let i = 0; i < n; i++) {
    const idx = rest.indexOf(order[i]);
    r += idx * FACT[n - 1 - i];
    rest.splice(idx, 1);
  }
  return r;
}

// Inverse of lehmerRank.
function lehmerUnrank(rank, values) {
  const rest = values.slice();
  const out = [];
  const n = values.length;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (rank / f) | 0;
    rank %= f;
    out.push(rest[idx]);
    rest.splice(idx, 1);
  }
  return out;
}

// ------------------------------------------------------------- coordinates

// Corner orientation, base 3 of co[0..6] (co[7] is forced by the sum).
function twistOf(co) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + co[i];
  return v;
}
function setTwist(c, v) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = v % 3;
    sum += c.co[i];
    v = (v / 3) | 0;
  }
  c.co[7] = (3 - (sum % 3)) % 3;
}

// Edge orientation, base 2 of eo[0..10] (eo[11] is forced by the parity).
function flipOf(eo) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + eo[i];
  return v;
}
function setFlip(c, v) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = v % 2;
    sum += c.eo[i];
    v = (v / 2) | 0;
  }
  c.eo[11] = sum % 2;
}

// The slots holding the four slice edges (edge ids 8..11), ranked.
function slicePosOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return combRank(pos, 4);
}

// Slice positions (495) times the order of the slice edges in them (24).
function frtobrOf(ep) {
  const pos = [];
  const order = [];
  for (let i = 0; i < 12; i++) {
    if (ep[i] >= 8) {
      pos.push(i);
      order.push(ep[i]);
    }
  }
  return combRank(pos, 4) * 24 + lehmerRank(order, [8, 9, 10, 11]);
}
function setFrtobr(c, v) {
  const pos = combUnrank((v / 24) | 0, 4, 12);
  const order = lehmerUnrank(v % 24, [8, 9, 10, 11]);
  const inSlice = new Set(pos);
  c.ep = new Array(12).fill(-1);
  let other = 0;
  for (let i = 0; i < 12; i++) {
    if (inSlice.has(i)) c.ep[i] = order[pos.indexOf(i)];
    else c.ep[i] = other++;
  }
  c.eo.fill(0);
}

// The six corners URF..DLF: their slots among the eight (28) times their
// order in those slots (720).
function corner6Of(cp) {
  const pos = [];
  const order = [];
  for (let i = 0; i < 8; i++) {
    if (cp[i] <= 5) {
      pos.push(i);
      order.push(cp[i]);
    }
  }
  return combRank(pos, 6) * 720 + lehmerRank(order, [0, 1, 2, 3, 4, 5]);
}
function setCorner6(c, v) {
  const pos = combUnrank((v / 720) | 0, 6, 8);
  const order = lehmerUnrank(v % 720, [0, 1, 2, 3, 4, 5]);
  const inSet = new Set(pos);
  c.cp = new Array(8).fill(-1);
  let other = 6;
  for (let i = 0; i < 8; i++) {
    if (inSet.has(i)) c.cp[i] = order[pos.indexOf(i)];
    else c.cp[i] = other++;
  }
  c.co.fill(0);
}

// The six edges UR..DF among the eight non-slice slots (28) times their order
// (720). Only meaningful inside the phase-2 subgroup, where those edges never
// sit in a slice slot.
function edge6Of(ep) {
  const pos = [];
  const order = [];
  for (let i = 0; i < 8; i++) {
    if (ep[i] <= 5) {
      pos.push(i);
      order.push(ep[i]);
    }
  }
  if (pos.length !== 6) return 0; // outside the subgroup: never queried
  return combRank(pos, 6) * 720 + lehmerRank(order, [0, 1, 2, 3, 4, 5]);
}
function setEdge6(c, v) {
  const pos = combUnrank((v / 720) | 0, 6, 8);
  const order = lehmerUnrank(v % 720, [0, 1, 2, 3, 4, 5]);
  const inSet = new Set(pos);
  c.ep = new Array(12).fill(-1);
  let other = 6;
  for (let i = 0; i < 8; i++) {
    if (inSet.has(i)) c.ep[i] = order[pos.indexOf(i)];
    else c.ep[i] = other++;
  }
  for (let i = 8; i < 12; i++) c.ep[i] = i;
  c.eo.fill(0);
}

// Order of the slice edges inside the four slice slots (FR FL BL BR).
function slicePermOf(ep) {
  const order = [];
  for (let i = 8; i < 12; i++) order.push(ep[i]);
  return lehmerRank(order, [8, 9, 10, 11]);
}

// Corner permutation parity: inversions of cp, mod 2.
function parityOf(cp) {
  let s = 0;
  for (let i = 7; i >= 1; i--) {
    for (let j = i - 1; j >= 0; j--) if (cp[j] > cp[i]) s++;
  }
  return s % 2;
}

// ------------------------------------------------------------------- tables

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_FRTOBR = 11880;
const N_CORNER6 = 20160;
const N_EDGE6 = 20160;
const SLICE_HOME = 494; // slice positions {FR,FL,BL,BR}: the phase-2 value

// Phase 2 moves: U U2 U' R2 F2 D D2 D' L2 B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IS_P2 = new Uint8Array(18);
for (const m of MOVES2) IS_P2[m] = 1;

// Moves allowed after a move of face `last` (6 = no previous move): never the
// same face twice running, and an opposite pair only in the order U D, R L,
// F B — so U may follow D, but D never follows U, and the same for the rest.
function allowedMoves(moves) {
  const out = [];
  for (let last = 0; last < 7; last++) {
    const list = [];
    for (const m of moves) {
      const f = (m / 3) | 0;
      if (last === 6 || (f !== last && f !== last - 3)) list.push(m);
    }
    out.push(Int8Array.from(list));
  }
  return out;
}
const NEXT1 = allowedMoves(Array.from({ length: 18 }, (_, m) => m));
const NEXT2 = allowedMoves(MOVES2);

let TWIST_M; // [2187 * 18] twist after each move
let FLIP_M; // [2048 * 18]
let SLICE_M; // [495 * 18] slice positions after each move
let FRTOBR_M; // [11880 * 18]
let CORNER6_M; // [20160 * 18]
let EDGE6_M; // [20160 * 18], only phase-2 moves filled (the rest never read)
let PRUNE_FLIP; // [2048 * 495] phase-1 lower bounds
let PRUNE_TWIST; // [2187 * 495]
let PRUNE_EDGE; // [20160 * 24 * 2] phase-2 lower bounds
let PRUNE_CORNER; // [20160 * 24 * 2]

// Builds one move table: for every coordinate value, set a cube to it, turn
// each face three times, and read the coordinate back after each turn.
function buildMoveTable(size, setter, getter) {
  const table = new Int32Array(size * 18);
  const c = freshCube();
  for (let i = 0; i < size; i++) {
    setter(c, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        quarterTurn(c, f);
        table[i * 18 + f * 3 + p] = getter(c);
      }
      quarterTurn(c, f); // back to where this face started
    }
  }
  return table;
}

// Breadth-first lower-bound table over (coord, slice): from the solved state,
// every move costs one, so the first depth a state is reached is a lower
// bound on its true distance.
function buildPhase1Prune(isTwist) {
  const nCoord = isTwist ? N_TWIST : N_FLIP;
  const coordM = isTwist ? TWIST_M : FLIP_M;
  const size = nCoord * N_SLICE;
  const table = new Uint8Array(size).fill(255);
  // The solved cube sits at slice 494 (positions {FR,FL,BL,BR} rank last in
  // this ordering), not at index 0: the BFS must start from the solved state.
  table[SLICE_HOME] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = SLICE_HOME;
  let depth = 0;
  while (head < tail) {
    const levelEnd = tail;
    depth++;
    while (head < levelEnd) {
      const s = queue[head++];
      const coord = (s / N_SLICE) | 0;
      const slice = s % N_SLICE;
      const cb = coord * 18;
      const sb = slice * 18;
      for (let m = 0; m < 18; m++) {
        const ns = coordM[cb + m] * N_SLICE + SLICE_M[sb + m];
        if (table[ns] === 255) {
          table[ns] = depth;
          queue[tail++] = ns;
        }
      }
    }
  }
  return table;
}

// Breadth-first lower-bound table over (coord6, slice order, parity) inside
// the phase-2 subgroup, over the ten phase-2 moves only.
function buildPhase2Prune(isCorner) {
  const coordM = isCorner ? CORNER6_M : EDGE6_M;
  const size = N_EDGE6 * 24 * 2;
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;
  let depth = 0;
  while (head < tail) {
    const levelEnd = tail;
    depth++;
    while (head < levelEnd) {
      const s = queue[head++];
      const parity = s % 2;
      const perm = ((s / 2) | 0) % 24;
      const coord = (s / 48) | 0;
      const cb = coord * 18;
      const fb = (SLICE_HOME * 24 + perm) * 18;
      for (let k = 0; k < MOVES2.length; k++) {
        const m = MOVES2[k];
        const np = FRTOBR_M[fb + m] % 24;
        const npar = parity ^ (m % 3 === 1 ? 0 : 1);
        const ns = (coordM[cb + m] * 24 + np) * 2 + npar;
        if (table[ns] === 255) {
          table[ns] = depth;
          queue[tail++] = ns;
        }
      }
    }
  }
  return table;
}

function buildTables() {
  TWIST_M = buildMoveTable(N_TWIST, setTwist, (c) => twistOf(c.co));
  FLIP_M = buildMoveTable(N_FLIP, setFlip, (c) => flipOf(c.eo));
  FRTOBR_M = buildMoveTable(N_FRTOBR, setFrtobr, (c) => frtobrOf(c.ep));
  CORNER6_M = buildMoveTable(N_CORNER6, setCorner6, (c) => corner6Of(c.cp));
  // Edge-6 table: only phase-2 moves are ever read (the search never leaves
  // the subgroup in phase 2), so fill just those ten columns.
  EDGE6_M = new Int32Array(N_EDGE6 * 18);
  {
    const c = freshCube();
    for (let i = 0; i < N_EDGE6; i++) {
      setEdge6(c, i);
      for (let f = 0; f < 6; f++) {
        for (let p = 0; p < 3; p++) {
          quarterTurn(c, f);
          const m = f * 3 + p;
          if (IS_P2[m]) EDGE6_M[i * 18 + m] = edge6Of(c.ep);
        }
        quarterTurn(c, f);
      }
    }
  }
  // Slice positions alone: the position set after a move depends only on the
  // position set before it, so read it off the frtobr table at order 0.
  SLICE_M = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++) {
    for (let m = 0; m < 18; m++) {
      SLICE_M[s * 18 + m] = (FRTOBR_M[s * 24 * 18 + m] / 24) | 0;
    }
  }
  PRUNE_FLIP = buildPhase1Prune(false);
  PRUNE_TWIST = buildPhase1Prune(true);
  PRUNE_EDGE = buildPhase2Prune(false);
  PRUNE_CORNER = buildPhase2Prune(true);
}

// ------------------------------------------------------------------- search

const MAX_LEN = 22; // never answer longer than this
const NODE_BUDGET = 20000000; // fixed search nodes per cube: deterministic

let used = 0;
let stopped = false;
let best = null;
let bestLen = MAX_LEN + 1;
let path = new Int8Array(64);
let startCube = null;

const dist1 = (flip, twist, slice) => {
  const a = PRUNE_FLIP[flip * N_SLICE + slice];
  const b = PRUNE_TWIST[twist * N_SLICE + slice];
  return a > b ? a : b;
};
const dist2 = (edge6, corner6, perm, parity) => {
  const a = PRUNE_EDGE[(edge6 * 24 + perm) * 2 + parity];
  const b = PRUNE_CORNER[(corner6 * 24 + perm) * 2 + parity];
  return a > b ? a : b;
};

// Phase 2: iterative-deepening search inside the subgroup, from `depth` with
// `togo` moves left. Returns true on finding a finish of exactly this length.
function searchPhase2(depth, togo, edge6, corner6, perm, parity, lastFace) {
  if (++used > NODE_BUDGET) {
    stopped = true;
    return false;
  }
  if (togo === 0) return dist2(edge6, corner6, perm, parity) === 0;
  if (dist2(edge6, corner6, perm, parity) > togo) return false;
  const moves = NEXT2[lastFace];
  const fb = (SLICE_HOME * 24 + perm) * 18;
  for (let k = 0; k < moves.length; k++) {
    const m = moves[k];
    path[depth] = m;
    const np = FRTOBR_M[fb + m] % 24;
    if (
      searchPhase2(
        depth + 1,
        togo - 1,
        EDGE6_M[edge6 * 18 + m],
        CORNER6_M[corner6 * 18 + m],
        np,
        parity ^ (m % 3 === 1 ? 0 : 1),
        (m / 3) | 0,
      )
    ) {
      return true;
    }
    if (stopped) return false;
  }
  return false;
}

// Runs phase 2 after a phase-1 path of length d1, trying the shortest
// completions first; keeps the best total found so far.
function tryPhase2(d1) {
  const c = {
    cp: startCube.cp.slice(),
    co: startCube.co.slice(),
    ep: startCube.ep.slice(),
    eo: startCube.eo.slice(),
  };
  for (let i = 0; i < d1; i++) applyMove(c, path[i]);
  const edge6 = edge6Of(c.ep);
  const corner6 = corner6Of(c.cp);
  const perm = slicePermOf(c.ep);
  const parity = parityOf(c.cp);
  const lastFace = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
  const d2min = dist2(edge6, corner6, perm, parity);
  for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
    if (searchPhase2(d1, d2, edge6, corner6, perm, parity, lastFace)) {
      best = Array.from(path.subarray(0, d1 + d2));
      bestLen = d1 + d2;
      return;
    }
    if (stopped) return;
  }
}

// Phase 1: iterative-deepening search for the subgroup, from `depth` with
// `togo` moves left. Every subgroup state reached starts a phase-2 attempt.
function searchPhase1(depth, togo, flip, twist, slice, lastFace) {
  if (++used > NODE_BUDGET) {
    stopped = true;
    return;
  }
  if (togo === 0) {
    if (
      dist1(flip, twist, slice) === 0 &&
      (depth === 0 || !IS_P2[path[depth - 1]])
    ) {
      tryPhase2(depth);
    }
    return;
  }
  if (dist1(flip, twist, slice) > togo) return;
  const moves = NEXT1[lastFace];
  for (let k = 0; k < moves.length; k++) {
    const m = moves[k];
    path[depth] = m;
    searchPhase1(
      depth + 1,
      togo - 1,
      FLIP_M[flip * 18 + m],
      TWIST_M[twist * 18 + m],
      SLICE_M[slice * 18 + m],
      (m / 3) | 0,
    );
    if (stopped) return;
  }
}

// Solves one cube; returns the move string, or '' when nothing was found
// inside the budget (still a valid, if pointless, answer).
function solveCube(cube) {
  startCube = cube;
  used = 0;
  stopped = false;
  best = null;
  bestLen = MAX_LEN + 1;
  path = new Int8Array(64);
  const flip0 = flipOf(cube.eo);
  const twist0 = twistOf(cube.co);
  const slice0 = slicePosOf(cube.ep);
  for (let d1 = 0; d1 < bestLen && !stopped; d1++) {
    searchPhase1(0, d1, flip0, twist0, slice0, 6);
  }
  if (best === null) return '';
  return simplify(best).map(moveName).join(' ');
}

// Merges consecutive turns of one face (U U -> U2, U U' -> nothing). The
// search never generates those, but the merge keeps the answer short if the
// phase boundary ever lines two up.
function simplify(moves) {
  const out = [];
  for (const m of moves) {
    const f = (m / 3) | 0;
    const q = (m % 3) + 1;
    const top = out.length - 1;
    if (top >= 0 && ((out[top] / 3) | 0) === f) {
      const tq = ((out[top] % 3) + 1 + q) % 4;
      if (tq === 0) out.pop();
      else out[top] = f * 3 + (tq - 1);
    } else {
      out.push(m);
    }
  }
  return out;
}

// --------------------------------------------------------------------- main

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

function main() {
  buildTables();
  for (const id of readdirSync(INPUT_DIR).sort()) {
    let text = '';
    try {
      const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
      const cube = parseFacelets(facelets);
      if (cube !== null) text = solveCube(cube);
    } catch {
      text = '';
    }
    mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
    const outPath = join(OUTPUT_DIR, id, 'solution.txt');
    writeFileSync(outPath, text + '\n', { mode: 0o644 });
    chmodSync(outPath, 0o644); // the mode above is masked by umask; set it exactly
  }
}

// Run as a program only when executed directly (importing this file for
// tests must not solve anything).
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}

export {
  buildTables, solveCube, parseFacelets, freshCube, applyMove, quarterTurn,
  moveName, twistOf, flipOf, slicePosOf, frtobrOf, corner6Of, edge6Of,
  slicePermOf, parityOf, TURNS,
};

export function searchStats() {
  return { used, stopped, bestLen };
}
