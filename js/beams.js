// The patch of light a window throws, as it is this moment: leaves moving in front of the sun, rain running down the
// glass. The layers are worked out ahead (tools/textures/light.py), each blurred as the sun's own disc blurs a thing at
// its distance; here the graphics chip moves them and puts them together, a small picture a few times a second.

import * as THREE from 'three';
import { roomLight } from './roomlight.js';

const VERT = 'varying vec2 u;\nvoid main() { u = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const FRAG = {
  sun: `uniform sampler2D map;
uniform float t;
uniform float live;
uniform float flip;
varying vec2 u;
float n(float x) { float i = floor(x); float f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(fract(sin(i * 12.99) * 437.58), fract(sin((i + 1.0) * 12.99) * 437.58), f) - 0.5; }
void main() {
  vec2 p = vec2(flip > 0.0 ? 1.0 - u.x : u.x, u.y);
  // twigs hang from the corner: the further out, the more the breeze moves them
  float r = length(p - vec2(0.05, 1.0));
  vec2 a = live * r * (vec2(n(t * 0.45), n(t * 0.37 + 9.0)) * 0.06 + 0.008 * vec2(sin(t * 1.9 + p.y * 9.0), sin(t * 1.4 + p.x * 8.0)));
  vec2 b = live * (vec2(n(t * 0.28 + 30.0), n(t * 0.24 + 50.0)) * 0.05 + 0.006 * vec2(sin(t * 1.1 + p.y * 7.0), sin(t * 0.9 + p.x * 6.0)));
  float near = texture2D(map, clamp(p + a, 0.003, 0.997)).g;
  float far = texture2D(map, clamp(p + b, 0.003, 0.997)).b;
  gl_FragColor = vec4(vec3(texture2D(map, p).r * mix(1.0, near, 0.92) * mix(1.0, far, 0.6)), 1.0);
}`,
  rain: `uniform sampler2D map;
uniform float t;
uniform float live;
uniform float flip;
varying vec2 u;
void main() {
  vec2 p = vec2(flip > 0.0 ? 1.0 - u.x : u.x, u.y);
  float drops = texture2D(map, p).g - 0.5;
  float run = texture2D(map, p + vec2(0.0, t * 0.05)).b + texture2D(map, p * vec2(1.0, 0.9) + vec2(0.37, t * 0.083 + 0.4)).b - 1.0;
  gl_FragColor = vec4(vec3(texture2D(map, p).r * clamp(0.93 + min(1.0, live) * (0.3 * drops + 0.42 * run), 0.0, 1.0)), 1.0);
}`,
};

export class Beams {
  constructor(app) {
    this.app = app;
    this.layers = {}; // light id → its layers' texture, or 'loading'
    this.target = new THREE.WebGLRenderTarget(256, 256, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.cam = new THREE.Camera();
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.mats = {};
    this.shown = '';
    roomLight.beamT.value = this.target.texture;
  }

  /** Bring the pattern up to date for this light (just before a frame is drawn). */
  render(renderer, light) {
    const map = this.layers[light.id];
    if (!map) this.load(renderer, light.id);
    if (!map || map === 'loading') return;
    const live = light.lively;
    const now = `${light.id}${light.side}${live > 0.01 ? Math.floor(light.time * 16) : live}`;
    if (now === this.shown) return;
    this.shown = now;
    const m = (this.mats[light.id] ||= new THREE.ShaderMaterial({ uniforms: { map: { value: map }, t: { value: 0 }, live: { value: 1 }, flip: { value: -1 } }, vertexShader: VERT, fragmentShader: FRAG[light.id], depthTest: false, depthWrite: false }));
    m.uniforms.t.value = light.time;
    m.uniforms.live.value = live;
    m.uniforms.flip.value = light.side;
    this.draw(renderer, m, this.target);
  }

  /** The graphics were reset: what was drawn is gone. */
  restore() {
    this.layers = {};
    for (const m of Object.values(this.mats)) m.dispose();
    this.mats = {};
    this.shown = '';
  }

  draw(renderer, material, target) {
    this.quad.material = material;
    const was = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.render(this.quad, this.cam);
    renderer.setRenderTarget(was);
  }

  /** The three layers come as one grey picture, one under the other: into one texture's three colours. */
  async load(renderer, id) {
    this.layers[id] = 'loading';
    const src = await new THREE.TextureLoader().loadAsync(`assets/light/${id}.webp`).catch(() => null);
    if (!src) return; // (no light through it, then: the room's own is left)
    src.minFilter = src.magFilter = THREE.NearestFilter;
    src.generateMipmaps = false;
    const n = src.image.width;
    const to = new THREE.WebGLRenderTarget(n, n, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
    const m = new THREE.ShaderMaterial({
      uniforms: { src: { value: src } },
      vertexShader: VERT,
      fragmentShader: 'uniform sampler2D src;\nvarying vec2 u;\nfloat at(float k) { return texture2D(src, vec2(u.x, (2.0 - k + u.y) / 3.0)).r; }\nvoid main() { gl_FragColor = vec4(at(0.0), at(1.0), at(2.0), 1.0); }',
      depthTest: false,
      depthWrite: false,
    });
    this.draw(renderer, m, to);
    m.dispose();
    src.dispose();
    this.layers[id] = to.texture;
    this.app.invalidate();
  }
}
