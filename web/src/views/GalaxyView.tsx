// The Galaxy view: the record as two galaxies colliding in deep space, every entry a star, a black hole at each core.
// Chats make one galaxy and notes and files the other (or, when the record is nearly all one kind, its earlier and later
// halves; a record of only a few entries is one galaxy); each galaxy's spiral arms are its areas, and newer entries
// shine brighter. The two fall together, swing through each other throwing out tidal tails, and merge, over and over,
// each time from a new angle. Pause (P), beside Fit, holds the motion where it is. A search lights its stars and lists
// them in the inspector, as in the Neural view. The 3D scene (galaxy/scene.ts, with three.js) loads on first use; the
// physics is galaxy/model.ts.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Focus, Pause, Plus } from 'lucide-preact';
import { clearLight, go, openEntry, setBrainMode } from '../actions.ts';
import { fmtDate, fmtNum, plural } from '../format.ts';
import { buildGalaxyModel, lightGalaxy, type GalaxyModel } from '../galaxy/model.ts';
import type { GalaxyScene } from '../galaxy/scene.ts';
import '../neural/neural.css';
import '../galaxy/galaxy.css';
import { ADD_STEP } from '../nextStep.ts';
import { useApp } from '../store.ts';
import { galaxyVars, theme } from '../themes.ts';
import type { BrainData } from '../types.ts';
import { Button, Empty, Segmented } from '../ui/common.tsx';
import { BRAIN_MODES } from './BrainView.tsx';
import { inAreas, LightSearch, LitInspector } from './LitPanel.tsx';

const SWATCH = ['var(--star-a)', 'var(--star-b)'] as const;

