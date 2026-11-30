// The Neural view: the record as a nervous system you can turn and zoom, in the app's theme. Lobes are areas (the
// biggest folders), nerves are hubs, points along a nerve are entries. A search lights its nerves, the lobes of their
// areas and the cord between them, and the inspector lists the matches; a new entry lands as a spark. The 3D scene
// (neural/scene.ts, with three.js) loads on first use. The Graph, one switch away, keeps every layout of the map.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Focus, Plus, Search, X } from 'lucide-preact';
import { clearLight, go, light, message, openEntry, setBrainMode, toast } from '../actions.ts';
import { api, qs } from '../api.ts';
import { KIND_NAMES } from '../brain/parts.ts';
import { fmtDate, fmtNum, plural } from '../format.ts';
import { buildNeuralModel, lightModel, type NeuralModel } from '../neural/model.ts';
import type { NeuralScene } from '../neural/scene.ts';
import '../neural/neural.css';
import { ADD_STEP } from '../nextStep.ts';
import { setState, useApp } from '../store.ts';
import { neuralVars, theme } from '../themes.ts';
import type { BrainData, Hit } from '../types.ts';
import { Button, Empty, Segmented } from '../ui/common.tsx';
import { BRAIN_MODES } from './BrainView.tsx';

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

/** A search snippet, with its matches (marked [ and ] by the server) as <mark>. */
function Snippet({ text }: { text: string }) {
  const parts = text.split(/(\[[^\]]*\])/g);
  return <>{parts.map((p, i) => (p.startsWith('[') && p.endsWith(']') ? <mark key={i}>{p.slice(1, -1)}</mark> : p))}</>;
}

