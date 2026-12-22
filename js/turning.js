// Turning leaves. Every leaf in the air is a simulated sheet of the book's own paper, and a hand that takes it, carries
// it and lets go (sheet.js, flight.js); a jump over many turns them as one block (jump.js). This keeps count of them:
// which leaves lie on top of the two stacks, which are in the air, in what order they land. Mixed into Reader
// (reader.js).
import { clamp, lerp, smoothstep } from './anim.js';
import { BlockShape, NARC, NLAY, layer, layerOf } from './block.js';
import { Flight, simulate, wayOver } from './flight.js';
import { Jump, jumpTime } from './jump.js';
import { Leaf } from './leaf.js';
import { Sheet } from './sheet.js';

const MOST = 4; // leaves in the air at once from quick taps or swipes

// A finger (or a mouse over the edge) on the outer part of a page lifts it a little before it moves, so you feel you
// have it: how far (cm), and how much further in it pulls the spot it holds.
const PRESS = { lift: 1.15, hover: 0.55, in: 0.35 };

// Catch: a touch held on a leaf in the air brakes every leaf in the air to a stop (in about 0.2 s, starting 60 ms after
// the touch, so a quick tap or swipe doesn't stall them); hold still 0.2 s, or pull against its turn, and the touched
// leaf is in your hand. A swipe on with its turn queues the next page, as a swipe anywhere else does; a quick tap lets
// them fly on and does what a tap does.
const CATCH = { brake: 0.05, resume: 0.08, delay: 0.06, hold: 0.2 };

export class Turning {
  // =============================================================== the leaves you can see
  acquireLeaf() {
    const leaf = this.pool.pop() || new Leaf(this.app.shared.paper);
    this.leafGroup.add(leaf.mesh);
    leaf.mesh.visible = true;
    return leaf;
  }

  releaseLeaf(leaf) {
    if (leaf.mesh.parent) leaf.mesh.parent.remove(leaf.mesh);
    leaf.k = -1;
    leaf.setPages(null, null, null, null);
    this.pool.push(leaf);
  }

  /** The leaf drawn for leaf k of the book, its pages on it. */
  leafFor(k) {
    let leaf = this.leafOf.get(k);
    if (!leaf) {
      leaf = this.acquireLeaf();
      leaf.become(k);
      this.leafOf.set(k, leaf);
      this.assignLeafTextures(leaf);
    }
    return leaf;
  }

  /** The leaves in the air, from the right-hand side to the left. */
  get air() {
    const list = this.flights.slice();
    if (this.lifted) list.push(this.lifted);
    return list.sort((a, b) => b.k - a.k);
  }

  /** Lay out every leaf that can be seen: the top one on either stack, and those in the air. */
  syncLeaves() {
    const N = this.d.leaves;
    const book = this.model;
    const keep = new Set();
    const air = this.air;
    const up = new Set(air.map((f) => f.k));
    let right = this.s;
    let left = this.s - 1;
    const f = this.fan;
    if (f) {
      right = f.dir > 0 ? f.s1 : f.s0;
      left = f.dir > 0 ? f.s0 - 1 : f.s1 - 1;
    }
    while (up.has(right)) right++;
    while (up.has(left)) left--;
    if (right < N) {
      this.leafFor(right).rest(book.rest, 0, this.d.Hp);
      keep.add(right);
    }
    if (left >= 0) {
      this.leafFor(left).rest(book.rest, 1, this.d.Hp);
      keep.add(left);
    }
    this.layEnd(0, right >= N);
    this.layEnd(1, left < 0);
    this.sheets.length = 0;
    air.forEach((fl, i) => {
      const leaf = this.leafFor(fl.k);
      leaf.fly(i, i);
      leaf.follow(fl.sheet, book.rest, i, air.length - 1 - i, book.tops);
      this.sheets.push(fl.sheet);
      keep.add(fl.k);
    });
    if (f) {
      // the block's two faces (the one nearer the right-hand side first)
      const faces = f.dir > 0 ? [[1, f.kMax], [0, f.kMin]] : [[0, f.kMax], [1, f.kMin]];
      faces.forEach(([which, k], i) => {
        const leaf = this.leafFor(f.count > 1 ? k : f.kMin);
        leaf.fly(i, i);
        this.sheets.push(f.jump.face(which, leaf, this.d.Hp));
        keep.add(leaf.k);
      });
    }
    for (const [k, leaf] of this.leafOf)
      if (!keep.has(k)) {
        this.releaseLeaf(leaf);
        this.leafOf.delete(k);
      }
  }

