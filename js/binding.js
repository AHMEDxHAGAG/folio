// What everything on the shelf is made of: bookcloth and leather with titles and decorations stamped into them, and
// the plainer things beside them (silk, page edges, flags, labels, the plank). One shader draws them all, in the
// room's light (roomlight.js), mirroring the room where they are glossy (room.js).
//
// The cloth and the leather are real surfaces worked out thread by thread and pebble by pebble (tools/textures/
// bindings.py): their height and tone come as one grey picture, and the graphics chip makes their slopes from it once.
// An artwork's alpha says where foil or ink was stamped: the grain is pressed out there, the edge of the impression
// dips a tenth of a millimetre, and gold or copper foil (told by its colour) is metal.

import * as THREE from 'three';
import { COMMON } from './bookmats.js';
import { roomUniforms, ROOM_GLSL } from './room.js';
import { roomLight, ROOM_LIGHT_GLSL, OPEN } from './roomlight.js';

export const BINDINGS = {
  // tile, height: as bindings.py printed them (cm); relief, how much of its slope shows; tone, of its own colour;
  // rough; gloss, of what it mirrors; fuzz, the soft light on its fibres seen from the side; wear, along the edges
  cloth: { label: 'Cloth', tile: 5.4, height: 0.01942, relief: 0.8, tone: 1.5, rough: 0.72, gloss: 0.55, fuzz: 0.3, wear: 0.3 },
  leather: { label: 'Leather', tile: 6, height: 0.01647, relief: 1.05, tone: 1.05, rough: 0.37, gloss: 1, fuzz: 0, wear: 0.4 },
};
export const bindingKind = (look) => (look && BINDINGS[look.material] ? look.material : 'cloth');

/** What new books are bound in (the last "use for all books" choice). */
export function defaultBinding() {
  try {
    const k = localStorage.getItem('folio.binding');
    return BINDINGS[k] ? k : 'cloth';
  } catch {
    return 'cloth';
  }
}
export function setDefaultBinding(kind) {
  try {
    localStorage.setItem('folio.binding', kind);
  } catch {
    /* not remembered */
  }
}

// ------------------------------------------------------------------ the surfaces
const SLOPE = 1.5; // the slope a full step of the map stands for
const one = (rgba, srgb = false) => {
  const t = new THREE.DataTexture(new Uint8Array(rgba), 1, 1);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
};
const LEVEL = one([128, 128, 128, 128]);
const BLANK = one([255, 255, 255, 0], true);
const maps = {};
for (const [k, B] of Object.entries(BINDINGS)) maps[k] = { map: { value: LEVEL }, tile: B.tile };
/** A binding's surface: { map: { value: slope (rg), tone (b), height (a) }, tile (cm) }; the map arrives later. */
export const bindingMaps = (look) => maps[bindingKind(look)];

