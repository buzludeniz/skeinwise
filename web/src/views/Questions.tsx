// The Workbench's Questions tab: plain questions about the record. The chosen one shows what it answers, a one-line
// answer and a chart; a click on a mark, or Enter on it, lists the entries behind it. Two questions can be counted
// another way (rises and falls by source, project, folder or speaker; comebacks of threads or projects). The chart
// stays up while the next answer is counted, then glides into it (../ui/glide.ts). A question the record can't answer
// yet can be shown with a made-up sample record instead, under a band that says so. The words and shapes live in
// ../questions.ts; the server counts (src/server/questions.ts, src/server/questionSample.ts). The loose thread runs from
// the chosen question to under its title (../ui/thread.tsx).

import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';
import { message } from '../actions.ts';
import { api, qs } from '../api.ts';
import { answerLine, enough, figureFor, firstMark, lastMark, needLine, QUESTION_ORDER, QUESTIONS, stepMark, type Box, type Direction, type Figure } from '../questions.ts';
import { getState, setState, useApp } from '../store.ts';
import type { QuestionAnswer, StreamBy } from '../types.ts';
import { Empty, Segmented, Switch } from '../ui/common.tsx';
import { useGlide, type Glided } from '../ui/glide.ts';
import { LooseThread } from '../ui/thread.tsx';
import { chartHeat, useSeriesColors } from '../ui/seriesColors.ts';
import { useWidth } from '../ui/useWidth.ts';
import { CellEntries } from './CellEntries.tsx';

/** The page's time zone, so days and hours are the person's own. */
function pageZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

const ROSE_BY: readonly (readonly [StreamBy, string])[] = [
  ['source', 'Source'],
  ['project', 'Project'],
  ['folder', 'Folder'],
  ['speaker', 'Speaker'],
];
const BACK_BY = [
  ['thread', 'Threads'],
  ['project', 'Projects'],
] as const;

