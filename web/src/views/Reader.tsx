// The reader: one entry with its layers, neighbours and history, or a whole thread.

import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { BotMessageSquare, Copy, History, Link2, PencilLine, Sparkles, UserX } from 'lucide-preact';
import { changed, engineName, loadRecord, message, openEditor, openEntry, openPanel, openThread, toast } from '../actions.ts';
import { api, hasToken } from '../api.ts';
import { entryTitle, fmtDate, plural, speakerName } from '../format.ts';
import { renderMarkdown } from '../markdown.ts';
import { addedLine } from '../provenance.ts';
import { useApp } from '../store.ts';
import '../styles/s1.css';
import type { Brief, Entry, EntryDetail, EntryOrganised, LayerName, Thread } from '../types.ts';
import { Button, Empty, SidePanel, TabList } from '../ui/common.tsx';
import { tabPanel } from '../ui/tabs.ts';
import { TokenOnlyNote } from '../ui/TokenOnly.tsx';
import { OrganiseButton } from './Organiser.tsx';

type ReaderTarget = { kind: 'entry'; id: number } | { kind: 'thread'; id: number; focus?: number };
type Detail = EntryDetail & EntryOrganised & { ownFile: boolean };

const LAYERS: ['original' | LayerName, string][] = [
  ['original', 'Original'],
  ['cleaned', 'Cleaned'],
  ['expanded', 'Expanded'],
  ['digest', 'Digest'],
  ['ideas', 'Ideas'],
];

const KIND_LABEL: Record<string, string> = { message: 'Message', note: 'Note', file: 'File' };

/** Opens [[Note]] links inside rendered Markdown. */
function useWikiLinks(ref: { current: HTMLElement | null }) {
  const brain = useApp((s) => s.brain);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onClick = (e: MouseEvent) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button.wikilink');
      if (!btn) return;
      const name = (btn.dataset.note ?? '').toLowerCase();
      const hit = brain?.points.find((p) => p[1] === 1 && p[8].trim().toLowerCase() === name);
      if (hit) openEntry(hit[0]);
      else toast(`No note called “${btn.dataset.note}” yet`);
    };
    el.addEventListener('click', onClick);
    return () => el.removeEventListener('click', onClick);
  }, [brain]);
}

