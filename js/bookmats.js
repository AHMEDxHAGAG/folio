// What the open book is made of: paper, page edges, cloth, silk, table. Every shader takes its light from
// lightfield.js (a light map on the pages, per vertex elsewhere) instead of the scene's lamps.

import * as THREE from 'three';
import { NARC } from './block.js';
import { ROWS } from './lightfield.js';
import { LEAF_GLSL, SHADE_GLSL } from './airleaf.js';
import { roomUniforms, ROOM_GLSL } from './room.js';
import { FAR_CM, NEAR_CM } from './papermaps.js';
import { PAST_RIMS_GLSL, roomLight } from './roomlight.js';

// Day on a flat open page gives the paper exactly the tone it has always had in Folio.
const EXPO = 'vec3(1.081, 1.061, 1.056)';

/** Shared by every book shader. */
export const COMMON = /* glsl */ `
// white noise without sin(): the sin-based hash turns into visible patterns on some mobile GPUs
float folioHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float folioNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(folioHash(i), folioHash(i + vec2(1.0, 0.0)), f.x), mix(folioHash(i + vec2(0.0, 1.0)), folioHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// bright paper eases into white instead of clipping; in a coloured light it keeps its hue, all three going by the brightest
vec3 folioEase(vec3 c) {
  vec3 a = min(c, vec3(0.84)) + 0.16 * (1.0 - exp(-max(vec3(0.0), c - 0.84) / 0.16));
  float m = max(c.r, max(c.g, c.b));
  if (m <= 0.84) return a;
  float t = 0.84 + 0.16 * (1.0 - exp(-(m - 0.84) / 0.16));
  vec3 b = c * (t / m);
  b += (t - b) * 0.35 * (1.0 - t / m);
  return mix(a, b, smoothstep(0.12, 0.35, 1.0 - min(c.r, min(c.g, c.b)) / m));
}
// the eye gets used to a strong light: past full day a page grows only a little brighter, so that beside a lamp the
// finest strokes stay as dark against the paper as they are by day
vec3 folioAdapt(vec3 E) {
  float m = max(E.r, max(E.g, E.b));
  if (m <= 1.0) return E;
  float t = 1.0 + 0.1 * (1.0 - exp(-(m - 1.0) / 0.1));
  vec3 b = E * (t / m);
  return b + (t - b) * 0.35 * (1.0 - t / m);
}
// light to screen
vec3 folioOut(vec3 c) {
  c = folioEase(c * ${EXPO});
  c = mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  return c + (folioHash(gl_FragCoord.xy) - 0.5) / 255.0; // half a step of dither, so dim gradients don't band
}
`;

const dark = (() => {
  const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  t.needsUpdate = true;
  return t;
})();
const blankWhite = (() => {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
})();

/**
 * Light and camera, shared by every material of the open book (set by openbook.js, booklight.js and the reader).
 * Light comes in four parts, each worked out once for how the book lies and scaled here: the room by day, the window
 * by day, and up to two lamps or flames (called flames throughout).
 */
export const lightUniforms = {
  domeK: { value: new THREE.Vector3(1, 1, 1) }, // how much of the room's day is left, and its tint
  keyK: { value: new THREE.Vector3(1, 1, 1) }, // … and of the window's
  flame0: { value: new THREE.Vector3() }, // the two flames' colour, flicker included
  flame1: { value: new THREE.Vector3() },
  flameP0: { value: new THREE.Vector4(0, 0, 50, 0) }, // where they stand, and their strength
  flameP1: { value: new THREE.Vector4(0, 0, 50, 0) },
  lampDir: { value: new THREE.Vector3(0, 0, -1) }, // flame 1 may have a shade: which way it points …
  lampCone: { value: new THREE.Vector2(-3, -2) }, // … and the cosines where its light ends and where it is full
  tBeam: { value: blankWhite }, // … or come through a window whose pattern it throws
  beamM: { value: new THREE.Matrix4() },
  beamOn: { value: 0 },
  tE: { value: null }, // the pages' own light: the room (rgb) and flame 0
  tK: { value: null }, // the window (rgb) and flame 1
  tV: { value: null }, // where it mostly comes from
  keyDir: { value: new THREE.Vector3(-0.6, 0.42, 0.72).normalize() },
  keyE: { value: new THREE.Vector3(0.7, 0.7, 0.7) }, // what the window gives a sheet facing it, by day
  keyTone: { value: new THREE.Vector3(1, 1, 1) }, // the window's colour, green 1
  openDay: { value: new THREE.Vector2(0.5, 0.5) }, // the room and the window on a flat table, by day
  tD: { value: dark }, // the leaves in the air: light in the pockets between them (airleaf.js)
  tShade: { value: dark }, // … and their shadow
  shadeAt: { value: new THREE.Vector4(24, 17, 0, 0) },
  shadeLevel: { value: 0 },
  shadeP0: { value: null }, // (flameP0 and flameP1)
  shadeP1: { value: null },
  eye: { value: new THREE.Vector3(0, 0, 100) }, // the camera, in the book's frame
  toWorld: { value: new THREE.Matrix3() }, // the book's frame to the room's, for what glossy paper mirrors
};

