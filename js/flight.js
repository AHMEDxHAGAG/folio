// A leaf on its way over: the simulated sheet (sheet.js) and the hand that has it.
//
//  - auto: the hand takes the leaf by its lower outer corner, carries it past upright and lets go; the rest is paper,
//    weight and air. (Taps, keys, the wheel, queued swipes.)
//  - drag: your finger is the hand. The spot you hold stays under it.
//  - settle: let go. It falls to the side it should; if it hasn't got that far yet, the hand gives it the push it
//    needs, as you would.
//
// Frame as in sheet.js: cm, x across from the gutter, y up the page, z off the table.

import { HZ, NU, NV, separate } from './sheet.js';
import { clamp, lerp, smoothstep } from './anim.js';

const CARRY = 0.5; // s: the hand's way over
const GO = 0.42; // s: … where it lets go
const OVER = 0.86; // … aimed this far round (of half a turn)
const ARCH = 0.7; // a finger's way across: its height at the middle, over the held spot's distance from the spine
const N1 = NU + 1;

/** Height of a finger's way across at x, holding a spot r from the spine; zr, zl: the pages' level on either side. */
export function wayOver(x, r, zr, zl) {
  const f = clamp(x / r, -1, 1);
  const t = (1 - f) / 2;
  return lerp(zl, zr, (f + 1) / 2) + ARCH * r * Math.pow(4 * t * (1 - t), 0.7);
}

export class Flight {
  /** sheet: lying on the side it starts from. dir: +1 right to left, −1 back. */
  constructor(sheet, k, dir) {
    this.sheet = sheet;
    this.k = k;
    this.dir = dir;
    this.mode = 'auto';
    this.t = dir > 0 ? 0 : 1; // how far over it is (0 on the right … 1 on the left)
    this.goal = dir > 0 ? 1 : 0;
    this.clock = 0;
    this.wait = 0; // s before the hand comes
    this.quiet = 0;
    this.free = 0;
    this.w = 0;
    this.done = false;
  }

  /** The hand takes it at (u, v), wherever that spot is now. */
  hold(u, v) {
    const s = this.sheet;
    s.grab(u, v);
    s.relax(0);
    s.drive = 0;
    this.u = u;
    this.from = null;
    this.quiet = 0;
    return s.hand;
  }

  /** A turn of its own accord, from however it is held now. */
  auto(env, u = 0.94, v = 0.14) {
    this.mode = 'auto';
    this.goal = this.dir > 0 ? 1 : 0;
    this.clock = 0;
    this.free = 0;
    this.at = [u, v];
    this.env = env;
    if (this.sheet.hand) this.takeUp();
  }

  takeUp() {
    const s = this.sheet;
    if (!s.hand) this.hold(...this.at);
    const h = s.hand;
    const { hinge } = this.env;
    const x = (h.x - hinge.x) * this.dir;
    const z = h.z - hinge.z;
    this.from = { r: Math.hypot(x, z), a: Math.atan2(z, x), y: h.y, lift: h.y < 0 ? 1 : -1 };
  }

  /** The finger is at (x, y, z) (on `wayOver`); the paper can't be pulled further than it reaches. */
  pull(x, y, z, env) {
    const s = this.sheet;
    const h = s.hand;
    if (!h) return;
    const { hinge } = env;
    const y0 = (h.v - 0.5) * s.H;
    const q = [x, y, z];
    for (let n = 0; n < 4; n++)
      for (const yb of [y0, -s.H / 2, s.H / 2]) {
        const dx = q[0] - hinge.x;
        const dy = q[1] - yb;
        const dz = q[2] - hinge.z;
        const l = Math.hypot(dx, dy, dz);
        const most = Math.hypot(h.u * s.W, y0 - yb) * 0.995;
        if (l > most) {
          q[0] = hinge.x + (dx * most) / l;
          q[1] = yb + (dy * most) / l;
          q[2] = hinge.z + (dz * most) / l;
        }
      }
    [h.tx, h.ty, h.tz] = q;
  }

  /** Let go: it goes to `goal` (0 the right, 1 the left), `push` harder than it needs to (a flick). */
  release(goal, push = 0) {
    this.sheet.letGo();
    this.mode = 'settle';
    this.goal = goal;
    this.push = push;
    this.free = 0;
    this.quiet = 0;
  }

  /** Before this frame's steps. */
  before(dt, env) {
    const s = this.sheet;
    this.env = env;
    if (this.mode === 'auto') {
      this.clock += dt;
      const t = this.clock - this.wait;
      if (t < 0) return;
      if (!this.from) this.takeUp();
      const h = s.hand;
      if (h) {
        if (t >= GO) s.letGo();
        else {
          const f = this.from;
          const q = Math.min(1, t / CARRY);
          const a = f.a + (Math.PI * OVER - f.a) * (q * q * (3 - 2 * q));
          const r = f.r * (1 - 0.2 * Math.sin(a));
          h.tx = env.hinge.x + this.dir * Math.cos(a) * r;
          h.tz = env.hinge.z + Math.sin(a) * r;
          h.ty = f.y + 1.6 * f.lift * Math.sin(a);
        }
      }
    }
    s.drive = 0;
    if (s.hand) return;
    // on its own: is it on its way to where it should go?
    this.free += dt;
    const to = this.goal ? 1 : -1;
    const p = this.goal ? this.t : 1 - this.t;
    const k = 1 - smoothstep(0.56, 0.72, p);
    if (k > 0) s.drive = to * k * clamp((4.5 + (this.push || 0) - to * this.w) * 28, 0, 320);
    // (nothing hangs in the air for ever)
    else if (this.free > 1.1) s.drive = to * 60 * (this.free - 1.1);
  }

  /** After this frame's steps: where it is, and whether it has come to rest (`under`: leaves in the air it lies on). */
  after(dt, under = 0) {
    const s = this.sheet;
    const t = s.progress();
    if (dt > 0) this.w += ((Math.PI * (t - this.t)) / dt - this.w) * Math.min(1, dt * 25);
    this.t = t;
    s.motion(dt);
    const down = !s.hand && this.mode !== 'drag' && Math.abs(t - this.goal) < 0.06;
    const flat = s.height < 0.07 + 0.035 * under;
    if (down && !flat && s.speed < 30) s.relax(Math.min(1, s.limp + dt / 0.2));
    if (down && flat && s.speed < 7) this.quiet++;
    else this.quiet = 0;
    this.done = this.quiet >= 2 || (this.free > 2.6 && !s.hand);
    if (this.done) this.t = this.goal;
  }

  /** Is it bound to land on the other side? */
  get completes() {
    return this.mode === 'auto' || (this.mode === 'settle' && this.goal === (this.dir > 0 ? 1 : 0));
  }
}

/**
 * Move the leaves in the air on by dt (`sheets` from the right-hand side to the left; `carry` keeps what is left of a
 * step). `limit`: give up the rest of the time after so many ms of work (a slow machine then turns slowly, not
 * jerkily).
 */
export function simulate(sheets, env, dt, carry, limit = 0) {
  carry.t = Math.min(carry.t + dt, 0.06);
  const n = Math.floor(carry.t * HZ);
  carry.t -= n / HZ;
  const t0 = limit ? performance.now() : 0;
  for (let i = 0; i < n; i++) {
    for (const s of sheets) s.step(env);
    for (let k = 1; k < sheets.length; k++) separate(sheets[k], sheets[k - 1], 0.03);
    if (i % 8 === 7 || i === n - 1) {
      for (const s of sheets) s.normals();
      if (limit && performance.now() - t0 > limit) break;
    }
  }
}
export { N1 };
