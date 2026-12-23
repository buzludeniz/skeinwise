// The Neural view: the record as a nervous system you can turn and zoom, in the app's theme. Lobes are areas (the
// biggest folders), nerves are hubs, points along a nerve are entries. A search lights its nerves, the lobes of their
// areas and the cord between them, and the inspector lists the matches; a new entry lands as a spark. Pause (P), beside
// Fit, holds the motion where it is. The 3D scene (neural/scene.ts, with three.js) loads on first use. The Graph, one
// switch away, keeps every layout of the map.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Focus, Pause, Plus, X } from 'lucide-preact';
import { clearLight, go, openEntry, setBrainMode } from '../actions.ts';
import { fmtDate, fmtNum, plural } from '../format.ts';
import { buildNeuralModel, lightModel, type NeuralModel } from '../neural/model.ts';
import type { NeuralScene } from '../neural/scene.ts';
import '../neural/neural.css';
import { ADD_STEP } from '../nextStep.ts';
import { setState, useApp } from '../store.ts';
import { neuralVars, theme } from '../themes.ts';
import type { BrainData } from '../types.ts';
import { Button, Empty, Segmented } from '../ui/common.tsx';
import { BRAIN_MODES } from './BrainView.tsx';
import { inAreas, LightSearch, LitInspector } from './LitPanel.tsx';

type Point = BrainData['points'][number];

// The record's entry ids when it last loaded, kept across visits to the view, so an entry that arrives while the person
// is elsewhere still lands as a spark when they come back.
let knownIds: Set<number> | null = null;

/** Notes what is new since the record last loaded and sparks the newest of it. */
function useSparkOnNewEntries(brain: BrainData | null) {
  useEffect(() => {
    if (!brain) return;
    const ids = new Set(brain.points.map((p) => p[0]));
    if (knownIds) {
      let newest: Point | null = null;
      for (const p of brain.points) if (!knownIds.has(p[0]) && (!newest || p[7] > newest[7])) newest = p;
      if (newest) setState({ spark: newest[0] });
    }
    knownIds = ids;
  }, [brain]);
}