lightUniforms.shadeP0.value = lightUniforms.flameP0.value;
lightUniforms.shadeP1.value = lightUniforms.flameP1.value;

/** GLSL: how much of flame 1 comes a place's way: past its shade, through its window's pattern. */
const BEAM_GLSL = /* glsl */ `
uniform vec4 flameP1;
uniform vec3 lampDir;
uniform vec2 lampCone;
uniform sampler2D tBeam;
uniform mat4 beamM;
uniform float beamOn;
float beamAt(vec3 p) {
  vec4 q = beamM * vec4(p, 1.0);
  vec2 uv = q.xy / q.w;
  vec2 e = smoothstep(vec2(0.0), vec2(0.02), uv) * smoothstep(vec2(0.0), vec2(0.02), 1.0 - uv);
  return mix(1.0, texture2D(tBeam, uv).r * e.x * e.y, beamOn);
}
float shadeAtLamp(vec3 p) {
  return smoothstep(lampCone.x, lampCone.y, dot(normalize(p - flameP1.xyz), lampDir));
}
`;

const VERT_LIT = /* glsl */ `
attribute vec3 aE; // the room by day, and what boards, table and leaves give back
attribute vec3 aF; // the two flames, and the window by day
varying vec3 vE;
varying vec3 vF;
varying vec3 vN;
varying vec3 vP;
`;
/** GLSL: an edge's, board's or band's light at this spot, with what the leaves in the air take away. */
const LIT_GLSL = /* glsl */ `
uniform vec3 domeK;
uniform vec3 keyK;
uniform vec3 keyTone;
uniform vec3 flame0;
uniform vec3 flame1;
${BEAM_GLSL}
vec3 litBy(vec3 s) {
  return vE * domeK + vF.z * s.x * keyTone * keyK + vF.x * s.y * flame0 + vF.y * s.z * beamAt(vP) * flame1;
}
vec3 litE() {
  return litBy(leafShade(vP));
}
`;

