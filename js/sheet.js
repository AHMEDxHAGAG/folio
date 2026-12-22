// One leaf of paper as a simulated sheet.
//
// A grid of points that can bend but hardly stretch (extended position-based dynamics, small steps): real paper's
// stiffness and weight, bound at the gutter by a soft fold, with the air around it. What a turning page does (a
// corner peeling into a cone, the leaf bowing as it's carried over, its free edge trailing and flopping, floating
// down on the air trapped under it, settling edge first) all comes from this one model.
//
// Units: cm, g, s. Section frame as in block.js: x across, y up the page, z up off the table; the gutter at x = 0.
//
// The air matters more than it seems. A page weighs 0.08 kg/m² and has to push about as much air along with it
// (added mass), so it falls at less than half of g; it brakes on the air it moves through; and close over another
// page the air between them has to get out through the edges, which holds a falling leaf up and a lifted one down.

import { clamp, smoothstep } from './anim.js';

export const NU = 19; // cells across the leaf, small near the gutter
export const NV = 14; // cells up the page
export const HZ = 960; // steps a second
const DT = 1 / HZ;
const SET = Math.exp(-DT / 0.15); // how fast a leaf forgets the bend it lay in, per step
const G = 981;
// Two things keep the sheet from tearing itself apart. The narrow strips by the gutter would be so light that the rest
// of the leaf squashes them: for the forces inside the sheet they count this much heavier (weight and air don't notice).
const HEAVY = 10;
const HEAVY_TO = 5; // cm from the gutter: from there on, every point has its own mass
// And a little squeeze running through the sheet would grow from step to step, the more the smaller its cells: whatever
// a length has changed by within a step, this share of it is taken back.
const DAMP = 0.4;
const RHO_AIR = 0.0012; // g/cm³

/** Paper: areal weight (g/cm²) and bending stiffness (g·cm²/s²; 1 N·m = 10⁷). Book wove, 80 g/m², ≈ 0.25 mN·m. */
export const PAPER = { rho: 0.008, D: 2500 };

const N1 = NU + 1;
const NN = N1 * (NV + 1);

/** Where the columns lie across the leaf (fraction of its width). */
export const UCOL = (() => {
  const h = [];
  for (let i = 0; i < NU; i++) h.push(0.5 + 0.5 * smoothstep(0, 7, i));
  const sum = h.reduce((a, b) => a + b, 0);
  const u = new Float64Array(N1);
  for (let i = 0; i < NU; i++) u[i + 1] = u[i] + h[i] / sum;
  u[NU] = 1;
  return u;
})();

export class Sheet {
  /** W, H: the leaf's width and height (cm). */
  constructor(W, H) {
    this.W = W;
    this.H = H;
    this.p = new Float64Array(NN * 3);
    this.q = new Float64Array(NN * 3); // last step's
    this.v = new Float64Array(NN * 3);
    this.was = new Float64Array(NN * 3); // last frame's
    this.n = new Float64Array(NN * 3); // unit normals (the face toward you while it lies on the right)
    this.w = new Float64Array(NN); // inverse masses (0: bound)
    this.own = new Float64Array(NN); // a point's true mass over the one it counts for (HEAVY)
    this.edge = new Float64Array(NN); // distance to the nearest free edge: how far trapped air has to go
    this.gap = new Float64Array(NN).fill(1e3); // height over what lies under it (last step)
    this.lift = 0.02; // it lies this far over the stack's own surface (leaves on top of leaves)
    this.thick = 0; // a block of leaves turned as one: half its thickness on either side
    this.hand = null;
    this.drive = 0; // a hand's push on the whole leaf, round the spine (rad/s², + toward the left)
    this.curl = 0;
    this.hinge = { x: 0, z: 0 };
    this.build();
    this.setPaper(PAPER);
  }