export function NeuralView() {
  const brain = useApp((s) => s.brain);
  const lit = useApp((s) => s.lit);
  const spark = useApp((s) => s.spark);
  const compact = useApp((s) => s.compact);
  const clip = useApp((s) => s.clip);
  // The view's glass and figure take the app's theme; the scene reads the figure's colours again when it changes.
  const themeKey = useApp((s) => s.config?.appearance.theme ?? 'dusk');
  const looks = useMemo(() => neuralVars(theme(themeKey)), [themeKey]);
  const model = useMemo(() => (brain ? buildNeuralModel(brain) : null), [brain]);
  useSparkOnNewEntries(brain);

  const root = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<SVGSVGElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const views = useRef<HTMLDivElement>(null);
  const insp = useRef<HTMLElement>(null);
  const [scene, setScene] = useState<NeuralScene | null>(null);
  const [failed, setFailed] = useState<'webgl' | 'load' | 'lost' | null>(null);
  // Whether the motion is paused (Reduce motion starts it paused), and whether it can play (not on a software renderer).
  const [motion, setMotion] = useState({ paused: false, canPlay: true });
  /** Which figure is drawn; the Z-Anatomy one carries its credit in the legend, wherever it is drawn (CC BY-SA 4.0 asks
   * for it). */
  const [figureKind, setFigureKind] = useState<'z-anatomy' | 'built' | null>(null);

  // What the tip and the scene's labels need, read fresh each time through a ref.
  const live = useRef({ brain, model });
  live.current = { brain, model };

  useEffect(() => {
    let gone = false;
    let made: NeuralScene | null = null;
    import('../neural/scene.ts')
      .then(async ({ createNeuralScene, loadFigure }) => {
        // The Z-Anatomy model, fetched once a page; the built figure if it cannot be had.
        const figure = await loadFigure();
        if (gone || !stage.current || !canvas.current || !labels.current || !tip.current) return;
        made = createNeuralScene({
          figure,
          stage: stage.current,
          canvas: canvas.current,
          labels: labels.current,
          tip: tip.current,
          panels: () => [...(root.current?.querySelectorAll('[data-neural-panel]') ?? [])],
          describe: (id, match) => describe(id, match, live.current.brain, live.current.model),
          onOpen: (id) => openEntry(id),
          onLost: () => setFailed('lost'),
          onMotion: setMotion,
        });
        if (made) {
          setScene(made);
          setFigureKind(figure.kind);
        } else setFailed('webgl');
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
  useEffect(() => {
    scene?.setSpark(spark);
  }, [scene, spark, model]);

  // The figure centres in the space the controls at the top and the inspector leave.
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

  // As in the Graph: Esc puts the lit points back, plus and minus zoom, and F frames the figure (facing front, here). P
  // pauses the motion or plays it, as in the Galaxy view.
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
      else if ((e.key === 'f' || e.key === 'F') && plain) keyScene.current?.faceFront();
      else if ((e.key === '+' || e.key === '=' || e.key === '-') && plain) keyScene.current?.zoom(e.key !== '-');
      else if ((e.key === 'p' || e.key === 'P') && plain && keyMotion.current.canPlay) keyScene.current?.setPaused(!keyMotion.current.paused);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const empty = brain && brain.points.length === 0;
  const shownAreas = model?.areas.length ?? 0;
  const sparked = spark !== null && brain ? brain.points.find((p) => p[0] === spark) : undefined;
  const explained = model && !empty && !compact;
  const credited = figureKind === 'z-anatomy';
  const loading = !scene && !failed && (
    <p class="neural-loading" role="status">
      Loading the figure…
    </p>
  );

  return (
    <section class={`view neural-view${compact ? ' compact' : ''}`} aria-label="Brain, Neural view" ref={root} style={looks}>
      <div class="neural-stage" ref={stage}>
        <canvas
          ref={canvas}
          class="neural-canvas"
          role="img"
          aria-label={model ? summary(model) : 'The record drawn as a nervous system'}
          hidden={!!failed}
        />
        <svg class="neural-labels" ref={labels} aria-hidden="true" />
        <div class="neural-tip" ref={tip} role="tooltip" hidden>
          <p class="neural-tip-title" />
          <p class="neural-tip-meta" />
        </div>
        {!empty && loading}
      </div>

      <h1 class="sr-only">Neural</h1>
      {/* The Graph's controls, in the Graph's places (BrainView): the View switch at the top left, and search and Fit at
          the top right. On a phone the switch sits above the search, as there. */}
      {!compact && (
        <div class="brain-layouts" ref={views}>
          <Segmented label="View" options={BRAIN_MODES} value="neural" onChange={setBrainMode} />
        </div>
      )}
      <div class="brain-top" ref={tools}>
        {compact && <Segmented label="View" options={BRAIN_MODES} value="neural" onChange={setBrainMode} />}
        <div class="brain-tools" data-neural-panel>
          <LightSearch />
          <Button icon={Focus} kind="quiet" title="Frame the whole figure, facing front (F)" onClick={() => scene?.faceFront()}>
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
            <Empty title="The Neural view didn't load">
              <p>Its drawing code couldn't be fetched, most often because Skeinwise was updated after this page opened. Open a new tab at the address Skeinwise printed when it started.</p>
            </Empty>
          ) : (
            <Empty title={failed === 'lost' ? 'The Neural view stopped drawing' : "This browser can't draw the Neural view"}>
              <p>
                {failed === 'lost'
                  ? 'The graphics card took its drawing context back. The Graph still works, and reopening the Brain brings the Neural view back.'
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
          {loading}
        </div>
      )}

      {lit && brain && model && !clip && (
        <LitInspector
          refEl={insp}
          brain={brain}
          areaOf={(id) => model.areas[model.lobeOf.get(id) ?? -1]?.name}
          note={litNote(model, lit.ids)}
          panel={{ 'data-neural-panel': '' }}
        />
      )}
      <div class="neural-foot">
        {sparked && brain && model && !clip && <SparkNote point={sparked} brain={brain} model={model} />}
        {/* On a phone, and on an empty record, the legend is the figure's credit alone. */}
        {(explained || credited) && (
          <p class="neural-legend glass" data-neural-panel>
            {explained && (
              <>
                {brain && `${plural(brain.total ?? brain.points.length, 'entry', 'entries')} in ${plural(shownAreas, 'area')}. `}
                {model.kind === 'hub' ? 'Lobes are areas, nerves are hubs' : model.kind === 'project' ? 'Lobes are areas, nerves are projects' : 'Lobes are areas, nerves are sources'}
                , points are entries. Drag to turn, scroll or press + and − to zoom, double-click to face front.
                {model.hiddenGroups > 0 && ` ${plural(model.hiddenGroups, 'smaller group')} are in the Graph.`}
              </>
            )}
            {credited && (
              <span class="neural-credit">
                Figure:{' '}
                <a href="https://www.z-anatomy.com" target="_blank" rel="noopener noreferrer">
                  Z-Anatomy
                </a>
                ,{' '}
                <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener noreferrer">
                  CC BY-SA 4.0
                </a>
                ,{' '}
                <a href="/models/LICENSE.txt" target="_blank" rel="noopener">
                  adapted
                </a>
                {!compact && ': parts removed, decimated, regrouped.'}
              </span>
            )}
          </p>
        )}
      </div>
      {model && <Outline model={model} />}
    </section>
  );
}

/** What the canvas says to a screen reader. */
function summary(model: NeuralModel): string {
  const named = model.nerves.filter((n) => n.name).length;
  const areas = model.areas.map((a) => a.name).join(', ');
  return `The record as a nervous system: ${plural(model.areas.length, 'area')}${areas ? ` (${areas})` : ''} as lobes of the brain, ${plural(named, 'nerve')} for its biggest ${model.kind === 'hub' ? 'hubs' : model.kind === 'project' ? 'projects' : 'sources'}.`;
}

/** The tip's two lines for an entry under the pointer. */
function describe(id: number, match: boolean, brain: BrainData | null, model: NeuralModel | null): [string, string] {
  const p = brain?.points.find((x) => x[0] === id);
  const nerve = model?.nerves[model.nerveOf.get(id) ?? -1];
  const lobe = model?.lobeOf.get(id);
  const area = lobe !== undefined ? model?.areas[lobe]?.name : undefined;
  const title = p?.[8] ? (p[8].length > 64 ? `${p[8].slice(0, 63)}…` : p[8]) : 'Untitled';
  const meta = [match ? 'Matches' : null, nerve?.name, area, p ? fmtDate(p[7]) : null].filter(Boolean).join(' · ');
  return [title, `${meta} · click to open`];
}

/** The areas and nerves as a list, for a screen reader (the drawn labels are hidden from it). */
function Outline({ model }: { model: NeuralModel }) {
  const lit = useApp((s) => s.lit);
  const light = lit ? lightModel(model, lit.ids) : null;
  return (
    <div class="sr-only">
      <h2>Areas</h2>
      <ul>
        {model.areas.map((a, i) => (
          <li key={a.name}>
            {a.name}, {plural(a.count, 'entry', 'entries')}
            {light?.lobes[i] ? ', lit' : ''}
          </li>
        ))}
      </ul>
      <h2>Nerves</h2>
      <ul>
        {model.nerves
          .filter((n) => n.name)
          .map((n) => (
            <li key={n.index}>
              {n.name}, {plural(n.count, 'entry', 'entries')}
              {light?.nerves[n.index] ? ', lit' : ''}
            </li>
          ))}
      </ul>
    </div>
  );
}

/** What the inspector says about the lit entries: their areas, and whether their nerves are lit. */
function litNote(model: NeuralModel, ids: Set<number>): string {
  const light = lightModel(model, ids);
  const n = ids.size;
  const nerves = light.onNerves ? (light.onNerves < n ? `${fmtNum(light.onNerves)} sit on lit nerves.` : 'Their nerves are lit.') : 'None is on a nerve yet: nerves come from hubs.';
  return `${inAreas(light.areaNames)} ${nerves}`.trim();
}

/** Says where the new entry landed, with a way to open it. */
function SparkNote({ point, brain, model }: { point: Point; brain: BrainData; model: NeuralModel }) {
  const source = brain.sources.find((s) => s.id === point[3])?.label ?? 'a source';
  const nerve = model.nerves[model.nerveOf.get(point[0]) ?? -1];
  return (
    <div class="neural-spark glass" role="status" data-neural-panel>
      <span class="neural-spark-dot" aria-hidden="true" />
      <p>
        <strong>New entry</strong> from {source}
        {nerve?.name ? ` in ${nerve.name}` : ''}.{!nerve && ' It joins a nerve once the organiser files it.'}
      </p>
      <Button kind="quiet" small onClick={() => openEntry(point[0])}>
        Show
      </Button>
      <Button icon={X} kind="quiet" small aria-label="Dismiss" onClick={() => setState({ spark: null })} />
    </div>
  );
}