const lit = (extra, uniforms, vary = '', body = '') => ({
  uniforms: { ...lightUniforms, ...uniforms },
  vertexShader: `${VERT_LIT}
${vary}
void main() {
  vE = aE;
  vF = aF;
  vN = normal;
  vP = position;
  ${body}
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
  fragmentShader: `varying vec3 vE;
varying vec3 vF;
varying vec3 vN;
varying vec3 vP;
${vary.replace(/attribute[^;]*;/g, '')}
${COMMON}
${SHADE_GLSL}
${LIT_GLSL}
${extra}`,
});

// ------------------------------------------------------------------ paper
export const clearInk = (() => {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 0]), 1, 1);
  t.needsUpdate = true;
  return t;
})();

/** The paper's look, shared by every leaf (paper.js sets it for the book). */
export function paperUniforms(paper) {
  if (!paper.u)
    paper.u = {
      paperNear: { value: paper.near.texture }, // the fibres' relief (papermaps.js)
      paperFar: { value: paper.far.texture }, // the broader relief, how thick the pulp lies, flecks
      paperCockle: { value: paper.cockle.texture }, // the sheet's slow waves
      paperMarks: { value: paper.marks }, // foxing spots, soil blotches, a ragged line (textures.makeMarksTexture)
      paperTint: { value: new THREE.Color(0xe9e8e4) },
      paperRough: { value: 0.86 },
      pagePaper: { value: new THREE.Color(1, 1, 1) }, // a scan's own paper colour: what shows through is its ink, not that
      pageSize: { value: new THREE.Vector2(15, 22.6) }, // cm, so marks keep their physical size
      showThrough: { value: 0.24 }, // how much the far side's print darkens this side at rest
      transmit: { value: 0.34 }, // diffuse transmittance of the sheet
      reliefK: { value: new THREE.Vector2(0.13, 0.03) }, // full tilt of the fibres' relief, and of the broader one
      cloudK: { value: 0.4 }, // how much thicker the pulp lies at the most than at the least
      grainK: { value: 0.05 }, // fibres on top catch more light than the pits between them
      inkK: { value: 0.3 }, // the pits take less ink
      inkLeast: { value: 0.02 }, // and the blackest ink still gives back this much
      cockleK: { value: 0.04 }, // slope of the sheet's slow waviness
      glossMottle: { value: 0 }, // coated paper: glossier on the coating's peaks, duller in its hollows
      ageTone: { value: 0 }, // toning in from the head, tail and fore-edge
      foxK: { value: 0 }, // foxing
      laidK: { value: 0 }, // laid and chain lines (laid paper)
      deckleK: { value: 0 }, // a deckled (rough-cut) fore-edge
      wearK: { value: 0 }, // the book's wear: outer corners rounded off, edges a little greyed by hands
    };
  return paper.u;
}

/** One leaf's own uniforms: its two printed sides, the ink on them, its place on the paper roll. */
export function leafUniforms() {
  return {
    mapFront: { value: blankWhite },
    mapBack: { value: blankWhite },
    inkFront: { value: clearInk },
    inkBack: { value: clearInk },
    paperSeed: { value: new THREE.Vector2() }, // every sheet is cut from a different part of the roll
    soil: { value: 0 }, // finger soil on this leaf's outer corners (wear)
    side: { value: 0 }, // lying on the right (0, its front up) or on the left (1, its back up)
    chart: { value: 2 }, // in the air: where its light is kept (airleaf.js)
    leafTint: { value: new THREE.Color(1, 1, 1) }, // endpapers are another stock
  };
}
export { blankWhite };

/**
 * A page. `air`: the leaf is off the stack, both its faces show, each in its own light and lit through from behind;
 * otherwise it lies on the block, in the light worked out for the open book (lightfield.js). What makes it read as
 * paper rather than a screen:
 *  - show-through: the other side's print, mirrored, a hair soft and never quite in register;
 *  - light through the sheet, filtered by both prints and the pulp's cloudiness;
 *  - the surface: fibres and tooth, simulated (tools/textures/paper.py) and a slow cockle, picked out by
 *    wherever the light really comes from;
 *  - age and use: toned edges, foxing, thumbed corners, laid lines, a deckle.
 * Everything lives on the paper and moves with it.
 */
export function makePageMaterial(paper, u, air = false) {
  return new THREE.ShaderMaterial({
    defines: air ? { AIR: 1 } : {},
    uniforms: { ...lightUniforms, ...roomUniforms, ...paperUniforms(paper), ...u },
    vertexShader: /* glsl */ `
attribute vec2 aLm;
attribute vec2 aLc;
attribute float aRest;
varying vec2 vUv;
varying vec2 vLm;
varying vec2 vLc;
varying float vRest;
varying vec3 vN;
varying vec3 vP;
void main() {
  vUv = uv;
  vLm = aLm;
  vLc = aLc;
  vRest = aRest;
  vN = normal;
  vP = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: /* glsl */ `
varying vec2 vUv;
varying vec2 vLm;
varying vec2 vLc;
varying float vRest;
varying vec3 vN;
varying vec3 vP;
uniform sampler2D mapFront;
uniform sampler2D mapBack;
uniform sampler2D inkFront;
uniform sampler2D inkBack;
uniform sampler2D paperNear;
uniform sampler2D paperFar;
uniform sampler2D paperCockle;
uniform sampler2D paperMarks;
uniform vec2 paperSeed;
uniform vec3 paperTint;
uniform vec3 pagePaper;
uniform vec2 pageSize;
uniform float paperRough;
uniform float showThrough;
uniform float transmit;
uniform vec2 reliefK;
uniform float cloudK;
uniform float grainK;
uniform float inkK;
uniform float inkLeast;
uniform float cockleK;
uniform float glossMottle;
uniform float ageTone;
uniform float foxK;
uniform float laidK;
uniform float deckleK;
uniform float wearK;
uniform float soil;
uniform float side;
uniform vec3 leafTint;
uniform float chart;
uniform sampler2D tE;
uniform sampler2D tK;
uniform sampler2D tV;
uniform vec3 domeK;
uniform vec3 keyK;
uniform vec3 flame0;
uniform vec3 flame1;
uniform vec4 flameP0;
uniform vec3 keyDir;
uniform vec3 keyE;
uniform vec3 eye;
uniform mat3 toWorld;
${COMMON}
${SHADE_GLSL}
${LEAF_GLSL}
${ROOM_GLSL}
${BEAM_GLSL}
// the light on a page lying on side sd: E, and which way it mostly comes from
vec2 restAt(float sd) {
  float i = sd < 0.5 ? ${(NARC + 1).toFixed(1)} + vLm.x * ${NARC.toFixed(1)} : ${NARC.toFixed(1)} - vLm.x * ${NARC.toFixed(1)};
  return vec2((i + 0.5) / ${(2 * (NARC + 1)).toFixed(1)}, (vLm.y * ${(ROWS.length - 1).toFixed(1)} + 0.5) / ${ROWS.length.toFixed(1)});
}
vec3 restLight(float sd, out vec3 V, out float open) {
  vec2 at = restAt(sd);
  vec4 e = texture2D(tE, at);
  vec4 k = texture2D(tK, at);
#ifdef AIR
  vec4 d = pocketRest(chart + (gl_FrontFacing ? 0.0 : 1.0), vLc); // (its own light, not that of the page it covers)
#else
  vec4 d = pocketLight(sd, pageCoarse(vLm.x, vUv.y));
#endif
  vec3 s = leafShade(vP);
  V = texture2D(tV, at).xyz;
  open = min(d.a, 0.4 + 0.6 * s.x);
  return e.rgb * domeK * d.a + d.rgb + k.rgb * keyK * s.x + e.a * flame0 * s.y + k.a * flame1 * s.z * beamAt(vP);
}
// a broad light: no hard edge where a surface turns away from it
float broad(float c) {
  const float w = 0.3;
  return c > w ? c : c < -w ? 0.0 : (c + w) * (c + w) / (4.0 * w);
}
vec3 flameOn(vec4 P, vec3 col, vec3 n, float sees) {
  vec3 d = P.xyz - vP;
  float r2 = dot(d, d);
  return col * (P.w * sees * broad(dot(n, d) / sqrt(r2)) / r2);
}
// what a leaf in the air gets on the face with normal n (n0 without the paper's relief)
vec3 airLight(float ch, vec3 n, vec3 n0) {
  vec4 d = pocketLight(ch, vLc);
  vec3 w = pocketSees(ch, vLc);
  vec3 e = d.rgb * (1.0 + 0.45 * dot(n - n0, keyDir));
  return e + keyE * keyK * broad(dot(n, keyDir)) * w.x + flameOn(flameP0, flame0, n, w.y) + flameOn(flameP1, flame1, n, w.z) * shadeAtLamp(vP) * beamAt(vP);
}
void main() {
#ifdef AIR
  bool front = gl_FrontFacing;
#else
  bool front = side < 0.5;
#endif
  vec2 puv = front ? vUv : vec2(1.0 - vUv.x, vUv.y);
  vec2 ouv = vec2(1.0 - puv.x, puv.y); // this spot, seen from the other side
  vec2 pcm = vUv * pageSize; // this spot on the sheet, in cm from the gutter's foot (the same on both faces)
  // a deckled fore-edge ends raggedly (on the stack, the leaves under it show there); worn outer corners round off
  float below = 1.0;
  if (deckleK > 0.0) {
    float toEdge = (pageSize.x - pcm.x) / deckleK;
    if (toEdge < 0.04 + 0.22 * texture2D(paperMarks, vec2(0.5, pcm.y * 0.3 + paperSeed.x)).b) {
#ifdef AIR
      discard;
#endif
      below = 0.74;
      for (float k = 1.0; k < 4.0; k++) if (toEdge < (0.04 + 0.22 * texture2D(paperMarks, vec2(0.5, pcm.y * 0.3 + paperSeed.x + 0.37 * k)).b) * (1.0 - 0.12 * k)) below -= 0.13;
    }
  }
  float wornR = wearK * 0.35;
  if (wornR > 0.001) {
    vec2 cq = vec2(pageSize.x - pcm.x, min(pcm.y, pageSize.y - pcm.y));
    if (cq.x < wornR && cq.y < wornR && length(vec2(wornR) - cq) > wornR) discard;
  }
  // the sheet: its fibres (the other face is another part of the roll), and its pulp, thicker here and thinner there,
  // so that less or more gets through
  vec3 fibres = texture2D(paperNear, pcm / ${NEAR_CM.toFixed(1)} + paperSeed * 3.1 + (front ? vec2(0.0) : vec2(0.53, 0.29))).rgb;
  vec4 pulp = texture2D(paperFar, pcm / ${FAR_CM.toFixed(1)} + paperSeed);
  float thin = 1.0 - cloudK * (pulp.b - 0.5);
  // the print, and the other side's showing through, never quite in register (1–2 mm off, a hair skewed)
  float regX = front ? ouv.x : puv.x;
  float reg = 0.004 + 0.004 * paperSeed.x + (regX - 0.5) * (paperSeed.y - 0.5) * 0.006;
  vec2 sUv = ouv + vec2(0.0, front ? reg : -reg);
  vec3 pg = front ? texture2D(mapFront, puv).rgb : texture2D(mapBack, puv).rgb;
  vec4 ink = front ? texture2D(inkFront, puv) : texture2D(inkBack, puv);
  vec2 s1 = sUv + vec2(0.0005, 0.0003);
  vec2 s2 = sUv - vec2(0.0004, 0.0005);
  vec3 far = front ? 0.5 * (texture2D(mapBack, s1, 0.6).rgb + texture2D(mapBack, s2, 0.6).rgb) : 0.5 * (texture2D(mapFront, s1, 0.6).rgb + texture2D(mapFront, s2, 0.6).rgb);
  vec4 oInk = front ? texture2D(inkBack, sUv) : texture2D(inkFront, sUv);
  far = min(vec3(1.0), far / pagePaper) * mix(vec3(1.0), oInk.rgb, oInk.a); // (a scan's yellowed paper isn't ink)
  vec3 ghost = mix(far, vec3(dot(far, vec3(0.2126, 0.7152, 0.0722))), 0.35); // colour is muted by the fibres
  float ghostK = showThrough * thin;
#ifdef AIR
  // (off the stack more of it shows, with light on the far face)
  ghostK *= 1.0 + 0.35 * pocketLight(chart + (front ? 1.0 : 0.0), vLc).a * (1.0 - abs(vRest));
#endif
  // the ink lies on the fibres' tops and thins in the pits, and the blackest still gives back a little light
  pg = pagePaper * pow(max(pg / pagePaper, vec3(0.0)), vec3(1.0 + inkK * (fibres.b - 0.5)));
  pg = inkLeast + (1.0 - inkLeast) * pg;
  vec3 col = pg * mix(vec3(1.0), ghost, ghostK);
  col *= mix(vec3(1.0), ink.rgb, ink.a);
  vec3 sheet = paperTint * leafTint * pulp.a * (1.0 + (fibres.b - 0.5) * grainK);
  // a touch toned at the edges, as paper ages from the outside in
  float eD = min(1.0 - vUv.x, min(vUv.y, 1.0 - vUv.y));
  sheet *= mix(vec3(0.965, 0.95, 0.915), vec3(1.0), smoothstep(0.0, 0.03, eD));
  // age and use. Marks are this face's own.
  if (ageTone + foxK + soil + wearK > 0.0) {
    vec4 mk = texture2D(paperMarks, pcm * 0.1 + paperSeed * 7.0 + (front ? vec2(0.0) : vec2(0.37, 0.61)));
    float edgeCm = min(pageSize.x - pcm.x, min(pcm.y, pageSize.y - pcm.y)); // to the head, tail or fore-edge
    float band = 1.0 - smoothstep(0.0, 1.2 + 1.8 * mk.g, edgeCm);
    sheet *= mix(vec3(1.0), vec3(0.86, 0.71, 0.5), ageTone * band * band);
    float fox = smoothstep(0.2, 0.85, mk.r) * foxK * mix(0.4, 1.0, 1.0 - smoothstep(0.0, 4.0, edgeCm));
    sheet *= mix(vec3(1.0), vec3(0.74, 0.55, 0.38), min(1.0, fox));
    // finger soil where pages are turned: the lower outer corner most, the upper a little, and along the fore-edge
    float cLo = length(vec2((pageSize.x - pcm.x) * 0.8, pcm.y));
    float cHi = length(vec2((pageSize.x - pcm.x) * 0.9, pageSize.y - pcm.y));
    float foreM = 1.0 - smoothstep(0.0, 1.6, pageSize.x - pcm.x);
    float lowMid = exp(-pow((pcm.y / pageSize.y - 0.3) / 0.25, 2.0));
    float thumb = (1.0 - smoothstep(0.0, 6.0, cLo)) + 0.45 * (1.0 - smoothstep(0.0, 4.0, cHi)) + 0.35 * foreM * lowMid;
    sheet *= mix(vec3(1.0), vec3(0.78, 0.74, 0.68), clamp(soil * thumb * (0.35 + 1.3 * mk.g), 0.0, 1.0) * 0.75);
    sheet *= 1.0 - 0.07 * wearK * (1.0 - smoothstep(0.0, 0.3, edgeCm));
  }
  // laid paper: laid lines ≈ 1 mm apart across the sheet, chain lines ≈ 2.5 cm apart along it: the pulp is thinner
  // over the wires. Lines finer than the screen can draw fade out rather than shimmer.
  float laidT = 0.0;
  float chainT = 0.0;
  vec2 g = (1.0 - 2.0 * fibres.xy) * reliefK.x + (1.0 - 2.0 * pulp.xy) * reliefK.y; // (a slope up to the right faces left)
  if (laidK > 0.0) {
    float lf = pcm.y * 9.0;
    float fine = 1.0 - smoothstep(0.15, 0.35, fwidth(lf));
    laidT = (abs(fract(lf) - 0.5) * 2.0 - 0.5) * fine;
    float cf = pcm.x / 2.5 + 0.31;
    chainT = 1.0 - smoothstep(0.012, 0.012 + max(0.012, fwidth(cf)), abs(fract(cf) - 0.5));
    sheet *= 1.0 - laidK * (0.012 * laidT + 0.02 * chainT);
    g += laidK * vec2(0.07 * chainT * sign(fract(cf) - 0.5), 0.1 * sin(6.2831853 * lf) * fine);
  }
  sheet *= below;
  vec2 cg = 1.0 - 2.0 * texture2D(paperCockle, pcm / 19.0 + paperSeed.yx).xy;
  g += (front ? cg : -cg) * cockleK * 0.72;
  col *= sheet;

  vec3 N = normalize(vN);
  vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), N));
  vec3 B = cross(N, T);
  vec3 V;
  float open = 1.0;
  vec3 n0 = front ? N : -N; // (normals are the front's, whichever way up the leaf lies)
  vec3 n = normalize(n0 + T * g.x + B * g.y);
#ifdef AIR
  float ch = chart + (front ? 0.0 : 1.0);
  vec3 E = airLight(ch, n, n0);
  open = pocketLight(ch, vLc).a;
  // where it still lies on the stack (or lies down on the other one), it is in the page's own light
  float wr = abs(vRest);
  float sd = vRest > 0.0 ? 0.0 : 1.0;
  if (wr > 0.002 && front == (sd < 0.5)) {
    float op;
    vec3 er = restLight(sd, V, op);
    float rel = clamp(dot(n, V) / max(0.08, dot(n0, V)), 0.4, 1.7);
    E = mix(E, er * rel, wr);
    open = mix(open, op, wr);
  }
  vec3 c = col * folioAdapt(E);
  // light on the far face comes through the sheet, past the print on both sides
  vec3 Eo = airLight(chart + (front ? 1.0 : 0.0), -n0, -n0) * (1.0 - wr);
  vec3 thru = sheet * pg * far * mix(vec3(1.0), ink.rgb, ink.a) * thin;
  c += Eo * thru * transmit * (1.0 + laidK * (0.1 * laidT + 0.3 * chainT));
#else
  vec3 E = restLight(side, V, open);
  float rel = clamp(dot(n, V) / max(0.08, dot(n0, V)), 0.4, 1.7);
  vec3 c = col * folioAdapt(E * rel);
#endif
  // a glossy (coated) paper mirrors the room a little; a matte one (book wove) not at all
  float roomGloss = smoothstep(0.7, 0.3, paperRough);
  if (roomGloss > 0.0) {
    vec3 w = normalize(eye - vP);
    float rough = paperRough * (1.0 - glossMottle * (fibres.b - 0.5) * 1.4) * mix(0.74, 1.0, smoothstep(0.12, 0.6, dot(pg, vec3(0.2126, 0.7152, 0.0722))));
    float nv = clamp(dot(n, w), 0.02, 1.0);
    vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
    vec2 fab = vec2(-1.04, 1.04) * (min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y) + r.zw;
    c += roomGloss * open * folioRoomEnv(toWorld * reflect(-w, n), rough) * (0.04 * fab.x + fab.y);
  }
  gl_FragColor = vec4(folioOut(c), 1.0);
}`,
    side: THREE.DoubleSide,
    // (a leaf just lifted is all but touching the page under it: it's the one you see)
    polygonOffset: air,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
  });
}

