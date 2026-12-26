// The Neural view's renderer: the figure (the Z-Anatomy model from anatomy.ts, or the one shape.ts builds when the
// model cannot be had) drawn as glass and light, turned with OrbitControls, with its
// labels in an SVG layer. Loaded on demand by NeuralView, so the rest of the app never pays for it. Ported from the
// design mock-up (docs/design/glass-neural/v3/src/neural3d.js); what changed is that the record, what is lit and
// where the new-entry spark lands all come from the app and change while the view is open.
//
// Colours are the view's CSS variables, passed straight to the shaders: no sRGB/linear conversion anywhere, so the
// glass blends exactly as the panels' CSS does, and they follow the app's theme (restyle reads them again). The figure
// turns slowly and is alive: pulses run out from the cortex along every nerve and others run back in, each a bright head
// with a fading tail and a glow round it; the entries on a nerve flash as a pulse passes and now and then on their own;
// slow waves sweep over the cortex and each lobe glows and fades. All of it is brighter along what is lit. A drag or a
// zoom takes the camera: the figure stays where it was put, without turning, until Fit (or a double-click) gives the
// camera back. Pause holds the motion, the turn with it, where it is, and Play runs on from there. With Reduce motion on
// it starts paused, standing still; on a software renderer it stands still and cannot play.
// The pulses alone run at about 30 fps. On a slow machine the quality steps down, and back up after sustained good
// frames; a browser's steady 30 fps cap is told apart from slow frames and left alone (?adaptive=0 turns all of that
// off). Stepping down never stops the motion. When the graphics card takes the context back, nothing is drawn again.

import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  FrontSide,
  LinearSRGBColorSpace,
  Mesh,
  NormalBlending,
  PerspectiveCamera,
  Points,
  Scene,
  ShaderMaterial,
  Spherical,
  Vector3,
  Vector4,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { fillSlots, lightModel, LOBES, nerveLevel, type NeuralLight, type NeuralModel } from './model.ts';
import { loadAnatomy } from './anatomy.ts';
import { buildFigure, CORD, FISSURE, FOLIA, FOLIA_ANGLE, GNOISE_GLSL, MAJORS_GLSL, TRACT, rng, v3, type Figure } from './shape.ts';

// ---------------------------------------------------------------------------------------------------------------
// Shaders.

const glslVec = (p: Vector3) => `vec3(${p.x.toFixed(3)}, ${p.y.toFixed(3)}, ${p.z.toFixed(3)})`;

const glassVertex = /* glsl */ `
  attribute vec3 aRef; attribute vec4 aInfo; attribute vec4 aLobe; attribute vec3 aWarp;
  varying vec3 vRef; varying vec4 vInfo; varying vec4 vLobe; varying vec3 vN; varying vec3 vV; varying vec3 vWarp;
  void main() {
    vRef = aRef; vInfo = aInfo; vLobe = aLobe; vWarp = aWarp;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal); vV = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;

const glassFragment = /* glsl */ `
  uniform vec3 uBrain, uEdge, uGyri, uMajor, uAccent, uHi;
  uniform vec4 uLit; uniform float uLitCbl, uFace, uBody, uRim, uDpr, uLine, uTime, uPulse, uIdle;
  varying vec3 vRef; varying vec4 vInfo; varying vec4 vLobe; varying vec3 vN; varying vec3 vV; varying vec3 vWarp;
  ${MAJORS_GLSL}
  ${GNOISE_GLSL}
  void main() {
    vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
    vec3 v = normalize(vV);
    float fres = pow(1.0 - clamp(abs(dot(n, v)), 0.0, 1.0), 2.4);
    float part = vInfo.z;
    float isCere = 1.0 - step(0.5, part), isCbl = step(0.5, part) * (1.0 - step(1.5, part));
  #ifdef MODEL
    // The model's parts are the cortex's gyri and sulci and the cerebellum's lobules, and vInfo.x is the distance to
    // a part's edge: a faint line round every part (there are hundreds, so it stays faint), a stronger one along the
    // great sulci, the gyri's crowns paler.
    float minor = lineAA(vInfo.x, 0.26 * uDpr) * (1.0 - vInfo.w) * isCere * 0.4;
    float crown = smoothstep(0.08, 0.6, vInfo.x) * (1.0 - vInfo.y) * isCere;
    float major = lineAA(vInfo.x, 0.45 * uDpr) * vInfo.w * isCere * 0.85;
    float folia = lineAA(vInfo.x, 0.26 * uDpr) * isCbl * 0.5;
  #else
    float fold = gnoise(vWarp);
    float minor = lineAA(fold, 0.32 * uDpr) * vInfo.y * isCere;
    float crown = smoothstep(0.06, 0.32, abs(fold)) * vInfo.y * isCere;
    float major = majors(vRef, vInfo.w, 0.5 * uDpr) * isCere;
    vec3 hc = vRef - ${glslVec(FOLIA)};
    float phi = atan(hc.y, max(-hc.z, 1e-4)), hr = length(hc.yz);
    float fis = lineAA(phi - (${FISSURE.toFixed(3)}), 0.45 * uDpr) * isCbl * smoothstep(0.2, 0.32, hr);
    major = max(major, fis);
    float fp = phi / ${FOLIA_ANGLE.toFixed(3)};
    float folia = (1.0 - smoothstep(0.3 * uDpr, 0.3 * uDpr + 1.0, abs(fract(fp) - 0.5) / max(fwidth(fp), 1e-6)))
      * isCbl * vInfo.y * smoothstep(0.17, 0.22, hr);
  #endif
    float lit = clamp(dot(vLobe, uLit) * isCere + isCbl * uLitCbl, 0.0, 1.0);
    vec3 col = mix(uBrain, uEdge, fres);
    float a = uBody + uRim * fres;
    col = mix(col, uEdge, crown * 0.22); a += crown * 0.03;
    col = mix(col, uAccent, lit * 0.2); a += lit * 0.05;
    // Waking activity: two slow waves of light sweep over the gyri in different directions.
    float wave = 0.6 * sin(dot(vRef, vec3(0.0, 0.5, 0.86)) * 5.0 - uTime * 1.1) + 0.4 * sin(dot(vRef, vec3(0.83, -0.25, 0.3)) * 3.5 + uTime * 0.7);
    float act = crown * smoothstep(0.4, 1.0, wave) * uPulse * uIdle * isCere;
    col = mix(col, uAccent, act * 0.5); a += act * 0.12;
    float lm = max(minor, folia * 0.6) * uLine;
    col = mix(col, mix(uGyri, uAccent, lit * 0.6), lm); a = mix(a, 0.9, lm);
    col = mix(col, mix(uMajor, uAccent, lit), major); a = mix(a, 0.95, major);
    vec3 l = normalize(vec3(-0.35, 0.8, 0.5));
    float spec = pow(max(dot(reflect(-l, n), v), 0.0), 30.0) * (gl_FrontFacing ? 1.0 : 0.0);
    col += uHi * spec * 0.35; a += spec * 0.2;
    gl_FragColor = vec4(col, clamp(a * uFace, 0.0, 1.0));
  }`;

const tubeVertex = /* glsl */ `
  attribute float aLit; attribute float aPath; attribute float aTone; attribute float aSeed;
  varying float vLit; varying float vPath; varying float vTone; varying float vSeed; varying vec3 vN; varying vec3 vV;
  void main() {
    vLit = aLit; vPath = aPath; vTone = aTone; vSeed = aSeed;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal); vV = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;

