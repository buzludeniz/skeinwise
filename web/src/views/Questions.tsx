// The Workbench's Questions tab: plain questions about the record. The chosen one shows what it answers, a one-line
// answer and a chart; a click on a mark, or Enter on it, lists the entries behind it. The words and shapes live in
// ../questions.ts; the server counts (src/server/questions.ts).

import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';
import { message } from '../actions.ts';
import { api, qs } from '../api.ts';
import { answerLine, enough, figureFor, firstMark, lastMark, nearest, needLine, QUESTION_ORDER, QUESTIONS, type Box, type Direction, type Figure } from '../questions.ts';
import { setState, useApp } from '../store.ts';
import type { QuestionAnswer } from '../types.ts';
import { Empty } from '../ui/common.tsx';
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

export function Questions() {
  const key = useApp((s) => s.question);
  const revision = useApp((s) => s.revision);
  const tz = useMemo(pageZone, []);
  const [answer, setAnswer] = useState<QuestionAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Box | null>(null);
  const headId = useId();

  useEffect(() => {
    let live = true;
    setError(null);
    setOpen(null);
    api.get<QuestionAnswer>(`questions/${key}${qs({ tz })}`).then(
      (a) => live && setAnswer(a),
      (e: unknown) => live && setError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [key, revision]);

  const current = answer?.key === key ? answer : null;
  const ready = current !== null && enough(current.need);
  return (
    <div class="questions">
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
          <h2 id={headId}>{QUESTIONS[key].title}</h2>
          <p class="soft">{QUESTIONS[key].answers}</p>
          <p class="question-answer" aria-live="polite">
            {ready ? answerLine(current) : ''}
          </p>
        </header>
        {error ? (
          <Empty title="Couldn't answer this">{error}</Empty>
        ) : !current ? (
          <p class="soft pad">Counting…</p>
        ) : !ready ? (
          <Empty title="Too little to answer yet">{needLine(current.need)}</Empty>
        ) : (
          <QuestionChart answer={current} onMark={setOpen} />
        )}
        {open?.mark && (
          <CellEntries path={`questions/${key}/entries`} q={{ mark: open.mark, ...(tz ? { tz } : {}) }} label={open.name} onClose={() => setOpen(null)} />
        )}
      </article>
    </div>
  );
}

function QuestionChart({ answer, onMark }: { answer: QuestionAnswer; onMark: (b: Box) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const colors = useSeriesColors(2);
  const figure = useMemo(() => figureFor(answer, width), [answer, width]);
  return (
    <div class="plot question-plot" ref={box}>
      {figure ? <FigureSvg figure={figure} width={width} colors={colors} onMark={onMark} /> : <Empty title="No chart for this question yet" />}
      {figure && figure.boxes.some((b) => b.heat !== undefined) && <HeatKey />}
      {figure && figure.legend.length > 0 && (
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

/**
 * The figure as SVG. Boxes with entries behind them are buttons with one Tab stop between them: the arrows move to the
 * nearest one that way, Home and End to the first and last, and Enter or Space lists its entries.
 */
function FigureSvg({ figure, width, colors, onMark }: { figure: Figure; width: number; colors: string[]; onMark: (b: Box) => void }) {
  const { boxes } = figure;
  const [focus, setFocus] = useState<string | null>(null);
  const marks = useRef(new Map<string, SVGRectElement>());
  const at = boxes.findIndex((b) => b.key === focus && b.mark !== null);
  const active = at >= 0 ? at : firstMark(boxes);
  const move = (to: number) => {
    const b = boxes[to];
    if (!b) return;
    setFocus(b.key);
    marks.current.get(b.key)?.focus();
  };
  const onKey = (i: number, e: KeyboardEvent) => {
    const dir = ARROWS[e.key];
    let to = -1;
    if (dir) to = nearest(boxes, i, dir);
    else if (e.key === 'Home') to = firstMark(boxes);
    else if (e.key === 'End') to = lastMark(boxes);
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onMark(boxes[i]!);
      return;
    } else return;
    e.preventDefault();
    move(to);
  };
  return (
    <svg width={width} height={figure.height} role="group" aria-label={figure.summary}>
      {figure.rules.map((r) => (
        <line key={r.key} class="grid" x1={r.x1} y1={r.y1} x2={r.x2} y2={r.y2} />
      ))}
      {boxes.map((b, i) =>
        b.mark === null ? (
          <rect key={b.key} class="cell" x={b.x} y={b.y} width={b.w} height={b.h} rx={Math.min(3, b.w / 4)} fill={paint(b, colors)} aria-hidden="true" />
        ) : (
          <rect
            key={b.key}
            ref={(el) => {
              if (el) marks.current.set(b.key, el);
              else marks.current.delete(b.key);
            }}
            class="mark"
            x={b.x}
            y={b.y}
            width={b.w}
            height={b.h}
            rx={Math.min(3, b.w / 4)}
            fill={paint(b, colors)}
            role="button"
            tabIndex={i === active ? 0 : -1}
            aria-label={b.label}
            onClick={() => {
              setFocus(b.key);
              onMark(b);
            }}
            onKeyDown={(e) => onKey(i, e)}
            onFocus={() => setFocus(b.key)}
          >
            <title>{b.label}</title>
          </rect>
        ),
      )}
      {figure.labels.map((l) => (
        <text key={l.key} class="axis" x={l.x} y={l.y} text-anchor={l.anchor} aria-hidden="true">
          {l.text}
        </text>
      ))}
    </svg>
  );
}
