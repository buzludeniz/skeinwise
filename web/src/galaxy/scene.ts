// The Galaxy view's renderer: the record as two galaxies colliding in deep space, every entry a star, a black hole at
// each core. Loaded on demand by GalaxyView, so the rest of the app never pays for it. The physics is model.ts's: the
// stars move on the CPU, a fixed step at a time, and their places go to the GPU each frame as one buffer.
//
// What is drawn, back to front, in few draw calls: the sky (a faint nebula, made once on the GPU into a texture, and a
// deep field of distant stars), each core's glow, and the stars, as glowing points added together. That goes to an
// offscreen picture, which one more pass bends round the black holes (a lens, as gravity bends light round a heavy
// mass) and softens where light piles up, so a dense core glows rather than clipping to a flat white. Last come the black
// holes themselves: a dark horizon, a thin bright photon ring, and a swirling accretion disk, brighter on the side that
// turns towards the camera, with the back of the disk bent up over the horizon.
//
// Colours are the view's CSS variables (galaxyVars in themes.ts), passed straight to the shaders as neural/scene.ts
// does, so restyle() follows the app's theme. Space stays dark in every theme. With Reduce motion on, or on a software
// renderer, the scene holds one still frame from the middle of the first collision, found by running the physics ahead
// a slice at a time between frames, so the page never waits long on it. Pause (setPaused) stops the motion where it
// is. A new copy of the record with the same stars (a title, an area or a date changed) keeps the collision, its clock
// and the camera; only a record whose stars changed starts it again. On a slow machine the quality steps down, and
// back up when the frames have room again (?adaptive=0 turns that off).

import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DynamicDrawUsage,
  HalfFloatType,
  LinearFilter,
  LinearSRGBColorSpace,
  Matrix4,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Spherical,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  apart,
  buildGas,
  cycleSeconds,
  cycleSeed,
  encounter,
  FADE_IN_SECONDS,
  FADE_OUT_SECONDS,
  MERGED_APART,
  modelChange,
  seeded,
  sharesOf,
  startSim,
  STEPS_PER_SECOND,
  stepSim,
  STILL_SECONDS,
  type Encounter,
  type GalaxyModel,
  type GalaxySim,
} from './model.ts';

// ---------------------------------------------------------------------------------------------------------------
// Shaders.

/** 3D value noise and fractal noise, for the nebula. */
const NOISE_GLSL = /* glsl */ `
  float hash3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise3(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 6; i++) { s += a * noise3(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; } return s; }`;

const quadVertex = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// The nebula, made once into a texture laid out by longitude and latitude: two clouds and a dust that darkens them,
// gathered along a band across the sky like the Milky Way's. Its colours are applied when the sky is drawn.
const nebulaFragment = /* glsl */ `
  varying vec2 vUv;
  ${NOISE_GLSL}
  void main() {
    float lon = (vUv.x - 0.5) * 6.2831853, lat = (vUv.y - 0.5) * 3.1415927;
    vec3 d = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
    float band = exp(-pow(dot(d, normalize(vec3(0.35, 1.0, 0.25))) / 0.42, 2.0));
    float a = smoothstep(0.42, 0.86, fbm(d * 2.3 + 4.1)) * (0.25 + 0.75 * band);
    float b = smoothstep(0.48, 0.9, fbm(d * 3.4 + 11.7)) * (0.2 + 0.8 * band);
    float dust = smoothstep(0.5, 0.78, fbm(d * 6.0 + 2.3)) * band;
    gl_FragColor = vec4(a, b, dust, band);
  }`;