  /** The endpaper on side sd, where its board has no leaves on it (as far out as the cloth turned in over the board). */
  layEnd(sd, on) {
    const leaf = this.ends[sd];
    leaf.mesh.visible = on;
    const { rest, shape } = this.model;
    if (!on || leaf.key === rest.key) return;
    leaf.key = rest.key;
    leaf.u.side.value = sd;
    const { Hp, Wp, ov } = this.d;
    const turned = 0.28; // (the cloth's own edge shows this far in: bookmats.makeClothMaterial)
    const flat = this.model.flatEnd(sd);
    leaf.paste(rest, sd, Hp + 2 * (ov - turned), shape.foot[sd] + Wp + ov - turned - flat);
  }

  // =============================================================== the stacks under them
  /** Leaves lying on the left: whole ones, or in a book of few leaves, thick ones, as far as they are over. */
  leftCount() {
    let c = this.s;
    if (this.d.tp / this.d.leaves > 0.045) for (const fl of this.flights) c += fl.dir > 0 ? fl.t : fl.t - 1;
    return clamp(c, 0, this.d.leaves);
  }

  /** Lay the stacks out for the leaves on them now. Returns true if that changed. */
  layStacks() {
    const { tp, leaves } = this.d;
    if (this.fan) return false;
    const hL = (tp * this.leftCount()) / leaves;
    if (!this.model.set(hL, tp - hL, this.openness)) return false;
    this.setEnv();
    this.lightStale = true;
    return true;
  }

  setEnv() {
    const { tops, shape } = this.model;
    this.env = { R: tops[0], L: tops[1], hinge: { x: shape.gutter.x, z: shape.gutter.z } };
  }

  /** A sheet of the book's paper, lying as leaf k lies now (on side sd). */
  sheetOn(sd) {
    const { Wp, Hp } = this.d;
    if (this.sheetPool.size !== `${Wp}|${Hp}`) {
      this.sheetPool.length = 0;
      this.sheetPool.size = `${Wp}|${Hp}`;
    }
    const s = this.sheetPool.pop() || new Sheet(Wp, Hp);
    s.letGo();
    s.drive = 0;
    s.setPaper(this.paperRes.sheet);
    const { shape } = this.model;
    s.layOn(sd, (l, o) => shape.at(sd, 1, l, o));
    return s;
  }

  // =============================================================== turning
  canTurn() {
    return this.active && this.phase === 'reading' && !this.fan;
  }

  flightCompletes(f) {
    return f.completes;
  }

  /** `at`: where the hand takes the leaf ({ u, v }, 0…1 out from the spine and up the page). */
  next(at) {
    return this.turnOne(+1, at);
  }
  prev(at) {
    return this.turnOne(-1, at);
  }

  turnOne(dir, at) {
    if (!this.canTurn()) return false;
    if (this.flights.some((f) => f.dir !== dir || !f.completes)) return false;
    const n = this.flights.length;
    const k = dir > 0 ? this.s + n : this.s - 1 - n;
    if (k < 0 || k >= this.d.leaves || n >= MOST) {
      if (n < MOST) this.app.ui.nudge(dir > 0 ? 'end' : 'start');
      return false;
    }
    this.takeOff(k, dir, at);
    this.app.ui.restChrome(); // reading on: the bars step aside
    this.app.lighting.gust(dir, 0.8);
    this.prefetchSpread(dir > 0 ? k + 1 : k, 1);
    this.app.invalidate();
    return true;
  }

