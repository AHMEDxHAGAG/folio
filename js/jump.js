// A jump: the leaves between here and there turn as one block.
//
// The block is cut out of the book's own shape (block.js): lying on the stack it leaves, its leaves are that stack's
// top layers; when it's down, they are the other stack's. In between, every leaf's bend goes over from the one to the
// other, station by station, the free edge ahead of the spine while a hand lifts it and behind once it falls. So its
// thickness is always exactly the leaves it holds, it opens at the spine as a real one does, and nothing jumps as it
// leaves or lands. A thick block bends less than a thin one.

import { NARC, STATIONS, layer, layerOf } from './block.js';
import { NU, NV, UCOL } from './sheet.js';
import { LV, NR } from './airleaf.js';
import { clearLight } from './lightfield.js';
import { Piece } from './openbook.js';
import { clamp, lerp, smoothstep } from './anim.js';

const NC = NARC + 1;
const Q = 6; // layers drawn through its thickness
const FORE = 12;

/** How long a jump over n leaves takes (s). */
export const jumpTime = (n) => Math.min(1.15, 0.78 + 0.05 * Math.log2(Math.max(1, n)));

export class Jump {
  /** `edge`: the page edges' material. */
  constructor(edge) {
    const all = (n) => Array.from({ length: n + 1 }, (_, i) => i);
    const face = { a: Q, b: NARC, ra: all(Q), rb: all(NARC) };
    this.edges = new Piece([face, face, { a: Q, b: FORE, ra: all(Q), rb: all(FORE) }].map((g) => ({ ...g })), edge, { extra: { aEdge: 4 } });
    this.edges.mesh.visible = false;
    this.src = Array.from({ length: Q + 1 }, layer);
    this.dst = Array.from({ length: Q + 1 }, layer);
    this.rs = Array.from({ length: Q + 1 }, layer); // what the coarse sums miss of either curve
    this.rd = Array.from({ length: Q + 1 }, layer);
    this.X = new Float32Array((Q + 1) * NC * 3); // the curves at the tail, the middle and the head
    this.Z = new Float32Array((Q + 1) * NC * 3);
    this.O = new Float32Array(NC * 3); // how far over each station is
    // its two faces as sheets, for the light and the shadow
    const NN = (NU + 1) * (NV + 1);
    this.faces = [0, 1].map(() => ({ p: new Float64Array(NN * 3), n: new Float64Array(NN * 3), H: 0, W: 0, shade: 1 }));
  }

  /** From shape a to shape b (the leaves between them, T thick, n of them, crossing in direction dir). */
  start(a, b, dir, T, n) {
    this.a = a;
    this.b = b;
    this.dir = dir;
    this.T = T;
    this.n = n;
    const from = dir > 0 ? 0 : 1;
    const to = 1 - from;
    const ha = from ? a.hL : a.hR;
    const hb = to ? b.hL : b.hR;
    for (let q = 0; q <= Q; q++) {
      // q 0: the leaf on top as it leaves, which comes to lie lowest
      layerOf(a.side[from], lerp(1, (ha - T) / ha, q / Q), this.src[q]);
      layerOf(b.side[to], lerp((hb - T) / hb, 1, q / Q), this.dst[q]);
      for (const [C, R] of [[this.src[q], this.rs[q]], [this.dst[q], this.rd[q]]]) {
        let x = C.X[0];
        let z = C.Z[0];
        for (let i = 1; i < NC; i++) {
          const ds = (STATIONS[i] - STATIONS[i - 1]) * a.d.Wp;
          const m = (C.A[i - 1] + C.A[i]) / 2;
          x += Math.cos(m) * ds;
          z += Math.sin(m) * ds;
          R.X[i] = C.X[i] - x;
          R.Z[i] = C.Z[i] - z;
        }
      }
    }
    this.edges.mesh.visible = n > 1;
    this.pose(0);
  }

  stop() {
    this.edges.mesh.visible = false;
  }

  /** How far over it is at time t (0…1 of the whole). */
  pose(t) {
    const { src, dst, rs, rd, X, Z } = this;
    const Wp = this.a.d.Wp;
    this.t = t;
    // lifted by a hand, then let fall: slow off the stack, quickest past upright, and down with a little speed left
    const over = (v) => {
      const u = clamp(v, 0, 1);
      return Math.pow(u, 2.2) * (2.7 - 1.7 * u);
    };
    const stiff = 1 / (1 + this.n / 30);
    const lead = 0.13 * stiff * Math.sin(2 * Math.PI * Math.min(1, t * 1.04)); // the free edge: ahead, then behind
    this.e = over(t);
    for (let row = 0; row < 3; row++) {
      // the hand lifts it by its lower corner: the tail a moment ahead of the head
      const e = clamp(over(t + (1 - row) * 0.03 * stiff * Math.sin(Math.PI * t)), 0, 1);
      const th = (i) => clamp(e + lead * (Math.pow(STATIONS[i], 1.3) - 0.35), 0, 1);
      for (let i = 0; i < NC; i++) this.O[row * NC + i] = th(i);
      for (let q = 0; q <= Q; q++) {
        const S = src[q];
        const D = dst[q];
        const o = (row * (Q + 1) + q) * NC;
        const t0 = th(0);
        let x = lerp(S.X[0], D.X[0], t0);
        let z = lerp(S.Z[0], D.Z[0], t0);
        X[o] = x;
        Z[o] = z;
        let a0 = lerp(S.A[0], D.A[0], t0);
        let f = t0;
        let cx = 0;
        let cz = 0;
        for (let i = 1; i < NC; i++) {
          f = th(i);
          const a1 = lerp(S.A[i], D.A[i], f);
          const ds = (STATIONS[i] - STATIONS[i - 1]) * Wp;
          const m = (a0 + a1) / 2;
          x += Math.cos(m) * ds;
          z += Math.sin(m) * ds;
          a0 = a1;
          cx = lerp(rs[q].X[i], rd[q].X[i], f);
          cz = lerp(rs[q].Z[i], rd[q].Z[i], f);
          X[o + i] = x + cx;
          Z[o + i] = z + cz;
        }
      }
    }
  }