const skyVertex = /* glsl */ `
  varying vec3 vDir;
  void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const skyFragment = /* glsl */ `
  uniform sampler2D tNebula; uniform vec3 uSpace, uNebula, uNebula2; uniform float uFade;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.1415927 + 0.5);
    vec4 n = texture2D(tNebula, uv);
    vec3 col = uSpace + uNebula * n.r * 0.9 + uNebula2 * n.g * 0.7 + mix(uNebula, vec3(1.0), 0.4) * n.a * 0.05;
    col *= 1.0 - 0.6 * n.b;
    gl_FragColor = vec4(col, 1.0);
  }`;

// The distant stars: fixed sizes on the screen, a few blue-white, a few orange, twinkling a little.
const fieldVertex = /* glsl */ `
  attribute vec4 aField; // size, brightness, warmth (-1 blue to 1 orange), twinkle seed
  uniform float uDpr, uTime, uMotion;
  varying vec3 vCol; varying float vA;
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aField.x * uDpr;
    float tw = 1.0 - 0.35 * uMotion * (0.5 + 0.5 * sin(uTime * (0.6 + aField.w * 2.0) + aField.w * 50.0));
    vCol = aField.z > 0.0 ? mix(vec3(1.0), vec3(1.0, 0.78, 0.55), aField.z) : mix(vec3(1.0), vec3(0.7, 0.82, 1.0), -aField.z);
    vA = aField.y * tw;
  }`;

const fieldFragment = /* glsl */ `
  varying vec3 vCol; varying float vA;
  void main() {
    vec2 d = gl_PointCoord * 2.0 - 1.0; float r2 = dot(d, d); if (r2 > 1.0) discard;
    gl_FragColor = vec4(vCol * vA * exp(-r2 * 4.0), 1.0);
  }`;

// The entries' stars. Colour: the galaxy's range, by arm; younger stars whiter, bigger and brighter. With something
// lit, the lit stars take the accent at its brightest and grow, and the rest dim.
const starVertex = /* glsl */ `
  attribute vec4 aStar; // place along the galaxy's colour range (its arm), galaxy, brightness, twinkle seed
  attribute float aLit;
  uniform vec3 uA, uA2, uB, uB2, uLit;
  uniform float uProj, uSize, uGain, uDim, uFade, uTime, uDpr, uMotion, uMaxSize;
  varying vec3 vCol; varying float vA;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float bright = aStar.z, lit = aLit * uDim;
    vec3 base = aStar.y < 0.5 ? mix(uA, uA2, aStar.x) : mix(uB, uB2, aStar.x);
    base = mix(base, vec3(1.0), 0.3 * bright);
    vCol = mix(base, uLit, lit);
    float tw = 1.0 - 0.22 * uMotion * (0.5 + 0.5 * sin(uTime * (1.3 + aStar.w * 2.6) + aStar.w * 40.0));
    float a = (0.4 + 0.6 * bright) * tw * uGain;
    a *= mix(1.0, 0.16, uDim) + lit * 2.2;
    float size = uSize * (0.7 + 0.9 * bright) * (1.0 + 1.4 * lit) * uDpr;
    float px = size * uProj / max(0.05, -mv.z);
    // Under a pixel, a star keeps its light by fading rather than shrinking further.
    a *= clamp(px / (1.6 * uDpr), 0.25, 1.0);
    gl_PointSize = clamp(px, 1.6 * uDpr, uMaxSize * uDpr);
    vA = a * uFade;
  }`;

const starFragment = /* glsl */ `
  uniform float uHalo;
  varying vec3 vCol; varying float vA;
  void main() {
    vec2 d = gl_PointCoord * 2.0 - 1.0; float r2 = dot(d, d); if (r2 > 1.0) discard;
    float light = exp(-r2 * 10.0) + uHalo * exp(-r2 * 3.0) * 0.3;
    gl_FragColor = vec4(vCol * light * vA, 1.0);
  }`;

// The glow between the stars (buildGas in model.ts): big, faint, soft sprites in each galaxy's colours that add up to
// the milky light of a disk and its tails, and here and there a small bright knot where new stars would be forming.
// Each sprite keeps its brightness as it grows on the screen, so the light of an area holds as the camera comes closer.
const gasVertex = /* glsl */ `
  attribute vec4 aGas; // place along the galaxy's colour range, galaxy (+2 for a knot), size, brightness
  uniform vec3 uA, uA2, uB, uB2, uCore, uKnot;
  uniform float uProj, uGasSize, uGasGain, uDim, uFade, uDpr, uGasMax;
  uniform vec4 uCoreAt[2]; // each core's place, and its disk's radius
  uniform float uInner; // the part of a disk's radius its bulge's glow takes over in
  varying vec3 vCol; varying float vA; varying float vKnot;
  void main() {
    float near = 1e3;
    for (int k = 0; k < 2; k++) near = min(near, length(position - uCoreAt[k].xyz) / max(uCoreAt[k].w, 0.001));
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float knot = step(1.5, aGas.y);
    float g = aGas.y - 2.0 * knot;
    vec3 base = g < 0.5 ? mix(uA, uA2, aGas.x) : mix(uB, uB2, aGas.x);
    vCol = mix(mix(base, uCore, 0.22), uKnot, knot);
    float px = uGasSize * aGas.z * (1.0 - 0.72 * knot) * uDpr * uProj / max(0.05, -mv.z);
    gl_PointSize = clamp(px, 1.5 * uDpr, uGasMax * uDpr);
    // Faint in the core, where the bulge's glow is, and fading far out, where the gas thrown off thins to nothing.
    float place = (0.12 + 0.88 * smoothstep(0.1 * uInner, uInner, near)) * (1.0 - 0.8 * smoothstep(1.5, 3.4, near));
    // A sprite swollen on the screen (gas close to the camera) fades rather than smearing over the view.
    float swell = clamp(1.0 - (px / uDpr - 90.0) / 140.0, 0.0, 1.0);
    vA = aGas.w * uGasGain * (1.0 + 5.0 * knot) * mix(1.0, 0.3, uDim) * uFade * place * swell;
    vKnot = knot;
  }`;

const gasFragment = /* glsl */ `
  varying vec3 vCol; varying float vA; varying float vKnot;
  void main() {
    vec2 d = gl_PointCoord * 2.0 - 1.0; float r2 = dot(d, d); if (r2 > 1.0) discard;
    float light = mix(exp(-r2 * 3.2), exp(-r2 * 7.0), vKnot) * (1.0 - r2);
    gl_FragColor = vec4(vCol * light * vA, 1.0);
  }`;

// A billboard about a point, in view space: used for the cores' glow and for the black holes.
const billboardVertex = /* glsl */ `
  attribute vec2 aCorner; attribute vec4 aInfo; attribute vec4 aInfo2;
  varying vec2 vP; varying vec4 vInfo; varying vec4 vInfo2;
  void main() {
    vInfo = aInfo; vInfo2 = aInfo2; vP = aCorner;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    mv.xy += aCorner * aInfo.x;
    gl_Position = projectionMatrix * mv;
  }`;

// A core's glow: the bulge's light, too many old stars to draw one by one. aInfo: half size, strength.
const glowFragment = /* glsl */ `
  uniform vec3 uCore; uniform float uFade;
  varying vec2 vP; varying vec4 vInfo; varying vec4 vInfo2;
  void main() {
    float r2 = dot(vP, vP); if (r2 > 1.0) discard;
    float light = exp(-r2 * 30.0) * 0.4 + exp(-r2 * 7.0) * 0.16 + (1.0 - r2) * 0.02;
    gl_FragColor = vec4(mix(uCore, vInfo2.rgb, 0.35) * light * vInfo.y * uFade, 1.0);
  }`;

// A black hole, in units of its horizon's (shadow's) radius. aInfo: half size, tilt of the disk's long axis on the
// screen, how open the disk looks (1 face on, 0 edge on), which side of the disk is nearer (+1 or -1). aInfo2: strength
// (fades with the cycle), flash (when two become one).
const EXTENT = 7.0;
const holeFragment = /* glsl */ `
  uniform vec3 uDisk, uCore; uniform float uTime, uMotion;
  varying vec2 vP; varying vec4 vInfo; varying vec4 vInfo2;
  float band(float x, float a, float b, float soft) { return smoothstep(a - soft, a + soft, x) * (1.0 - smoothstep(b - soft * 3.0, b + soft * 3.0, x)); }
  void main() {
    vec2 p = vP * ${EXTENT.toFixed(1)};
    float r = length(p);
    if (r > ${EXTENT.toFixed(1)}) discard;
    float c = cos(vInfo.y), s = sin(vInfo.y);
    vec2 q = vec2(c * p.x + s * p.y, -s * p.x + c * p.y);
    float open = max(vInfo.z, 0.12);
    // The disk, seen tilted: radius and angle in its own plane.
    float rho = length(vec2(q.x, q.y / open));
    float ang = atan(q.y / open, q.x);
    float spin = uTime * uMotion;
    float w = spin * 1.6 * pow(max(rho, 1.0) / 2.2, -1.5);
    float swirl = 0.62 + 0.38 * sin(ang * 3.0 - w + rho * 3.1) * (0.7 + 0.3 * sin(ang * 8.0 - w * 1.4 + rho * 9.0 + 1.3));
    // Light from the side turning towards the camera is brighter and bluer, the other side dimmer and redder.
    float dop = clamp(1.0 + 0.62 * cos(ang), 0.25, 2.0);
    float beam = dop * dop * dop / 2.4;
    float heat = 1.0 - smoothstep(1.6, 5.4, rho);
    vec3 hot = mix(uDisk, vec3(1.0, 0.97, 0.93), 0.32 * heat);
    vec3 col = mix(hot * vec3(1.0, 0.72, 0.5), mix(hot, vec3(0.85, 0.92, 1.0), 0.35), clamp(beam * 0.7, 0.0, 1.0));
    float disk = band(rho, 1.75, 4.9, 0.12) * swirl * beam * (0.55 + 0.45 * heat);
    // The near half of the disk passes in front of the horizon; the far half is hidden behind it, but its light is bent
    // up and over the top as a ring hugging the horizon.
    float near = step(0.0, q.y * vInfo.w);
    float hidden = (1.0 - near) * (1.0 - smoothstep(0.98, 1.04, r));
    disk *= 1.0 - hidden;
    float bent = exp(-pow((r - 1.32) / 0.2, 2.0)) * (0.5 + 0.5 * clamp(-q.y * vInfo.w / max(r, 0.001) + 0.4, 0.0, 1.0));
    bent *= 0.75 * (0.75 + 0.25 * sin(atan(p.y, p.x) * 5.0 + spin * 2.4));
    float ring = exp(-pow((r - 1.05) / 0.04, 2.0)) * (1.4 + 2.5 * vInfo2.y);
    float glow = 0.16 / (1.0 + 0.5 * r * r) * (1.0 - smoothstep(4.0, 7.0, r));
    vec3 light = col * disk * 0.46 + mix(uDisk, vec3(1.0), 0.6) * (bent + ring) + mix(uCore, uDisk, 0.5) * glow * (1.0 + 2.0 * vInfo2.y);
    // Softly clipped, so the disk's swirl and its brighter side show rather than a flat white.
    light = 1.0 - exp(-light * 1.05);
    // The horizon: dark, so it hides the stars behind it, but the disk's near half still shows in front of it.
    float shadow = 1.0 - smoothstep(0.97, 1.03, r);
    float cover = shadow * (1.0 - clamp(disk * near * 2.0, 0.0, 1.0));
    gl_FragColor = vec4(light * vInfo2.x, cover * vInfo2.x);
  }`;

// The last pass: the picture bent round each black hole as a lens would (a point mass sends light from behind it to a
// ring round it), then light that piled up softened rather than clipped.
const lensFragment = /* glsl */ `
  uniform sampler2D tScene; uniform vec2 uRes; uniform vec4 uHole[2]; uniform vec3 uSpace; uniform float uLens, uExposure;
  varying vec2 vUv;
  void main() {
    vec2 px = vUv * uRes;
    vec2 src = px;
    for (int i = 0; i < 2; i++) {
      // A hole that is off (merged into the other, or out of view) bends nothing.
      if (uHole[i].w <= 0.0) continue;
      vec2 d = px - uHole[i].xy * uRes;
      float r2 = max(dot(d, d), 1.0);
      float e = uHole[i].z * uLens;
      src -= d * (e * e / r2) * smoothstep(uHole[i].w * 0.9, uHole[i].w * 1.6, sqrt(r2));
    }
    vec2 uv = src / uRes;
    vec3 hdr = (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? uSpace : texture2D(tScene, uv).rgb;
    vec3 base = min(hdr, uSpace);
    // Light that piles up is compressed by its brightest channel, so a dense core keeps its colour; only the very
    // brightest washes towards white, as it does on film.
    vec3 add = max(hdr - base, 0.0);
    float L = max(max(add.r, add.g), add.b);
    float Lm = 1.0 - exp(-L * uExposure);
    vec3 mapped = add * (Lm / max(L, 1e-5));
    mapped = mix(mapped, vec3(Lm), smoothstep(2.0, 9.0, L) * 0.42);
    vec3 col = base + mapped * (1.0 - base);
    gl_FragColor = vec4(col, 1.0);
  }`;

// ---------------------------------------------------------------------------------------------------------------
// Colours.

const colourProbe = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
function cssColour(value: string, fallback = '#888888'): Color {
  let s = fallback;
  if (colourProbe) {
    colourProbe.fillStyle = fallback;
    colourProbe.fillStyle = value || fallback;
    s = String(colourProbe.fillStyle);
  }
  const c = new Color();
  const hex = /^#([0-9a-f]{6})$/i.exec(s);
  if (hex) {
    const n = parseInt(hex[1]!, 16);
    return c.setRGB(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, LinearSRGBColorSpace);
  }
  const rgb = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(s);
  if (rgb) return c.setRGB(Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255, LinearSRGBColorSpace);
  return c.setRGB(0.5, 0.5, 0.5, LinearSRGBColorSpace);
}

const THEME_KEYS = ['space', 'nebula', 'nebula2', 'star-a', 'star-a2', 'star-b', 'star-b2', 'core', 'disk', 'knot', 'lit'] as const;
type Palette = Record<(typeof THEME_KEYS)[number], Color>;
function readPalette(el: Element): Palette {
  const cs = getComputedStyle(el);
  const t = {} as Palette;
  for (const k of THEME_KEYS) t[k] = cssColour(cs.getPropertyValue(`--${k}`).trim());
  return t;
}

// ---------------------------------------------------------------------------------------------------------------
// The scene.

export interface GalaxySceneOptions {
  /** The stage: the canvas, the tip and the galaxies' names are inside it, and the view's panels float over it. */
  stage: HTMLElement;
  canvas: HTMLCanvasElement;
  tip: HTMLElement;
  /** The two galaxies' names, placed beside their cores. */
  names: [HTMLElement, HTMLElement];
  /** The tip's two lines for an entry. */
  describe(entry: number, match: boolean): [string, string];
  onOpen(entry: number): void;
  onLost(): void;
  /** Whether the motion is paused, and whether it can play at all (not on a software renderer): called as the scene
   * starts and whenever either changes. */
  onMotion?(state: { paused: boolean; canPlay: boolean }): void;
}

export interface GalaxyStats {
  stars: number;
  calls: number;
  pixelRatio: number;
  quality: number;
  frameMsAvg: number;
  /** Average time the physics took a frame, in ms. */
  physicsMs: number;
  frames: number;
  renderer: string;
  cycle: number;
  /** Seconds into the cycle, and how long it runs. */
  seconds: number;
  cycleSeconds: number;
  /** How far apart the cores are, and whether their black holes are one yet. */
  apart: number;
  merged: boolean;
  /** Holding still: paused (Pause, or Reduce motion), or on a software renderer. */
  still: boolean;
  /** Paused by Pause or by Reduce motion. */
  paused: boolean;
  /** Making the still frame, a slice at a time. */
  building: boolean;
  /** The longest slice the last still frame took, and how long the last setModel took, in ms. */
  buildSliceMs: number;
  setModelMs: number;
  /** How far the cycle has faded in (0 to 1). */
  fade: number;
  /** Whether the camera still frames the light itself (until a drag or a zoom, and again after Fit), and turns. */
  framing: boolean;
  turning: boolean;
  /** How many models the scene has been given, and what the last one changed (modelChange). */
  models: number;
  change: 'none' | 'places' | 'shape';
  lens: boolean;
  lit: number;
  /** How far the camera is from the centre. */
  distance: number;
}

export interface GalaxyScene {
  setModel(model: GalaxyModel): void;
  setLight(ids: Set<number> | null): void;
  /** Space the panels take at the top and right, so the collision centres in what is left. */
  setInsets(top: number, right: number): void;
  /** Frames the whole scene from the usual angle, as a double-click does, and lets the camera frame itself again. */
  fit(): void;
  /** Pauses the motion where it is, or plays it on from there. */
  setPaused(paused: boolean): void;
  /** Reads the colours from the stage again, after the app's theme changed. */
  restyle(): void;
  /** Runs the current cycle on to this many seconds in (for screenshots and tests). */
  seek(seconds: number): void;
  /** Each star in view as [entry, x, y], in CSS pixels on the canvas (for tests). */
  onScreen(): [number, number, number][];
  stats(): GalaxyStats;
  dispose(): void;
}

declare global {
  interface Window {
    skeinwiseGalaxy?: { ready: boolean; webgl: boolean } & Partial<Pick<GalaxyScene, 'stats' | 'seek' | 'fit' | 'onScreen' | 'setPaused'>>;
  }
}

const FOV = 38;
/** The scene's radius that Fit frames: the galaxies swing out about this far between passes. */
const FIT_R = 6.4;
/** The least the scene frames when it frames itself: the merged galaxy, settled, fills the view about this far out. */
const FRAME_MIN = 2.6;
const VIEW = { el: 46, az: 28 };
/** After Fit, how long the scene holds the view it framed before it turns again. */
const RESUME_MS = 6000;
/** Distant stars. */
const FIELD = 3600;
/** A black hole's horizon, in the simulation's units, before and after the two become one. */
const HOLE_R = 0.085;
const HOLE_R_MERGED = 0.13;
/** The glow's particles: more for a small record, whose stars alone would leave the disks sparse. */
const gasFor = (stars: number) => Math.round(Math.min(7000, Math.max(2500, 7000 - 0.2 * stars)));

/** Starts the scene, or returns null when the browser has no WebGL2 (the view then shows its fallback card). */
export function createGalaxyScene(o: GalaxySceneOptions): GalaxyScene | null {
  const { stage, canvas, tip, names } = o;
  const params = new URLSearchParams(location.search);
  const ADAPTIVE = params.get('adaptive') !== '0';
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  // Paused starts as the system asks, follows it when it changes, and Pause (or P) sets it in between.
  let paused = motionQuery.matches;
  let still = paused;

  let renderer: WebGLRenderer;
  try {
    if (!window.WebGL2RenderingContext) return null;
    renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
  } catch {
    return null;
  }
  renderer.outputColorSpace = LinearSRGBColorSpace;
  renderer.autoClear = true;
  // The draw calls are counted over a whole frame's passes, not only its last.
  renderer.info.autoReset = false;
  const gl = renderer.getContext();
  const maxPoint = (gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array | null)?.[1] || 64;
  const floatTarget = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');

  const pal = readPalette(stage);
  const uTime = { value: 0 };
  const uDpr = { value: 1 };
  const uMotion = { value: still ? 0 : 1 };
  const uFade = { value: 1 };
  const uProj = { value: 1000 };

  // ---- The sky: the nebula, made once, and the distant stars. Both follow the camera, so they sit infinitely far.
  const nebulaTarget = new WebGLRenderTarget(1024, 512, { type: UnsignedByteType, depthBuffer: false, magFilter: LinearFilter, minFilter: LinearFilter });
  {
    const genScene = new Scene();
    const gen = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({ vertexShader: quadVertex, fragmentShader: nebulaFragment, depthTest: false, depthWrite: false }));
    gen.frustumCulled = false;
    genScene.add(gen);
    renderer.setRenderTarget(nebulaTarget);
    renderer.render(genScene, new OrthographicCamera(-1, 1, 1, -1, 0, 1));
    renderer.setRenderTarget(null);
    gen.geometry.dispose();
    (gen.material as ShaderMaterial).dispose();
  }
  const scene = new Scene();
  const skyMat = new ShaderMaterial({
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    side: BackSide,
    depthTest: false,
    depthWrite: false,
    uniforms: { tNebula: { value: nebulaTarget.texture }, uSpace: { value: pal.space }, uNebula: { value: pal.nebula }, uNebula2: { value: pal.nebula2 }, uFade },
  });
  const skyGeo = new SphereGeometry(80, 48, 24);
  const sky = new Mesh(skyGeo, skyMat);
  sky.renderOrder = 0;
  sky.frustumCulled = false;
  scene.add(sky);

  const fieldGeo = new BufferGeometry();
  {
    const r = seeded(20240611);
    const pos = new Float32Array(FIELD * 3);
    const info = new Float32Array(FIELD * 4);
    const bandAxis = new Vector3(0.35, 1, 0.25).normalize();
    for (let i = 0; i < FIELD; i++) {
      // Uniform on the sphere, with a third of them pulled towards the nebula's band.
      let v = new Vector3();
      for (let tries = 0; tries < 6; tries++) {
        const z = 2 * r() - 1;
        const a = 2 * Math.PI * r();
        v = new Vector3(Math.sqrt(1 - z * z) * Math.cos(a), z, Math.sqrt(1 - z * z) * Math.sin(a));
        if (i % 3 || Math.abs(v.dot(bandAxis)) < 0.3) break;
      }
      v.multiplyScalar(70);
      pos.set([v.x, v.y, v.z], i * 3);
      const m = r() ** 5; // most are faint, a few bright
      info.set([1.2 + m * 2.6, 0.18 + m * 0.75, r() < 0.2 ? r() : r() < 0.25 ? -r() : 0, r()], i * 4);
    }
    fieldGeo.setAttribute('position', new BufferAttribute(pos, 3));
    fieldGeo.setAttribute('aField', new BufferAttribute(info, 4));
  }
  const fieldMat = new ShaderMaterial({
    vertexShader: fieldVertex,
    fragmentShader: fieldFragment,
    transparent: true,
    blending: AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    uniforms: { uDpr, uTime, uMotion },
  });
  const field = new Points(fieldGeo, fieldMat);
  field.renderOrder = 1;
  field.frustumCulled = false;
  scene.add(field);

  // ---- The cores' glow: two billboards, one per core.
  const quadGeo = (n: number) => {
    const g = new BufferGeometry();
    const corner = new Float32Array(n * 8);
    const index: number[] = [];
    for (let k = 0; k < n; k++) {
      corner.set([-1, -1, 1, -1, 1, 1, -1, 1], k * 8);
      index.push(k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3);
    }
    g.setAttribute('position', new BufferAttribute(new Float32Array(n * 12), 3).setUsage(DynamicDrawUsage));
    g.setAttribute('aCorner', new BufferAttribute(corner, 2));
    g.setAttribute('aInfo', new BufferAttribute(new Float32Array(n * 16), 4).setUsage(DynamicDrawUsage));
    g.setAttribute('aInfo2', new BufferAttribute(new Float32Array(n * 16), 4).setUsage(DynamicDrawUsage));
    g.setIndex(index);
    return g;
  };
  const glowGeo = quadGeo(2);
  const glowMat = new ShaderMaterial({
    vertexShader: billboardVertex,
    fragmentShader: glowFragment,
    transparent: true,
    blending: AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    uniforms: { uCore: { value: pal.core }, uFade },
  });
  const glows = new Mesh(glowGeo, glowMat);
  glows.renderOrder = 2;
  glows.frustumCulled = false;
  scene.add(glows);

  // ---- The stars.
  const starGeo = new BufferGeometry();
  const uDim = { value: 0 };
  const uGain = { value: 1 };
  const uSize = { value: 0.05 };
  const uHalo = { value: 1 };
  const starMat = new ShaderMaterial({
    vertexShader: starVertex,
    fragmentShader: starFragment,
    transparent: true,
    blending: AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uA: { value: pal['star-a'] },
      uA2: { value: pal['star-a2'] },
      uB: { value: pal['star-b'] },
      uB2: { value: pal['star-b2'] },
      uLit: { value: pal.lit },
      uProj,
      uSize,
      uGain,
      uDim,
      uFade,
      uTime,
      uDpr,
      uMotion,
      uHalo,
      uMaxSize: { value: Math.min(40, maxPoint / 2) },
    },
  });
  const stars = new Points(starGeo, starMat);
  stars.renderOrder = 3;
  stars.frustumCulled = false;
  scene.add(stars);

  // ---- The glow between the stars, drawn under them.
  const gasGeo = new BufferGeometry();
  const uGasGain = { value: 0.05 };
  const gasMat = new ShaderMaterial({
    vertexShader: gasVertex,
    fragmentShader: gasFragment,
    transparent: true,
    blending: AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uA: { value: pal['star-a'] },
      uA2: { value: pal['star-a2'] },
      uB: { value: pal['star-b'] },
      uB2: { value: pal['star-b2'] },
      uCore: { value: pal.core },
      uKnot: { value: pal.knot },
      uProj,
      uGasSize: { value: 0.34 },
      uGasGain,
      uDim,
      uFade,
      uDpr,
      uGasMax: { value: Math.min(160, maxPoint / 2) },
      uCoreAt: { value: [new Vector4(), new Vector4()] },
      uInner: { value: 0.42 },
    },
  });
  const gasPoints = new Points(gasGeo, gasMat);
  gasPoints.renderOrder = 2.5;
  gasPoints.frustumCulled = false;
  scene.add(gasPoints);

  // ---- The black holes, drawn over the lensed picture.
  const holeScene = new Scene();
  const holeGeo = quadGeo(2);
  const holeMat = new ShaderMaterial({
    vertexShader: billboardVertex,
    fragmentShader: holeFragment,
    transparent: true,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    depthTest: false,
    depthWrite: false,
    uniforms: { uDisk: { value: pal.disk }, uCore: { value: pal.core }, uTime, uMotion },
  });
  const holes = new Mesh(holeGeo, holeMat);
  holes.frustumCulled = false;
  holeScene.add(holes);

  // ---- The lens pass.
  let target = new WebGLRenderTarget(1, 1, { type: floatTarget ? HalfFloatType : UnsignedByteType, depthBuffer: false });
  const lensScene = new Scene();
  const uHole = { value: [new Vector4(), new Vector4()] };
  const uLens = { value: 1 };
  const lensMat = new ShaderMaterial({
    vertexShader: quadVertex,
    fragmentShader: lensFragment,
    depthTest: false,
    depthWrite: false,
    uniforms: { tScene: { value: target.texture }, uRes: { value: new Vector2(1, 1) }, uHole, uSpace: { value: pal.space }, uLens, uExposure: { value: floatTarget ? 1.15 : 1 } },
  });
  const lensQuad = new Mesh(new PlaneGeometry(2, 2), lensMat);
  lensQuad.frustumCulled = false;
  lensScene.add(lensQuad);
  const flat = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  // ---- Camera and controls. setViewOffset moves the scene's projected centre into the space the panels leave.
  const camera = new PerspectiveCamera(FOV, 1, 0.05, 400);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.8;
  controls.minPolarAngle = 0.03 * Math.PI;
  controls.maxPolarAngle = 0.97 * Math.PI;
  controls.autoRotate = !still;
  controls.autoRotateSpeed = 0.35; // a turn in about three minutes
  let fitDist = 20;
  const placeCamera = (view: { az: number; el: number }, dist: number) => {
    camera.position.setFromSpherical(new Spherical(dist, ((90 - view.el) * Math.PI) / 180, (view.az * Math.PI) / 180));
    camera.lookAt(0, 0, 0);
  };

  let W = 1;
  let H = 1;
  let insetTop = 0;
  let insetRight = 0;
  let dprScale = 1;
  let first = true;
  const currentDpr = () => Math.min(window.devicePixelRatio || 1, 2) * dprScale;
  const tanHalf = Math.tan((FOV * Math.PI) / 360);
  function layout() {
    if (lost) return;
    W = Math.max(1, stage.clientWidth);
    H = Math.max(1, stage.clientHeight);
    const A = 120;
    const fullW = W + 2 * A;
    const fullH = H + 2 * A;
    renderer.setPixelRatio(currentDpr());
    renderer.setSize(W, H, false);
    uDpr.value = renderer.getPixelRatio();
    const bw = Math.max(1, Math.round(W * uDpr.value));
    const bh = Math.max(1, Math.round(H * uDpr.value));
    target.setSize(bw, bh);
    (lensMat.uniforms.uRes!.value as Vector2).set(bw, bh);
    const availW = Math.max(160, W - insetRight);
    const availH = Math.max(160, H - insetTop);
    camera.aspect = fullW / fullH;
    camera.setViewOffset(fullW, fullH, fullW / 2 - availW / 2, fullH / 2 - (insetTop + availH / 2), W, H);
    camera.updateProjectionMatrix();
    uProj.value = fullH / (2 * tanHalf);
    const oldFit = fitDist;
    // Frame a sphere of FIT_R in the space left: the nearer of the two fits.
    const fitH = FIT_R / ((tanHalf * availH) / fullH);
    const fitW = FIT_R / ((tanHalf * availW) / fullH);
    fitDist = Math.max(fitH, fitW) * 0.9;
    controls.minDistance = 0.6;
    controls.maxDistance = fitDist * 2.2;
    if (first) placeCamera(VIEW, fitDist);
    else if (tween) {
      // Fit, under way, goes on to where the light is framed in the new size, not to where it was in the old one.
      const { radius } = fitEnd(tween.to.theta);
      tween.from.radius *= radius / tween.to.radius;
      tween.to.radius = radius;
    } else if (!userMoved && (still || fitDist !== oldFit)) frameNow();
    // Where a person put the camera, it keeps the scene's size in the window.
    else camera.position.multiplyScalar(fitDist / oldFit);
    first = false;
    invalidate();
  }

  // ---- The record's stars and the physics.
  let model: GalaxyModel | null = null;
  let sim: GalaxySim | null = null;
  let gasSource: ReturnType<typeof buildGas> | null = null;
  let gas: GalaxySim | null = null;
  let gasAttr: BufferAttribute | null = null;
  let enc: Encounter | null = null;
  let cycle = 0;
  let cycleLen = 60;
  let clock = 0; // real seconds into the cycle
  let flash = 0;
  let litIds: Set<number> | null = null;
  let litCount = 0;
  let posAttr: BufferAttribute | null = null;
  let litAttr: BufferAttribute | null = null;
  /** The stars' halo for this record's size, before the quality takes some of it. */
  let haloBase = 1;
  const physics = { sum: 0, n: 0, avg: 0 };
  // Framing: left alone, the camera follows how far the light reaches, out for the approach and the tails, in for the
  // merged galaxy. A drag or a zoom stops it, and the turning, for good: the view stays where the person put it until
  // Fit (or a double-click, or F) hands it back.
  let frameTarget = 0;
  let frameClock = 0;
  let userMoved = false;
  const sample = new Float32Array(480);
  /** The camera's distance at which most of the light (the glow's particles, or the stars) fit in
   * the space the panels leave, seen from where the camera is now. */
  function frameDistance(): number {
    const src = gas && gas.n ? gas : sim;
    const d = camera.position.length();
    if (!src || !src.n) return d;
    camera.updateMatrixWorld();
    vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const e = vp.elements;
    const ax = 1 - insetRight / W;
    const ay = 1 - insetTop / H;
    const cx = -insetRight / W;
    const cy = -insetTop / H;
    const k = Math.min(sample.length, src.n);
    const stride = src.n / k;
    const c = src.cores;
    const r0 = enc ? enc.radius[0] : 1.5;
    const r1 = enc ? enc.radius[1] : 1.5;
    let m = 0;
    for (let i = 0; i < k; i++) {
      const j = Math.floor(i * stride) * 3;
      const x = src.pos[j]!;
      const y = src.pos[j + 1]!;
      const z = src.pos[j + 2]!;
      // Only what still shows: the gas thrown far out fades (see gasVertex), so the camera doesn't chase it.
      const near = Math.min(Math.hypot(x - c[0]!, y - c[1]!, z - c[2]!) / r0, Math.hypot(x - c[6]!, y - c[7]!, z - c[8]!) / r1);
      if (near > 2.6) continue;
      const w = e[3]! * x + e[7]! * y + e[11]! * z + e[15]!;
      if (w <= 0.01) continue;
      const nx = (e[0]! * x + e[4]! * y + e[8]! * z + e[12]!) / w;
      const ny = (e[1]! * x + e[5]! * y + e[9]! * z + e[13]!) / w;
      sample[m++] = Math.max(Math.abs(nx - cx) / ax, Math.abs(ny - cy) / ay);
    }
    if (!m) return d;
    const sorted = sample.subarray(0, m).sort();
    // The particles' centres, with room for their glow (a sprite is ~10% of the view) and the legend below.
    const want = d * Math.max(sorted[Math.floor(m * 0.98)]! / 0.74, sorted[m - 1]! / 0.92);
    return Math.min(fitDist * 1.1, Math.max((fitDist * FRAME_MIN) / FIT_R, want));
  }
  /** Frames the light at once (a few rounds, as the perspective shifts with the distance). The rounds always start from
   * the same distance, so the same light in the same window is framed from the same place, whatever came before. */
  function frameNow() {
    camera.position.setLength(fitDist);
    for (let k = 0; k < 3; k++) camera.position.setLength(frameDistance());
    frameTarget = camera.position.length();
  }
  /** Where Fit flies to: the usual height on the side `theta`, as far off as frames the light from there. */
  function fitEnd(theta: number): Spherical {
    const from = camera.position.clone();
    const to = new Spherical(fitDist, ((90 - VIEW.el) * Math.PI) / 180, theta);
    camera.position.setFromSpherical(to);
    camera.lookAt(0, 0, 0);
    frameNow();
    to.radius = frameTarget;
    camera.position.copy(from);
    camera.lookAt(0, 0, 0);
    return to;
  }
  function follow(dt: number) {
    frameClock += dt;
    if (frameClock > 0.25 || !frameTarget) {
      frameClock = 0;
      frameTarget = frameDistance();
    }
    const d = camera.position.length();
    camera.position.setLength(d + (frameTarget - d) * (1 - Math.exp(-dt / 2.5)));
  }


  /** The stars' and the glow's buffers, made for a model's number of stars. */
  function buildStars(m: GalaxyModel) {
    const n = m.ids.length;
    starGeo.dispose();
    for (const k of Object.keys(starGeo.attributes)) starGeo.deleteAttribute(k);
    posAttr = new BufferAttribute(new Float32Array(n * 3), 3).setUsage(DynamicDrawUsage);
    litAttr = new BufferAttribute(new Float32Array(n), 1).setUsage(DynamicDrawUsage);
    starGeo.setAttribute('position', posAttr);
    starGeo.setAttribute('aStar', new BufferAttribute(new Float32Array(n * 4), 4));
    starGeo.setAttribute('aLit', litAttr);
    starGeo.setDrawRange(0, n);
    // A small record's stars are bigger and brighter, a big one's smaller and fainter, so both read as galaxies.
    uSize.value = 0.05 * Math.min(1.9, Math.max(0.75, (2500 / Math.max(1, n)) ** 0.22));
    uGain.value = Math.min(1.8, Math.max(0.42, (5000 / Math.max(1, n)) ** 0.42));
    haloBase = Math.min(1.6, Math.max(0.5, (3000 / Math.max(1, n)) ** 0.3));
    uHalo.value = haloBase * (q.level >= 1 ? 0.6 : 1);
    const gn = n ? gasFor(n) : 0;
    gasGeo.dispose();
    for (const k of Object.keys(gasGeo.attributes)) gasGeo.deleteAttribute(k);
    gasAttr = new BufferAttribute(new Float32Array(gn * 3), 3).setUsage(DynamicDrawUsage);
    gasGeo.setAttribute('position', gasAttr);
    gasGeo.setAttribute('aGas', new BufferAttribute(new Float32Array(gn * 4), 4));
    gasGeo.setDrawRange(0, 0);
    // Fewer, so less overlap, in a big record whose stars already fill the disks.
    uGasGain.value = 0.065 * Math.min(1.2, Math.max(0.55, (2000 / Math.max(1, n)) ** 0.18));
    paintStars(m);
  }
  /** What each star and each of the glow's particles looks like: its colour along its galaxy's range (by arm), its
   * galaxy, its brightness (by age) and its twinkle. Written into the buffers in place, so a model with the same stars
   * repaints them without a new collision. */
  function paintStars(m: GalaxyModel) {
    const n = m.ids.length;
    const info = starGeo.getAttribute('aStar') as BufferAttribute;
    const a = info.array as Float32Array;
    for (let i = 0; i < n; i++) {
      const g = m.galaxy[i]!;
      const arms = Math.max(1, m.galaxies[g]!.arms.length);
      const fresh = (1 - m.age[i]!) ** 2.2;
      const tw = (Math.imul(m.ids[i]! | 0, 2654435761) >>> 0) / 4294967296;
      a.set([arms > 1 ? m.arm[i]! / (arms - 1) : 0.35, g, fresh, tw], i * 4);
    }
    info.needsUpdate = true;
    // The glow: its particles' colours, sizes and brightness, in the same disks.
    gasSource = buildGas(m, n ? gasFor(n) : 0);
    const gn = gasSource.ids.length;
    const gattr = gasGeo.getAttribute('aGas') as BufferAttribute;
    const ginfo = gattr.array as Float32Array;
    const gr = seeded(0x9a5);
    for (let i = 0; i < gn; i++) {
      const g = gasSource.galaxy[i]!;
      const arms = Math.max(1, m.galaxies[g]!.arms.length);
      const crest = 1 - gasSource.age[i]!;
      const knot = crest > 0.55 && gr() < 0.09 ? 2 : 0;
      ginfo.set([arms > 1 ? gasSource.arm[i]! / (arms - 1) : 0.35, g + knot, 0.6 + 0.8 * gr(), 0.45 + 0.55 * crest], i * 4);
    }
    gattr.needsUpdate = true;
  }
  /** The glow's particles drawn and moved: half of them once the quality has stepped down. */
  const gasActive = (gn: number) => (q.level >= 1 ? Math.floor(gn / 2) : gn);

  /** Starts a cycle: a new encounter, the stars in their disks, and how long it runs. */
  function startCycle(k: number) {
    if (!model) return;
    cycle = k;
    enc = encounter(cycleSeed(k, model.ids.length), sharesOf(model));
    sim = startSim(model, enc);
    gas = gasSource && gasSource.ids.length ? startSim(gasSource, enc) : null;
    if (gas) gas.n = gasActive(gasSource!.ids.length);
    cycleLen = cycleSeconds(enc);
    clock = 0;
    flash = 0;
    showingStill = false;
  }

  // ---- The still frame: the first cycle run on to STILL_SECONDS. That is 1,500 steps, half a second of work at the
  // 20,000-star cap, so it is made a slice of steps at a time (BUILD_SLICE_MS each), with the page free between them,
  // on simulations of its own. For the same stars the picture already there stays until it is ready; new stars wait
  // unseen, as they do at the start of a cycle.
  // The last one made is kept, so Reduce motion turning off and on again, or the same stars again, show it at once.
  const STILL_STEPS = Math.round(STILL_SECONDS * STEPS_PER_SECOND);
  const BUILD_SLICE_MS = 12;
  type Build = { model: GalaxyModel; slowest: number; enc?: Encounter; len?: number; sim?: GalaxySim; gas?: GalaxySim | null };
  let build: Build | null = null;
  let stillFrame: { model: GalaxyModel; enc: Encounter; len: number; sim: GalaxySim; gas: GalaxySim | null } | null = null;
  let showingStill = false;
  let buildSliceMs = 0;
  let setModelMs = 0;
  let models = 0;
  let lastChange: GalaxyStats['change'] = 'shape';
  const copySim = (x: GalaxySim): GalaxySim => ({ ...x, pos: x.pos.slice(), vel: x.vel.slice(), cores: x.cores.slice() });
  // A slice runs as a task of its own, after the page has had its turn (a message, which no timer clamps).
  const channel = new MessageChannel();
  let sliceDue = false;
  channel.port1.onmessage = () => {
    sliceDue = false;
    buildSlice();
  };
  function nextSlice() {
    if (sliceDue) return;
    sliceDue = true;
    channel.port2.postMessage(0);
  }
  function holdStill(hide: boolean) {
    build = null;
    if (!model) return;
    const need = gasSource && gasSource.ids.length ? gasActive(gasSource.ids.length) : 0;
    const kept = stillFrame;
    if (kept && (kept.model === model || modelChange(kept.model, model) === 'none') && (kept.gas?.n ?? 0) >= need) {
      install(kept.enc, kept.len, copySim(kept.sim), kept.gas ? copySim(kept.gas) : null);
      return;
    }
    build = { model, slowest: 0 };
    if (hide) {
      sim = null;
      gas = null;
      enc = null;
      uFade.value = 0;
    }
    nextSlice();
    invalidate();
  }
  function buildSlice() {
    const b = build;
    if (!b || disposed || lost) return;
    const t = performance.now();
    if (!b.sim) {
      b.enc = encounter(cycleSeed(0, b.model.ids.length), sharesOf(b.model));
      b.sim = startSim(b.model, b.enc);
      b.gas = gasSource && gasSource.ids.length ? startSim(gasSource, b.enc) : null;
      if (b.gas) b.gas.n = gasActive(gasSource!.ids.length);
      b.len = cycleSeconds(b.enc);
    } else {
      while (b.sim.steps < STILL_STEPS && performance.now() - t < BUILD_SLICE_MS) {
        stepSim(b.sim, 1);
        if (b.gas) stepSim(b.gas, 1);
      }
    }
    b.slowest = Math.max(b.slowest, performance.now() - t);
    if (b.sim.steps < STILL_STEPS) return nextSlice();
    build = null;
    buildSliceMs = b.slowest;
    stillFrame = { model: b.model, enc: b.enc!, len: b.len!, sim: copySim(b.sim), gas: b.gas ? copySim(b.gas) : null };
    install(b.enc!, b.len!, b.sim, b.gas ?? null);
  }
  function install(e: Encounter, len: number, s: GalaxySim, g: GalaxySim | null) {
    enc = e;
    sim = s;
    gas = g;
    if (gas && gasSource) gas.n = Math.min(gas.n, gasActive(gasSource.ids.length));
    cycle = 0;
    cycleLen = len;
    clock = s.steps / STEPS_PER_SECOND;
    flash = 0;
    uFade.value = 1;
    showingStill = true;
    upload();
    if (!userMoved) frameNow();
    invalidate();
  }

  function advance(dt: number) {
    if (!sim || !model) return;
    clock += dt;
    if (clock >= cycleLen) {
      startCycle(cycle + 1);
      upload();
      return;
    }
    const due = Math.round(clock * STEPS_PER_SECOND) - sim.steps;
    // At most four steps a frame: past that the collision slows down rather than jumping.
    const steps = Math.min(4, Math.max(0, due));
    if (due > steps) clock = (sim.steps + steps) / STEPS_PER_SECOND;
    const t = performance.now();
    const wasMerged = sim.mergedAt >= 0;
    stepSim(sim, steps);
    if (gas) stepSim(gas, steps);
    if (!wasMerged && sim.mergedAt >= 0) flash = 1;
    physics.sum += performance.now() - t;
    physics.n++;
    flash = Math.max(0, flash - dt / 1.6);
    uFade.value = Math.min(1, clock / FADE_IN_SECONDS, (cycleLen - clock) / FADE_OUT_SECONDS);
    upload();
  }

  function upload() {
    if (!sim || !posAttr) return;
    (posAttr.array as Float32Array).set(sim.pos);
    posAttr.needsUpdate = true;
    if (gas && gasAttr) {
      (gasAttr.array as Float32Array).set(gas.pos.subarray(0, gas.n * 3));
      gasAttr.needsUpdate = true;
    }
    gasGeo.setDrawRange(0, gas ? gas.n : 0);
  }

  // ---- Where the cores and their black holes are drawn, each frame.
  const tmp = new Vector3();
  const vp = new Matrix4();
  /** A world point on the canvas, in CSS pixels, with its depth (w); null behind the camera. */
  function toScreen(x: number, y: number, z: number): [number, number, number] | null {
    const e = vp.elements;
    const w = e[3]! * x + e[7]! * y + e[11]! * z + e[15]!;
    if (w <= 0.01) return null;
    const cx = (e[0]! * x + e[4]! * y + e[8]! * z + e[12]!) / w;
    const cy = (e[1]! * x + e[5]! * y + e[9]! * z + e[13]!) / w;
    return [(cx * 0.5 + 0.5) * W, (0.5 - cy * 0.5) * H, w];
  }
  const camRight = new Vector3();
  const camUp = new Vector3();
  const camDir = new Vector3();

  function placeCores() {
    const glowPos = glowGeo.getAttribute('position') as BufferAttribute;
    const glowInfo = glowGeo.getAttribute('aInfo') as BufferAttribute;
    const glowTint = glowGeo.getAttribute('aInfo2') as BufferAttribute;
    const holePos = holeGeo.getAttribute('position') as BufferAttribute;
    const holeInfo = holeGeo.getAttribute('aInfo') as BufferAttribute;
    const holeInfo2 = holeGeo.getAttribute('aInfo2') as BufferAttribute;
    camera.matrixWorld.extractBasis(camRight, camUp, camDir); // camDir points back, towards the viewer
    const holesNow: { x: number; y: number; z: number; r: number; spin: Vector3; on: number }[] = [];
    if (sim && enc && model) {
      const c = sim.cores;
      const d = apart(c);
      const merged = sim.mergedAt >= 0 || d < MERGED_APART;
      const shares = sharesOf(model);
      const m0 = enc.bulge[0] + enc.halo[0];
      const m1 = enc.bulge[1] + enc.halo[1];
      // As the cores close in, the two black holes pull together into one at their centre.
      const blend = merged ? 1 : Math.max(0, 1 - d / 0.45) ** 2;
      const cx = (c[0]! * m0 + c[6]! * m1) / (m0 + m1);
      const cy = (c[1]! * m0 + c[7]! * m1) / (m0 + m1);
      const cz = (c[2]! * m0 + c[8]! * m1) / (m0 + m1);
      for (let g = 0; g < 2; g++) {
        const o = g * 6;
        const x = c[o]! + (cx - c[o]!) * blend;
        const y = c[o + 1]! + (cy - c[o + 1]!) * blend;
        const z = c[o + 2]! + (cz - c[o + 2]!) * blend;
        const spin = new Vector3(...enc.spin[g]!);
        if (merged) spin.set(...enc.spin[0]!).add(new Vector3(...enc.spin[1]!)).normalize();
        const on = merged ? (g === 0 ? 1 : 0) : 1;
        holesNow.push({ x, y, z, r: merged ? HOLE_R_MERGED : HOLE_R * Math.sqrt(0.6 + shares[g]! * 0.8), spin, on });
        // The bulge's glow, by the galaxy's share of the stars; once merged, one glow holds both.
        const glowR = (merged ? 1.25 : 0.7 + 0.5 * Math.sqrt(shares[g]!)) * enc.radius[g]! * 0.62;
        (gasMat.uniforms.uCoreAt!.value as Vector4[])[g]!.set(x, y, z, enc.radius[g]!);
        gasMat.uniforms.uInner!.value = merged ? 0.55 : 0.42;
        glowPos.setXYZ(g * 4, x, y, z);
        glowPos.setXYZ(g * 4 + 1, x, y, z);
        glowPos.setXYZ(g * 4 + 2, x, y, z);
        glowPos.setXYZ(g * 4 + 3, x, y, z);
        const strength = (merged ? (g === 0 ? 0.9 : 0) : 0.55 + 0.6 * shares[g]!) * (0.75 + 0.25 * Math.min(1, model.galaxies[g]!.count / 40));
        const tint = g === 0 ? pal['star-a'] : pal['star-b'];
        for (let k = 0; k < 4; k++) {
          glowInfo.setXYZW(g * 4 + k, glowR, strength, 0, 0);
          glowTint.setXYZW(g * 4 + k, tint.r, tint.g, tint.b, 0);
        }
      }
    }
    for (let g = 0; g < 2; g++) {
      const h = holesNow[g];
      for (let k = 0; k < 4; k++) {
        if (!h) {
          holeInfo2.setXYZW(g * 4 + k, 0, 0, 0, 0);
          continue;
        }
        holePos.setXYZ(g * 4 + k, h.x, h.y, h.z);
      }
      if (!h) continue;
      // The disk lies across the spin axis: its long axis on the screen, how open it looks, and its nearer side.
      const toCam = tmp.copy(camera.position).sub(new Vector3(h.x, h.y, h.z)).normalize();
      const n = h.spin;
      const open = Math.abs(n.dot(toCam));
      const major = new Vector3().crossVectors(toCam, n);
      if (major.lengthSq() < 1e-6) major.copy(camRight);
      major.normalize();
      const mx = major.dot(camRight);
      const my = major.dot(camUp);
      const tilt = Math.atan2(my, mx);
      // On the screen, the minor axis is the long axis turned a quarter; the nearer half lies against the spin axis's
      // side when the disk's top faces the camera.
      const nx = n.dot(camRight);
      const ny = n.dot(camUp);
      const minorX = -Math.sin(tilt);
      const minorY = Math.cos(tilt);
      const nearSide = -Math.sign(n.dot(toCam) || 1) * Math.sign(nx * minorX + ny * minorY || 1);
      for (let k = 0; k < 4; k++) {
        holeInfo.setXYZW(g * 4 + k, h.r * EXTENT, tilt, open, nearSide);
        holeInfo2.setXYZW(g * 4 + k, h.on * uFade.value, flash, 0, 0);
      }
    }
    for (const a of [glowPos, glowInfo, glowTint, holePos, holeInfo, holeInfo2]) a.needsUpdate = true;

    // The lens: each hole's centre on the canvas, its Einstein radius and horizon in device pixels.
    const dpr = uDpr.value;
    for (let g = 0; g < 2; g++) {
      const h = holesNow[g];
      const u = uHole.value[g]!;
      const s = h && h.on ? toScreen(h.x, h.y, h.z) : null;
      if (!h || !s) {
        u.set(0, 0, 0, 0);
        continue;
      }
      const edge = toScreen(h.x + camUp.x * h.r, h.y + camUp.y * h.r, h.z + camUp.z * h.r);
      const rpx = edge ? Math.hypot(edge[0] - s[0], edge[1] - s[1]) * dpr : 0;
      u.set(s[0] / W, 1 - s[1] / H, rpx * 2.4, rpx);
    }

    // The galaxies' names, above their cores until the two become one.
    for (let g = 0; g < 2; g++) {
      const el = names[g]!;
      const h = holesNow[g];
      const show = !!sim && !!enc && !!model && model.galaxies[g]!.count > 0 && sim.mergedAt < 0;
      const d = sim ? apart(sim.cores) : 0;
      const alpha = show ? Math.min(1, Math.max(0, (d - 1.7) / 1.1)) * uFade.value : 0;
      if (!h || alpha <= 0.01 || !enc) {
        el.style.opacity = '0';
        continue;
      }
      const up = enc.radius[g]! * 0.55;
      const s = toScreen(h.x + camUp.x * up, h.y + camUp.y * up, h.z + camUp.z * up);
      if (!s) {
        el.style.opacity = '0';
        continue;
      }
      el.style.opacity = alpha.toFixed(3);
      el.style.transform = `translate(${Math.round(s[0])}px, ${Math.round(s[1])}px) translate(-50%, -100%)`;
    }
  }

  // ---- Light: the lit stars, the rest dimmed.
  function applyLight() {
    if (!model || !litAttr) return;
    const a = litAttr.array as Float32Array;
    a.fill(0);
    litCount = 0;
    if (litIds) {
      for (const id of litIds) {
        const s = model.starOf.get(id);
        if (s !== undefined) {
          a[s] = 1;
          litCount++;
        }
      }
    }
    uDim.value = litIds ? 1 : 0;
    litAttr.needsUpdate = true;
    invalidate();
  }

  // ---- Hover: the nearest star within 10 px gets the tip; a click on it opens it.
  let hoverAt: [number, number] | null = null;
  let hovered = -1;
  // The entry the tip's words are for, and whether it was lit: they are written again only when either changes.
  let tipFor = -1;
  let tipLit = false;
  function updateHover() {
    hovered = -1;
    if (!hoverAt || !sim || !model) {
      tip.hidden = true;
      canvas.style.cursor = '';
      return;
    }
    const p = sim.pos;
    let best = -1;
    let bestD = 100;
    const e = vp.elements;
    const [hx, hy] = hoverAt;
    for (let i = 0, j = 0; i < sim.n; i++, j += 3) {
      const x = p[j]!;
      const y = p[j + 1]!;
      const z = p[j + 2]!;
      const w = e[3]! * x + e[7]! * y + e[11]! * z + e[15]!;
      if (w <= 0.01) continue;
      const sx = ((e[0]! * x + e[4]! * y + e[8]! * z + e[12]!) / w) * 0.5 * W + 0.5 * W;
      const sy = 0.5 * H - ((e[1]! * x + e[5]! * y + e[9]! * z + e[13]!) / w) * 0.5 * H;
      const d = (sx - hx) ** 2 + (sy - hy) ** 2;
      // With something lit, a lit star wins over an unlit one nearby.
      const lit = litIds && litAttr && (litAttr.array as Float32Array)[i] ? 0.4 : 1;
      if (d * lit < bestD) {
        bestD = d * lit;
        best = i;
      }
    }
    if (best < 0) {
      tip.hidden = true;
      canvas.style.cursor = '';
      return;
    }
    hovered = model.ids[best]!;
    const s = toScreen(p[best * 3]!, p[best * 3 + 1]!, p[best * 3 + 2]!);
    const lit = !!litIds?.has(hovered);
    if (hovered !== tipFor || lit !== tipLit) {
      tipFor = hovered;
      tipLit = lit;
      const [a, b] = o.describe(hovered, lit);
      const lines = tip.children;
      if (lines[0]) lines[0].textContent = a;
      if (lines[1]) lines[1].textContent = b;
    }
    if (s) {
      const left = Math.min(Math.round(s[0] + 12), W - 260);
      tip.style.transform = `translate(${Math.max(4, left)}px, ${Math.max(4, Math.round(s[1] - 44))}px)`;
    }
    tip.hidden = false;
    canvas.style.cursor = 'pointer';
  }
  let downAt: [number, number] | null = null;
  const onMove = (ev: PointerEvent) => {
    if (ev.buttons) {
      hoverAt = null;
      tip.hidden = true;
      return;
    }
    const r = canvas.getBoundingClientRect();
    hoverAt = [ev.clientX - r.left, ev.clientY - r.top];
    invalidate();
  };
  const onLeave = () => {
    hoverAt = null;
    hovered = -1;
    tip.hidden = true;
  };
  const onDown = (ev: PointerEvent) => {
    downAt = [ev.clientX, ev.clientY];
  };
  const onUp = (ev: PointerEvent) => {
    if (!downAt) return;
    const near = Math.hypot(ev.clientX - downAt[0], ev.clientY - downAt[1]) < 4;
    downAt = null;
    if (!near) return;
    const r = canvas.getBoundingClientRect();
    hoverAt = [ev.clientX - r.left, ev.clientY - r.top];
    vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    updateHover();
    if (hovered >= 0) o.onOpen(hovered);
  };

  // ---- Fit: fly back to the usual angle and distance, and hand the camera back to the scene.
  let tween: { t0: number; ms: number; from: Spherical; to: Spherical } | null = null;
  function fit() {
    userMoved = false;
    const from = new Spherical().setFromVector3(camera.position);
    tween = { t0: performance.now(), ms: 900, from, to: fitEnd(from.theta) };
    controls.autoRotate = false;
    resumeLater();
    invalidate();
  }
  function stepTween(now: number): boolean {
    if (!tween) return false;
    const k = Math.min(1, (now - tween.t0) / tween.ms);
    const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
    const { from, to } = tween;
    camera.position.setFromSpherical(new Spherical(from.radius + (to.radius - from.radius) * e, from.phi + (to.phi - from.phi) * e, from.theta));
    camera.lookAt(0, 0, 0);
    if (k >= 1) tween = null;
    return true;
  }
  let resumeTimer = 0;
  function resumeLater() {
    clearTimeout(resumeTimer);
    if (still || disposed || lost) return;
    resumeTimer = window.setTimeout(() => {
      if (still || disposed || lost || tween || userMoved) return;
      controls.autoRotate = true;
      invalidate();
    }, RESUME_MS);
  }
  // A drag or a zoom (OrbitControls starts on the wheel too) takes the camera: no turning and no framing after it, so
  // the view isn't taken back a few seconds later. Fit gives it back.
  const onStart = () => {
    userMoved = true;
    clearTimeout(resumeTimer);
    controls.autoRotate = false;
    tween = null;
    hoverAt = null;
    tip.hidden = true;
  };
  const onChange = () => invalidate();

  // ---- Pause and play. Pause holds the scene where it is; Reduce motion turning on shows the still frame. Play runs
  // on from where it held, turning and framing again only if the person hasn't moved the camera since the last Fit.
  function setStill(next: boolean, toStillFrame: boolean) {
    paused = next;
    const was = still;
    still = paused || software;
    uMotion.value = still ? 0 : 1;
    if (still) {
      clearTimeout(resumeTimer);
      controls.autoRotate = false;
      // The turn stops where it is, rather than coasting on for a second or two under the damping.
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = true;
      if (!was && toStillFrame) holdStill(false);
    } else if (was) {
      if (build) {
        build = null;
        if (!sim) {
          startCycle(0);
          upload();
        }
      }
      showingStill = false;
      last = 0;
      controls.autoRotate = !userMoved;
    }
    o.onMotion?.({ paused, canPlay: !software });
    invalidate();
  }

  // ---- The loop: while the collision runs, every frame; when still, only when something changes.
  let raf = 0;
  let dirty = true;
  let last = 0;
  let visible = !document.hidden;
  let inFrame = false;
  let frames = 0;
  let disposed = false;
  // The graphics card took the context back: nothing is drawn or moved again (the view shows its card).
  let lost = false;
  let software = false;
  const t0 = performance.now();
  // Adaptive quality, judged over each 2 s of running frames by their intervals and the main thread's work in them.
  // Frames slow and uneven, or the main thread full, step the quality down. Frames slow but as steady as a clock, with
  // the main thread mostly idle, are a cadence: a browser's cap (Safari's Low Power Mode and Chrome's Energy Saver hold
  // pages to 30 fps) or a GPU that just misses each refresh. One step down tells them apart: if the frames come no
  // faster, it was a cap, so the step is taken back and that cadence left alone. After sustained good frames (fast, or
  // steady at the cadence with room to spare) the quality steps back up, waiting twice as long whenever a step up had
  // to be taken back.
  const WINDOW_MS = 2000;
  const q = {
    level: 0,
    since: 0,
    gaps: [] as number[],
    work: 0,
    avg: 0,
    windows: 0,
    /** A cadence (ms) found to be a cap, not the scene's doing. */
    cap: 0,
    /** A step down taken to test a steady cadence: the level it came from, and the cadence. */
    probe: null as { from: number; cadence: number } | null,
    good: 0,
    /** Good windows wanted before a step up, and the window of the last one. */
    upAfter: 5,
    upAt: -1,
  };
  function invalidate() {
    dirty = true;
    if (!raf && !inFrame && visible && !disposed && !lost) raf = requestAnimationFrame(frame);
  }
  function render(now: number) {
    renderer.info.reset();
    uTime.value = (now - t0) / 1000;
    camera.updateMatrixWorld();
    vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    sky.position.copy(camera.position);
    field.position.copy(camera.position);
    placeCores();
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(lensScene, flat);
    renderer.autoClear = false;
    renderer.render(holeScene, camera);
    renderer.autoClear = true;
    if (hoverAt) updateHover();
    frames++;
  }
  /** Sets the quality: 0 full; 1 without the lens, with less halo and half the glow's particles; 2 at one device pixel
   * per CSS pixel; 3 at three quarters of that. */
  function setQuality(level: number) {
    q.level = Math.max(0, Math.min(3, level));
    const d = Math.min(window.devicePixelRatio || 1, 2);
    uLens.value = q.level >= 1 ? 0 : 1;
    uHalo.value = haloBase * (q.level >= 1 ? 0.6 : 1);
    // Fewer of the glow's particles at once; more again only from the next cycle, as those left out stopped moving.
    if (gas && gasSource) gas.n = Math.min(gas.n, gasActive(gasSource.ids.length));
    if (gas) gasGeo.setDrawRange(0, gas.n);
    const scale = q.level >= 3 ? 0.75 / d : q.level >= 2 ? Math.min(1, 1 / d) : 1;
    if (scale !== dprScale) {
      dprScale = scale;
      layout();
    }
    invalidate();
  }
  function judgeQuality() {
    const gaps = q.gaps.sort((a, b) => a - b);
    const n = gaps.length;
    const med = gaps[Math.floor(n / 2)]!;
    q.avg = gaps.reduce((k, x) => k + x, 0) / n;
    const work = q.work / n;
    const steady = gaps.filter((x) => Math.abs(x - med) <= 0.15 * med).length / n >= 0.85 && work < 0.5 * med;
    const slow = med > 22;
    q.windows++;
    physics.avg = physics.n ? physics.sum / physics.n : 0;
    physics.sum = 0;
    physics.n = 0;
    if (q.probe) {
      // The window after a test step down: no faster means a cap, so the step is taken back.
      const { from, cadence } = q.probe;
      q.probe = null;
      q.good = 0;
      if (med > 0.8 * cadence) {
        q.cap = cadence;
        setQuality(from);
      }
      return;
    }
    const atCap = steady && q.cap > 0 && Math.abs(med - q.cap) <= 0.15 * q.cap;
    if (slow && !atCap) {
      q.good = 0;
      if (q.level >= 3) return;
      if (q.upAt >= 0 && q.windows - q.upAt <= 3) q.upAfter = Math.min(60, q.upAfter * 2);
      if (steady) q.probe = { from: q.level, cadence: med };
      setQuality(q.level + 1);
      return;
    }
    if (q.level > 0 && (steady || work < 10)) {
      if (++q.good >= q.upAfter) {
        q.good = 0;
        q.upAt = q.windows;
        setQuality(q.level - 1);
      }
    } else q.good = 0;
  }
  function frame(now: number) {
    raf = 0;
    if (lost || disposed) return;
    inFrame = true;
    const began = performance.now();
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
    const timing = last && ADAPTIVE && !still && now - last < 250;
    if (timing) {
      if (!q.since) q.since = now;
      q.gaps.push(now - last);
    }
    last = now;
    if (!still) advance(dt);
    if (!still && !userMoved && !tween && sim) follow(dt);
    const moved = stepTween(now) || controls.update(dt);
    if (!still || moved || dirty) {
      render(now);
      dirty = false;
    }
    if (timing) {
      q.work += performance.now() - began;
      if (now - q.since > WINDOW_MS && q.gaps.length >= 8) {
        judgeQuality();
        q.gaps = [];
        q.work = 0;
        q.since = now;
      }
    }
    inFrame = false;
    if (!visible || disposed) {
      last = 0;
      return;
    }
    if (!still || moved || controls.autoRotate || tween || dirty) raf = requestAnimationFrame(frame);
    else {
      last = 0;
      q.gaps = [];
      q.work = 0;
      q.since = 0;
    }
  }
  const onVisibility = () => {
    visible = !document.hidden;
    if (!visible && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    last = 0;
    q.gaps = [];
    q.work = 0;
    q.since = 0;
    if (visible) invalidate();
  };
  // Reduce motion turning on shows the still frame; turning off plays on from it.
  const onMotion = () => setStill(motionQuery.matches, true);
  const onLost = (ev: Event) => {
    ev.preventDefault();
    lost = true;
    build = null;
    clearTimeout(resumeTimer);
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    hoverAt = null;
    tip.hidden = true;
    for (const el of names) el.style.opacity = '0';
    o.onLost();
  };
  const onDbl = () => fit();

  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('dblclick', onDbl);
  canvas.addEventListener('webglcontextlost', onLost);
  controls.addEventListener('start', onStart);
  controls.addEventListener('change', onChange);
  document.addEventListener('visibilitychange', onVisibility);
  motionQuery.addEventListener('change', onMotion);
  const resize = new ResizeObserver(() => layout());
  resize.observe(stage);
  layout();
  q.since = performance.now();
  // A software renderer (SwiftShader or llvmpipe) takes about a tenth of a second a frame, and the page waits on every
  // one: there the scene starts at the lowest quality and holds its still frame.
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const rendererName = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  if (ADAPTIVE && /swiftshader|llvmpipe|softpipe|software/i.test(rendererName)) {
    setQuality(3);
    software = true;
    still = true;
    uMotion.value = 0;
    controls.autoRotate = false;
  }
  o.onMotion?.({ paused, canPlay: !software });

  const api: GalaxyScene = {
    // A new copy of the record (loadRecord runs after a save, organising, an import, a hub's edit, an agent's request)
    // restarts the collision only when its stars changed: an entry added or removed, a new sample past the cap, or an
    // entry moving galaxy (modelChange's 'shape'). With the same stars, the collision runs on with its clock, its fade
    // and the camera; new areas and dates repaint the stars now and take their places from the next cycle.
    setModel(m) {
      const t = performance.now();
      const change = model ? modelChange(model, m) : 'shape';
      model = m;
      models++;
      lastChange = change;
      if (change === 'shape') {
        build = null;
        buildStars(m);
        if (still) holdStill(true);
        else {
          startCycle(0);
          upload();
        }
      } else if (change === 'places') {
        paintStars(m);
        // The still frame is made again for the new places; the one shown stays until it is ready.
        if (still && (build || showingStill)) holdStill(false);
      }
      tipFor = -1;
      applyLight();
      invalidate();
      setModelMs = performance.now() - t;
    },
    setLight(ids) {
      litIds = ids && ids.size ? ids : null;
      tipFor = -1;
      applyLight();
    },
    setInsets(top, right) {
      if (top === insetTop && right === insetRight) return;
      insetTop = top;
      insetRight = right;
      layout();
    },
    fit,
    setPaused(p) {
      if (p !== paused) setStill(p, false);
    },
    restyle() {
      const next = readPalette(stage);
      for (const k of THEME_KEYS) pal[k].copy(next[k]);
      invalidate();
    },
    seek(seconds) {
      if (!model) return;
      // A still frame being made gives way: the cycle runs from its start instead.
      if (build || !sim) {
        build = null;
        startCycle(0);
      }
      const steps = Math.round(Math.min(seconds, cycleLen - 0.1) * STEPS_PER_SECOND);
      if (steps < sim!.steps) {
        startCycle(cycle);
      }
      const wasMerged = sim!.mergedAt >= 0;
      const more = Math.max(0, steps - sim!.steps);
      stepSim(sim!, more);
      if (gas) stepSim(gas, more);
      if (!wasMerged && sim!.mergedAt >= 0) flash = 0;
      clock = sim!.steps / STEPS_PER_SECOND;
      uFade.value = still ? 1 : Math.min(1, clock / FADE_IN_SECONDS, (cycleLen - clock) / FADE_OUT_SECONDS);
      upload();
      if (!userMoved && !tween) frameNow();
      if (!lost) render(performance.now());
    },
    onScreen() {
      const out: [number, number, number][] = [];
      if (!sim || !model) return out;
      camera.updateMatrixWorld();
      vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      for (let i = 0; i < sim.n; i++) {
        const p = toScreen(sim.pos[i * 3]!, sim.pos[i * 3 + 1]!, sim.pos[i * 3 + 2]!);
        if (p && p[0] >= 0 && p[0] <= W && p[1] >= 0 && p[1] <= H) out.push([model.ids[i]!, p[0], p[1]]);
      }
      return out;
    },
    stats() {
      if (!lost) render(performance.now());
      const info = renderer.info;
      return {
        stars: model?.ids.length ?? 0,
        calls: info.render.calls,
        pixelRatio: renderer.getPixelRatio(),
        quality: q.level,
        frameMsAvg: q.avg,
        physicsMs: physics.n ? physics.sum / physics.n : physics.avg,
        frames,
        renderer: rendererName,
        cycle,
        seconds: clock,
        cycleSeconds: cycleLen,
        apart: sim ? apart(sim.cores) : 0,
        merged: !!sim && sim.mergedAt >= 0,
        still,
        paused,
        building: !!build,
        buildSliceMs,
        setModelMs,
        fade: uFade.value,
        framing: !userMoved,
        turning: controls.autoRotate,
        models,
        change: lastChange,
        lens: uLens.value > 0,
        lit: litCount,
        distance: camera.position.length(),
      };
    },
    dispose() {
      disposed = true;
      build = null;
      channel.port1.close();
      clearTimeout(resumeTimer);
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('dblclick', onDbl);
      canvas.removeEventListener('webglcontextlost', onLost);
      document.removeEventListener('visibilitychange', onVisibility);
      motionQuery.removeEventListener('change', onMotion);
      resize.disconnect();
      controls.removeEventListener('start', onStart);
      controls.removeEventListener('change', onChange);
      controls.dispose();
      for (const g of [skyGeo, fieldGeo, glowGeo, starGeo, gasGeo, holeGeo, lensQuad.geometry]) g.dispose();
      for (const m of [skyMat, fieldMat, glowMat, starMat, gasMat, holeMat, lensMat]) m.dispose();
      nebulaTarget.dispose();
      target.dispose();
      renderer.dispose();
      for (const el of names) el.style.opacity = '0';
      if (window.skeinwiseGalaxy?.stats === api.stats) delete window.skeinwiseGalaxy;
    },
  };
  // The render target is made again only if the browser can't render to half floats after all.
  if (floatTarget && gl.checkFramebufferStatus) {
    renderer.setRenderTarget(target);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    renderer.setRenderTarget(null);
    if (!ok) {
      target.dispose();
      target = new WebGLRenderTarget(1, 1, { type: UnsignedByteType, depthBuffer: false });
      lensMat.uniforms.tScene!.value = target.texture;
      layout();
    }
  }
  window.skeinwiseGalaxy = { ready: true, webgl: true, stats: api.stats, seek: api.seek, fit: api.fit, onScreen: api.onScreen, setPaused: api.setPaused };
  return api;
}
