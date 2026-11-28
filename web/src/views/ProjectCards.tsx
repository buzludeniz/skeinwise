// Projects in Profile: each of the organiser's hubs as a card of the same fields in the same order. Compare sets two to
// four of them side by side in columns, on one scale; "Rests on" lights the hub's entries in the brain.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Check, FolderKanban, Waypoints } from 'lucide-preact';
import { go, light, message, toast } from '../actions.ts';
import { api, qs } from '../api.ts';
import { fmtMonth } from '../format.ts';
import {
  cardText,
  COMPARE_MAX,
  COMPARE_MIN,
  compareNote,
  FIELD_NAMES,
  keepChoice,
  type Project,
  type Projects,
  sharedMax,
  sparkArea,
  sparkPath,
  toggleChoice,
} from '../projects.ts';
import { useApp } from '../store.ts';
import type { HubDetail } from '../types.ts';
import { Button, Switch } from '../ui/common.tsx';
import { OrganiseButton } from './Organiser.tsx';
import '../styles/s2.css';

const SPARK_W = 120;
const SPARK_H = 32;

/** The page's own time zone, so months turn over at the person's midnight, not the server's. */
function pageZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

function Spark({ counts, months, max, label }: { counts: number[]; months: string[]; max: number; label: string }) {
  return (
    <div class="s2-spark">
      <svg viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} preserveAspectRatio="none" role="img" aria-label={label}>
        <path class="s2-spark-area" d={sparkArea(counts, SPARK_W, SPARK_H, max)} />
        <path class="s2-spark-line" d={sparkPath(counts, SPARK_W, SPARK_H, max)} />
      </svg>
      {months.length > 0 && (
        <span class="s2-spark-axis" aria-hidden="true">
          <span>{fmtMonth(months[0]!)}</span>
          <span>{fmtMonth(months.at(-1)!)}</span>
        </span>
      )}
    </div>
  );
}

function Card({
  p,
  months,
  max,
  comparing,
  chosen,
  full,
  onChoose,
  onRestsOn,
}: {
  p: Project;
  months: string[];
  max: number;
  comparing: boolean;
  chosen: boolean;
  full: boolean;
  onChoose: () => void;
  onRestsOn: () => void;
}) {
  const text = cardText(p, months);
  const head = `s2-card-${p.id}`;
  return (
    <article class={`card s2-card${chosen ? ' chosen' : ''}`} aria-labelledby={head}>
      <h3 id={head}>{p.name}</h3>
      <dl class="s2-fields">
        {FIELD_NAMES.map((name, i) => (
          <div key={name} class="s2-field">
            <dt>{name}</dt>
            <dd>{name === 'By month' ? <Spark counts={p.months} months={months} max={max} label={text[i]!} /> : text[i]}</dd>
          </div>
        ))}
      </dl>
      <div class="row s2-actions">
        <Button icon={Waypoints} small disabled={p.entries === 0} aria-label={`Rests on, ${p.name}`} onClick={onRestsOn}>
          Rests on
        </Button>
        {comparing && (
          <Button
            icon={chosen ? Check : undefined}
            small
            kind={chosen ? 'primary' : 'plain'}
            aria-pressed={chosen}
            aria-label={`Choose ${p.name}`}
            data-choose={p.id}
            disabled={!chosen && full}
            onClick={onChoose}
          >
            Choose
          </Button>
        )}
      </div>
    </article>
  );
}

export function ProjectCards() {
  const revision = useApp((s) => s.revision);
  const brainHubs = useApp((s) => s.brain?.hubs ?? null);
  const [data, setData] = useState<Projects | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const [chosen, setChosen] = useState<number[]>([]);
  const toggle = useRef<HTMLDivElement>(null);
  const section = useRef<HTMLElement>(null);
  // Choosing moves a card between the grid and the side-by-side row, which draws it anew: its Choose button keeps
  // the keyboard's place. A layout effect, so it runs as each choice is drawn: a plain effect waits for the paint,
  // and when a second choice comes first it runs late, takes that choice's card and focuses its old button.
  const refocus = useRef<number | null>(null);

  useLayoutEffect(() => {
    const id = refocus.current;
    refocus.current = null;
    if (id !== null) section.current?.querySelector<HTMLButtonElement>(`[data-choose="${id}"]`)?.focus();
  }, [chosen]);

  useEffect(() => {
    let live = true;
    api.get<Projects>(`projects${qs({ tz: pageZone() })}`).then(
      (d) => {
        if (!live) return;
        setData(d);
        setError(null);
        setChosen((c) => keepChoice(c, d.projects.map((p) => p.id)));
      },
      (e: unknown) => live && setError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [revision]);

  const cards = data?.projects ?? [];
  const months = data?.months ?? [];
  const side = useMemo(() => chosen.flatMap((id) => cards.filter((p) => p.id === id)), [chosen, cards]);
  const showSide = comparing && side.length >= COMPARE_MIN;
  const rest = showSide ? cards.filter((p) => !chosen.includes(p.id)) : cards;
  const sideMax = sharedMax(side);

  const restsOn = async (p: Project) => {
    try {
      const ids = brainHubs?.find((h) => h.id === p.id)?.entries ?? (await api.get<HubDetail>(`hubs/${p.id}`)).entries.map((e) => e.id);
      light(ids, p.name);
      go('brain');
    } catch (e) {
      toast(`Couldn't light ${p.name}: ${message(e)}`, { tone: 'error' });
    }
  };

  const stopComparing = () => {
    setComparing(false);
    toggle.current?.querySelector<HTMLButtonElement>('[role="switch"]')?.focus();
  };

  const card = (p: Project, max: number) => (
    <Card
      key={p.id}
      p={p}
      months={months}
      max={max}
      comparing={comparing}
      // The choice outlasts switching Compare off, but shows only while comparing.
      chosen={comparing && chosen.includes(p.id)}
      full={chosen.length >= COMPARE_MAX}
      onChoose={() => {
        refocus.current = p.id;
        setChosen((c) => toggleChoice(c, p.id));
      }}
      onRestsOn={() => void restsOn(p)}
    />
  );

  return (
    <section
      ref={section}
      class="card s2-projects"
      aria-label="Projects"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && comparing) {
          e.stopPropagation();
          stopComparing();
        }
      }}
    >
      <div class="s2-head">
        <h2>
          <FolderKanban size={16} aria-hidden="true" /> Projects
        </h2>
        {cards.length > 0 && (
          <div class="s2-compare-bar" ref={toggle}>
            <Switch checked={comparing} onChange={setComparing} label="Compare" disabled={cards.length < COMPARE_MIN} />
            {comparing && (
              <span class="soft small" aria-live="polite">
                {compareNote(chosen.length, cards.length)}
              </span>
            )}
          </div>
        )}
      </div>
      {error ? (
        <p class="soft">Couldn't read the projects: {error}</p>
      ) : !data ? (
        <p class="soft">Reading…</p>
      ) : cards.length === 0 ? (
        <div class="s2-none">
          <p>Organise your record to find its projects.</p>
          <OrganiseButton />
        </div>
      ) : (
        <>
          {showSide && (
            <div class="s2-side" role="group" aria-label="Side by side" style={{ '--s2-cols': side.length }}>
              {side.map((p) => card(p, sideMax))}
            </div>
          )}
          {rest.length > 0 && <div class="s2-grid">{rest.map((p) => card(p, sharedMax([p])))}</div>}
        </>
      )}
    </section>
  );
}