// ------------------------------------------------------------------ page edges
/**
 * The cut edges of the leaves. `map`: a real stack of 128 leaves seen edge-on with the light that gets in between them
 * (tools/blender/edges.py); 12 cm along by 128 leaves. aEdge: distance along the leaf (cm), which leaf (counting up,
 * a different start for each side), which face (0 head, 1 tail, 2 fore-edge), how far the leaves stand apart there
 * (1: lying close).
 */
export function makeEdgeMaterial({ map, color = '#dcd9d0' }) {
  return new THREE.ShaderMaterial({
    ...lit(
      /* glsl */ `
uniform sampler2D map;
uniform vec3 color;
uniform float gilt;
uniform vec3 eye;
uniform mat3 toWorld;
uniform vec4 flameP0;
${ROOM_GLSL}
// a flame in the gold: a mark drawn out across the leaves, for along them it is burnished smooth
vec3 glint(vec3 at, vec3 light, vec3 n, vec3 w, vec3 along) {
  vec3 L = normalize(at - vP);
  vec3 h = normalize(L + w);
  vec3 a = vec3(dot(h, along) / 0.17, dot(h, cross(n, along)) / 0.34, dot(h, n));
  float d = dot(a, a);
  return light / (4.0 * max(0.12, dot(L, h) * dot(L, h)) * 0.058 * d * d);
}
void main() {
  // the stack's lines wander a little, and no stretch of it looks like the last
  float v = vEdge.y + 1.6 * (folioNoise(vec2(vEdge.x * 0.21, vEdge.y * 0.05)) - 0.5);
  vec2 uv = vec2(vEdge.x / 12.0 + floor(v / 128.0) * 0.37, v / 128.0);
  float l = texture2D(map, uv).r / 0.74;
  // sections, and leaves handled more or less
  l *= 0.94 + 0.12 * folioNoise(vec2(vEdge.x * 0.09, vEdge.y * 0.13 + 7.0));
  // where the leaves part a little, near the spine, dark shows between them
  float open = clamp(vEdge.w - 1.0, 0.0, 1.6);
  l *= 1.0 - open * 0.45 * smoothstep(0.35, 0.75, folioNoise(vec2(vEdge.y * 0.55 + 3.0, vEdge.x * 0.4)));
  // (a block of leaves in the air doesn't stand in its own shadow: jump.js)
  vec3 s = vEdge.z > 3.5 ? vec3(1.0) : leafShade(vP);
  vec3 e = litBy(s);
  vec3 c = color * l * e;
  if (gilt > 0.0) {
    // gold leaf over the cut edges, burnished: a mirror in which every section and every leaf lies a little
    // differently, so that the room and a flame show in it as streaks
    float lie = 0.75 * (folioNoise(vec2(vEdge.x * 0.045, v * 0.08 + 3.0)) - 0.5) + 0.8 * (folioNoise(vec2(vEdge.x * 0.11, v * 0.55)) - 0.5) + 0.6 * (l - 1.0);
    vec3 n = normalize(normalize(vN) + vec3(0.0, 0.0, lie));
    vec3 w = normalize(eye - vP);
    vec3 along = vEdge.z > 1.5 && vEdge.z < 2.5 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 m = folioRoomEnv(toWorld * reflect(-w, n), 0.28) * 0.68 + 0.08 * e;
    m += glint(flameP0.xyz, vF.x * s.y * flame0, n, w, along) + glint(flameP1.xyz, vF.y * s.z * beamAt(vP) * flame1, n, w, along);
    m *= vec3(0.93, 0.66, 0.28) * (0.6 + 0.4 * l);
    c = mix(c, m, gilt);
  }
  gl_FragColor = vec4(folioOut(c), 1.0);
}`,
      { ...roomUniforms, map: { value: map }, color: { value: new THREE.Color(color) }, gilt: { value: 0 } },
      'attribute vec4 aEdge;\nvarying vec4 vEdge;',
      'vEdge = aEdge;',
    ),
    side: THREE.DoubleSide,
  });
}

