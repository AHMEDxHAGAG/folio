// The paper itself: each type's sheet as the mill made it, fibre by fibre (tools/textures/paper.py), kept as one grey
// picture of heights. The graphics chip turns that into the maps the pages read (bookmats.js), once, when a type is
// first wanted:
//   near    the fibres, a 6.4 cm square: which way the surface tilts (RG), how high it stands (B)
//   far     what is broader than a millimetre, 20.5 cm: its tilt (RG), how thick the pulp lies (B), flecks (A: 1 none)
//   cockle  the slow waves a sheet dries into, 19 cm: their tilt (RG)
//   marks   what age and hands leave on it, 10 cm: foxing (R), grime (G), a deckled edge's line (B, read along y)

import * as THREE from 'three';

export const NEAR_CM = 6.4;
export const FAR_CM = 20.5;

const VERT = 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }';
const NEAR = `uniform highp sampler2D src;
uniform vec2 k;
float h(ivec2 p) { return texelFetch(src, ivec2((p.x + 1024) % 1024, (p.y + 1024) % 1024), 0).r; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 s = vec2(h(p + ivec2(1, 0)) - h(p - ivec2(1, 0)), h(p + ivec2(0, 1)) - h(p - ivec2(0, 1)));
  gl_FragColor = vec4(0.5 + s * k.x, h(p), 1.0);
}`;
const FAR = `uniform highp sampler2D src;
uniform vec2 k;
uniform float size;
float at(ivec2 p, int x) { return texelFetch(src, ivec2((p.x + 512) % 512 + x, (p.y + 512) % 512 + 1024), 0).r; }
vec3 sheet(ivec2 p) {
  return vec3(0.5 + k.y * vec2(at(p + ivec2(1, 0), 0) - at(p - ivec2(1, 0), 0), at(p + ivec2(0, 1), 0) - at(p - ivec2(0, 1), 0)), at(p, 512));
}
void main() {
  if (size < 600.0) {
    gl_FragColor = vec4(sheet(ivec2(gl_FragCoord.xy)), 1.0);
    return;
  }
  vec2 q = gl_FragCoord.xy * 0.5 - 0.5;
  ivec2 i = ivec2(floor(q));
  vec2 f = q - vec2(i);
  vec3 s = mix(mix(sheet(i), sheet(i + ivec2(1, 0)), f.x), mix(sheet(i + ivec2(0, 1)), sheet(i + ivec2(1, 1)), f.x), f.y);
  gl_FragColor = vec4(s, texelFetch(src, ivec2(gl_FragCoord.xy) + ivec2(1024, 0), 0).r);
}`;
// waves of several lengths, their crests mostly along the grain (up the page)
const COCKLE = `float r(vec2 p, vec2 n) { p = mod(p, n); return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wave(vec2 u, vec2 n, float s) {
  vec2 p = u * n, i = floor(p), f = p - i;
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  i += s;
  return mix(mix(r(i, n), r(i + vec2(1.0, 0.0), n), f.x), mix(r(i + vec2(0.0, 1.0), n), r(i + vec2(1.0), n), f.x), f.y);
}
float h(vec2 u) { return wave(u, vec2(6.0, 3.0), 11.0) + 0.42 * wave(u, vec2(13.0, 7.0), 41.0) + 0.16 * wave(u, vec2(29.0, 17.0), 87.0) + 0.05 * wave(u, vec2(61.0, 43.0), 5.0); }
void main() {
  vec2 u = gl_FragCoord.xy / 256.0;
  const float e = 1.0 / 256.0;
  vec2 s = vec2(h(u + vec2(e, 0.0)) - h(u - vec2(e, 0.0)), h(u + vec2(0.0, e)) - h(u - vec2(0.0, e))) / (2.0 * e);
  gl_FragColor = vec4(0.5 + s * 0.021, 0.5, 1.0);
}`;