// Halos are built round every tube (or, for the model, are its nerves pushed out by uInflate): a lit one glows all
// along, the rest only round their pulses. With the pulses off, an
// unlit one's triangles are moved outside the clip volume, so they cost nothing.
const haloVertex = /* glsl */ `
  attribute float aLit; attribute float aPath; attribute float aTone; attribute float aSeed;
  uniform float uPulse, uInflate;
  varying float vLit; varying float vPath; varying float vTone; varying float vSeed; varying vec3 vN; varying vec3 vV;
  void main() {
    vLit = aLit; vPath = aPath; vTone = aTone; vSeed = aSeed;
    if (aLit < 0.5 && uPulse < 0.5) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); vN = vec3(0.0, 0.0, 1.0); vV = vN; return; }
    vec4 mv = modelViewMatrix * vec4(position + normal * uInflate, 1.0);
    vN = normalize(normalMatrix * normal); vV = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;

// A pulse is shaped like an action potential: a sharp front, a bright head and a tail that fades behind it. One leaves
// the cortex about every 1.3 s and runs out along every nerve (path grows from the cortex outwards); fainter ones run
// back in along each nerve, every nerve at its own times.
const PULSE_GLSL = /* glsl */ `
  uniform float uTime, uPulse, uIdle;
  float spike(float x, float head, float tail) { return x > 0.0 ? exp(-x * x / (head * head)) : exp(x / tail); }
  float pulseOut(float path) {
    float x = (fract((path - uTime * 0.65) / 0.85) - 0.5) * 0.85;
    return spike(x, 0.035, 0.11) * uPulse;
  }
  float pulseIn(float path, float seed) {
    float x = (fract((path + uTime * 0.4) / 1.6 + seed) - 0.5) * 1.6;
    return spike(-x, 0.03, 0.09) * uPulse;
  }
  float hash2(float a, float b) {
    uint h = uint(a) * 0x9E3779B1u ^ uint(b) * 0x85EBCA77u;
    h ^= h >> 16u; h *= 0x7FEB352Du; h ^= h >> 15u; h *= 0x846CA68Bu; h ^= h >> 16u;
    return float(h & 0xFFFFu) / 65535.0;
  }`;

const tubeFragment = /* glsl */ `
  uniform vec3 uNerve, uNerve2, uAccent, uPulseCol;
  varying float vLit; varying float vPath; varying float vTone; varying float vSeed; varying vec3 vN; varying vec3 vV;
  ${PULSE_GLSL}
  void main() {
    vec3 n = normalize(vN), v = normalize(vV);
    vec3 base = mix(uNerve, uNerve2, vTone);
    float lit = step(0.5, vLit);
    base = mix(base, uAccent, lit);
    float diff = 0.74 + 0.26 * max(dot(n, normalize(vec3(-0.35, 0.75, 0.55))), 0.0);
    vec3 col = base * diff + lit * uAccent * 0.12 * pow(1.0 - abs(dot(n, v)), 2.0);
    // Every nerve carries the pulses: fully on what is lit, at uIdle on the rest. A pulse's tail is the accent and its
    // head burns in the pulse colour.
    float p = max(pulseOut(vPath), pulseIn(vPath, vSeed) * 0.6) * mix(uIdle, 1.0, lit);
    col = mix(col, uAccent, clamp(p * 1.5, 0.0, 1.0));
    gl_FragColor = vec4(mix(col, uPulseCol, smoothstep(0.3, 0.95, p)), 1.0);
  }`;

const haloFragment = /* glsl */ `
  uniform vec3 uAccent, uPulseCol; uniform float uGlow;
  varying float vLit; varying float vPath; varying float vTone; varying float vSeed; varying vec3 vN; varying vec3 vV;
  ${PULSE_GLSL}
  void main() {
    float f = abs(dot(normalize(vN), normalize(vV)));
    float lit = step(0.5, vLit);
    float p = max(pulseOut(vPath), pulseIn(vPath, vSeed) * 0.6);
    float a = f * f * (0.35 * lit + p * mix(0.8 * uIdle, 1.0, lit)) * uGlow;
    if (a < 0.003) discard;
    gl_FragColor = vec4(mix(uAccent, uPulseCol, p * 0.6), a);
  }`;

const entryVertex = /* glsl */ `
  attribute float aSize; attribute float aCore; attribute float aHalo; attribute float aMix; attribute float aAlpha;
  attribute float aPath; attribute float aSeed;
  uniform float uDpr;
  ${PULSE_GLSL}
  varying float vSize; varying float vCore; varying float vHalo; varying float vMix; varying float vAlpha; varying float vFire;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    mv.xyz += normalize(-mv.xyz) * 0.03; // lift toward the camera so the nerve's own tube never hides it
    gl_Position = projectionMatrix * mv;
    // A shown entry fires as a pulse passes it, and about every ten seconds on its own: a flash that swells and fades.
    float t = uTime * 0.7 + aSeed * 17.0;
    float own = step(0.88, hash2(floor(t), aSeed * 65535.0)) * exp(-fract(t) * 6.0) * uPulse;
    float fire = aSize > 0.0 ? max(pulseOut(aPath) * 0.85, own) * mix(uIdle, 1.0, aMix) : 0.0;
    float size = aSize + fire * 8.0;
    gl_PointSize = size * uDpr;
    vSize = size; vCore = aCore + fire * 1.2; vHalo = aHalo; vMix = aMix; vAlpha = max(aAlpha, fire); vFire = fire;
  }`;

const entryFragment = /* glsl */ `
  uniform vec3 uPoint, uAccent, uPulseCol;
  varying float vSize; varying float vCore; varying float vHalo; varying float vMix; varying float vAlpha; varying float vFire;
  void main() {
    float px = length(gl_PointCoord - 0.5) * vSize;
    float core = 1.0 - smoothstep(vCore - 0.6, vCore + 0.6, px);
    float halo = (1.0 - smoothstep(vSize * 0.5 - 1.5, vSize * 0.5 - 0.5, px)) * vHalo;
    float glow = exp(-px * px / max(vSize * vSize * 0.05, 1.0)) * vFire * 0.75;
    float a = max(max(core * vAlpha, halo), glow);
    if (a < 0.004) discard;
    vec3 col = mix(mix(uPoint, uAccent, vMix), uAccent, vFire);
    gl_FragColor = vec4(mix(col, uPulseCol, vFire * core), a);
  }`;

const fxVertex = /* glsl */ `
  attribute float aKind; attribute float aSize; attribute float aPhase; attribute float aLevel;
  uniform float uDpr, uProj, uMaxPoint;
  varying float vKind; varying float vPhase; varying float vPx; varying float vLevel;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float px = aKind < 0.5 ? aSize * uProj / -mv.z : aSize;
    vPx = min(px * uDpr, uMaxPoint) / uDpr;
    gl_PointSize = vPx * uDpr;
    vKind = aKind; vPhase = aPhase; vLevel = aLevel;
  }`;

const fxFragment = /* glsl */ `
  uniform vec3 uAccent, uSpark; uniform float uTime, uMotion, uGlow, uIdle;
  varying float vKind; varying float vPhase; varying float vPx; varying float vLevel;
  void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0, px = r * vPx * 0.5;
    vec3 col = uAccent; float a;
    if (vKind < 0.5) {
      // A lit lobe glows and flickers; the rest glow faintly and breathe, each at its own time.
      float level = vLevel > 0.5 ? mix(1.0, 0.82 + 0.18 * sin(uTime * 1.6 + vPhase), uMotion)
        : (0.2 + 0.35 * (0.5 + 0.5 * sin(uTime * 0.9 + vPhase * 2.0))) * uIdle * uMotion;
      a = exp(-r * r * 5.0) * 0.26 * uGlow * level;
    } else if (vKind < 1.5) {
      float core = 1.0 - smoothstep(3.4, 4.6, px);
      a = max(core, exp(-px * px / 36.0) * 0.5 * uGlow); col = uSpark;
    } else {
      float R, op;
      if (uMotion > 0.5) { float f = fract(uTime / 2.6 + vPhase); R = mix(9.0, 30.0, f); op = 0.6 * (1.0 - f) * smoothstep(0.0, 0.1, f); }
      else { R = vPhase < 0.25 ? 13.0 : 23.0; op = vPhase < 0.25 ? 0.55 : 0.25; }
      a = (1.0 - smoothstep(0.1, 1.1, abs(px - R) - 0.4)) * op;
    }
    if (a < 0.004) discard;
    gl_FragColor = vec4(col, a);
  }`;

// ---------------------------------------------------------------------------------------------------------------
// The figure is the same for every record, so it is loaded (or built) once a page and kept: reopening the view is
// instant. The Z-Anatomy model comes first; if it cannot be fetched or read, the built figure stands in until the view
// next opens, which asks for the model again. ?figure=built asks for the built one.

let built: Figure | null = null;
const getFigure = (): Figure => (built ??= buildFigure());
let loading: Promise<Figure> | null = null;

/** The figure the view draws. Never rejects: on any failure it is the built one. */
export function loadFigure(): Promise<Figure> {
  return (loading ??= (async () => {
    if (new URLSearchParams(location.search).get('figure') === 'built') return getFigure();
    try {
      return await loadAnatomy();
    } catch (err) {
      console.warn('Neural view: the anatomy model did not load, so the built figure stands in.', err);
      loading = null;
      return getFigure();
    }
  })());
}

// CSS colours, read as the browser resolves them, kept as they are (no colour management).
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

const THEME_KEYS = ['content', 'nerve', 'nerve2', 'brain', 'brainEdge', 'gyri', 'point', 'accent', 'pulse', 'spark'] as const;
type Theme = Record<(typeof THEME_KEYS)[number], Color> & { dark: boolean };
function readTheme(el: Element): Theme {
  const cs = getComputedStyle(el);
  const t = {} as Theme;
  for (const k of THEME_KEYS) t[k] = cssColour(cs.getPropertyValue(`--${k}`).trim());
  t.dark = 0.2126 * t.content.r + 0.7152 * t.content.g + 0.0722 * t.content.b < 0.5;
  return t;
}

// ---------------------------------------------------------------------------------------------------------------
// The scene.

export interface NeuralSceneOptions {
  /** The stage: the canvas, labels and tip are inside it, and the view's panels float over it. */
  stage: HTMLElement;
  canvas: HTMLCanvasElement;
  labels: SVGSVGElement;
  tip: HTMLElement;
  /** Panels over the stage that labels keep clear of. */
  panels(): Element[];
  /** The tip's two lines for an entry. */
  describe(entry: number, match: boolean): [string, string];
  onOpen(entry: number): void;
  onLost(): void;
  /** Whether the motion is paused, and whether it can play at all (not on a software renderer): called as the scene
   * starts and whenever either changes. */
  onMotion?(state: { paused: boolean; canPlay: boolean }): void;
  /** The figure to draw (loadFigure gives it); without one, the built figure. */
  figure?: Figure;
}

export interface NeuralStats {
  /** Which figure is drawn: the Z-Anatomy model, or the built one. */
  figure: Figure['kind'];
  triangles: number;
  calls: number;
  geometryBytes: number;
  genMs: number;
  slots: number;
  shown: number;
  pixelRatio: number;
  quality: number;
  frameMsAvg: number;
  frames: number;
  renderer: string;
  /** Paused (by Pause, or Reduce motion), and still (paused, or on a software renderer). */
  paused: boolean;
  still: boolean;
  /** Seconds of motion played: the pulses' clock, which stands while still. */
  seconds: number;
  /** Turning on its own, and whether the camera is the scene's (false after a drag or a zoom, until Fit). */
  turning: boolean;
  framing: boolean;
  /** The camera's distance from the figure's middle. */
  distance: number;
  /** Where the camera is, and the point it looks at and turns about. */
  camera: [number, number, number];
  target: [number, number, number];
}

export interface NeuralScene {
  setModel(model: NeuralModel): void;
  setLight(ids: Set<number> | null): void;
  /** Lands the new-entry spark on an entry, or clears it. */
  setSpark(entry: number | null): void;
  /** Space the panels take at the top and right, so the figure centres in what is left. */
  setInsets(top: number, right: number): void;
  setView(name: 'front' | 'side' | 'back'): void;
  /** Turns the figure to face front and frames it, as a double-click does, and gives the camera back to the scene: it
   * starts turning again a few seconds later. */
  faceFront(): void;
  /** Comes a step nearer, or goes a step back: the keyboard's zoom, which has no pointer to zoom towards. */
  zoom(nearer: boolean): void;
  /** Pauses the motion where it is, or plays it on from there. */
  setPaused(paused: boolean): void;
  /** Reads the figure's colours from the stage again, after the app's theme changed. */
  restyle(): void;
  turntable(seconds?: number, degrees?: number): Promise<void>;
  stats(): NeuralStats;
  dispose(): void;
}

/** How strongly the pulses, the flashes and the cortex's waves show away from what is lit: with nothing lit, on a dark
 * theme and on a light one (where the accent stands out less against pale nerves), and with something lit. */
const IDLE = 0.9;
const IDLE_LIGHT = 1;
const IDLE_LIT = 0.3;
/** After Fit, how long the figure holds the view it framed before it turns again. */
const RESUME_MS = 6000;
const VIEWS = { front: { az: -32, el: 14 }, side: { az: 90, el: 10 }, back: { az: 158, el: 28 } };
/** The Z-Anatomy figure is a true human body, so its front view faces front, upright, turned only a little. */
const MODEL_VIEWS = { ...VIEWS, front: { az: -12, el: 4 } };
const FOV = 28;
const SVGNS = 'http://www.w3.org/2000/svg';

interface Label {
  kind: 'area' | 'nerve';
  index: number;
  text: SVGTextElement;
  line?: SVGPathElement;
  dot?: SVGCircleElement;
  w: number;
  size: number;
  prio: number;
}

interface Tween {
  t0: number;
  ms: number;
  from: Spherical;
  /** Where the orbit centre was: a tween brings it back to the figure's middle (zooming to the cursor moves it). */
  fromTarget: Vector3;
  dTheta: number;
  dPhi: number;
  dR: number;
  linear: boolean;
  done?: () => void;
}

declare global {
  interface Window {
    skeinwiseNeural?: { ready: boolean; webgl: boolean } & Partial<Pick<NeuralScene, 'setView' | 'turntable' | 'stats' | 'setPaused'>>;
  }
}

const shorten = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Starts the scene, or returns null when the browser has no WebGL2 (the view then shows its fallback card). */
export function createNeuralScene(o: NeuralSceneOptions): NeuralScene | null {
  const { stage, canvas, labels: labelLayer, tip } = o;
  const params = new URLSearchParams(location.search);
  const ADAPTIVE = params.get('adaptive') !== '0';
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  // Paused by Pause or by Reduce motion (which starts the figure paused); still when paused or on a software renderer.
  let paused = motionQuery.matches;
  let software = false;
  let still = paused;
  // The graphics card took the context back: nothing is drawn or moved again (the view shows its card).
  let lost = false;

  let renderer: WebGLRenderer;
  try {
    if (!window.WebGL2RenderingContext) return null;
    const dpr0 = Math.min(window.devicePixelRatio || 1, 2);
    renderer = new WebGLRenderer({ canvas, antialias: dpr0 < 2, alpha: false, powerPreference: 'high-performance' });
  } catch {
    return null;
  }
  renderer.outputColorSpace = LinearSRGBColorSpace;
  const gl = renderer.getContext();
  const maxPoint = (gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array | null)?.[1] || 64;

  // The theme's colours are shared by the materials below, so restyle() changes them in place.
  const theme = readTheme(stage);
  const fig = o.figure ?? getFigure();
  const TARGET = fig.target;
  const FIT_H = fig.fitH;
  const FIT_W = fig.fitW;
  const scene = new Scene();
  const uDpr = { value: 1 };
  const uTime = { value: 0 };
  // Reduce motion's still look has no pulses and steady entries; Pause keeps the frame as it was, pulses and all.
  const uPulse = { value: still ? 0 : 1 };
  const uIdle = { value: IDLE };
  let quiet = false; // something is lit, so the travelling light on the rest is fainter
  const uGlow = { value: 1 };
  const uMotion = { value: still ? 0 : 1 };
  const uProj = { value: 1 };
  const uLit = { value: new Vector4(0, 0, 0, 0) };
  const uLitCbl = { value: 0 };

  // Glass. Back faces first, then front faces; neither writes depth, so light inside shows through both.
  const white = new Color().setRGB(1, 1, 1, LinearSRGBColorSpace);
  const glassMat = (side: typeof BackSide | typeof FrontSide, face: number) =>
    new ShaderMaterial({
      vertexShader: glassVertex,
      fragmentShader: glassFragment,
      defines: fig.kind === 'z-anatomy' ? { MODEL: '' } : {},
      transparent: true,
      depthWrite: false,
      side,
      uniforms: {
        uBrain: { value: theme.brain },
        uEdge: { value: new Color() },
        uGyri: { value: theme.gyri },
        uMajor: { value: theme.nerve2 },
        uAccent: { value: theme.accent },
        uHi: { value: new Color() },
        uLit,
        uLitCbl,
        uFace: { value: face },
        uBody: { value: 0 },
        uRim: { value: 0 },
        uLine: { value: 0 },
        uDpr,
        uTime,
        uPulse,
        uIdle,
      },
    });
  const glassBack = new Mesh(fig.brain, glassMat(BackSide, 0.42));
  const glassFront = new Mesh(fig.brain, glassMat(FrontSide, 1));
  glassBack.renderOrder = 5;
  glassFront.renderOrder = 6;

  const tubeGeo = fig.tubes.geometry();
  const shared = fig.haloInflate > 0; // the halos are the tubes, pushed out in the shader
  const haloGeo = shared ? tubeGeo : fig.halos.geometry();
  // A seed for each nerve, so the pulses running back in reach each one at its own times.
  const seedOf = (g: number) => {
    const x = Math.sin(g * 12.9898 + 1.7) * 43758.5453;
    return x - Math.floor(x);
  };
  tubeGeo.setAttribute('aSeed', new BufferAttribute(Float32Array.from(fig.tubes.group, seedOf), 1));
  if (!shared) haloGeo.setAttribute('aSeed', new BufferAttribute(Float32Array.from(fig.halos.group, seedOf), 1));
  const tubeUniforms = {
    uNerve: { value: theme.nerve },
    uNerve2: { value: theme.nerve2 },
    uAccent: { value: theme.accent },
    uPulseCol: { value: theme.pulse },
    uTime,
    uPulse,
    uIdle,
    uGlow,
    uInflate: { value: fig.haloInflate },
  };
  const tubes = new Mesh(tubeGeo, new ShaderMaterial({ vertexShader: tubeVertex, fragmentShader: tubeFragment, uniforms: tubeUniforms }));
  const halos = new Mesh(
    haloGeo,
    new ShaderMaterial({
      vertexShader: haloVertex,
      fragmentShader: haloFragment,
      uniforms: tubeUniforms,
      transparent: true,
      depthWrite: false,
    }),
  );
  halos.renderOrder = 3;

  // Entries: a point at every slot; the record decides which show.
  const slotStart: number[] = [];
  const slotPos: Vector3[] = [];
  const slotMain: boolean[] = [];
  const slotPath: number[] = [];
  fig.slots.forEach((list) => {
    slotStart.push(slotPos.length);
    for (const s of list) {
      slotPos.push(s.p);
      slotMain.push(s.main);
      slotPath.push(s.path);
    }
  });
  const NS = slotPos.length;
  const slotEntry = new Int32Array(NS).fill(-1);
  const slotMatch = new Uint8Array(NS);
  const pr = rng(500);
  const slotAlpha = Float32Array.from({ length: NS }, () => 0.45 + pr() * 0.5);
  const eg = new BufferGeometry();
  const ePos = new Float32Array(NS * 3);
  slotPos.forEach((p, i) => ePos.set([p.x, p.y, p.z], i * 3));
  eg.setAttribute('position', new BufferAttribute(ePos, 3));
  eg.setAttribute('aPath', new BufferAttribute(Float32Array.from(slotPath), 1));
  eg.setAttribute('aSeed', new BufferAttribute(Float32Array.from({ length: NS }, () => pr()), 1));
  const eAttr = (name: string) => {
    const a = new BufferAttribute(new Float32Array(NS), 1);
    eg.setAttribute(name, a);
    return a;
  };
  const aSize = eAttr('aSize');
  const aCore = eAttr('aCore');
  const aHalo = eAttr('aHalo');
  const aMix = eAttr('aMix');
  const aAlpha = eAttr('aAlpha');
  const entries = new Points(
    eg,
    new ShaderMaterial({
      vertexShader: entryVertex,
      fragmentShader: entryFragment,
      transparent: true,
      depthWrite: false,
      uniforms: { uDpr, uPoint: { value: theme.point }, uAccent: { value: theme.accent }, uPulseCol: { value: theme.pulse }, uTime, uPulse, uIdle },
    }),
  );
  entries.renderOrder = 2;

  // Light effects: a glow in each lobe on each side (10), then the spark and its two rings (3).
  const NF = LOBES.length * 2 + 3;
  const fg = new BufferGeometry();
  const fPos = new Float32Array(NF * 3);
  const fKind = new Float32Array(NF);
  const fPhase = new Float32Array(NF);
  LOBES.forEach((_, lobe) => {
    const [x, y, z] = fig.lobeGlow[lobe]!;
    [1, -1].forEach((s, k) => {
      const i = lobe * 2 + k;
      fPos.set([s * x, y, z], i * 3);
      fPhase[i] = s + lobe * 1.3;
    });
  });
  const SPARK = LOBES.length * 2;
  fKind.set([1, 2, 2], SPARK);
  fPhase.set([0, 0, 0.5], SPARK);
  const fPosAttr = new BufferAttribute(fPos, 3);
  const fSize = new BufferAttribute(new Float32Array(NF), 1);
  const fLevel = new BufferAttribute(new Float32Array(NF), 1);
  LOBES.forEach((_, lobe) => {
    fSize.setX(lobe * 2, fig.lobeGlow[lobe]![3]);
    fSize.setX(lobe * 2 + 1, fig.lobeGlow[lobe]![3]);
  });
  fg.setAttribute('position', fPosAttr);
  fg.setAttribute('aLevel', fLevel);
  fg.setAttribute('aKind', new BufferAttribute(fKind, 1));
  fg.setAttribute('aSize', fSize);
  fg.setAttribute('aPhase', new BufferAttribute(fPhase, 1));
  const fx = new Points(
    fg,
    new ShaderMaterial({
      vertexShader: fxVertex,
      fragmentShader: fxFragment,
      transparent: true,
      depthWrite: false,
      uniforms: { uDpr, uProj, uMaxPoint: { value: maxPoint }, uAccent: { value: theme.accent }, uSpark: { value: theme.spark }, uTime, uMotion, uGlow, uIdle },
    }),
  );
  fx.renderOrder = 4;
  fx.frustumCulled = false;
  entries.frustumCulled = false;
  scene.add(tubes, entries, halos, fx, glassBack, glassFront);

  // The parts of the look that differ between a dark theme and a light one.
  function styleTheme() {
    const dark = theme.dark;
    renderer.setClearColor(theme.content, 1);
    for (const m of [glassBack, glassFront]) {
      const u = (m.material as ShaderMaterial).uniforms;
      (u.uEdge!.value as Color).copy(theme.brainEdge);
      if (dark) (u.uEdge!.value as Color).lerp(white, 0.08);
      (u.uHi!.value as Color).copy(dark ? new Color().setRGB(0.55, 0.6, 0.66, LinearSRGBColorSpace) : white);
      u.uBody!.value = dark ? 0.12 : 0.2;
      u.uRim!.value = dark ? 0.62 : 0.55;
      u.uLine!.value = dark ? 0.75 : 0.65;
    }
    for (const m of [halos, fx]) {
      const mat = m.material as ShaderMaterial;
      mat.blending = dark ? AdditiveBlending : NormalBlending;
      mat.needsUpdate = true;
    }
    setIdle();
  }
  function setIdle() {
    uIdle.value = quiet ? IDLE_LIT : theme.dark ? IDLE : IDLE_LIGHT;
  }
  styleTheme();

  // What each tube vertex belongs to, to light it.
  const tubeGroup = Int16Array.from(fig.tubes.group);
  const haloGroup = shared ? tubeGroup : Int16Array.from(fig.halos.group);
  const tubeY = Float32Array.from({ length: fig.tubes.n }, (_, i) => fig.tubes.pos[i * 3 + 1]!);
  const haloY = shared ? tubeY : Float32Array.from({ length: fig.halos.n }, (_, i) => fig.halos.pos[i * 3 + 1]!);

  // ---- Camera and controls. setViewOffset moves the figure's projected centre into the space the panels leave,
  // without moving the orbit target, so it still turns about its own middle.
  const camera = new PerspectiveCamera(FOV, 1, 0.1, 100);
  let fitDist = 13;
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(TARGET);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.rotateSpeed = 0.6;
  controls.zoomSpeed = 0.7;
  controls.minPolarAngle = 0.24 * Math.PI;
  controls.maxPolarAngle = 0.6 * Math.PI;
  controls.autoRotate = !still;
  controls.autoRotateSpeed = 0.8; // a turn in about 75 seconds
  // The Z-Anatomy figure's brain is as small as a real one beside the body, so the wheel zooms towards the cursor and
  // comes in close enough to fill the view with the head; Fit and a double-click bring the whole body back.
  const trueScale = fig.kind === 'z-anatomy';
  controls.zoomToCursor = trueScale;
  const views = trueScale ? MODEL_VIEWS : VIEWS;
  const placeCamera = (view: { az: number; el: number }, dist: number) => {
    camera.position.setFromSpherical(new Spherical(dist, ((90 - view.el) * Math.PI) / 180, (view.az * Math.PI) / 180)).add(TARGET);
    camera.lookAt(TARGET);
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
    const availW = Math.max(160, W - insetRight);
    const availH = Math.max(160, H - insetTop);
    camera.aspect = fullW / fullH;
    camera.setViewOffset(fullW, fullH, fullW / 2 - availW / 2, fullH / 2 - (insetTop + availH / 2), W, H);
    camera.updateProjectionMatrix();
    uProj.value = fullH / (2 * tanHalf);
    const oldFit = fitDist;
    // The true-scale body runs from the crown to the toes, so it is given a little room above and below.
    fitDist = Math.max(FIT_H / ((2 * tanHalf * availH) / fullH), FIT_W / ((2 * tanHalf * availW) / fullH)) * (trueScale ? 1.06 : 1);
    controls.minDistance = fitDist * (trueScale ? 0.1 : 0.45);
    controls.maxDistance = fitDist * 1.6;
    if (first) placeCamera(views.front, fitDist);
    else {
      // About the spot the camera looks at, which a zoom moves off the figure's middle.
      const k = fitDist / oldFit;
      camera.position.sub(controls.target).multiplyScalar(k).add(controls.target);
      // A flight under way (Fit) goes on to the new size's distance, not to the one it set out for.
      if (tween) {
        tween.from.radius *= k;
        tween.dR *= k;
      }
    }
    first = false;
    labelLayer.setAttribute('viewBox', `0 0 ${W} ${H}`);
    invalidate();
  }

  // ---- Labels: areas beside their lobes (with leader lines), hub names at the nerves' tips. Lit ones win collisions.
  const fontFamily = getComputedStyle(labelLayer).fontFamily;
  const measure = document.createElement('canvas').getContext('2d');
  const textWidth = (txt: string, weight: number, size: number) => {
    if (!measure) return txt.length * size * 0.55;
    measure.font = `${weight} ${size}px ${fontFamily}`;
    return measure.measureText(txt).width;
  };
  let labels: Label[] = [];
  let model: NeuralModel | null = null;
  let light: NeuralLight | null = null;
  let litIds: Set<number> | null = null;
  let sparkEntry: number | null = null;
  let sparkNerve = -1;

  function buildLabels() {
    labelLayer.replaceChildren();
    labels = [];
    if (!model) return;
    model.areas.forEach((area, lobe) => {
      const line = document.createElementNS(SVGNS, 'path');
      line.setAttribute('class', 'nl-leader');
      const dot = document.createElementNS(SVGNS, 'circle');
      dot.setAttribute('r', '1.8');
      dot.setAttribute('class', 'nl-dot');
      const text = document.createElementNS(SVGNS, 'text');
      text.textContent = shorten(area.name, 22);
      text.setAttribute('class', 'nl-area');
      labelLayer.append(line, dot, text);
      labels.push({ kind: 'area', index: lobe, text, line, dot, w: textWidth(text.textContent, 600, 12.5), size: 12.5, prio: 2 });
    });
    for (const n of model.nerves) {
      if (!n.name) continue;
      const text = document.createElementNS(SVGNS, 'text');
      text.textContent = shorten(n.name, 24);
      text.setAttribute('class', 'nl-nerve');
      labelLayer.append(text);
      labels.push({ kind: 'nerve', index: n.index, text, w: textWidth(text.textContent, 600, 11.5), size: 11.5, prio: 3 });
    }
    styleLabels();
  }

  function styleLabels() {
    for (const L of labels) {
      const lit = L.kind === 'area' ? !!light?.lobes[L.index] : !!light?.nerves[L.index] || L.index === sparkNerve;
      L.text.classList.toggle('lit', lit);
      L.dot?.classList.toggle('lit', lit);
      L.prio = L.kind === 'area' ? (lit ? 1 : 2) : lit ? 0 : 3;
    }
    labels.sort((a, b) => a.prio - b.prio);
  }

  const tmp = v3(0, 0, 0);
  const toScreen = (p: Vector3): [number, number, number] => {
    tmp.copy(p).project(camera);
    return [(tmp.x + 1) * 0.5 * W, (1 - tmp.y) * 0.5 * H, tmp.z];
  };
  type Box = [number, number, number, number];
  const overlaps = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const boxFor = (x: number, y: number, w: number, anchor: string, size: number): Box => {
    const x0 = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
    return [x0 - 2, y - size + 1, x0 + w + 2, y + 4];
  };
  const inView = (b: Box) => b[0] > 4 && b[1] > 4 && b[2] < W - 4 && b[3] < H - 4;
  const place = (el: SVGTextElement, x: number, y: number, anchor: string) => {
    el.setAttribute('x', x.toFixed(1));
    el.setAttribute('y', y.toFixed(1));
    el.setAttribute('text-anchor', anchor);
  };

  function updateLabels() {
    const s = stage.getBoundingClientRect();
    const panels: Box[] = o.panels().map((el) => {
      const r = el.getBoundingClientRect();
      return [r.left - s.left - 6, r.top - s.top - 6, r.right - s.left + 6, r.bottom - s.top + 6];
    });
    const placed: Box[] = [];
    const camX = camera.position.x - TARGET.x;
    const blend = Math.max(-1, Math.min(1, (camX / camera.position.distanceTo(TARGET)) * 2.5));
    const bb: Box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of fig.outline) {
      const [x, y] = toScreen(p);
      bb[0] = Math.min(bb[0], x);
      bb[1] = Math.min(bb[1], y);
      bb[2] = Math.max(bb[2], x);
      bb[3] = Math.max(bb[3], y);
    }
    const fits = (box: Box) => inView(box) && !panels.some((p) => overlaps(box, p)) && !placed.some((p) => overlaps(box, p));
    for (const L of labels) {
      let done = false;
      if (L.kind === 'area') {
        const at = fig.areaAt[L.index]!;
        const [px, py] = toScreen(v3(Math.abs(at[0]) * blend, at[1], at[2]));
        const firstSide = px >= (bb[0] + bb[2]) / 2 ? 1 : -1;
        search: for (const side of [firstSide, -firstSide]) {
          for (const dy of [0, 16, -16, 32, -32, 48, -48, 64, -64, 80, -80]) {
            const lx = side > 0 ? bb[2] + 18 : bb[0] - 18;
            const ly = py + dy + 4;
            const anchor = side > 0 ? 'start' : 'end';
            const box = boxFor(lx, ly, L.w, anchor, L.size);
            if (!fits(box)) continue;
            place(L.text, lx, ly, anchor);
            L.line!.setAttribute('d', `M${px.toFixed(1)},${py.toFixed(1)}L${(lx - side * 5).toFixed(1)},${(ly - 4).toFixed(1)}`);
            L.dot!.setAttribute('cx', px.toFixed(1));
            L.dot!.setAttribute('cy', py.toFixed(1));
            placed.push(box);
            done = true;
            break search;
          }
        }
        L.line!.style.display = done ? '' : 'none';
        L.dot!.style.display = done ? '' : 'none';
      } else {
        const pts = fig.mains[L.index]!;
        const m = pts.length;
        for (const f of [1, 0.86, 0.72, 0.58]) {
          const k = Math.max(1, Math.round((m - 1) * f));
          const [tx, ty, tz] = toScreen(pts[k]!);
          if (tz > 1) continue;
          const [qx, qy] = toScreen(pts[k - 1]!);
          let dx = tx - qx;
          let dy = ty - qy;
          const d = Math.hypot(dx, dy) || 1;
          dx /= d;
          dy /= d;
          let lx: number;
          let ly: number;
          let anchor: string;
          if (f === 1 && Math.abs(dy) < 0.8) {
            lx = tx + dx * 8;
            ly = ty + 4 + dy * 6;
            anchor = dx >= 0 ? 'start' : 'end';
          } else if (f === 1) {
            lx = tx;
            ly = ty + (dy > 0 ? 15 : -7);
            anchor = 'middle';
          } else {
            lx = tx;
            ly = ty - 7;
            anchor = 'middle';
          }
          const box = boxFor(lx, ly, L.w, anchor, L.size);
          if (!fits(box)) continue;
          place(L.text, lx, ly, anchor);
          placed.push(box);
          done = true;
          break;
        }
      }
      L.text.style.display = done ? '' : 'none';
    }
  }

  // ---- What the record lights.
  function applyLight() {
    if (!model) return;
    light = lightModel(model, litIds);
    const L = light;
    // The cord is lit down to the lowest lit nerve's level (on the model, a lower level is not always lower down).
    let cordTo = Infinity;
    L.nerves.forEach((on, g) => {
      if (on) cordTo = Math.min(cordTo, fig.levelY(nerveLevel(g)) - 0.05);
    });
    const litFor = (group: Int16Array, ys: Float32Array, out: Float32Array) => {
      for (let v = 0; v < group.length; v++) {
        const g = group[v]!;
        let lit = 0;
        if (g >= 0) lit = L.nerves[g] || g === sparkNerve ? 1 : 0;
        else if (g === CORD) lit = ys[v]! >= cordTo ? 1 : 0;
        else if (g <= TRACT) lit = L.lobes[TRACT - g] ? 1 : 0;
        out[v] = lit;
      }
    };
    const tl = tubeGeo.getAttribute('aLit') as BufferAttribute;
    litFor(tubeGroup, tubeY, tl.array as Float32Array);
    tl.needsUpdate = true;
    if (!shared) {
      const hl = haloGeo.getAttribute('aLit') as BufferAttribute;
      litFor(haloGroup, haloY, hl.array as Float32Array);
      hl.needsUpdate = true;
    }
    uLit.value.set(L.lobes[0], L.lobes[1], L.lobes[2], L.lobes[3]);
    uLitCbl.value = L.lobes[4];
    LOBES.forEach((_, lobe) => {
      const level = L.lobes[lobe] ? 1 : 0;
      fLevel.setX(lobe * 2, level);
      fLevel.setX(lobe * 2 + 1, level);
    });
    fLevel.needsUpdate = true;

    // Which entry each slot shows: matches spread along their nerve, then the newest of the rest.
    slotEntry.fill(-1);
    slotMatch.fill(0);
    for (const n of model.nerves) {
      const count = fig.slots[n.index]!.length;
      const filled = fillSlots(n.entries, litIds, count);
      const nerveLit = !!L.nerves[n.index] || n.index === sparkNerve;
      for (let k = 0; k < count; k++) {
        const i = slotStart[n.index]! + k;
        const id = filled[k]!;
        slotEntry[i] = id;
        const match = id >= 0 && !!litIds?.has(id);
        slotMatch[i] = match ? 1 : 0;
        if (id < 0) {
          aSize.setX(i, 0);
          aAlpha.setX(i, 0);
          aHalo.setX(i, 0);
        } else if (match) {
          aSize.setX(i, 15);
          aCore.setX(i, 2.6);
          aHalo.setX(i, 0.18);
          aMix.setX(i, 1);
          aAlpha.setX(i, 1);
        } else {
          const r = slotMain[i] ? 1.45 : 1.1;
          aSize.setX(i, 2 * r + 3);
          aCore.setX(i, r);
          aHalo.setX(i, 0);
          aMix.setX(i, nerveLit ? 1 : 0);
          aAlpha.setX(i, slotAlpha[i]!);
        }
      }
    }
    for (const a of [aSize, aCore, aHalo, aMix, aAlpha]) a.needsUpdate = true;
    // With something lit, the rest of the figure quietens so the lit nerves stand out.
    quiet = anyLight();
    setIdle();
    placeSpark();
    styleLabels();
    invalidate();
  }

  function placeSpark() {
    const on = sparkEntry !== null;
    let at = fig.cordTop;
    if (on) {
      const i = slotEntry.indexOf(sparkEntry!);
      if (i >= 0) at = slotPos[i]!;
    }
    for (let k = 0; k < 3; k++) fPosAttr.setXYZ(SPARK + k, at.x, at.y, at.z);
    fPosAttr.needsUpdate = true;
    fSize.setX(SPARK, on ? 40 : 0);
    fSize.setX(SPARK + 1, on ? 64 : 0);
    fSize.setX(SPARK + 2, on ? 64 : 0);
    fSize.needsUpdate = true;
  }

  // ---- Hover: the nearest shown entry within 10 px gets a small label; a click on it opens it.
  let hoverAt: [number, number] | null = null;
  let hovered = -1;
  // The entry the tip's words are for, and whether it matched: they are written again only when either changes.
  let tipFor = -1;
  let tipLit = false;
  function updateHover() {
    hovered = -1;
    if (!hoverAt) {
      tip.hidden = true;
      return;
    }
    let best = -1;
    let bestD = 100;
    for (let i = 0; i < NS; i++) {
      if (slotEntry[i]! < 0) continue;
      const [x, y, z] = toScreen(slotPos[i]!);
      if (z > 1) continue;
      const d = (x - hoverAt[0]) ** 2 + (y - hoverAt[1]) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best < 0) {
      tip.hidden = true;
      canvas.style.cursor = '';
      return;
    }
    hovered = slotEntry[best]!;
    const [x, y] = toScreen(slotPos[best]!);
    const lit = !!slotMatch[best];
    if (hovered !== tipFor || lit !== tipLit) {
      tipFor = hovered;
      tipLit = lit;
      const [a, b] = o.describe(hovered, lit);
      const lines = tip.children;
      if (lines[0]) lines[0].textContent = a;
      if (lines[1]) lines[1].textContent = b;
    }
    const left = Math.min(Math.round(x + 10), W - 250);
    tip.style.transform = `translate(${Math.max(4, left)}px, ${Math.max(4, Math.round(y - 40))}px)`;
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
    updateHover();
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
    const tap = Math.hypot(ev.clientX - downAt[0], ev.clientY - downAt[1]) < 4;
    downAt = null;
    if (!tap) return;
    const r = canvas.getBoundingClientRect();
    hoverAt = [ev.clientX - r.left, ev.clientY - r.top];
    updateHover();
    if (hovered >= 0) o.onOpen(hovered);
  };

  // ---- Fly to a view (double-click resets).
  let tween: Tween | null = null;
  const curSpherical = () => new Spherical().setFromVector3(camera.position.clone().sub(controls.target));
  function flyTo(view: { az: number; el: number }, ms = 900) {
    const from = curSpherical();
    const to = new Spherical(fitDist, ((90 - view.el) * Math.PI) / 180, (view.az * Math.PI) / 180);
    const dTheta = ((((to.theta - from.theta + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
    tween = { t0: performance.now(), ms, from, fromTarget: controls.target.clone(), dTheta, dPhi: to.phi - from.phi, dR: to.radius - from.radius, linear: false };
    invalidate();
  }
  function stepTween(now: number): boolean {
    if (!tween) return false;
    const k = Math.min(1, (now - tween.t0) / tween.ms);
    const e = tween.linear ? k : k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
    controls.target.lerpVectors(tween.fromTarget, TARGET, e);
    camera.position.setFromSpherical(new Spherical(tween.from.radius + tween.dR * e, tween.from.phi + tween.dPhi * e, tween.from.theta + tween.dTheta * e)).add(controls.target);
    camera.lookAt(controls.target);
    if (k >= 1) {
      const done = tween.done;
      tween = null;
      done?.();
    }
    return true;
  }
  // After Fit the figure turns again once it has held the view a while; never after a drag or a zoom.
  let resumeTimer = 0;
  // A drag or a zoom (OrbitControls starts on the wheel too) took the camera, and Fit has not given it back.
  let userMoved = false;
  function resumeLater() {
    clearTimeout(resumeTimer);
    if (still || disposed || lost) return;
    resumeTimer = window.setTimeout(() => {
      if (still || disposed || lost || tween || userMoved) return;
      controls.autoRotate = true;
      invalidate();
    }, RESUME_MS);
  }
  const onDbl = () => {
    userMoved = false;
    controls.autoRotate = false;
    flyTo(views.front);
    resumeLater();
  };
  // The camera stays where the person puts it: no turning after it, so the view isn't taken back a few seconds later.
  const onStart = () => {
    userMoved = true;
    clearTimeout(resumeTimer);
    controls.autoRotate = false;
    tween = null;
    hoverAt = null;
    tip.hidden = true;
  };
  const onChange = () => invalidate();

  // ---- The keyboard's zoom. At true scale the brain is small and at the top of the body, so zooming on the figure's
  // middle would only ever reach its waist. The way in leads from there to the brain (the origin, in both figures): the
  // orbit centre nears it faster than the camera closes in, which keeps the brain in view all the way. The way out leads
  // back to the whole figure. Where the wheel has brought something off that way to the middle, the zoom is on that.
  function zoom(nearer: boolean) {
    onStart();
    const { target } = controls;
    /** From the brain (0) to the figure's middle (1). */
    const way = (k: number) => TARGET.clone().multiplyScalar(k);
    const onWay = target.distanceTo(way(target.dot(TARGET) / TARGET.lengthSq())) < 1e-3;
    if (nearer) controls.dollyIn(0.85);
    else controls.dollyOut(0.85);
    if (onWay) {
      const to = way(Math.min(1, camera.position.distanceTo(target) / fitDist) ** 2);
      camera.position.add(to).sub(target);
      target.copy(to);
    }
    invalidate();
  }

  // ---- Pause and play. Pause holds the figure where it is, the pulses and the turn with it; Reduce motion turning on
  // shows the still look. Play runs on from where it held, turning again only if the person hasn't moved the camera
  // since the last Fit.
  function setStill(next: boolean, toStillLook: boolean) {
    paused = next;
    const was = still;
    still = paused || software;
    if (still) {
      clearTimeout(resumeTimer);
      controls.autoRotate = false;
      // The turn stops where it is, rather than coasting on for a second or two under the damping.
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = true;
      if (toStillLook) {
        uPulse.value = 0;
        uMotion.value = 0;
      }
    } else if (was) {
      uPulse.value = 1;
      uMotion.value = 1;
      last = 0;
      controls.autoRotate = !userMoved;
    }
    o.onMotion?.({ paused, canPlay: !software });
    invalidate();
  }

  // ---- The loop: render on demand, and keep going only while something moves. Pulses alone run at 30 fps.
  let raf = 0;
  let dirty = true;
  let last = 0;
  let lastRender = 0;
  let visible = !document.hidden;
  let inFrame = false;
  let frames = 0;
  let disposed = false;
  /** Seconds of motion played: the pulses' clock, which stands while the figure is still. */
  let clock = 0;
  // Adaptive quality, judged over each 2 s of running frames by their intervals and the main thread's work in them.
  // Frames slow and uneven, or the main thread full, step the quality down. Frames slow but as steady as a clock, with
  // the main thread mostly idle, are a cadence: a browser's cap (Safari's Low Power Mode and Chrome's Energy Saver hold
  // pages to 30 fps) or a GPU that just misses each refresh. One step down tells them apart: if the frames come no
  // faster, it was a cap, so the step is taken back and that cadence left alone. After sustained good frames (fast, or
  // steady at the cadence with room to spare) the quality steps back up, waiting twice as long whenever a step up had
  // to be taken back. The same judge as the Galaxy view's (galaxy/scene.ts).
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
    uTime.value = clock;
    renderer.render(scene, camera);
    updateLabels();
    if (hoverAt) updateHover();
    lastRender = now;
    frames++;
  }
  /** Sets the quality: 0 full; 1 without the nerves' halos and with the entries' glow fainter; 2 at one device pixel
   * per CSS pixel; 3 at three quarters of that. */
  function setQuality(level: number) {
    q.level = Math.max(0, Math.min(3, level));
    const d = Math.min(window.devicePixelRatio || 1, 2);
    halos.visible = q.level < 1;
    uGlow.value = q.level >= 1 ? 0.45 : 1;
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
  const anyLight = () => !!light && (light.nerves.some((x) => x) || light.lobes.some((x) => x)) || sparkEntry !== null;
  function frame(now: number) {
    raf = 0;
    if (lost || disposed) return;
    inFrame = true;
    const began = performance.now();
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
    // A stall (building the figure for a new record, the tab coming back) is not the drawing's speed: leave it out.
    const timing = last > 0 && ADAPTIVE && !still && now - last < 250;
    if (timing) {
      if (!q.since) q.since = now;
      q.gaps.push(now - last);
    }
    last = now;
    if (!still) clock += dt;
    const moved = stepTween(now) || controls.update(dt);
    if (moved || dirty || (!still && now - lastRender >= 32)) {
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
    if (moved || !still || controls.autoRotate || tween || dirty) raf = requestAnimationFrame(frame);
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
  // Reduce motion turning on shows the still look; turning off plays on from it.
  const onMotion = () => setStill(motionQuery.matches, true);
  const onLost = (ev: Event) => {
    ev.preventDefault();
    lost = true;
    clearTimeout(resumeTimer);
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    hoverAt = null;
    tip.hidden = true;
    // The labels go with the drawing they name; the view's card takes its place.
    labelLayer.style.visibility = 'hidden';
    o.onLost();
  };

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
  // A software renderer (SwiftShader or llvmpipe, where there is no graphics card to draw with, as in a virtual machine)
  // takes about a tenth of a second for each frame, and the page waits on every one. There the figure starts at the
  // lowest quality: still, at a lower resolution, drawn only when something changes, and it cannot play.
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const rendererName = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  if (ADAPTIVE && /swiftshader|llvmpipe|softpipe|software/i.test(rendererName)) {
    setQuality(3);
    software = true;
    still = true;
    uPulse.value = 0;
    uMotion.value = 0;
    controls.autoRotate = false;
  }
  o.onMotion?.({ paused, canPlay: !software });

  // Each array counted once: the model's halos are its tubes, and its brain's reference points are its positions.
  const geometries = [...new Set([fig.brain, tubeGeo, haloGeo, eg, fg])];
  const arrays = new Set<ArrayBufferView>();
  for (const g of geometries) {
    if (g.index) arrays.add(g.index.array);
    for (const a of Object.values(g.attributes)) arrays.add((a as BufferAttribute).array);
  }
  const geometryBytes = [...arrays].reduce((sum, a) => sum + a.byteLength, 0);

  const api: NeuralScene = {
    setModel(m) {
      model = m;
      tipFor = -1;
      buildLabels();
      sparkNerve = sparkEntry !== null ? (m.nerveOf.get(sparkEntry) ?? -1) : -1;
      applyLight();
    },
    setLight(ids) {
      litIds = ids && ids.size ? ids : null;
      tipFor = -1;
      applyLight();
    },
    setSpark(entry) {
      sparkEntry = entry;
      sparkNerve = entry !== null && model ? (model.nerveOf.get(entry) ?? -1) : -1;
      applyLight();
    },
    setInsets(top, right) {
      if (top === insetTop && right === insetRight) return;
      insetTop = top;
      insetRight = right;
      layout();
    },
    restyle() {
      const next = readTheme(stage);
      for (const k of THEME_KEYS) theme[k].copy(next[k]);
      theme.dark = next.dark;
      styleTheme();
      invalidate();
    },
    faceFront: onDbl,
    zoom,
    setPaused(p) {
      if (p !== paused) setStill(p, false);
    },
    setView(name) {
      clearTimeout(resumeTimer);
      controls.autoRotate = false;
      tween = null;
      controls.target.copy(TARGET);
      placeCamera(views[name] ?? views.front, fitDist);
      controls.update(0);
      if (!lost) render(performance.now());
    },
    turntable(seconds = 7, degrees = 360) {
      clearTimeout(resumeTimer);
      controls.autoRotate = false;
      return new Promise<void>((resolve) => {
        tween = { t0: performance.now(), ms: seconds * 1000, from: curSpherical(), fromTarget: controls.target.clone(), dTheta: (degrees * Math.PI) / 180, dPhi: 0, dR: 0, linear: true, done: resolve };
        invalidate();
      });
    },
    stats() {
      if (!lost) render(performance.now());
      const info = renderer.info;
      return {
        figure: fig.kind,
        triangles: info.render.triangles,
        calls: info.render.calls,
        geometryBytes,
        genMs: Math.round(fig.genMs),
        slots: NS,
        shown: slotEntry.reduce((n, id) => n + (id >= 0 ? 1 : 0), 0),
        pixelRatio: renderer.getPixelRatio(),
        quality: q.level,
        frameMsAvg: q.avg,
        frames,
        renderer: rendererName,
        paused,
        still,
        seconds: clock,
        turning: controls.autoRotate,
        framing: !userMoved,
        distance: camera.position.distanceTo(TARGET),
        camera: camera.position.toArray(),
        target: controls.target.toArray(),
      };
    },
    dispose() {
      disposed = true;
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
      // The figure's geometry stays in memory for the next time the view opens; its GPU copies go with the renderer.
      for (const g of geometries) g.dispose();
      for (const m of [glassBack, glassFront, tubes, halos, entries, fx]) (m.material as ShaderMaterial).dispose();
      renderer.dispose();
      labelLayer.replaceChildren();
      if (window.skeinwiseNeural?.setView === api.setView) delete window.skeinwiseNeural;
    },
  };
  window.skeinwiseNeural = { ready: true, webgl: true, setView: api.setView, turntable: api.turntable, stats: api.stats, setPaused: api.setPaused };
  return api;
}