// ------------------------------------------------------------------ cloth, endpaper, silk
export function makeClothMaterial({ color, end = '#d9d2c1' }) {
  return new THREE.ShaderMaterial({
    ...lit(
      /* glsl */ `
uniform vec3 color;
uniform vec3 endColor;
uniform sampler2D skin;
uniform float tile;
uniform vec3 keyDir;
void main() {
  vec4 s = texture2D(skin, vCloth.xy / tile);
  vec3 N = normalize(vN);
  vec2 g = (s.rg * 2.0 - 1.0) * 1.2;
  vec3 n = normalize(N - vec3(g, 0.0));
  float rel = clamp((0.45 + dot(n, keyDir)) / (0.45 + max(0.0, dot(N, keyDir))), 0.3, 1.6);
  vec3 c = color * (1.0 + (s.b - 0.5) * 3.0) * rel;
  // the cloth is turned in over the board; the endpaper is pasted down on it, a little in from the edge
  float inn = min(vCloth.z, vCloth.w) + 0.02 * (folioNoise(vCloth.xy * 0.9) - 0.5);
  float e = smoothstep(0.29, 0.29 + max(0.008, fwidth(inn)), inn);
  float lip = 1.0 - 0.3 * smoothstep(0.24, 0.29, inn) * (1.0 - e);
  c = mix(c * lip, endColor * (0.96 + 0.08 * folioNoise(vCloth.xy * 9.0)), e);
  gl_FragColor = vec4(folioOut(c * litE()), 1.0);
}`,
      { color: { value: new THREE.Color(color) }, endColor: { value: new THREE.Color(end) }, skin: { value: dark }, tile: { value: 1 } },
      'attribute vec4 aCloth;\nvarying vec4 vCloth;',
      'vCloth = aCloth;',
    ),
    side: THREE.DoubleSide,
  });
}