export function GalaxyView() {
  const brain = useApp((s) => s.brain);
  const lit = useApp((s) => s.lit);
  const compact = useApp((s) => s.compact);
  const clip = useApp((s) => s.clip);
  // Space and the panels take the app's theme; the scene reads the stars' colours again when it changes.
  const themeKey = useApp((s) => s.config?.appearance.theme ?? 'dusk');
  const looks = useMemo(() => galaxyVars(theme(themeKey)), [themeKey]);
  const model = useMemo(() => (brain && brain.points.length ? buildGalaxyModel(brain) : null), [brain]);

  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const name0 = useRef<HTMLDivElement>(null);
  const name1 = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const views = useRef<HTMLDivElement>(null);
  const insp = useRef<HTMLElement>(null);
  const [scene, setScene] = useState<GalaxyScene | null>(null);
  const [failed, setFailed] = useState<'webgl' | 'load' | 'lost' | null>(null);
  // Whether the motion is paused (Reduce motion starts it paused), and whether it can play (not on a software renderer).
  const [motion, setMotion] = useState({ paused: false, canPlay: true });

  // What the tip needs, read fresh each time through a ref.
  const live = useRef({ brain, model });
  live.current = { brain, model };

  useEffect(() => {
    let gone = false;
    let made: GalaxyScene | null = null;
    import('../galaxy/scene.ts')
      .then(({ createGalaxyScene }) => {
        if (gone || !stage.current || !canvas.current || !tip.current || !name0.current || !name1.current) return;
        made = createGalaxyScene({
          stage: stage.current,
          canvas: canvas.current,
          tip: tip.current,
          names: [name0.current, name1.current],
          describe: (id, match) => describe(id, match, live.current.brain, live.current.model),
          onOpen: (id) => openEntry(id),
          onLost: () => setFailed('lost'),
          onMotion: setMotion,
        });
        if (made) setScene(made);
        else setFailed('webgl');
      })
      .catch(() => !gone && setFailed('load'));
    return () => {
      gone = true;
      made?.dispose();
    };
  }, []);

  useEffect(() => {
    if (scene && model) scene.setModel(model);
  }, [scene, model]);
  useEffect(() => {
    scene?.restyle();
  }, [scene, looks]);
  useEffect(() => {
    scene?.setLight(lit?.ids ?? null);
  }, [scene, lit, model]);

  // The collision centres in the space the controls at the top and the inspector leave.
  useLayoutEffect(() => {
    if (!scene) return;
    const bottom = (el: HTMLElement | null) => (el ? el.offsetTop + el.offsetHeight : 0);
    const measure = () => {
      const top = Math.max(bottom(tools.current), bottom(views.current));
      const right = !compact && insp.current ? insp.current.offsetWidth + 16 : 0;
      scene.setInsets(top, right);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (tools.current) ro.observe(tools.current);
    if (views.current) ro.observe(views.current);
    if (insp.current) ro.observe(insp.current);
    return () => ro.disconnect();
  }, [scene, lit, compact]);

  // As in the Graph: Esc puts the lit stars back, and F frames the whole scene. P pauses the motion or plays it.
  const keyScene = useRef(scene);
  keyScene.current = scene;
  const keyMotion = useRef(motion);
  keyMotion.current = motion;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('.side-panel, .modal-open')) return;
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
      if (e.key === 'Escape') clearLight();
      else if ((e.key === 'f' || e.key === 'F') && plain) keyScene.current?.fit();
      else if ((e.key === 'p' || e.key === 'P') && plain && keyMotion.current.canPlay) keyScene.current?.setPaused(!keyMotion.current.paused);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const empty = brain && brain.points.length === 0;
  const names = model?.galaxies.map((g) => g.name) ?? ['', ''];

  return (
    <section class={`view galaxy-view${compact ? ' compact' : ''}`} aria-label="Brain, Galaxy view" style={looks}>
      <div class="galaxy-stage" ref={stage}>
        <canvas
          ref={canvas}
          class="galaxy-canvas"
          role="img"
          aria-label={model ? summary(model) : 'The record drawn as two galaxies colliding'}
          hidden={!!failed}
        />
        {[name0, name1].map((ref, g) => (
          <div key={g} class="galaxy-name" ref={ref} aria-hidden="true" style={{ '--swatch': SWATCH[g] }}>
            <span class="galaxy-swatch" />
            {names[g]}
            {model && <small>{fmtNum(model.galaxies[g]!.count)}</small>}
          </div>
        ))}
        <div class="neural-tip" ref={tip} role="tooltip" hidden>
          <p class="neural-tip-title" />
          <p class="neural-tip-meta" />
        </div>
      </div>

      <h1 class="sr-only">Galaxy</h1>
      {/* The Graph's controls, in the Graph's places (BrainView): the View switch at the top left, and search and Fit at
          the top right. On a phone the switch sits above the search, as there. */}
      {!compact && (
        <div class="brain-layouts" ref={views}>
          <Segmented label="View" options={BRAIN_MODES} value="galaxy" onChange={setBrainMode} />
        </div>
      )}
      <div class="brain-top" ref={tools}>
        {compact && <Segmented label="View" options={BRAIN_MODES} value="galaxy" onChange={setBrainMode} />}
        <div class="brain-tools">
          <LightSearch />
          <Button icon={Focus} kind="quiet" title="Frame the whole scene (F)" onClick={() => scene?.fit()}>
            {compact ? undefined : 'Fit'}
          </Button>
          {/* A toggle: its name stays Pause, and pressed means paused. */}
          <Button
            icon={Pause}
            kind="quiet"
            aria-label="Pause"
            aria-pressed={motion.paused || !motion.canPlay}
            aria-keyshortcuts="P"
            disabled={!scene || !motion.canPlay}
            title={!motion.canPlay ? 'Held still: this browser draws in software' : motion.paused ? 'Play the motion (P)' : 'Pause the motion (P)'}
            onClick={() => scene?.setPaused(!motion.paused)}
          >
            {compact ? undefined : 'Pause'}
          </Button>
        </div>
      </div>

      {failed && (
        <div class="neural-fallback glass">
          {failed === 'load' ? (
            <Empty title="The Galaxy view didn't load">
              <p>Its drawing code couldn't be fetched, most often because Skeinwise was updated after this page opened. Open a new tab at the address Skeinwise printed when it started.</p>
            </Empty>
          ) : (
            <Empty title={failed === 'lost' ? 'The Galaxy view stopped drawing' : "This browser can't draw the Galaxy view"}>
              <p>
                {failed === 'lost'
                  ? 'The graphics card took its drawing context back. The Graph still works, and reopening the Brain brings the Galaxy view back.'
                  : 'It needs WebGL2. The Graph works without it, and so does everything else.'}
              </p>
              <Button kind="primary" onClick={() => setBrainMode('graph')}>
                Show the Graph
              </Button>
            </Empty>
          )}
        </div>
      )}
      {empty && (
        <div class="neural-fallback glass">
          <Empty title="Nothing woven yet">
            <p>{ADD_STEP.sentence}</p>
            <Button icon={Plus} kind="primary" onClick={() => go('add')}>
              {ADD_STEP.action}
            </Button>
          </Empty>
        </div>
      )}

      {lit && brain && model && !clip && <LitInspector refEl={insp} brain={brain} areaOf={(id) => areaOf(id, model)} note={litNote(model, lit.ids)} />}
      <div class="neural-foot">
        {model && !compact && (
          <p class="neural-legend galaxy-legend glass">
            <Legend model={model} />
          </p>
        )}
      </div>
      {model && <Outline model={model} />}
    </section>
  );
}