  build() {
    const { W, H } = this;
    const u = UCOL;
    const id = (i, j) => j * N1 + i;
    const E = []; // [a, b, length, stiffness weight]
    const B = []; // [a, b, c, ca, cb, cc, area, column]
    this.area = new Float64Array(NN);
    const dv = H / NV;
    for (let j = 0; j <= NV; j++)
      for (let i = 0; i <= NU; i++) {
        const a = id(i, j);
        const du = (((i ? u[i] - u[i - 1] : 0) + (i < NU ? u[i + 1] - u[i] : 0)) / 2) * W;
        this.area[a] = du * dv * (j === 0 || j === NV ? 0.5 : 1);
        const x = u[i] * W;
        const y = j * dv;
        this.edge[a] = Math.min(W - x, y, H - y);
        if (i < NU) E.push([a, id(i + 1, j), (u[i + 1] - u[i]) * W, 1]);
        if (j < NV) E.push([a, id(i, j + 1), dv, 1]);
        if (i < NU && j < NV) {
          const l = Math.hypot((u[i + 1] - u[i]) * W, dv);
          E.push([a, id(i + 1, j + 1), l, 0.35]);
          E.push([id(i + 1, j), id(i, j + 1), l, 0.35]);
        }
      }
    const bend = (a, b, c, l1, l2, area, i) => {
      const ca = 2 / (l1 * (l1 + l2));
      const cc = 2 / (l2 * (l1 + l2));
      B.push([a, b, c, ca, -(ca + cc), cc, area, i]);
    };
    for (let j = 0; j <= NV; j++)
      for (let i = 0; i <= NU; i++) {
        const b = id(i, j);
        const A = this.area[b];
        const l1 = i ? (u[i] - u[i - 1]) * W : 0;
        const l2 = i < NU ? (u[i + 1] - u[i]) * W : 0;
        if (i && i < NU) bend(id(i - 1, j), b, id(i + 1, j), l1, l2, A, i);
        if (i && j && j < NV) bend(id(i, j - 1), b, id(i, j + 1), dv, dv, A, i);
        if (i && i < NU && j && j < NV) {
          bend(id(i - 1, j - 1), b, id(i + 1, j + 1), Math.hypot(l1, dv), Math.hypot(l2, dv), A, i);
          bend(id(i - 1, j + 1), b, id(i + 1, j - 1), Math.hypot(l1, dv), Math.hypot(l2, dv), A, i);
        }
      }
    // stretch: worked from the gutter outward, so a pull reaches the free edge within a step
    E.sort((a, b) => Math.max(a[0] % N1, a[1] % N1) - Math.max(b[0] % N1, b[1] % N1));
    const nE = (this.nE = E.length);
    this.ea = new Int32Array(nE);
    this.eb = new Int32Array(nE);
    this.el = new Float64Array(nE);
    this.ek = new Float64Array(nE);
    this.ec = new Float64Array(nE);
    E.forEach((e, i) => {
      this.ea[i] = e[0];
      this.eb[i] = e[1];
      this.el[i] = e[2];
      this.ek[i] = e[3];
    });
    const nB = (this.nB = B.length);
    this.b0 = new Int32Array(nB);
    this.b1 = new Int32Array(nB);
    this.b2 = new Int32Array(nB);
    this.c0 = new Float64Array(nB);
    this.c1 = new Float64Array(nB);
    this.c2 = new Float64Array(nB);
    this.bA = new Float64Array(nB);
    this.bi = new Int32Array(nB);
    this.bd = new Float64Array(nB);
    this.bk = new Float64Array(nB);
    this.bq = new Float64Array(nB);
    this.br = new Float64Array(nB);
    B.forEach((b, i) => {
      this.b0[i] = b[0];
      this.b1[i] = b[1];
      this.b2[i] = b[2];
      this.c0[i] = b[3];
      this.c1[i] = b[4];
      this.c2[i] = b[5];
      this.bA[i] = b[6];
      this.bi[i] = b[7];
    });
    // tethers: no point can be further from the binding than the paper between them is long, straight across or on
    // a slant either way. A pull reaches the whole leaf at once, and it can't end up skewed.
    const T = [];
    for (let j = 0; j <= NV; j++)
      for (let i = 1; i <= NU; i++)
        for (const dj of [0, -4, 4]) {
          if (j + dj < 0 || j + dj > NV) continue;
          T.push([id(i, j), id(0, j + dj), Math.hypot(u[i] * W, dj * dv) * 1.0015]);
        }
    const nT = (this.nT = T.length);
    this.ta = new Int32Array(nT);
    this.tb = new Int32Array(nT);
    this.tl = new Float64Array(nT);
    T.forEach((t, i) => {
      this.ta[i] = t[0] * 3;
      this.tb[i] = t[1] * 3;
      this.tl[i] = t[2] * t[2];
    });
    // which bends run across the leaf (they carry its own curl)
    this.bu = new Uint8Array(nB);
    this.bs = new Float32Array(nB); // … and how much more it was bent lying down
    this.set = 0;
    B.forEach((b, i) => {
      this.bu[i] = b[1] - b[0] === 1 && b[2] - b[1] === 1 ? 1 : 0;
    });
  }