  /** A point of layer q at station i, v up the page (0…1), into out (x, z). */
  at(q, i, v, out) {
    const { X, Z } = this;
    const n = (Q + 1) * NC;
    const o = q * NC + i;
    // (through the three rows, as a parabola)
    const a = (2 * v - 1) * (v - 1);
    const b = 4 * v * (1 - v);
    const c = v * (2 * v - 1);
    out[0] = a * X[o] + b * X[n + o] + c * X[2 * n + o];
    out[1] = a * Z[o] + b * Z[n + o] + c * Z[2 * n + o];
    return out;
  }

  /** Lay a leaf (airleaf.LeafMesh) on its first face (0: on top as it leaves) or its last (1). */
  face(which, leaf, H) {
    const q = which ? Q : 0;
    const out = [0, 0];
    const { P, R } = leaf;
    // (its first face lies as the page being read does until it lifts, its last as the page it becomes once it's down)
    const sd = (this.dir > 0) === !which ? 1 : -1;
    for (let j = 0; j < NR; j++)
      for (let i = 0; i < NC; i++) {
        this.at(q, i, LV[j], out);
        const o = j * NC + i;
        P[o * 3] = out[0];
        P[o * 3 + 1] = (LV[j] - 0.5) * H;
        P[o * 3 + 2] = out[1] + 0.006;
        const v = LV[j];
        const e = this.O[i] * (2 * v - 1) * (v - 1) + this.O[NC + i] * 4 * v * (1 - v) + this.O[2 * NC + i] * v * (2 * v - 1);
        R[o] = sd * (which ? smoothstep(0.9, 0.985, e) : 1 - smoothstep(0.015, 0.1, e));
      }
    leaf.shaped();
    const f = this.faces[which];
    leaf.sample(f);
    f.H = H;
    f.W = this.a.d.Wp;
    f.shade = smoothstep(0.02, 0.2, this.e) * (1 - smoothstep(0.86, 0.99, this.e));
    return f;
  }

  /** Its head, tail and fore-edge. */
  sides(rig, glow, leaves) {
    const { P, N, aEdge, E, F } = this.edges;
    const { Hp, Wp } = this.a.d;
    const out = [0, 0];
    const s = this.dir > 0 ? 1 : -1;
    let k = 0;
    const put = (x, y, z, nx, ny, nz, a, l, face) => {
      const o = k * 3;
      P[o] = x;
      P[o + 1] = y;
      P[o + 2] = z;
      N[o] = nx;
      N[o + 1] = ny;
      N[o + 2] = nz;
      aEdge[k * 4] = a;
      aEdge[k * 4 + 1] = l;
      aEdge[k * 4 + 2] = face + 4; // (4: in the air)
      aEdge[k * 4 + 3] = 1;
      clearLight(rig, glow, P, N, k, E, F);
      k++;
    };
    for (const e of [1, -1])
      for (let q = 0; q <= Q; q++)
        for (let i = 0; i < NC; i++) {
          this.at(q, i, e > 0 ? 1 : 0, out);
          put(out[0], (e * Hp) / 2, out[1], 0, e, 0, STATIONS[i] * Wp, (q / Q) * leaves + 400, e > 0 ? 0 : 1);
        }
    const a = [0, 0];
    const b = [0, 0];
    for (let q = 0; q <= Q; q++)
      for (let j = 0; j <= FORE; j++) {
        const v = j / FORE;
        this.at(Math.min(Q, q + 1), NARC, v, a);
        this.at(Math.max(0, q - 1), NARC, v, b);
        // out of the block: square to the pile, away from the spine
        let nx = (a[1] - b[1]) * s;
        let nz = -(a[0] - b[0]) * s;
        const l = Math.hypot(nx, nz) || 1;
        nx /= l;
        nz /= l;
        this.at(q, NARC, v, out);
        this.at(q, NARC - 3, v, a);
        if (nx * (out[0] - a[0]) + nz * (out[1] - a[1]) < 0) {
          nx = -nx;
          nz = -nz;
        }
        put(out[0], (v - 0.5) * Hp, out[1], nx, 0, nz, v * Hp, (q / Q) * leaves + 900, 2);
      }
    this.edges.moved();
    this.edges.geometry.attributes.aE.needsUpdate = true;
    this.edges.geometry.attributes.aF.needsUpdate = true;
  }
}