/** "3,140 entries in two galaxies: Chats (1,820) and Notes and files (1,320)…", with each galaxy's colour. */
function Legend({ model }: { model: GalaxyModel }) {
  const [a, b] = model.galaxies;
  const drawn = model.ids.length;
  if (model.split === 'one')
    return (
      <>
        <strong>{plural(model.total, 'entry', 'entries')} in one galaxy</strong>
        {drawn < model.total && ` (${fmtNum(drawn)} drawn as stars)`}, too few to make two. Spiral arms are areas, every star
        an entry, the newest brightest. Drag to turn, scroll to zoom, double-click to fit.
      </>
    );
  return (
    <>
      <strong>{plural(model.total, 'entry', 'entries')} in two galaxies</strong>
      {drawn < model.total && ` (${fmtNum(drawn)} drawn as stars)`}:{' '}
      <span class="galaxy-swatch" style={{ '--swatch': SWATCH[0] }} aria-hidden="true" />
      {a.name} ({fmtNum(a.count)}) and <span class="galaxy-swatch" style={{ '--swatch': SWATCH[1] }} aria-hidden="true" />
      {b.name} ({fmtNum(b.count)}){model.split === 'time' ? `, split at ${fmtDate(model.splitAt)}` : ''}. Spiral arms are areas, every star an entry, the newest
      brightest. Drag to turn, scroll to zoom, double-click to fit.
    </>
  );
}

/** The arm an entry's star is on, named for its area (or Other). */
function areaOf(id: number, model: GalaxyModel): string | undefined {
  const s = model.starOf.get(id);
  return s === undefined ? undefined : model.galaxies[model.galaxy[s]!]!.arms[model.arm[s]!]?.name;
}

/** What the inspector says about the lit entries: how many in each galaxy, and on which arms. */
function litNote(model: GalaxyModel, ids: Set<number>): string {
  const light = lightGalaxy(model, ids);
  const parts =
    model.split === 'one'
      ? light.stars
        ? [`${fmtNum(light.stars)} drawn as ${light.stars === 1 ? 'a star' : 'stars'}`]
        : []
      : model.galaxies.map((g, i) => (light.perGalaxy[i] ? `${fmtNum(light.perGalaxy[i]!)} in ${g.name}` : null)).filter(Boolean);
  const arms = new Map<string, number>();
  model.galaxies.forEach((g, i) => g.arms.forEach((a, k) => light.perArm[i as 0 | 1][k] && arms.set(a.name, (arms.get(a.name) ?? 0) + light.perArm[i as 0 | 1][k]!)));
  const named = [...arms].sort((x, y) => y[1] - x[1]).map(([name]) => name);
  const shown = named.length > 4 ? [...named.slice(0, 3), plural(named.length - 3, 'more area')] : named;
  const where = parts.length ? `${parts.join(', ')}.` : 'None is drawn as a star.';
  const off = ids.size - light.stars;
  return [where, inAreas(shown), off > 0 && light.stars > 0 ? `${fmtNum(off)} not drawn as stars.` : ''].filter(Boolean).join(' ');
}

/** What the canvas says to a screen reader. */
function summary(model: GalaxyModel): string {
  const [a, b] = model.galaxies;
  if (model.split === 'one') return `The record as one galaxy, every entry a star: ${plural(a.count, 'star')}, with its areas as spiral arms.`;
  return `The record as two galaxies colliding, every entry a star: ${a.name}, ${plural(a.count, 'star')}, and ${b.name}, ${plural(b.count, 'star')}, with their areas as spiral arms.`;
}

/** The tip's two lines for the star under the pointer: its title, then its galaxy, area and date. */
function describe(id: number, match: boolean, brain: BrainData | null, model: GalaxyModel | null): [string, string] {
  const s = model?.starOf.get(id);
  const p = s !== undefined ? brain?.points[s] : undefined;
  const point = p && p[0] === id ? p : brain?.points.find((x) => x[0] === id);
  const galaxy = model && s !== undefined && model.split !== 'one' ? model.galaxies[model.galaxy[s]!]!.name : undefined;
  const area = model ? areaOf(id, model) : undefined;
  const title = point?.[8] ? (point[8].length > 64 ? `${point[8].slice(0, 63)}…` : point[8]) : 'Untitled';
  const meta = [match ? 'Matches' : null, area, galaxy, point ? fmtDate(point[7]) : null].filter(Boolean).join(' · ');
  return [title, `${meta} · click to open`];
}

/** The galaxies and their arms as a list, for a screen reader (the drawn names are hidden from it). */
function Outline({ model }: { model: GalaxyModel }) {
  const lit = useApp((s) => s.lit);
  const light = lit ? lightGalaxy(model, lit.ids) : null;
  return (
    <div class="sr-only">
      <h2>{model.split === 'one' ? 'Galaxy' : 'Galaxies'}</h2>
      <ul>
        {model.galaxies.map(
          (g, i) =>
            g.count > 0 && (
              <li key={g.name}>
                {g.name}, {plural(g.count, 'entry', 'entries')}
                {light?.perGalaxy[i] ? `, ${fmtNum(light.perGalaxy[i]!)} lit` : ''}
                {g.arms.length > 0 && (
                  <ul>
                    {g.arms.map((a, k) => (
                      <li key={a.name}>
                        {a.name}, {plural(a.count, 'entry', 'entries')}
                        {light?.perArm[i as 0 | 1][k] ? `, ${fmtNum(light.perArm[i as 0 | 1][k]!)} lit` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ),
        )}
      </ul>
    </div>
  );
}