  /** Leaf k turns of its own accord, `wait` seconds from now. */
  takeOff(k, dir, at = null, wait = 0) {
    let fl;
    const h = this.lifted;
    if (h && h.k === k) {
      // it was already lifted a little under the mouse: on from there
      fl = h;
      this.lifted = null;
      this.hover.target = 0;
    } else fl = new Flight(this.sheetOn(dir > 0 ? 0 : 1), k, dir);
    fl.wait = wait;
    // the lower corner, never twice at quite the same spot
    const r = (n) => ((Math.sin((k + 1) * n) * 43758.5453) % 1 + 1) % 1;
    fl.auto(this.env, at ? clamp(at.u, 0.55, 0.97) : 0.92 + 0.04 * r(12.9898), at ? clamp(at.v, 0.05, 0.95) : 0.09 + 0.1 * r(78.233));
    this.flights.push(fl);
    return fl;
  }

  /** To spread s1: two or three leaves turn one after another, more go over together as a block. */
  jump(s1) {
    const s0 = this.s;
    const count = Math.abs(s1 - s0);
    const dir = Math.sign(s1 - s0);
    if (!count) return;
    this.dropLifted();
    this.prefetchSpread(s1, 0);
    this.app.lighting.gust(dir, 1.15);
    if (count <= 3) {
      for (let i = 0; i < count; i++) this.takeOff(dir > 0 ? s0 + i : s0 - 1 - i, dir, null, i * 0.11);
      this.app.invalidate();
      return;
    }
    const { tp, leaves } = this.d;
    const shapeAt = (s) => {
      const b = new BlockShape(this.d);
      b.solve((tp * s) / leaves, tp - (tp * s) / leaves, 1);
      return b;
    };
    const a = shapeAt(s0);
    const b = shapeAt(s1);
    const T = (count * tp) / leaves;
    if (!this.jumpBlock) {
      this.jumpBlock = new Jump(this.model.mats.edge);
      this.model.group.add(this.jumpBlock.edges.mesh);
    }
    this.jumpBlock.start(a, b, dir, T, count);
    this.fan = {
      clump: true, // (one block)
      s0,
      s1,
      dir,
      count,
      T,
      kMin: Math.min(s0, s1),
      kMax: Math.max(s0, s1) - 1,
      time: 0,
      total: jumpTime(count),
      jump: this.jumpBlock,
      lit: { d: this.d, side: [0, 1].map(() => ({ X: new Float32Array((NLAY + 1) * (NARC + 1)), Z: new Float32Array((NLAY + 1) * (NARC + 1)), A: new Float32Array((NLAY + 1) * (NARC + 1)) })) },
    };
    this.moveBlock(0);
    this.app.invalidate();
  }

  /** The block, dt further on its way. */
  moveBlock(dt) {
    const f = this.fan;
    f.time += dt;
    const tau = clamp(f.time / f.total, 0, 1);
    const J = f.jump;
    J.pose(tau);
    this.model.cross(J.a, J.b, f.dir, f.T, J.e);
    J.sides(this.model.rig, this.model.glow, (f.T / this.d.tp) * this.d.leaves);
    this.lightBlock(f, J);
    this.setEnv();
    if (tau < 1) return;
    J.stop();
    this.fan = null;
    this.s = f.s1;
    this.app.lighting.pagesRead += 2 * f.count;
    this.onSpreadChanged();
  }

  /**
   * The pages' light while a block crosses is worked out for the pages that can be seen: until it has lifted, its first
   * leaf is the page you were reading; once it's down, its last is the page you've come to.
   */
  lightBlock(f, J) {
    const o = NLAY * (NARC + 1);
    const la = (this._la ||= layer());
    const from = f.dir > 0 ? 0 : 1;
    for (let sd = 0; sd < 2; sd++) {
      const still = this.model.shape.side[sd];
      const w = sd === from ? 1 - smoothstep(0, 0.12, J.e) : smoothstep(0.88, 1, J.e);
      layerOf((sd === from ? J.a : J.b).side[sd], 1, la);
      const L = f.lit.side[sd];
      for (let i = 0; i <= NARC; i++) for (const c of ['X', 'Z', 'A']) L[c][o + i] = lerp(still[c][o + i], la[c][i], w);
    }
    this.model.lightPages(f.lit);
  }