  /** rho: g/cm², D: g·cm²/s². `block`: how many leaves are turned as one (heavier, and stiffer by their friction). */
  setPaper({ rho, D }, block = 1) {
    this.rho = rho * block;
    this.D = D * block * (1 + 0.05 * (block - 1));
    // the air a leaf this wide has to take along
    this.rhoAir = RHO_AIR * 0.62 * this.W;
    this.fall = this.rho / (this.rho + this.rhoAir);
    const m = this.rho + this.rhoAir;
    for (let a = 0; a < NN; a++) {
      const i = a % N1;
      this.own[a] = 1 / (1 + HEAVY * (1 - smoothstep(0, HEAVY_TO, UCOL[i] * this.W)));
      this.w[a] = i ? this.own[a] / (m * this.area[a]) : 0;
    }
    const { w } = this;
    const h2 = DT * DT;
    for (let i = 0; i < this.nE; i++) this.ec[i] = 1 / (2.4e7 * this.ek[i] * h2);
    for (let i = 0; i < this.nB; i++) {
      // bound and handled, a page is soft along the fold: it bends there, not stiffly over its whole width
      const soft = 0.05 + 0.95 * smoothstep(0.4, 4.2, UCOL[this.bi[i]] * this.W);
      this.bk[i] = 1 / ((this.D / 1.5) * this.bA[i] * soft * h2);
      this.bq[i] = w[this.b0[i]] * this.c0[i] ** 2 + w[this.b1[i]] * this.c1[i] ** 2 + w[this.b2[i]] * this.c2[i] ** 2;
    }
    this.limp = -1;
    this.relax(0);
  }

  /** 0 as stiff as its paper is … 1 limp: a stiff leaf that has come down gives way to the curve of its stack. */
  relax(k) {
    if (k === this.limp) return;
    this.limp = k;
    const f = 1 / (1 - 0.97 * k);
    for (let i = 0; i < this.nB; i++) this.bd[i] = 1 / (this.bq[i] + this.bk[i] * f);
  }

  /** The leaf's own faint curl (1/cm, + lifts its edge while it lies on the right). */
  setCurl(c) {
    this.curl = c;
    for (let i = 0; i < this.nB; i++) this.br[i] = this.bu[i] ? c * smoothstep(0.25, 0.9, UCOL[this.bi[i]]) : 0;
  }

  /**
   * Lie down on a stack: side 0 the right one, 1 the left. `curve(s, out)`: the stack's top at arc length s from the
   * gutter, in the section frame.
   */
  layOn(side, curve) {
    const { p, v, W, H } = this;
    const o = {};
    for (let i = 0; i <= NU; i++) {
      curve(UCOL[i] * W, o);
      const nx = -Math.sin(o.a);
      const nz = Math.cos(o.a);
      const s = side ? -1 : 1; // (left-hand angles run past 90°: the way up is the other way round)
      for (let j = 0; j <= NV; j++) {
        const a = (j * N1 + i) * 3;
        const k = i ? this.lift : 0;
        p[a] = o.x + nx * s * k;
        p[a + 1] = (j / NV - 0.5) * H;
        p[a + 2] = o.z + nz * s * k;
      }
    }
    v.fill(0);
    this.q.set(p);
    this.was.set(p);
    this.speed = 0;
    this.hinge.x = p[0];
    this.hinge.z = p[2];
    this.normals();
    // it has long lain bent over the stack's shoulder: it keeps that bend a moment, or it would hop up as it's freed
    for (let i = 0; i < this.nB; i++) this.bs[i] = this.bent(i) - this.br[i];
    this.set = 1;
    this.version = (this.version || 0) + 1;
  }