/** Silk wound over a core: two colours by turns, each bead round and glossy. */
export function makeBandMaterial({ light = '#ebe3cd', deep = '#4a1d18' }) {
  return new THREE.ShaderMaterial({
    ...lit(
      /* glsl */ `
uniform vec3 silkA;
uniform vec3 silkB;
uniform vec3 keyDir;
void main() {
  float t = vEdge.x / 0.052 + sin(vEdge.y * 6.2831853) * 0.3; // the turns lean a little round the core
  float bead = fract(t);
  float w = fwidth(t);
  float two = mod(floor(t), 2.0);
  vec3 c = mix(silkA, silkB, two);
  c = mix(c, 0.5 * (silkA + silkB), smoothstep(0.5, 1.4, w));
  float round = 1.0 - (1.0 - smoothstep(0.4, 1.2, w)) * 0.55 * pow(abs(bead * 2.0 - 1.0), 3.0);
  vec3 N = normalize(vN);
  float gl = pow(max(0.0, dot(N, normalize(keyDir + vec3(0.0, -0.3, 0.8)))), 18.0) * 0.25;
  gl_FragColor = vec4(folioOut((c * round + gl) * litE()), 1.0);
}`,
      { silkA: { value: new THREE.Color(light) }, silkB: { value: new THREE.Color(deep) } },
      'attribute vec4 aEdge;\nvarying vec4 vEdge;',
      'vEdge = aEdge;',
    ),
    side: THREE.DoubleSide,
  });
}