export function Questions() {
  const key = useApp((s) => s.question);
  const choice = useApp((s) => s.questionBy);
  const revision = useApp((s) => s.revision);
  const tz = useMemo(pageZone, []);
  const by = key === 'rose' ? choice.rose : key === 'back' ? choice.back : undefined;
  const [answer, setAnswer] = useState<QuestionAnswer | null>(null);
  const [sample, setSample] = useState(false);
  const [sampleAnswer, setSampleAnswer] = useState<QuestionAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The mark whose entries are listed, with the question and grouping it belongs to: after a switch, until the effect
  // below clears it, an old mark must not be asked of the new question.
  const [opened, setOpened] = useState<{ box: Box; on: string } | null>(null);
  const on = `${key}|${by ?? ''}`;
  const open = opened?.on === on ? opened.box : null;
  const setOpen = (b: Box | null) => setOpened(b ? { box: b, on } : null);
  const headId = useId();
  const box = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    setOpened(null);
    api.get<QuestionAnswer>(`questions/${key}${qs({ tz, by })}`).then(
      (a) => live && setAnswer(a),
      (e: unknown) => live && setError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [key, by, revision]);

  // Closing the list hands focus back to the chart's mark (the one in the Tab order), not to the page.
  const closeEntries = () => {
    box.current?.querySelector<SVGElement>('svg [data-mark][tabindex="0"]')?.focus();
    setOpen(null);
  };

  const fits = (a: QuestionAnswer | null): a is QuestionAnswer => a !== null && a.key === key && (by === undefined || ('by' in a && a.by === by));
  const current = fits(answer) ? answer : null;
  const ready = current !== null && enough(current.need);
  const short = current !== null && !ready;

  useEffect(() => {
    if (!sample || !short) return;
    let live = true;
    api.get<QuestionAnswer>(`questions/${key}${qs({ tz, by, sample: 1 })}`).then(
      (a) => live && setSampleAnswer(a),
      (e: unknown) => live && setError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [sample, short, key, by]);

  const shownSample = sample && short && fits(sampleAnswer) ? sampleAnswer : null;
  // While the next answer is counted, the last one that drew a chart stays up, so the chart can glide into the next.
  const kept = current === null && answer !== null && enough(answer.need) ? answer : null;
  const chart = ready ? current : (shownSample ?? kept);

  // The sample switch moves between the empty state and the sample's band, so its focus goes with it.
  const switchMoved = useRef(false);
  const flipSample = (v: boolean) => {
    switchMoved.current = true;
    setSample(v);
  };
  useEffect(() => {
    if (!switchMoved.current) return;
    const lost = document.activeElement === null || document.activeElement === document.body;
    const sw = box.current?.querySelector<HTMLElement>('.question button[role="switch"]');
    if (lost && sw) sw.focus();
    if (!sample || shownSample || error) switchMoved.current = false;
  });

  return (
    <div class="questions" ref={box}>
      <ul class="item-list question-list" aria-label="Questions">
        {QUESTION_ORDER.map((k) => (
          <li key={k}>
            <button type="button" class={`item${k === key ? ' on' : ''}`} aria-current={k === key ? 'true' : undefined} onClick={() => setState({ question: k })}>
              <span class="item-title">{QUESTIONS[k].title}</span>
            </button>
          </li>
        ))}
      </ul>
      <article class="question" aria-labelledby={headId}>
        <header class="question-head">
          <h2 id={headId}>
            <span ref={titleRef}>{QUESTIONS[key].title}</span>
          </h2>
          <p class="soft">{QUESTIONS[key].answers}</p>
          <p class="question-answer" aria-live="polite">
            {ready ? answerLine(current) : ''}
          </p>
        </header>
        {key === 'rose' && (
          <Segmented label="Bands by" options={ROSE_BY} value={choice.rose} onChange={(v) => setState({ questionBy: { ...getState().questionBy, rose: v } })} />
        )}
        {key === 'back' && (
          <Segmented label="Comebacks of" options={BACK_BY} value={choice.back} onChange={(v) => setState({ questionBy: { ...getState().questionBy, back: v } })} />
        )}
        {shownSample && current && (
          <div class="band band-sample" role="note">
            <p>
              <strong>Sample data, not your record.</strong> {needLine(current.need)}
            </p>
            <Switch label="Show with sample data" checked={sample} onChange={flipSample} />
          </div>
        )}
        {error ? (
          <Empty title="Couldn't answer this">{error}</Empty>
        ) : chart ? (
          <QuestionChart answer={chart} busy={chart === kept} onMark={chart === shownSample ? null : setOpen} />
        ) : short ? (
          <Empty title="Too little to answer yet">
            <p>{needLine(current.need)}</p>
            <Switch label="Show with sample data" checked={sample} onChange={flipSample} />
          </Empty>
        ) : (
          <p class="soft pad">Counting…</p>
        )}
        {open?.mark && (
          <CellEntries path={`questions/${key}/entries`} q={{ mark: open.mark, ...(tz ? { tz } : {}), ...(by ? { by } : {}) }} label={open.name} onClose={closeEntries} />
        )}
      </article>
      <LooseThread within={box} title={titleRef} cause={key} />
    </div>
  );
}

/**
 * The answer's chart. `busy` while it stands in for the next answer, and then nothing in it can be clicked. With no
 * `onMark` (the sample), its marks can be walked and read but list nothing.
 */
function QuestionChart({ answer, busy, onMark }: { answer: QuestionAnswer; busy: boolean; onMark: ((b: Box) => void) | null }) {
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const figure = useMemo(() => figureFor(answer, width), [answer, width]);
  const colors = useSeriesColors(Math.max(2, figure.legend.length));
  const drawn = figure.boxes.some((b) => b.mark !== null);
  return (
    <div class="plot question-plot" ref={box} aria-busy={busy ? 'true' : undefined} inert={busy}>
      {drawn ? (
        <FigureSvg figure={figure} cause={answer} width={width} colors={colors} onMark={onMark} />
      ) : (
        <Empty title="Nothing to draw yet" />
      )}
      {drawn && figure.boxes.some((b) => b.heat !== undefined) && <HeatKey />}
      {drawn && figure.legend.length > 0 && (
        <ul class="chart-legend" aria-label="Colours">
          {figure.legend.map((name, i) => (
            <li key={name}>
              <span class="dot" style={{ background: colors[i] }} aria-hidden="true" />
              {name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const shade = (share: number) => `color-mix(in srgb, var(--accent) ${chartHeat(share)}%, transparent)`;

/** How the shading reads, from the faintest cell to the fullest. Each cell's own label carries its count. */
function HeatKey() {
  return (
    <div class="heat-key" aria-hidden="true">
      <span>Fewer</span>
      {[0, 0.25, 0.5, 0.75, 1].map((s) => (
        <span key={s} class="heat-swatch" style={{ background: shade(s) }} />
      ))}
      <span>More</span>
    </div>
  );
}

function paint(b: Box, colors: string[]): string {
  if (b.heat !== undefined) return shade(b.heat);
  if (b.series !== undefined) return colors[b.series] ?? 'var(--accent)';
  return 'color-mix(in srgb, var(--ink) 6%, transparent)';
}

const ARROWS: Record<string, Direction> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

/** A comeback's arc: half an ellipse standing on the bottom corners of its box. */
const arcPath = (b: Glided) => `M${b.x.toFixed(1)} ${(b.y + b.h).toFixed(1)} A${(b.w / 2).toFixed(1)} ${b.h.toFixed(1)} 0 0 1 ${(b.x + b.w).toFixed(1)} ${(b.y + b.h).toFixed(1)}`;

/**
 * The figure as SVG. Boxes with entries behind them are buttons with one Tab stop between them: the arrows move to the
 * nearest one that way (or, in a list, the one before or after), Home and End to the first and last, and Enter or
 * Space lists its entries. Without `onMark` they are pictures the same keys walk. A new `cause` glides the boxes from
 * where they were; the arrows go by where they are headed.
 */
function FigureSvg({ figure, cause, width, colors, onMark }: { figure: Figure; cause: unknown; width: number; colors: string[]; onMark: ((b: Box) => void) | null }) {
  const { boxes } = figure;
  const glide = useGlide(boxes, cause);
  const [focus, setFocus] = useState<string | null>(null);
  // One ref for the chart, not one a mark: those would be dropped and set again for every mark on every frame of a glide.
  const svg = useRef<SVGSVGElement>(null);
  const at = boxes.findIndex((b) => b.key === focus && b.mark !== null);
  const active = at >= 0 ? at : firstMark(boxes);
  const move = (to: number) => {
    const b = boxes[to];
    if (!b) return;
    setFocus(b.key);
    svg.current?.querySelector<SVGElement>(`[data-mark="${to}"]`)?.focus();
  };
  const onKey = (i: number, e: KeyboardEvent) => {
    const dir = ARROWS[e.key];
    let to = -1;
    if (dir) to = stepMark(figure, i, dir);
    else if (e.key === 'Home') to = firstMark(boxes);
    else if (e.key === 'End') to = lastMark(boxes);
    else if (onMark && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onMark(boxes[i]!);
      return;
    } else return;
    e.preventDefault();
    move(to);
  };
  return (
    <svg ref={svg} width={width} height={figure.height} role="group" aria-label={figure.summary}>
      {figure.rules.map((r) => (
        <line key={r.key} class="grid" x1={r.x1} y1={r.y1} x2={r.x2} y2={r.y2} />
      ))}
      {figure.paths?.map((p) =>
        p.kind === 'area' ? (
          <path key={p.key} class="area" d={p.d} fill={`color-mix(in srgb, ${colors[p.series] ?? 'var(--accent)'} 16%, transparent)`} aria-hidden="true" />
        ) : (
          <path key={p.key} class="curve" d={p.d} stroke={colors[p.series] ?? 'var(--accent)'} aria-hidden="true" />
        ),
      )}
      {glide.gone.map((b) =>
        b.arc ? (
          <path key={`gone ${b.key}`} class="arc" d={arcPath(b)} stroke={paint(b, colors)} opacity={b.fade} aria-hidden="true" />
        ) : (
          <rect key={`gone ${b.key}`} class="cell" x={b.x} y={b.y} width={b.w} height={b.h} rx={Math.min(3, b.w / 4)} fill={paint(b, colors)} opacity={b.fade} aria-hidden="true" />
        ),
      )}
      {boxes.map((b, i) => {
        const g: Glided = glide.boxes[i] ?? b;
        if (b.mark === null)
          return <rect key={b.key} class="cell" x={g.x} y={g.y} width={g.w} height={g.h} rx={Math.min(3, g.w / 4)} fill={paint(b, colors)} opacity={g.fade} aria-hidden="true" />;
        const mark = {
          'data-mark': i,
          role: onMark ? ('button' as const) : ('img' as const),
          tabIndex: i === active ? 0 : -1,
          'aria-label': b.label,
          onClick: () => {
            setFocus(b.key);
            onMark?.(b);
          },
          onKeyDown: (e: KeyboardEvent) => onKey(i, e),
          onFocus: () => setFocus(b.key),
        };
        return b.arc ? (
          <path key={b.key} {...mark} class="mark arc" d={arcPath(g)} stroke={paint(b, colors)} opacity={g.fade}>
            <title>{b.label}</title>
          </path>
        ) : (
          <rect key={b.key} {...mark} class="mark" x={g.x} y={g.y} width={g.w} height={g.h} rx={Math.min(3, g.w / 4)} fill={paint(b, colors)} opacity={g.fade}>
            <title>{b.label}</title>
          </rect>
        );
      })}
      {figure.labels.map((l) => (
        <text key={l.key} class="axis" x={l.x} y={l.y} text-anchor={l.anchor} aria-hidden="true">
          {l.text}
        </text>
      ))}
    </svg>
  );
}