  /** How bent the sheet is at bend i. */
  bent(i) {
    const { p, n } = this;
    const a = this.b0[i] * 3;
    const b = this.b1[i] * 3;
    const c = this.b2[i] * 3;
    const nx = n[b];
    const ny = n[b + 1];
    const nz = n[b + 2];
    return this.c0[i] * (p[a] * nx + p[a + 1] * ny + p[a + 2] * nz) + this.c1[i] * (p[b] * nx + p[b + 1] * ny + p[b + 2] * nz) + this.c2[i] * (p[c] * nx + p[c + 1] * ny + p[c + 2] * nz);
  }

  /** Unit normals at the grid's points, from its neighbours. */
  normals() {
    const { p, n } = this;
    for (let j = 0; j <= NV; j++)
      for (let i = 0; i <= NU; i++) {
        const a = (j * N1 + i) * 3;
        const l = i ? a - 3 : a;
        const r = i < NU ? a + 3 : a;
        const d = j ? a - N1 * 3 : a;
        const t = j < NV ? a + N1 * 3 : a;
        const ux = p[r] - p[l];
        const uy = p[r + 1] - p[l + 1];
        const uz = p[r + 2] - p[l + 2];
        const vx = p[t] - p[d];
        const vy = p[t + 1] - p[d + 1];
        const vz = p[t + 2] - p[d + 2];
        let x = uy * vz - uz * vy;
        let y = uz * vx - ux * vz;
        let z = ux * vy - uy * vx;
        const m = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
        n[a] = x * m;
        n[a + 1] = y * m;
        n[a + 2] = z * m;
      }
  }

  /** Take hold of the leaf at (u, v) (0…1 across, 0…1 up). The hand is a fingertip's patch of the grid. */
  grab(u, v, grip = 1.1) {
    const w = [];
    let sum = 0;
    for (let j = 0; j <= NV; j++)
      for (let i = 1; i <= NU; i++) {
        const dx = (UCOL[i] - u) * this.W;
        const dy = (j / NV - v) * this.H;
        const k = Math.exp(-(dx * dx + dy * dy) / (2 * grip * grip));
        if (k > 0.05) {
          w.push([j * N1 + i, k]);
          sum += k;
        }
      }
    this.hand = { u, v, w: w.map(([a, k]) => [a * 3, k / sum]), x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, k: 1 };
    const c = this.held();
    Object.assign(this.hand, { x: c[0], y: c[1], z: c[2], tx: c[0], ty: c[1], tz: c[2] });
    return c;
  }

  /** Where the held patch is. */
  held() {
    const h = this.hand;
    let x = 0;
    let y = 0;
    let z = 0;
    for (const [a, k] of h.w) {
      x += this.p[a] * k;
      y += this.p[a + 1] * k;
      z += this.p[a + 2] * k;
    }
    return [x, y, z];
  }

  letGo() {
    this.hand = null;
  }