export function makeHollowMaterial(color = '#8d8372') {
  return new THREE.ShaderMaterial({
    ...lit('uniform vec3 color;\nvoid main() { gl_FragColor = vec4(folioOut(color * litE()), 1.0); }', { color: { value: new THREE.Color(color) } }),
    side: THREE.DoubleSide,
  });
}

/**
 * The table, in the page's own colour (palette.js), in all the light there is: the day the book leaves it, and a lamp's
 * pool. Like the shelf's floor (stage.js) it is laid over the page as a veil: what it darkens, and what it adds.
 */
export function makeTableMaterial() {
  return new THREE.ShaderMaterial({
    ...lit(
      /* glsl */ `
uniform float strength;
uniform vec4 flameP0;
uniform vec3 paint;
uniform vec3 under;
uniform float black;
uniform vec4 dish[2]; // the lamps' feet: where, how wide, how much of them is there
uniform vec4 swing; // the left half on its way down: where its edge is (out from the gutter, up), half its height, how far from lying
${PAST_RIMS_GLSL}
// What of the light above gets past a cover standing up at a slant from the gutter: a soft shade that draws in and
// sharpens as the cover comes down.
float pastCover(vec3 p) {
  float x = -p.x;
  float c = (x - swing.x) / length(vec2(x - swing.x, swing.y));
  float hides = 0.5 * (x > 0.0 ? 1.0 - c : 1.0 + c);
  float over = 0.05 + clamp(x, 0.0, swing.x) * swing.y / swing.x; // how high it is above this spot
  float d = abs(p.y) - swing.z;
  return 1.0 - hides * 0.5 * (1.0 - d / length(vec2(d, over)));
}
void main() {
  // each light's part here is the share of what it would give the bare table (vE.x the room, vF the flames and the window)
  vec4 gets = vec4(vE.x, vF);
  if (swing.w > 0.0) gets = mix(gets, mix(gets, vec4(1.0), smoothstep(2.0, -2.0, vP.x)) * pastCover(vP), swing.w);
  vec3 s = leafShade(vP);
  vec3 d0 = flameP0.xyz - vP;
  vec3 d1 = flameP1.xyz - vP;
  float r0 = dot(d0, d0);
  float r1 = dot(d1, d1);
  float g0 = flameP0.w * max(0.0, d0.z) / (r0 * sqrt(r0)) * gets.y * s.y;
  float g1 = flameP1.w * max(0.0, d1.z) / (r1 * sqrt(r1)) * gets.z * s.z;
  if (g1 > 0.0) g1 *= shadeAtLamp(vP) * beamAt(vP);
  // a lamp stands in a ring of its own shade
  float ring = 1.0;
  for (int i = 0; i < 2; i++) {
    if (dish[i].w <= 0.0) continue;
    float q = length(vP.xy - dish[i].xy);
    ring *= 1.0 - 0.6 * dish[i].w * exp(-max(0.0, q / dish[i].z - 0.94) * 4.5);
    float own = mix(1.0, pastRims(i, q), dish[i].w);
    if (i == 0) g0 *= own;
    else g1 *= own;
  }
  vec3 lamps = g0 * flame0 + g1 * flame1;
  vec3 day = (0.5 * gets.x * domeK + 0.5 * gets.w * s.x * keyK) * ring;
  vec3 want = folioEase(mix(paint * (day + lamps), vec3(0.03, 0.027, 0.023) * lamps, black));
  want = mix(want * 12.92, 1.055 * pow(max(want, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, want));
  vec3 r = mix(vec3(1.0), want / max(under, vec3(1e-3)), step(1e-3, under));
  float m = min(1.0, min(r.r, min(r.g, r.b)));
  vec3 add = max(vec3(0.0), want - under * m);
  float dither = (folioHash(gl_FragCoord.xy) - 0.5) / 255.0;
  float veil = 1.0 - m;
  gl_FragColor = vec4(add + step(0.002, dot(add, vec3(1.0))) * dither, veil + step(0.002, veil) * dither) * strength;
}`,
      {
        strength: { value: 1 },
        paint: { value: new THREE.Vector3(1, 1, 1) },
        under: { value: new THREE.Vector3(1, 1, 1) },
        black: { value: 0 },
        dish: { value: [new THREE.Vector4(), new THREE.Vector4()] },
        swing: { value: new THREE.Vector4() },
        rims: roomLight.rims,
        reach: roomLight.reach,
      },
    ),
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

// ------------------------------------------------------------------ the open book's own set
export const PAGE_EDGE = new THREE.Color('#c9c5b9'); // book wove, cut edges
const SILK = ['#ebe3cd', '#4a1d18'];
/** Endpapers against the pages: a heavier stock, a little creamier. */
export const END_TINT = new THREE.Color(0.95, 0.9, 0.79);

/** A picture as a texture, one plain colour (its own average) until it has loaded. */
export function pictureFrom(url, plain, onLoad) {
  const dot = document.createElement('canvas');
  dot.width = dot.height = 1;
  const g = dot.getContext('2d');
  g.fillStyle = plain;
  g.fillRect(0, 0, 1, 1);
  const map = new THREE.CanvasTexture(dot);
  new THREE.ImageLoader().load(url, (img) => {
    map.dispose(); // (another size: the texture on the graphics chip is made anew)
    map.image = img;
    map.needsUpdate = true;
    onLoad && onLoad();
  });
  return map;
}

/** Page edges as they are when cut: 12 cm of them wide, 128 leaves high (tools/blender/edges.py). */
export function edgesPicture(aniso, onLoad) {
  const map = pictureFrom('assets/book/edges.webp', 'rgb(189, 189, 189)', onLoad);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = aniso;
  return map;
}

/** Materials for the one open book there is (openbook.js); `dressOpenBook` gives them a book's colours. */
export function openBookMaterials(map) {
  return {
    edge: makeEdgeMaterial({ map, color: PAGE_EDGE }),
    cloth: makeClothMaterial({ color: '#5c1f22' }),
    band: makeBandMaterial({ light: SILK[0], deep: SILK[1] }),
    hollow: makeHollowMaterial(),
    table: makeTableMaterial(),
  };
}

/** cloth: the binding's colour; maps: its weave (binding.bindingMaps); paper: paper.resolvePaper()'s answer. */
export function dressOpenBook(mats, { cloth, maps, paper }) {
  const c = new THREE.Color(cloth);
  const u = mats.cloth.uniforms;
  u.color.value.copy(c);
  u.skin = maps.map; // (shared: it fills in when the picture has arrived)
  u.tile.value = maps.tile;
  mats.band.uniforms.silkB.value.copy(c).multiplyScalar(0.3);
  if (!paper) return;
  mats.edge.uniforms.color.value.copy(PAGE_EDGE).multiply(paper.edgeColor);
  mats.edge.uniforms.gilt.value = paper.edge === 'gilt' ? 1 : 0;
  u.endColor.value.copy(paper.tint).multiply(END_TINT);
}