  /** Everything in the air, dt further on. Returns true while something moves. */
  updateFlights(dt) {
    if (this.fan) {
      this.moveBlock(dt);
      return true;
    }
    const g = this.gesture;
    if (g && g.mode === 'catch') {
      const held = this.app.clock - g.clock0;
      if (!g.braked && held >= CATCH.delay) {
        this.brakeAll(true);
        g.braked = true;
      }
      if (held >= CATCH.hold) this.grabCaught(g);
    }
    // a caught leaf's brake: time slows for all of them
    this.pace += ((this.braked ? 0 : 1) - this.pace) * (1 - Math.exp(-dt / (this.braked ? CATCH.brake : CATCH.resume)));
    if (this.pace > 0.999) this.pace = 1;
    const air = this.air;
    if (!air.length) {
      this.pace = 1;
      return false;
    }
    const d = dt * this.pace;
    for (const fl of air) {
      if (fl.mode === 'drag' && fl.finger) this.follow(fl, dt);
      fl.before(d, this.env);
    }
    simulate(air.map((f) => f.sheet), this.env, d, this.simCarry, this.app.stepping ? 0 : 14);
    for (const fl of air) fl.after(d, air.filter((o) => (fl.goal ? o.k < fl.k : o.k > fl.k)).length);
    if (this.lifted && this.lifted.done) this.dropLifted();
    this.finishFlights(false);
    return true;
  }

  /** Count the leaves that have landed, in order (so stacking stays consistent). */
  finishFlights(force) {
    let changed = false;
    for (let again = true; again; ) {
      again = false;
      for (const fl of this.flights) {
        if (!(fl.done || force)) continue;
        const back = !(fl.dir > 0 ? fl.goal === 1 : fl.goal === 0);
        const next = fl.dir > 0 ? fl.k === this.s : fl.k === this.s - 1;
        if (!back && !next && !force) continue;
        if (!back) {
          this.s = fl.dir > 0 ? Math.max(this.s, fl.k + 1) : Math.min(this.s, fl.k);
          this.app.lighting.pagesRead += 2; // a page turned by hand (for the candle's report)
          this.noteTurn(fl.k);
          changed = true;
        }
        this.landed(fl);
        this.flights.splice(this.flights.indexOf(fl), 1);
        again = true;
        break;
      }
    }
    if (changed) this.onSpreadChanged();
  }

  landed(fl) {
    fl.sheet.letGo();
    this.sheetPool.push(fl.sheet);
  }

  // =============================================================== a leaf in your hand
  /** Where a finger holding a spot r from the spine has it: on its way over the book, under the finger on screen. */
  onTheWay(x, y, r, off = [0, 0]) {
    const ray = this.bookRay(x, y);
    const zr = this.env.R.h;
    const zl = this.env.L.h;
    let z = zr;
    const p = [0, 0, 0];
    for (let n = 0; n < 7; n++) {
      const t = (z - ray.o.z) / ray.d.z;
      p[0] = clamp(ray.o.x + ray.d.x * t + off[0], -r, r);
      p[1] = ray.o.y + ray.d.y * t + off[1];
      const to = wayOver(p[0], r, zr, zl);
      z += (to - z) * 0.75;
    }
    p[2] = z;
    return p;
  }