  /**
   * One step. env: { R, L } the stacks' tops (block.makeTop), `hinge` where the leaf is bound, `hdir` the angle its
   * fold rests at. `above` / `below`: the neighbouring leaves in the air (the one that turned before it, the one after).
   */
  step(env) {
    const { p, q, v, n, w, own, ea, eb, el, ec, b0, b1, b2, c0, c1, c2, bd, br, nE, nB } = this;
    const dt = DT;
    const g = G * this.fall * dt;
    // forces: weight, and the air's hold on it
    const m = this.rho + this.rhoAir;
    const kd = ((0.5 * RHO_AIR * 1.25) / m) * dt; // drag, per cm/s
    const kc = ((0.5 * RHO_AIR * 1.1) / m) * dt; // the air between it and what it lies over
    const dr = this.drive * dt;
    const ox = env.hinge.x;
    const oz = env.hinge.z;
    for (let a = 0, i = 0; a < NN; a++, i += 3) {
      q[i] = p[i];
      q[i + 1] = p[i + 1];
      q[i + 2] = p[i + 2];
      if (!w[a]) continue;
      const o = own[a];
      v[i + 2] -= g * o;
      if (dr) {
        v[i] -= (p[i + 2] - oz) * dr * o;
        v[i + 2] += (p[i] - ox) * dr * o;
      }
      const vn = v[i] * n[i] + v[i + 1] * n[i + 1] + v[i + 2] * n[i + 2];
      const av = vn < 0 ? -vn : vn;
      let c = kd * av;
      const h = this.gap[a];
      if (h < 5) {
        const e = this.edge[a] + 0.25;
        const r = e / (h + 0.06);
        c += kc * r * r * (av + 6); // (the last term: the air's own stickiness in a narrow gap)
      }
      c *= o;
      let f = -vn * (c / (1 + c));
      if (h < 1) {
        // (no faster toward what lies under it than the gap allows)
        const vz = v[i + 2] + n[i + 2] * f;
        if (vz * dt < -h) v[i + 2] -= vz + h / dt;
      }
      v[i] += n[i] * f;
      v[i + 1] += n[i + 1] * f;
      v[i + 2] += n[i + 2] * f;
      p[i] += v[i] * dt;
      p[i + 1] += v[i + 1] * dt;
      p[i + 2] += v[i + 2] * dt;
    }
    // bound at the gutter
    const hx = env.hinge.x;
    const hz = env.hinge.z;
    for (let j = 0; j <= NV; j++) {
      const i = j * N1 * 3;
      p[i] = hx;
      p[i + 1] = (j / NV - 0.5) * this.H;
      p[i + 2] = hz;
    }
    // held
    const hand = this.hand;
    if (hand) {
      // (the hand itself moves smoothly toward where the finger is)
      const e = 1 - Math.exp(-dt / 0.022);
      hand.x += (hand.tx - hand.x) * e;
      hand.y += (hand.ty - hand.y) * e;
      hand.z += (hand.tz - hand.z) * e;
      let x = 0;
      let y = 0;
      let z = 0;
      let s2 = 0;
      for (const [a, k] of hand.w) {
        x += p[a] * k;
        y += p[a + 1] * k;
        z += p[a + 2] * k;
        s2 += k * k;
      }
      const f = (0.3 * hand.k) / s2;
      x = (hand.x - x) * f;
      y = (hand.y - y) * f;
      z = (hand.z - z) * f;
      for (const [a, k] of hand.w) {
        p[a] += x * k;
        p[a + 1] += y * k;
        p[a + 2] += z * k;
      }
    }
    this.collide(env);
    // it bends
    const { bs } = this;
    this.set *= SET;
    const set = this.set > 1e-3 ? this.set : 0;
    for (let i = 0; i < nB; i++) {
      const a = b0[i] * 3;
      const b = b1[i] * 3;
      const c = b2[i] * 3;
      const nx = n[b];
      const ny = n[b + 1];
      const nz = n[b + 2];
      const C = c0[i] * (p[a] * nx + p[a + 1] * ny + p[a + 2] * nz) + c1[i] * (p[b] * nx + p[b + 1] * ny + p[b + 2] * nz) + c2[i] * (p[c] * nx + p[c + 1] * ny + p[c + 2] * nz);
      const l = -(C - br[i] - set * bs[i]) * bd[i];
      const wa = w[b0[i]] * c0[i] * l;
      const wb = w[b1[i]] * c1[i] * l;
      const wc = w[b2[i]] * c2[i] * l;
      p[a] += wa * nx;
      p[a + 1] += wa * ny;
      p[a + 2] += wa * nz;
      p[b] += wb * nx;
      p[b + 1] += wb * ny;
      p[b + 2] += wb * nz;
      p[c] += wc * nx;
      p[c + 1] += wc * ny;
      p[c + 2] += wc * nz;
    }
    this.tether();
    // it hardly stretches (always worked outward from the gutter: changing the order from step to step would shake
    // the sheet apart)
    for (let i = 0; i < nE; i++) {
      const a = ea[i];
      const b = eb[i];
      const wa = w[a];
      const wb = w[b];
      const s = wa + wb;
      if (!s) continue;
      const A = a * 3;
      const B = b * 3;
      const dx = p[B] - p[A];
      const dy = p[B + 1] - p[A + 1];
      const dz = p[B + 2] - p[A + 2];
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
      const was = (dx * (q[B] - q[A]) + dy * (q[B + 1] - q[A + 1]) + dz * (q[B + 2] - q[A + 2])) / l;
      const f = (l - el[i] + DAMP * (l - was)) / (l * ((1 + DAMP) * s + ec[i]));
      const fa = f * wa;
      const fb = f * wb;
      p[A] += dx * fa;
      p[A + 1] += dy * fa;
      p[A + 2] += dz * fa;
      p[B] -= dx * fb;
      p[B + 1] -= dy * fb;
      p[B + 2] -= dz * fb;
    }
    this.collide(env);
    const inv = 1 / dt;
    for (let i = 0; i < p.length; i++) v[i] = (p[i] - q[i]) * inv;
  }