/** Load the surfaces and work out their slopes; `ready` when each is there. */
export async function loadBindings(renderer, ready) {
  const cam = new THREE.Camera();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  await Promise.all(
    Object.entries(BINDINGS).map(async ([k, B]) => {
      const src = await new THREE.TextureLoader().loadAsync(`assets/bindings/${k}.webp`).catch(() => null);
      if (!src) return; // (they stay smooth)
      src.minFilter = src.magFilter = THREE.NearestFilter;
      src.generateMipmaps = false;
      const n = src.image.width;
      const to = new THREE.WebGLRenderTarget(n, n, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 4 });
      quad.material = new THREE.ShaderMaterial({
        uniforms: { src: { value: src }, k: { value: (B.height * n) / (2 * B.tile) / SLOPE }, px: { value: 1 / n } },
        vertexShader: 'varying vec2 u;\nvoid main() { u = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: `uniform sampler2D src;
uniform float k;
uniform float px;
varying vec2 u;
float h(vec2 d) { vec2 q = fract(u + d * px); return texture2D(src, vec2(q.x, 0.5 + 0.5 * q.y)).r; }
void main() {
  vec2 g = vec2(h(vec2(1.0, 0.0)) - h(vec2(-1.0, 0.0)), h(vec2(0.0, 1.0)) - h(vec2(0.0, -1.0))) * k;
  gl_FragColor = vec4(0.5 + 0.5 * g, texture2D(src, vec2(u.x, 0.5 * u.y)).r, h(vec2(0.0)));
}`,
        depthTest: false,
        depthWrite: false,
      });
      const was = renderer.getRenderTarget();
      renderer.setRenderTarget(to);
      renderer.render(quad, cam);
      renderer.setRenderTarget(was);
      quad.material.dispose();
      src.dispose();
      maps[k].map.value = to.texture;
      if (ready) ready();
    }),
  );
}

// ------------------------------------------------------------------ the shader
const VERT = /* glsl */ `
attribute float folioOcc; // what a spine's own folds take of the light (book3d.js)
varying vec3 vP;
varying vec3 vN;
varying vec2 vUv;
varying float vOcc;
#ifdef TINTED
attribute vec3 color;
varying vec3 vTint;
#endif
#ifdef GROUND
varying vec4 vClip;
#endif
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vP = w.xyz;
  vN = mat3(modelMatrix) * normal;
  vUv = uv;
  vOcc = folioOcc;
#ifdef TINTED
  vTint = color;
#endif
  gl_Position = projectionMatrix * viewMatrix * w;
#ifdef GROUND
  vClip = gl_Position;
#endif
}`;

const FRAG = /* glsl */ `
varying vec3 vP;
varying vec3 vN;
varying vec2 vUv;
varying float vOcc;
#ifdef TINTED
varying vec3 vTint;
#endif
${COMMON}
${ROOM_GLSL}
${ROOM_LIGHT_GLSL}
uniform vec3 tint;
uniform float opacity;
uniform sampler2D art;
uniform vec2 artPx; // one of its pixels
uniform vec2 artRepeat;
uniform sampler2D skin;
uniform vec2 face; // the size of the face its uv spans (cm)
uniform float tile;
uniform vec4 feel; // relief, tone, rough, gloss
uniform vec3 more; // fuzz, wear, metal
#ifdef GROUND
varying vec4 vClip;
uniform sampler2D tShare; // the light on what the books stand on, and what it mirrors of them (stage.js)
uniform sampler2D tMirror;
uniform vec3 levels;
uniform vec4 ground;
uniform vec2 lips[3];
#endif
vec2 brdf(float f0, float r, float nv) { // the share of the room a surface mirrors (Karis)
  vec4 q = r * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a = min(q.x * q.x, exp2(-9.28 * nv)) * q.x + q.y;
  vec2 ab = vec2(-1.04, 1.04) * a + q.zw;
  return vec2(ab.x, ab.y);
}
void main() {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vP);
  vec2 cm = vUv * face;
  vec4 a = texture2D(art, vUv * artRepeat);
  vec3 base = tint * a.rgb;
#ifdef TINTED
  base *= vTint;
#endif
  vec4 s = texture2D(skin, cm / tile, 0.7); // (a little soft: threads about as wide as a pixel would shimmer)
  float stamp = 0.0;
#ifdef STAMPED
  stamp = a.a;
#endif
  // gold or copper foil is metal, any other colour a pigment
  float metal = stamp * smoothstep(0.18, 0.32, base.r) * step(base.g * 1.2, base.r) * step(base.b * 1.5, base.g);
  // (it lies over the threads and shows them, and misses the deepest gaps between them)
  float miss = metal * smoothstep(0.34, 0.14, s.a);
  metal *= 1.0 - 0.7 * miss;
  vec2 slope = (s.rg * 2.0 - 1.0) * ${SLOPE.toFixed(1)} * feel.x * (1.0 - mix(0.8, 0.42, metal) * stamp);
#ifdef STAMPED
  // the edge of an impression, no finer than what a pixel shows
  vec2 e = max(artPx, fwidth(vUv));
  vec2 d = vec2(texture2D(art, vUv + vec2(e.x, 0.0)).a - texture2D(art, vUv - vec2(e.x, 0.0)).a, texture2D(art, vUv + vec2(0.0, e.y)).a - texture2D(art, vUv - vec2(0.0, e.y)).a);
  slope -= 0.0035 * d / (2.0 * e * face);
#endif
  // the face's own directions, from how its place changes across the picture
  vec3 p1 = dFdx(vP);
  vec3 p2 = dFdy(vP);
  vec2 u1 = dFdx(cm);
  vec2 u2 = dFdy(cm);
  vec3 q2 = cross(p2, N);
  vec3 q1 = cross(N, p1);
  vec3 T = q2 * u1.x + q1 * u2.x;
  vec3 B = q2 * u1.y + q1 * u2.y;
  float k = max(dot(T, T), dot(B, B));
  vec3 n = k > 0.0 ? normalize(N - (T * slope.x + B * slope.y) * inversesqrt(k)) : N;

  base *= (1.0 + (s.b - 0.5) * 2.0 * feel.y * (1.0 - 0.8 * stamp)) * (1.0 - 0.45 * miss);
  // rubbed paler along the edges, where the grain stands proud
  vec2 rim = min(cm, face - cm);
  float worn = more.y * (1.0 - smoothstep(0.0, 0.22, min(rim.x, rim.y))) * smoothstep(0.45, 0.85, s.a) * (1.0 - stamp);
  base = mix(base, base * 1.25 + 0.03, worn);

  float shine = max(metal, more.z);
  float rough = mix(mix(feel.z, 0.55, stamp), 0.24, metal);
  vec2 gate;
  vec3 glint;
  vec3 E = roomLightAt(vP, n, N, V, max(rough, 0.3), gate, glint);
  float keep = 1.0 - vOcc;
  E *= keep;
#ifdef BY_THE_PAGE
  float strong = max(E.r, max(E.g, E.b));
  E = folioAdapt(E);
  glint *= max(E.r, max(E.g, E.b)) / max(strong, 1e-3);
#endif
#ifdef GROUND
  vec4 books = vec4(0.0);
  if (N.y > 0.05) {
    vec2 at = vClip.xy / vClip.w * 0.5 + 0.5;
    float px = 0.8 / float(textureSize(tShare, 0).y);
    for (int i = 0; i < 3; i++) if (abs(at.y - lips[i].x) < px) at.y = lips[i].x + px; // (the board's front edge is crisp)
    vec4 lay = texture2D(tShare, at);
    vec3 l0 = flameC[0] * (lay.g / 400.0);
    vec3 l1 = flameC[1].x + flameC[1].z > 0.0 ? flameC[1] * (lay.b / 400.0) * lampWay(vP) : vec3(0.0);
    vec3 on = levels * lay.r + (beamOn > 0.5 ? folioLamp(l0) + l1 : folioLamp(l0 + l1));
    float up = smoothstep(0.1, 0.9, N.y);
    glint *= mix(1.0, min(1.0, (on.r + 1e-3) / (E.r + 1e-3)), up);
    E = mix(E, on, up);
    books = vec4(texture2D(tMirror, at).rgb * on, up * min(1.0, lay.a / max(1e-3, ground.w * pow(1.0 - abs(V.y), 5.0))));
  }
#endif
  vec3 c = base * E;
  float nv = clamp(dot(N, V), 0.02, 1.0);
  c += E * (0.5 * base + 0.03) * more.x * pow(1.0 - nv, 3.0);

  // what it mirrors, as far as the neighbours leave it to be seen
  vec3 R = reflect(-V, n);
  float ar = atan(R.x, R.z + 1e-5);
  float seen = smoothstep(gate.x - 0.2, gate.x + 0.2, ar) * (1.0 - smoothstep(gate.y - 0.2, gate.y + 0.2, ar)) * keep;
  vec3 mirror = folioRoomEnv(R, rough) * mix(0.25, 1.0, seen);
#ifdef GROUND
  mirror = mix(mirror, books.rgb, books.a);
#endif
  vec2 f = brdf(0.04, rough, nv);
  c += (mirror * (0.04 * f.x + f.y) + 0.04 * glint) * mix(feel.w, 0.45, stamp) * (1.0 - shine);
  if (shine > 0.0) c = mix(c, base * (0.58 * E + 0.8 * mirror + 1.2 * glint), shine);
  gl_FragColor = vec4(folioOut(c), opacity);
}`;

/**
 * A material for something on the shelf.
 * @param binding 'cloth' | 'leather' | null (plain)
 * @param color   its colour (multiplies `map`)
 * @param map     its artwork; `stamped`: whose alpha says where it was pressed in
 * @param face    the size its uv spans, in centimetres
 * @param gates   what stands beside it (roomlight.makeGates)
 * @param ground  the uniforms of the ground (stage.js), for what lies on it: it takes the books' shade from there
 * @param byThePage it lies on the open book: beside a lamp the eye adjusts to it as to the page
 */
export function makeSkin({ binding = null, color = 0xffffff, map = null, stamped = false, repeat = [1, 1], face = [16, 24], rough = 0.8, gloss = 0.6, metal = 0, wear = false, tinted = false, opacity = 1, gates = OPEN, ground = null, byThePage = false } = {}) {
  const u = {
    ...roomUniforms,
    ...roomLight,
    ...gates,
    ...(ground && { tShare: ground.tShare, tMirror: ground.tMirror, levels: ground.levels, ground: ground.ground, lips: ground.lips }),
    tint: { value: new THREE.Color(color) },
    opacity: { value: opacity },
    art: { value: map || BLANK },
    artPx: { value: new THREE.Vector2(1 / 768, 1 / 1024) },
    artRepeat: { value: new THREE.Vector2(...repeat) },
    skin: { value: LEVEL },
    tile: { value: 1 },
    face: { value: new THREE.Vector2(...face) },
    feel: { value: new THREE.Vector4(0, 0, rough, gloss) },
    more: { value: new THREE.Vector3(0, 0, metal) },
  };
  const m = new THREE.ShaderMaterial({ uniforms: u, vertexShader: VERT, fragmentShader: FRAG, defines: { ...(tinted && { TINTED: 1 }), ...(stamped && { STAMPED: 1 }), ...(ground && { GROUND: 1 }), ...(byThePage && { BY_THE_PAGE: 1 }) }, transparent: opacity < 1, depthWrite: opacity >= 1 });
  m.userData.wear = wear;
  Object.defineProperty(m, 'color', { get: () => u.tint.value }); // (as three's own materials have it)
  if (binding) setBindingKind(m, binding);
  return m;
}

/** Put a material into cloth or leather. */
export function setBindingKind(m, kind) {
  if (m.userData.kind === kind) return;
  m.userData.kind = kind;
  const B = BINDINGS[kind];
  const u = m.uniforms;
  u.skin = maps[kind].map; // (shared: it fills in when the picture has arrived)
  u.tile.value = B.tile;
  u.feel.value.set(B.relief, B.tone, B.rough, B.gloss);
  u.more.value.set(B.fuzz, m.userData.wear ? B.wear : 0, 0);
}

/** Set (or clear) the artwork of a material. */
export function setBindingArt(m, tex) {
  m.uniforms.art.value = tex || BLANK;
  if (tex && tex.image) m.uniforms.artPx.value.set(1 / tex.image.width, 1 / tex.image.height);
}