function Body({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useWikiLinks(ref);
  return <div class="prose body" ref={ref} dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />;
}

/**
 * What a run added, on the accent wash under a Sparkles mark and the line naming the run (provenance.ts). The person's
 * own words never come here: they stay on the plain panel. A group named by its line, so a screen reader hears whose
 * words follow.
 */
export function AddedBand({ line, children }: { line: string; children: ComponentChildren }) {
  const lineId = useId();
  return (
    <div class="s1-band" role="group" aria-labelledby={lineId}>
      <p class="s1-band-line" id={lineId}>
        <Sparkles size={14} class="s1-mark" aria-hidden="true" />
        {line}
      </p>
      {children}
    </div>
  );
}

function BriefLink({ b, label }: { b: Brief; label?: string }) {
  return (
    <button type="button" class="brief" onClick={() => openEntry(b.id)}>
      {label && <span class="brief-tag">{label}</span>}
      <span class="brief-title">{b.title || 'Untitled'}</span>
      <span class="brief-meta">
        {fmtDate(b.createdAt)} · {b.sourceLabel} · {speakerName(b.speaker)}
      </span>
    </button>
  );
}

function copyLink(id: number) {
  const url = `${location.origin}/?entry=${id}`;
  navigator.clipboard.writeText(url).then(
    () => toast('Link copied. It opens this entry in Skeinwise on this computer.'),
    () => toast(`Copy this link: ${url}`),
  );
}

function EntryReader({ id }: { id: number }) {
  const revision = useApp((s) => s.revision);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [layer, setLayer] = useState<(typeof LAYERS)[number][0]>('original');
  const [showVersion, setShowVersion] = useState<number | null>(null);
  const layersId = useId();

  useEffect(() => {
    let live = true;
    setError(null);
    api.get<Detail>(`entries/${id}`).then(
      (d) => live && setDetail(d),
      (e: unknown) => live && setError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [id, revision]);

  useEffect(() => {
    setLayer('original');
    setShowVersion(null);
  }, [id]);

  if (error) return <Empty title="Couldn't open this entry">{error}</Empty>;
  if (!detail || detail.entry.id !== id) return <p class="soft pad">Opening…</p>;
  const { entry, history, thread, before, after, similar, editedByAgent, layers, hubs } = detail;
  const written = layer === 'original' ? null : (layers.find((l) => l.layer === layer) ?? null);
  // Who wrote the layer, for its band: null only for words of the person's own, which stay plain.
  const writtenLine = written && addedLine(written.runId, written.engine, engineName(written.engine, written.model));
  const shown = showVersion === null ? entry.body : (history.find((v) => v.version === showVersion)?.body ?? entry.body);
  const title = entryTitle(entry, thread?.title || 'Untitled');

  return (
    <article class="reader" aria-label={title}>
      <header class="reader-head">
        <p class="eyebrow">
          {KIND_LABEL[entry.kind] ?? entry.kind} · {speakerName(entry.speaker)}
        </p>
        <h2>{title}</h2>
        <p class="soft">
          {fmtDate(entry.createdAt)} · {entry.sourceLabel}
          {entry.version > 1 && ` · version ${entry.version}`}
        </p>
        {/* The organiser put the entry in these hubs, so the line carries its mark. */}
        {hubs.length > 0 && (
          <p class="reader-hubs s1-marked">
            <Sparkles size={14} class="s1-mark" aria-hidden="true" />
            <span class="sr-only">Added by the organiser: </span>
            In{' '}
            {hubs.map((h, i) => (
              <span key={h.id}>
                {i > 0 && ', '}
                <button type="button" class="link" onClick={() => openPanel({ kind: 'hub', id: h.id })}>
                  {h.name}
                </button>
              </span>
            ))}
          </p>
        )}
      </header>
      {editedByAgent && (
        <p class="band band-agent">
          <BotMessageSquare size={15} aria-hidden="true" /> Edited by an agent ({editedByAgent}). See History for what changed.
        </p>
      )}
      <div class="reader-actions">
        <Button icon={PencilLine} small onClick={() => openEditor(entry.id, entry.title ?? '')}>
          Edit
        </Button>
        {thread && (
          <Button icon={Link2} small onClick={() => openThread(thread.id, entry.id)}>
            Whole thread
          </Button>
        )}
        <Button icon={Copy} small kind="quiet" onClick={() => copyLink(entry.id)}>
          Copy link
        </Button>
      </div>

      <TabList
        id={layersId}
        label="Layers"
        tabs={LAYERS}
        value={layer}
        onChange={setLayer}
        // A dot marks the organiser's tabs that hold a layer for this entry.
        dotted={(key) => key !== 'original' && layers.some((l) => l.layer === key)}
      />
      {/* The panel takes focus itself: a layer is text to read, often with nothing in it to focus. */}
      <div {...tabPanel(layersId, layer)} tabIndex={0} class="layer">
        {layer === 'original' ? (
          <>
            {showVersion !== null && (
              <p class="band">
                Showing version {showVersion}.{' '}
                <button type="button" class="link" onClick={() => setShowVersion(null)}>
                  Back to the latest
                </button>
              </p>
            )}
            <Body text={shown} />
          </>
        ) : written ? (
          writtenLine ? (
            <AddedBand line={writtenLine}>
              <Body text={written.body} />
            </AddedBand>
          ) : (
            <Body text={written.body} />
          )
        ) : (
          <Empty title={`No ${layer} layer yet`}>
            <p>Only the organiser’s layer task writes this tab. It asks the model once per entry, so it runs only when you start it.</p>
            <OrganiseButton task="layer" label="Write layers" />
          </Empty>
        )}
      </div>

      <section class="reader-section" aria-label="Neighbours">
        <h3>Neighbours</h3>
        {before && <BriefLink b={before} label="Before" />}
        {after && <BriefLink b={after} label="After" />}
        {similar.length > 0 && <p class="eyebrow">Most similar</p>}
        {similar.map((b) => (
          <BriefLink key={b.id} b={b} />
        ))}
        {!before && !after && !similar.length && <p class="soft">Nothing close by.</p>}
      </section>

      <section class="reader-section" aria-label="History">
        <h3>
          <History size={15} aria-hidden="true" /> History
        </h3>
        <ol class="history">
          {[...history].reverse().map((v) => (
            <li key={v.version}>
              <button
                type="button"
                class={showVersion === v.version || (showVersion === null && v.version === entry.version) ? 'on' : ''}
                onClick={() => {
                  setLayer('original');
                  setShowVersion(v.version === entry.version ? null : v.version);
                }}
              >
                <span>Version {v.version}</span>
                <span class="soft">
                  {v.editor === 'import' ? 'Imported' : v.editor === 'you' ? 'You' : v.editor} · {fmtDate(v.editedAt)}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </section>
    </article>
  );
}

function ThreadReader({ id, focus }: { id: number; focus?: number }) {
  const revision = useApp((s) => s.revision);
  const [data, setData] = useState<{ thread: Thread; entries: Entry[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    let live = true;
    api.get<{ thread: Thread; entries: Entry[] }>(`threads/${id}`).then(
      (d) => live && setData(d),
      (e: unknown) => live && setError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [id, revision]);

  useEffect(() => {
    if (!data || focus === undefined) return;
    list.current?.querySelector(`[data-id="${focus}"]`)?.scrollIntoView({ block: 'center' });
  }, [data, focus]);

  if (error) return <Empty title="Couldn't open this thread">{error}</Empty>;
  if (!data || data.thread.id !== id) return <p class="soft pad">Opening…</p>;
  const { thread, entries } = data;

  const setNotMine = async (notMine: boolean) => {
    try {
      await api.post(`threads/${id}/not-mine`, { notMine });
      setData({ thread: { ...thread, notMine }, entries });
      await loadRecord();
      changed(notMine ? 'Left out as not yours' : 'Back in the record', notMine ? 'Mark the thread as yours' : 'Mark the thread as not mine', async () => {
        await api.post(`threads/${id}/not-mine`, { notMine: !notMine });
        await loadRecord();
      });
    } catch (error) {
      toast(`Not changed: ${message(error)}`, { tone: 'error' });
    }
  };

  return (
    <article class="reader thread" aria-label={thread.title}>
      <header class="reader-head">
        <p class="eyebrow">Thread · {plural(thread.entries, 'entry', 'entries')}</p>
        <h2>{thread.title || 'Untitled thread'}</h2>
        <p class="soft">
          Started {fmtDate(thread.startedAt)} · {entries[0]?.sourceLabel ?? ''}
        </p>
      </header>
      {thread.notMine && <p class="band">Marked not mine: this thread is left out of the brain, search, Profile and Stats.</p>}
      {/* A remembered browser's key may leave a thread out but not bring it back (src/server/app.ts). */}
      {thread.notMine && !hasToken() && <TokenOnlyNote />}
      <div class="reader-actions">
        <Button icon={UserX} small aria-pressed={thread.notMine} disabled={thread.notMine && !hasToken()} onClick={() => void setNotMine(!thread.notMine)}>
          {thread.notMine ? 'Mine after all' : 'Not mine'}
        </Button>
        {focus !== undefined && (
          <Button icon={Copy} small kind="quiet" onClick={() => copyLink(focus)}>
            Copy link
          </Button>
        )}
      </div>
      <ol class="turns" ref={list}>
        {entries.map((e) => (
          <li key={e.id} data-id={e.id} class={`turn turn-${e.speaker === 'assistant' ? 'assistant' : 'you'}${e.id === focus ? ' focus' : ''}`}>
            <p class="turn-head">
              <strong>{speakerName(e.speaker)}</strong>
              <span class="soft">{fmtDate(e.createdAt)}</span>
              <button type="button" class="link" onClick={() => openEntry(e.id)}>
                Open
              </button>
            </p>
            <Body text={e.body} />
          </li>
        ))}
      </ol>
    </article>
  );
}

export function Reader({ target }: { target: ReaderTarget }) {
  return target.kind === 'entry' ? <EntryReader id={target.id} /> : <ThreadReader id={target.id} focus={target.focus} />;
}

export function ReaderPanel({ panel, onClose }: { panel: ReaderTarget; onClose: () => void }) {
  return (
    <SidePanel title={panel.kind === 'entry' ? 'Entry' : 'Thread'} label="Reader" onClose={onClose} wide shows={`${panel.kind}:${panel.id}`}>
      <Reader target={panel} />
    </SidePanel>
  );
}