  /** The held leaf goes where the finger is, or, pressed but not yet moved, lifts under it. */
  follow(fl, dt) {
    const F = fl.finger;
    F.press += ((F.want ?? 1) - F.press) * (1 - Math.exp(-dt / 0.07));
    const p = this.onTheWay(F.x, F.y, F.r, F.off);
    const lift = PRESS.lift * F.press * (F.k ?? 1);
    p[2] = Math.max(p[2], (p[0] > 0 ? this.env.R.h : this.env.L.h) + lift);
    p[0] -= Math.sign(p[0]) * PRESS.in * F.press * (F.k ?? 1);
    if (F.gap) {
      // caught in the air: from where it hung into the hand
      F.gap.w *= Math.exp(-dt / 0.09);
      for (let c = 0; c < 3; c++) p[c] += F.gap.d[c] * F.gap.w;
    }
    fl.pull(...p, this.env);
  }

  startDrag(dir, x, y, fromSwipe = false) {
    if (!this.canTurn()) return false;
    this.app.clearPeek();
    if (this.flights.length) return false;
    const k = dir > 0 ? this.s : this.s - 1;
    if (k < 0 || k >= this.d.leaves) {
      this.app.ui.nudge(dir > 0 ? 'end' : 'start');
      return false;
    }
    const bp = this.bookPoint(x, y, dir > 0 ? this.env.R.h : this.env.L.h);
    if (!bp) return false;
    const { Wp, Hp } = this.d;
    // the spot you hold; a swipe may start anywhere and takes the leaf by its edge
    const u = fromSwipe ? 0.94 : clamp(Math.abs(bp.x) / Wp, 0.3, 0.965);
    const v = clamp(bp.y / Hp + 0.5, 0.04, 0.96);
    let fl;
    if (this.lifted && this.lifted.k === k) {
      fl = this.lifted;
      this.lifted = null;
    } else {
      this.dropLifted();
      fl = new Flight(this.sheetOn(dir > 0 ? 0 : 1), k, dir);
    }
    fl.mode = 'drag';
    const h = fl.hold(u, v);
    const r = Math.max(2, Math.hypot(h.x - this.env.hinge.x, 0)) * 0.995;
    fl.finger = { x, y, r, off: [fromSwipe ? dir * r - bp.x : h.x - clamp(bp.x, -r, r), 0], press: 0, want: fromSwipe ? 0 : 1 };
    this.flights.push(fl);
    this.hover.target = 0;
    this.prefetchSpread(dir > 0 ? this.s + 1 : this.s - 1, 1);
    this.app.invalidate();
    return true;
  }

  updateDrag(x, y) {
    const fl = this.flights.find((f) => f.mode === 'drag');
    if (!fl) return;
    fl.finger.x = x;
    fl.finger.y = y;
    this.app.invalidate();
  }

  /** vx, vy: how fast the finger leaves (px/s). */
  releaseDrag(cancel, vx = 0) {
    const fl = this.flights.find((f) => f.mode === 'drag');
    if (!fl) return;
    const flick = -vx * fl.dir; // the way it's turning
    // how far the finger has brought it (the rest of the leaf may still trail behind the corner you hold)
    const F = fl.finger;
    const way = F ? (1 - this.onTheWay(F.x, F.y, F.r, F.off)[0] / F.r) / 2 : fl.t;
    const over = fl.dir > 0 ? way : 1 - way;
    const complete = !cancel && (over > 0.42 || flick > 450) && flick > -450;
    fl.finger = null;
    fl.release(complete === fl.dir > 0 ? 1 : 0, complete ? clamp(flick / 350, 0, 6) : 0);
    if (complete) this.app.lighting.gust(fl.dir, 0.55 + Math.min(0.6, Math.abs(flick) / 2500));
    this.app.invalidate();
  }

  /** A tap on a pressed edge: the page turns from there, by itself. */
  tapDrag(fl) {
    this.flights.splice(this.flights.indexOf(fl), 1);
    if (this.flights.some((f) => f.dir !== fl.dir || !f.completes)) return false;
    fl.finger = null;
    fl.auto(this.env, fl.u, 0.5);
    this.flights.push(fl);
    this.app.ui.restChrome();
    this.app.lighting.gust(fl.dir, 0.8);
    this.app.invalidate();
    return true;
  }