// Foxing: rust that crept out from specks in the pulp, so a small dark heart in a wide pale stain with a frayed edge, many
// close together here and none there. Grime: blotches, drawn out a little the way a thumb rubs. A deckled edge: slow bays,
// and between them single fibres that stand out.
const MARKS = `const float N = 512.0;
float r(vec2 p, float n) { p = mod(p, n); return fract(sin(dot(p, vec2(127.1, 311.7)) + n) * 43758.5453); }
float wave(vec2 u, float n) {
  vec2 p = u * n, i = floor(p), f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(r(i, n), r(i + vec2(1.0, 0.0), n), f.x), mix(r(i + vec2(0.0, 1.0), n), r(i + vec2(1.0), n), f.x), f.y);
}
float fine(vec2 u, float n) { return 0.52 * wave(u, n) + 0.27 * wave(u + 0.37, 2.0 * n) + 0.14 * wave(u + 0.71, 4.0 * n) + 0.07 * wave(u + 0.13, 8.0 * n); }
float spots(vec2 u, float n, float often, float big) {
  vec2 p = u * n, i = floor(p);
  float v = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = i + vec2(x, y);
    float a = r(c + 0.3, n), b = r(c + 5.7, n), k = r(c + 9.1, n), w = r(c + 3.3, n);
    vec2 at = c + 0.2 + 0.6 * vec2(a, b);
    if (w > often * smoothstep(0.35, 0.75, wave(at / n, 4.0))) continue;
    float R = big * (0.25 + 0.75 * k * k);
    float d = length(p - at) * (0.75 + 0.5 * fine(u + a, 32.0)) / R;
    v = max(v, (0.55 + 0.45 * b) * (0.42 * exp(-d * d * 1.1) + 0.58 * smoothstep(0.42, 0.08, d)));
  }
  return v;
}
void main() {
  vec2 u = gl_FragCoord.xy / N;
  float fox = max(spots(u, 9.0, 0.7, 0.62), max(spots(u + 0.31, 21.0, 0.6, 0.6), 0.8 * spots(u + 0.77, 47.0, 0.5, 0.6)));
  float grime = clamp(1.9 * (0.62 * fine(vec2(u.x + 0.06 * wave(u, 6.0), u.y), 5.0) + 0.38 * fine(vec2(u.x + 2.0 * u.y, u.y), 23.0)) - 0.45, 0.0, 1.0);
  vec2 e = vec2(0.5, u.y);
  float hairs = r(vec2(floor(u.y * 512.0), 3.0), 512.0);
  float line = 0.5 + 0.75 * (wave(e, 5.0) - 0.5) + 0.42 * (wave(e + 0.2, 17.0) - 0.5) + 0.25 * (wave(e + 0.4, 61.0) - 0.5) - 0.55 * smoothstep(0.93, 1.0, hairs) + 0.1 * hairs;
  gl_FragColor = vec4(fox, grime, clamp(line, 0.0, 1.0), 1.0);
}`;

export class PaperMaps {
  /** changed: called when the paper on screen has changed. slopes(type): what one step of a picture's value is (paper.js). */
  constructor(renderer, { aniso = 4, changed = () => {}, relief }) {
    this.renderer = renderer;
    this.changed = changed;
    this.relief = relief;
    const map = (n) => {
      const t = new THREE.WebGLRenderTarget(n, n, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: Math.min(4, aniso) });
      t.texture.generateMipmaps = true;
      return t;
    };
    this.near = map(1024);
    this.far = map(512);
    this.cockle = map(256);
    this.age = map(512);
    this.pictures = new Map(); // the last few types' pictures, decoded
    this.type = null; // what the maps hold
    this.want = 'wove';
    this.cam = new THREE.Camera();
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.blank();
  }

  /** A type's picture. Offline, a type never fetched before shows book wove for now, and is tried again next time. */
  picture(type) {
    let p = this.pictures.get(type);
    this.pictures.delete(type);
    p ||= (async () => {
      const img = new Image();
      img.src = `assets/paper/${type}.webp`;
      await img.decode();
      return img;
    })();
    this.pictures.set(type, p);
    for (const old of [...this.pictures.keys()]) if (this.pictures.size > 3) this.pictures.delete(old);
    return p.catch((e) => {
      this.pictures.delete(type);
      if (type === 'wove') throw e;
      return null;
    });
  }

  /** Fetch a type's picture ahead of need (a book chosen on the shelf). */
  prepare(type = 'wove') {
    this.picture(type).catch(() => {});
  }

  /** Put a type's paper on the pages: as soon as its picture is there. */
  async use(type = 'wove') {
    this.want = type;
    if (this.type === type) return;
    try {
      const img = (await this.picture(type)) || (await this.picture('wove'));
      if (this.want === type) this.make(type, img);
    } catch {
      /* (no picture: the pages stay smooth) */
    }
  }

  /** The graphics were reset: what was drawn is gone. */
  restore() {
    const type = this.type;
    this.type = null;
    this.blank();
    if (type) this.use(this.want);
  }

  /** Smooth paper, until there is a picture. */
  blank() {
    const plain = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: 'void main() { gl_FragColor = vec4(0.5, 0.5, 0.5, 1.0); }', depthTest: false, depthWrite: false });
    this.draw(plain, this.near);
    this.draw(plain, this.far);
    plain.dispose();
    this.pass(COCKLE, {}, this.cockle);
    this.pass(MARKS, {}, this.age);
  }

  make(type, img) {
    const src = new THREE.Texture(img);
    src.flipY = false;
    src.generateMipmaps = false;
    src.minFilter = src.magFilter = THREE.NearestFilter;
    src.needsUpdate = true;
    const r = this.relief(type);
    // (full value of a tilt: 4.2 of its standard deviations)
    const k = new THREE.Vector2((0.5 * r.near) / (125 * 4.2 * r.slopeNear), (0.5 * r.far) / (800.8 * 4.2 * r.slopeFar));
    const n = r.flecks ? 1024 : 512;
    if (this.far.width !== n) this.far.setSize(n, n);
    this.pass(NEAR, { src: { value: src }, k: { value: k } }, this.near);
    this.pass(FAR, { src: { value: src }, k: { value: k }, size: { value: n } }, this.far);
    src.dispose();
    this.type = type;
    this.changed();
  }

  pass(fragmentShader, uniforms, target) {
    const m = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
    this.draw(m, target);
    m.dispose();
  }

  draw(material, target) {
    this.quad.material = material;
    const was = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quad, this.cam);
    this.renderer.setRenderTarget(was);
  }
}