  /** Bring back whatever has got further from the binding than the paper reaches. */
  tether() {
    const { p, ta, tb, tl, nT } = this;
    for (let i = 0; i < nT; i++) {
      const a = ta[i];
      const b = tb[i];
      const dx = p[a] - p[b];
      const dy = p[a + 1] - p[b + 1];
      const dz = p[a + 2] - p[b + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 <= tl[i]) continue;
      const f = Math.sqrt(tl[i] / d2);
      p[a] = p[b] + dx * f;
      p[a + 1] = p[b + 1] + dy * f;
      p[a + 2] = p[b + 2] + dz * f;
    }
  }

  /** The stacks hold it up (and rub on it a little). Records how high each point stands over them. */
  collide(env) {
    const { p, q, w, gap } = this;
    const { R, L } = env;
    const off = this.lift + this.thick;
    for (let a = 0, i = 0; a < NN; a++, i += 3) {
      if (!w[a]) {
        gap[a] = 0;
        continue;
      }
      const left = p[i] < 0;
      const T = left ? L : R;
      const x = left ? -p[i] : p[i];
      let zt;
      let sl;
      if (x < T.x1) {
        const f = (x / T.x1) * T.M;
        const m = f | 0;
        const t = T.tab;
        sl = ((t[m + 1] - t[m]) * T.M) / T.x1;
        zt = t[m] + (t[m + 1] - t[m]) * (f - m);
      } else if (x < T.xb) {
        // beyond the page's edge the leaves below fan out and down
        const f = (x - T.x1) / (T.xb - T.x1);
        zt = T.h * (1 - f);
        sl = -T.h / (T.xb - T.x1);
        if (sl < -1) sl = -1;
      } else {
        zt = 0;
        sl = 0;
      }
      const c = 1 / Math.sqrt(1 + sl * sl);
      const d = (p[i + 2] - zt) * c - off;
      gap[a] = d > 0 ? d : 0;
      if (d < 0) {
        const nx = left ? sl * c : -sl * c;
        p[i] -= nx * d;
        p[i + 2] -= c * d;
        // friction along the surface
        let tx = p[i] - q[i];
        let ty = p[i + 1] - q[i + 1];
        let tz = p[i + 2] - q[i + 2];
        const dn = tx * nx + tz * c;
        tx -= dn * nx;
        tz -= dn * c;
        if (dn > 0) {
          // the stack holds it up, it doesn't throw it off
          q[i] += nx * dn;
          q[i + 2] += c * dn;
        }
        const l = Math.sqrt(tx * tx + ty * ty + tz * tz);
        if (l > 1e-9) {
          const f = Math.min(1, (-0.35 * d) / l);
          p[i] -= tx * f;
          p[i + 1] -= ty * f;
          p[i + 2] -= tz * f;
        }
      }
    }
  }

