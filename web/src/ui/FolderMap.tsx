// The folder map in Threads: each folder a box sized by its entries, in its palette colour, with its name, its count and
// where it is in its life (new, active, quiet or left alone). A box filters Threads to its folder, as the folder's row in
// the side list does. The layout is web/src/treemap.ts; the counts are GET /api/folders/map (src/server/folderMap.ts).

import '../styles/s4.css';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Flame, Moon, Snowflake, Sprout } from 'lucide-preact';
import type { LucideIcon } from 'lucide-preact';
import type { Lifecycle, MapFolder } from '../../../src/server/folderMap.ts';
import { api } from '../api.ts';
import { plural } from '../format.ts';
import { useApp } from '../store.ts';
import { theme } from '../themes.ts';
import { boxCount, boxFill, boxName, boxTitle, folderTree, labelTier, layoutMap, LIFECYCLE_LABEL, LIFECYCLE_NOTE } from '../treemap.ts';
import { useSeriesColors } from './seriesColors.ts';

const ICONS: Record<Lifecycle, LucideIcon> = { new: Sprout, active: Flame, quiet: Moon, alone: Snowflake };
const LIFECYCLES = Object.keys(LIFECYCLE_LABEL) as Lifecycle[];

/** Half the space between two boxes, in pixels: each box gives it up on every side. */
const GAP = 2;

function Badge({ lifecycle }: { lifecycle: Lifecycle }) {
  const Icon = ICONS[lifecycle];
  return (
    <span class={`s4-badge s4-badge-${lifecycle}`}>
      <Icon size={12} aria-hidden="true" />
      {LIFECYCLE_LABEL[lifecycle]}
    </span>
  );
}

/** Space a cell takes on the page, less its share of the gap. */
function inset(c: { x: number; y: number; w: number; h: number }) {
  return { x: c.x + GAP, y: c.y + GAP, w: Math.max(0, c.w - 2 * GAP), h: Math.max(0, c.h - 2 * GAP) };
}

/** The map. `onPick` gets a box's folder name; `onClose` is Escape. */
export function FolderMap({ onPick, onClose }: { onPick: (name: string) => void; onClose: () => void }) {
  const brain = useApp((s) => s.brain);
  const themeKey = useApp((s) => s.config?.appearance.theme ?? 'dusk');
  const [folders, setFolders] = useState<MapFolder[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  // Asked again whenever the page reads the record again (after a run or an import), so the map follows the side list.
  useEffect(() => {
    let live = true;
    api.get<{ folders: MapFolder[] }>('folders/map').then(
      (r) => {
        if (!live) return;
        setFolders(r.folders);
        setError(null);
      },
      (e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      live = false;
    };
  }, [brain]);

  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const measure = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const tree = useMemo(() => folderTree(folders ?? []), [folders]);
  const cells = useMemo(() => layoutMap(tree, { x: 0, y: 0, w: size.w, h: size.h }), [tree, size]);
  const colors = useSeriesColors(tree.length);
  const t = theme(themeKey);

  return (
    <section
      class="nav-col s4-map"
      aria-label="Folder map"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        onClose();
      }}
    >
      <header class="nav-head s4-head">
        <h2>Folder map</h2>
        <p class="soft small">Each box is a folder, sized by its entries. Pick one to see what is in it.</p>
        <ul class="s4-legend" aria-label="What the badges mean">
          {LIFECYCLES.map((k) => (
            <li key={k}>
              <Badge lifecycle={k} />
              <span class="soft small">{LIFECYCLE_NOTE[k]}</span>
            </li>
          ))}
        </ul>
      </header>
      <div class="s4-canvas" ref={canvas}>
        {error ? (
          <p class="s4-note" role="alert">
            The map did not load: {error}
          </p>
        ) : folders && folders.length === 0 ? (
          <p class="s4-note">No folders yet. The organiser’s file task makes them, and notes bring the folders they were kept in.</p>
        ) : (
          folders && (
            <div class="s4-boxes" role="group" aria-label={`${plural(folders.length, 'folder')}, sized by their entries`}>
              {cells.map((c) => {
                const r = inset(c);
                const style = { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` };
                if (c.kind === 'group')
                  return (
                    <div key={c.key} class="s4-group" style={style} aria-hidden="true">
                      {c.named && <span class="s4-group-name">{c.label}</span>}
                    </div>
                  );
                const f = c.folder!;
                const color = colors[c.series] ?? t.accent;
                const tier = labelTier(r.w, r.h);
                return (
                  <button
                    key={c.key}
                    type="button"
                    class={`s4-box s4-tier-${tier}`}
                    style={{ ...style, background: boxFill(t, color), '--s4-color': color }}
                    aria-label={boxName(f)}
                    title={boxTitle(f)}
                    onClick={() => onPick(f.name)}
                  >
                    {/* The spaces keep the words apart for assistive tech, which joins the spans' text as it is. */}
                    {tier !== 'none' && <span class="s4-name">{c.label}</span>}
                    {tier === 'full' && (
                      <>
                        {' '}
                        <span class="s4-meta">
                          <span class="s4-count">{boxCount(f)}</span>{' '}
                          <Badge lifecycle={f.lifecycle} />
                        </span>
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          )
        )}
      </div>
    </section>
  );
}