const quoted = (label: string): string | null => /^“(.+)”$/.exec(label)?.[1] ?? null;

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

  // What the tip and the scene's labels need, read fresh each time through a ref.
  const live = useRef({ brain, model });
  live.current = { brain, model };

  useEffect(() => {
    let gone = false;
    let made: NeuralScene | null = null;
    import('../neural/scene.ts')
      .then(({ createNeuralScene }) => {
        if (gone || !stage.current || !canvas.current || !labels.current || !tip.current) return;
        made = createNeuralScene({
          stage: stage.current,
          canvas: canvas.current,
          labels: labels.current,
          tip: tip.current,
          panels: () => [...(root.current?.querySelectorAll('[data-neural-panel]') ?? [])],
          describe: (id, match) => describe(id, match, live.current.brain, live.current.model),
          onOpen: (id) => openEntry(id),
          onLost: () => setFailed('lost'),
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

  // As in the Graph: Esc puts the lit points back, and F frames the figure (facing front, here).
  const keyScene = useRef(scene);
  keyScene.current = scene;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('.side-panel, .modal-open')) return;
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
      if (e.key === 'Escape') clearLight();
      else if ((e.key === 'f' || e.key === 'F') && !e.metaKey && !e.ctrlKey && !e.altKey) keyScene.current?.faceFront();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const empty = brain && brain.points.length === 0;
  const shownAreas = model?.areas.length ?? 0;
  const sparked = spark !== null && brain ? brain.points.find((p) => p[0] === spark) : undefined;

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
          <NeuralSearch />
          <Button icon={Focus} kind="quiet" title="Frame the whole figure, facing front (F)" onClick={() => scene?.faceFront()}>
            {compact ? undefined : 'Fit'}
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
        </div>
      )}

      {lit && brain && model && !clip && <Inspector refEl={insp} brain={brain} model={model} />}
      <div class="neural-foot">
        {sparked && brain && model && !clip && <SparkNote point={sparked} brain={brain} model={model} />}
        {model && !empty && !compact && (
          <p class="neural-legend glass" data-neural-panel>
            {brain && `${plural(brain.total ?? brain.points.length, 'entry', 'entries')} in ${plural(shownAreas, 'area')}. `}
            {model.kind === 'hub' ? 'Lobes are areas, nerves are hubs' : model.kind === 'project' ? 'Lobes are areas, nerves are projects' : 'Lobes are areas, nerves are sources'}
            , points are entries. Drag to turn, scroll to zoom, double-click to face front.
            {model.hiddenGroups > 0 && ` ${plural(model.hiddenGroups, 'smaller group')} are in the Graph.`}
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

function NeuralSearch() {
  const lit = useApp((s) => s.lit);
  const [text, setText] = useState(() => (lit ? (quoted(lit.label) ?? '') : ''));
  const timer = useRef(0);
  // The field follows what is lit: empty when nothing is, and the words of a search lit from elsewhere (a seed, an agent).
  useEffect(() => {
    if (!lit) setText('');
    else {
      const q = quoted(lit.label);
      if (q !== null) setText((t) => (t.trim() === q ? t : q));
    }
  }, [lit]);
  const run = (q: string) => {
    window.clearTimeout(timer.current);
    if (!q.trim()) {
      clearLight();
      return;
    }
    timer.current = window.setTimeout(async () => {
      try {
        const res = await api.get<{ hits: Hit[] }>(`search${qs({ q, limit: 500 })}`);
        light(
          res.hits.map((h) => h.id),
          `“${q.trim()}”`,
        );
      } catch (error) {
        toast(`Search failed: ${message(error)}`, { tone: 'error' });
      }
    }, 180);
  };
  return (
    <label class="brain-search">
      <Search size={15} aria-hidden="true" />
      <span class="sr-only">Light up matching entries</span>
      <input
        type="search"
        placeholder="Light up…"
        value={text}
        onInput={(e) => {
          const v = (e.currentTarget as HTMLInputElement).value;
          setText(v);
          run(v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setText('');
            clearLight();
            (e.currentTarget as HTMLInputElement).blur();
          }
        }}
      />
    </label>
  );
}

const ROWS = 8;

/** What is lit: how many, in which areas, and the entries, with the search's matches marked. */
function Inspector({ refEl, brain, model }: { refEl: { current: HTMLElement | null }; brain: BrainData; model: NeuralModel }) {
  const lit = useApp((s) => s.lit)!;
  const [all, setAll] = useState(false);
  const [hits, setHits] = useState<{ q: string; byId: Map<number, Hit> } | null>(null);
  const q = quoted(lit.label);
  useEffect(() => setAll(false), [lit]);
  // The search's snippets, when what is lit is a search (the person's, a seed's or an agent's).
  useEffect(() => {
    if (!q || hits?.q === q) return;
    let gone = false;
    api
      .get<{ hits: Hit[] }>(`search${qs({ q, limit: 500 })}`)
      .then((res) => !gone && setHits({ q, byId: new Map(res.hits.map((h) => [h.id, h])) }))
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [q]);
  const light = lightModel(model, lit.ids);
  const byId = useMemo(() => new Map(brain.points.map((p) => [p[0], p])), [brain]);
  const sources = useMemo(() => new Map(brain.sources.map((s) => [s.id, s.label])), [brain]);
  const ids = [...lit.ids];
  ids.sort((a, b) => (byId.get(b)?.[7] ?? 0) - (byId.get(a)?.[7] ?? 0));
  const rows = all ? ids : ids.slice(0, ROWS);
  const n = lit.ids.size;
  const areas = light.areaNames;
  const where = areas.length ? `In ${areas.length > 1 ? `${areas.slice(0, -1).join(', ')} and ${areas[areas.length - 1]}` : areas[0]}.` : '';
  const nerves = light.onNerves ? (light.onNerves < n ? `${fmtNum(light.onNerves)} sit on lit nerves.` : 'Their nerves are lit.') : 'None is on a nerve yet: nerves come from hubs.';
  const snip = hits && hits.q === q ? hits.byId : null;
  return (
    <aside class="neural-insp glass" aria-label="What is lit" ref={refEl} data-neural-panel>
      <header>
        <div>
          <h2>
            {q ? `${plural(n, 'entry', 'entries')} match “${q}”` : `${plural(n, 'entry', 'entries')} lit`}
          </h2>
          <p>
            {!q && `${lit.label}. `}
            {where} {nerves}
          </p>
        </div>
        <Button icon={X} kind="quiet" small aria-label="Clear the lit entries" title="Clear (Esc)" onClick={clearLight} />
      </header>
      <ul class="neural-hits">
        {rows.map((id) => {
          const p = byId.get(id);
          const h = snip?.get(id);
          const lobe = model.lobeOf.get(id);
          const area = lobe !== undefined ? model.areas[lobe]?.name : undefined;
          const title = h?.title || p?.[8] || 'Untitled';
          return (
            <li key={id}>
              <button type="button" onClick={() => openEntry(id)}>
                <span class="neural-hit-title">{title}</span>
                {h?.snippet && (
                  <span class="neural-hit-snippet">
                    <Snippet text={h.snippet} />
                  </span>
                )}
                <span class="neural-hit-meta">
                  {[p ? KIND_NAMES[p[1]] : h?.kind, p ? sources.get(p[3]) : h?.sourceLabel, p ? fmtDate(p[7]) : h ? fmtDate(h.createdAt) : null, area]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {n > ROWS && (
        <Button kind="quiet" small onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? 'Show fewer' : `Show all ${fmtNum(n)}`}
        </Button>
      )}
    </aside>
  );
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
