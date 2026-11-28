// The hub's version slider (S5): step back through how a hub's page changed, run by run. The hub panel (Hub.tsx) holds
// the versions with useHubVersions, shows an earlier version's sections in its band, and mounts the slider under it.

import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { History, Undo2 } from 'lucide-preact';
import { message } from '../actions.ts';
import { api, ApiError } from '../api.ts';
import { type HubVersion, versionLine, versionSentence, versionText } from '../hubVersions.ts';
import { useApp } from '../store.ts';
import { Button } from '../ui/common.tsx';
import '../styles/s5.css';

export interface HubVersions {
  /** The hub's versions, oldest first, ending with the live hub; null until they are read, or when they can't be. */
  versions: HubVersion[] | null;
  /** The version shown: an index into `versions`, or null for the current one. */
  index: number | null;
  /** The earlier version shown, or null when the panel shows the current one. */
  older: HubVersion | null;
  choose: (index: number | null) => void;
  /** Why the versions couldn't be read, other than the hub being gone (the panel says that itself). */
  error: string | null;
}

/** A hub's versions, read again whenever the record changes. A new hub starts on its current version. */
export function useHubVersions(id: number): HubVersions {
  const revision = useApp((s) => s.revision);
  const [read, setRead] = useState<{ id: number; versions: HubVersion[] | null; error: string | null } | null>(null);
  const [pick, setPick] = useState<{ id: number; index: number } | null>(null);

  useEffect(() => {
    let live = true;
    api.get<{ versions: HubVersion[] }>(`hubs/${id}/versions`).then(
      (d) => live && setRead({ id, versions: d.versions, error: null }),
      (error: unknown) =>
        live && setRead({ id, versions: null, error: error instanceof ApiError && error.status === 404 ? null : `Couldn’t read this hub’s versions: ${message(error)}` }),
    );
    return () => {
      live = false;
    };
  }, [id, revision]);

  const versions = read?.id === id ? read.versions : null;
  const index = versions && pick?.id === id && pick.index < versions.length - 1 ? pick.index : null;
  return {
    versions,
    index,
    older: versions && index !== null ? versions[index]! : null,
    choose: (i) => setPick(i === null ? null : { id, index: i }),
    error: read?.id === id ? read.error : null,
  };
}

/** The slider itself: shown only when the hub has more than one version. */
export function VersionSlider({ view }: { view: HubVersions }) {
  const headId = useId();
  const slider = useRef<HTMLInputElement>(null);
  const { versions, index, choose } = view;
  if (!versions || versions.length < 2) return view.error ? <p class="soft small">{view.error}</p> : null;

  const last = versions.length - 1;
  const at = index ?? last;
  const backToNow = () => {
    // The slider takes the focus first, so it isn't lost when the button it was on is disabled.
    slider.current?.focus();
    choose(null);
  };
  return (
    <section class="s5-versions" aria-labelledby={headId}>
      <h3 class="s5-head" id={headId}>
        <History size={14} aria-hidden="true" />
        Versions of this hub
      </h3>
      <p class="s5-line">{versionLine(versions, at)}</p>
      <div class="s5-row">
        <input
          ref={slider}
          class="s5-range"
          type="range"
          min={1}
          max={versions.length}
          step={1}
          value={at + 1}
          aria-labelledby={headId}
          aria-valuetext={versionText(versions, at)}
          onInput={(e) => {
            const i = Number((e.currentTarget as HTMLInputElement).value) - 1;
            choose(i >= last ? null : Math.max(0, i));
          }}
          onKeyDown={(e) => {
            // Escape on an earlier version comes back to now; on the current one it closes the panel as usual.
            if (e.key !== 'Escape' || index === null) return;
            e.preventDefault();
            e.stopPropagation();
            choose(null);
          }}
        />
        <Button icon={Undo2} small kind="quiet" disabled={index === null} onClick={backToNow}>
          Back to now
        </Button>
      </div>
      <p class="s5-change" aria-live="polite">
        {versionSentence(versions, at)}
      </p>
    </section>
  );
}

/** The line above an earlier version's band. */
export function EarlierNote({ children }: { children: string }) {
  return (
    <p class="s5-earlier">
      <History size={14} aria-hidden="true" />
      {children}
    </p>
  );
}