  // =============================================================== a page's edge under the mouse
  /** Lift the edge under the mouse, let it follow, let it down. Returns true while it moves. */
  updateHover(dt) {
    const h = this.hover;
    if (h.target > 0 && this.canTurn() && !this.flights.length) {
      const k = h.side > 0 ? this.s : this.s - 1;
      if (this.lifted && (this.lifted.k !== k || !this.lifted.sheet.hand)) {
        if (this.lifted.k !== k) this.dropLifted();
      }
      if (k >= 0 && k < this.d.leaves) {
        let fl = this.lifted;
        if (!fl) fl = this.lifted = new Flight(this.sheetOn(h.side > 0 ? 0 : 1), k, h.side);
        if (!fl.sheet.hand) {
          fl.mode = 'drag';
          const g = fl.hold(clamp(h.gu, 0.6, 0.965), clamp(h.gv, 0.04, 0.96));
          fl.finger = { x: h.x, y: h.y, r: Math.abs(g.x - this.env.hinge.x) * 0.995, off: [0, 0], press: 0, k: PRESS.hover / PRESS.lift };
          const p = this.bookPoint(h.x, h.y, h.side > 0 ? this.env.R.h : this.env.L.h);
          fl.finger.off = [g.x - clamp(p ? p.x : g.x, -fl.finger.r, fl.finger.r), 0];
          fl.finger.v = h.gv;
        }
        // (it stays with the spot it took: the paper doesn't slide through the hand)
        if (Math.abs(fl.finger.v - h.gv) > 0.12) {
          fl.sheet.letGo();
          fl.hold(clamp(h.gu, 0.6, 0.965), clamp(h.gv, 0.04, 0.96));
          fl.finger.v = h.gv;
        }
        fl.finger.y = h.y;
      }
    } else if (this.lifted && this.lifted.mode === 'drag') {
      this.lifted.finger = null;
      this.lifted.release(this.lifted.dir > 0 ? 0 : 1);
    }
    return !!this.lifted && dt > 0;
  }

  dropLifted() {
    if (!this.lifted) return;
    this.landed(this.lifted);
    this.lifted = null;
  }

  // =============================================================== a leaf caught in the air
  /** Pointer → the leaf in the air under it (not one about to land), or null. */
  hitFlight(x, y) {
    const meshes = [];
    for (const fl of this.flights) {
      if (fl.mode === 'drag' || Math.abs(fl.t - fl.goal) < 0.07) continue;
      const leaf = this.leafOf.get(fl.k);
      if (leaf) meshes.push(leaf.mesh);
    }
    if (!meshes.length) return null;
    this.raycaster.setFromCamera(this.ndc(x, y), this.app.camera);
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    if (!hit) return null;
    const fl = this.flights.find((f) => f.k === hit.object.userData.leaf.k);
    if (fl) fl.touch = { u: hit.uv.x, v: hit.uv.y };
    return fl || null;
  }

  brakeAll(on) {
    this.braked = on;
  }

  /** The caught leaf is in your hand: it becomes a drag from where it hangs, the others fly on. */
  grabCaught(g) {
    this.brakeAll(false);
    const fl = g.fl;
    const p = this.pointers.get(g.id);
    if (!p || !this.flights.includes(fl) || this.flights.some((f) => f.mode === 'drag')) {
      g.mode = 'none';
      return;
    }
    fl.mode = 'drag';
    const h = fl.hold(clamp(fl.touch.u, 0.25, 0.97), clamp(fl.touch.v, 0.04, 0.96));
    const r = Math.max(2, h.u * this.d.Wp) * 0.97;
    fl.finger = { x: p.x, y: p.y, r, off: [0, 0], press: 0, want: 0, gap: null };
    const q = this.onTheWay(p.x, p.y, r);
    fl.finger.gap = { d: [h.x - q[0], h.y - q[1], h.z - q[2]], w: 1 };
    fl.caught = true;
    g.mode = 'turn';
    this.app.invalidate();
  }
}
