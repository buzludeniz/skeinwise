// A concept hub: the organiser's reading of a set of entries, every line citing your own dated words.

import { useEffect, useState } from 'preact/hooks';
import { Brain, Merge, PencilLine, RefreshCw, Sparkles, ThumbsDown } from 'lucide-preact';
import { changed, closePanel, engineName, go, light, loadRecord, message, openEntry, organise, postRunUndo, toast } from '../actions.ts';
import { api } from '../api.ts';
import { fmtDate } from '../format.ts';
import { earlierBandLine, earlierNote, earlierPoints, type EarlierPoint, HUB_SECTIONS, lostLabel } from '../hubVersions.ts';
import { addedLine, hubLine, namedByYou } from '../provenance.ts';
import { useApp } from '../store.ts';
import type { HubDetail, HubItem } from '../types.ts';
import { Button, Empty, SidePanel } from '../ui/common.tsx';
import { EarlierNote, useHubVersions, VersionSlider } from './HubVersions.tsx';
import { AddedBand } from './Reader.tsx';

/** A point of the hub, citing your words; on an earlier version, a point the next run let go says so. */
function Item({ item, lostIn = null }: { item: HubItem; lostIn?: number | null }) {
  return (
    <li>
      {lostIn !== null && <span class="s5-lost">{lostLabel(lostIn)}</span>}
      <p>{item.text}</p>
      <button type="button" class="quote" onClick={() => openEntry(item.entryId)}>
        Your words, {fmtDate(item.date)}
      </button>
    </li>
  );
}

/** A correction is a run, so taking it back is undoing that run. */
async function undoCorrection(runId: number): Promise<void> {
  await postRunUndo(runId);
  await loadRecord();
}

export function HubPanel({ id }: { id: number }) {
  const revision = useApp((s) => s.revision);
  const job = useApp((s) => s.job);
  const spokes = useApp((s) => s.brain?.hubs.find((h) => h.id === id)?.entries ?? null);
  const runs = useApp((s) => s.organiser.runs);
  const [detail, setDetail] = useState<HubDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [naming, setNaming] = useState<string | null>(null);
  const [mergeNote, setMergeNote] = useState(false);
  const versions = useHubVersions(id);

  useEffect(() => {
    let live = true;
    api.get<HubDetail>(`hubs/${id}`).then(
      (d) => live && (setDetail(d), setMissing(false)),
      () => live && setMissing(true),
    );
    return () => {
      live = false;
    };
  }, [id, revision]);

  if (missing)
    return (
      <SidePanel title="Concept hub" label="Concept hub" onClose={closePanel}>
        <Empty title="This hub is gone">
          <p>It may have been marked not useful, refreshed into a new hub, or undone.</p>
        </Empty>
      </SidePanel>
    );
  if (!detail)
    return (
      <SidePanel title="Concept hub" label="Concept hub" onClose={closePanel}>
        <p class="soft pad">Reading…</p>
      </SidePanel>
    );

  const { hub, run } = detail;
  const rename = async () => {
    const name = naming?.trim() ?? '';
    if (!name || name === hub.name) {
      setNaming(null);
      return;
    }
    try {
      const done = await api.post<{ runId: number }>(`hubs/${hub.id}/rename`, { name });
      setNaming(null);
      await loadRecord();
      changed(`Renamed the hub to “${name}”.`, `Name the hub “${hub.name}” again`, () => undoCorrection(done.runId));
    } catch (error) {
      toast(message(error), { tone: 'error' });
    }
  };
  const notUseful = async () => {
    try {
      const done = await api.post<{ runId: number }>(`hubs/${hub.id}/delete`);
      closePanel();
      await loadRecord();
      changed(`Took away the hub “${hub.name}”.`, `Bring back the hub “${hub.name}”`, () => undoCorrection(done.runId));
    } catch (error) {
      toast(message(error), { tone: 'error' });
    }
  };
  const refresh = () => void organise({ task: 'hub', scope: 'all' }).catch((error: unknown) => toast(message(error), { tone: 'error' }));
  const going = job !== null && !job.finished;
  // An earlier version, chosen on the slider, is shown read only: its own sections and its own run's line.
  const { older } = versions;
  // The sections are the organiser's (or an agent's), on the band with their run's line. The name is the organiser's
  // too, unless you renamed the hub: then it stays plain.
  const added = older
    ? addedLine(older.runId, older.engine, older.engine ? engineName(older.engine, older.model) : null)
    : addedLine(hub.runId, run?.engine, run ? engineName(run.engine, run.model) : null);
  const yourName = namedByYou(runs, hub);
  const points = older ? earlierPoints(versions.versions!, versions.index!) : null;
  const sections = HUB_SECTIONS.map(([key, label]) => {
    const shown: EarlierPoint[] = points ? points[key] : hub.sections[key].map((item) => ({ item, lostIn: null }));
    return (
      <section key={key} class="reader-section">
        <h3>{label}</h3>
        {shown.length ? (
          <ul class="hub-items">
            {shown.map((p, i) => (
              <Item key={i} item={p.item} lostIn={p.lostIn} />
            ))}
          </ul>
        ) : (
          <p class="soft">{older ? 'Nothing here then.' : 'Nothing here yet.'}</p>
        )}
      </section>
    );
  });

  return (
    <SidePanel title={hub.name} label="Concept hub" onClose={closePanel}>
      <p class="eyebrow">Concept hub</p>
      {yourName ? (
        <p class="s1-name soft">Named by you</p>
      ) : (
        <p class="s1-name s1-marked">
          <Sparkles size={14} class="s1-mark" aria-hidden="true" />
          Named by the organiser
        </p>
      )}
      {naming !== null && !older && (
        <form
          class="row"
          onSubmit={(e) => {
            e.preventDefault();
            void rename();
          }}
        >
          <input class="grow" value={naming} maxLength={80} aria-label="New name for the hub" autofocus onInput={(e) => setNaming((e.currentTarget as HTMLInputElement).value)} />
          <Button kind="primary" small type="submit">
            Save
          </Button>
          <Button kind="quiet" small onClick={() => setNaming(null)}>
            Cancel
          </Button>
        </form>
      )}
      {older && <EarlierNote>{earlierNote(older, hub.name)}</EarlierNote>}
      {added ? <AddedBand line={older ? earlierBandLine(added, older.entries) : hubLine(added, detail.total)}>{sections}</AddedBand> : sections}
      <VersionSlider view={versions} />
      {mergeNote && (
        <p class="soft small" role="status">
          Merging two hubs isn’t in the organiser yet. Rename one, or mark the weaker one not useful.
        </p>
      )}
      <div class="row wrap">
        <Button icon={PencilLine} small disabled={!!older} onClick={() => setNaming(hub.name)}>
          Rename
        </Button>
        <Button icon={Merge} small aria-expanded={mergeNote} onClick={() => setMergeNote(!mergeNote)}>
          Merge into…
        </Button>
        <Button icon={ThumbsDown} small kind="quiet" disabled={!!older} onClick={() => void notUseful()}>
          Not useful
        </Button>
        <Button icon={RefreshCw} small kind="quiet" disabled={going || !!older} onClick={refresh}>
          {going ? 'Refreshing…' : 'Refresh'}
        </Button>
        <Button
          icon={Brain}
          small
          kind="quiet"
          onClick={() => {
            light(spokes ?? detail.entries.map((e) => e.id), hub.name);
            go('brain');
          }}
        >
          Light its entries
        </Button>
      </div>
    </SidePanel>
  );
}