  /** The fastest any of it has moved since the last call, dt ago (cm/s), and how far over its stack it stands on average. */
  motion(dt) {
    const { p, was, gap } = this;
    let m = 0;
    let g = 0;
    for (let i = 0; i < p.length; i += 3) {
      const s = (p[i] - was[i]) ** 2 + (p[i + 1] - was[i + 1]) ** 2 + (p[i + 2] - was[i + 2]) ** 2;
      if (s > m) m = s;
    }
    for (let a = 0; a < NN; a++) g += gap[a];
    if (dt > 0) this.speed = Math.sqrt(m) / dt;
    this.height = g / NN;
    was.set(p);
  }

  /** How far over it is: 0 lying on the right … 1 lying on the left (the angle of its outer half). */
  progress() {
    const { p } = this;
    let a = 0;
    for (let j = 0; j <= NV; j += 2) {
      const i = (j * N1 + NU) * 3;
      a += Math.atan2(Math.max(0, p[i + 2] - this.hinge.z), p[i] - this.hinge.x);
    }
    return clamp(a / (NV / 2 + 1) / Math.PI, 0, 1);
  }

  /** The longest stretch anywhere (a check). */
  strain() {
    const { p, ea, eb, el, nE } = this;
    let m = 0;
    for (let i = 0; i < nE; i++) {
      const A = ea[i] * 3;
      const B = eb[i] * 3;
      const l = Math.hypot(p[B] - p[A], p[B + 1] - p[A + 1], p[B + 2] - p[A + 2]);
      m = Math.max(m, Math.abs(l / el[i] - 1));
    }
    return m;
  }
}

/**
 * Two leaves in the air: `a` turned before `b`, so it's ahead of b all the way out from the fold they're both bound in.
 * Seen along the spine, at any distance from it, a stands at the larger angle. Where it doesn't they are moved apart;
 * one that is lying on a stack holds the other up.
 */
const _r = new Float64Array(N1 + 1);
const _t = new Float64Array(N1 + 1);
const turnOf = (z, x) => {
  const t = Math.atan2(z, x);
  return t < -Math.PI / 2 ? t + 2 * Math.PI : t; // (0 the right … π the left, and a little beyond either)
};
export function separate(a, b, min) {
  const P = a.p;
  const Q = b.p;
  for (let j = 0; j <= NV; j++) {
    const o = j * N1;
    const hx = P[o * 3];
    const hz = P[o * 3 + 2];
    for (let i = 1; i <= NU; i++) {
      const q = (o + i) * 3;
      const x = Q[q] - hx;
      const z = Q[q + 2] - hz;
      _r[i] = Math.sqrt(x * x + z * z);
      _t[i] = turnOf(z, x);
    }
    _t[0] = _t[1];
    for (let i = 2; i <= NU; i++) {
      const k = o + i;
      const p = k * 3;
      const x = P[p] - hx;
      const z = P[p + 2] - hz;
      const r = Math.sqrt(x * x + z * z);
      if (r < 0.3 || r > _r[NU] + 0.15) continue;
      // b's own place that far out
      let s = Math.min(i, NU - 1);
      while (s > 1 && _r[s] > r) s--;
      while (s < NU - 1 && _r[s + 1] < r) s++;
      const f = Math.min(1, Math.max(0, (r - _r[s]) / (_r[s + 1] - _r[s] || 1)));
      let d = (turnOf(z, x) - _t[s] - (_t[s + 1] - _t[s]) * f) * r - min;
      if (d >= 0) continue;
      if (d < -0.25) d = -0.25;
      const m = o + (f > 0.5 ? s + 1 : s);
      // on the left the one that turned first lies underneath, on the right the other one does
      let share = 0.5;
      if (x < 0) {
        if (a.gap[k] < 0.12) share = 0;
      } else if (b.gap[m] < 0.12) share = 1;
      const tx = (-z / r) * -d;
      const tz = (x / r) * -d;
      P[p] += tx * share;
      P[p + 2] += tz * share;
      const g = (1 - share) / ((1 - f) * (1 - f) + f * f);
      const q = (o + s) * 3;
      if (s > 0) {
        Q[q] -= tx * g * (1 - f);
        Q[q + 2] -= tz * g * (1 - f);
      }
      Q[q + 3] -= tx * g * f;
      Q[q + 5] -= tz * g * f;
    }
  }
}
