// "Reading your brain": what the points, places, colours and lines mean, in short plain paragraphs.

import { closePanel } from '../actions.ts';
import { LINE_MAKERS, type LineKind, MAKER_WORDS, SWATCH_PATH, swatchOpacity } from '../provenance.ts';
import { useApp } from '../store.ts';
import { palette, pointColors, theme } from '../themes.ts';
import { MOD, SidePanel } from '../ui/common.tsx';

const LINES: [LineKind, string, string, boolean][] = [
  ['threadLine', 'Thread line', 'Joins the messages of one conversation, in the order they were said.', true],
  ['crossLink', 'Cross link', 'Joins two entries in different threads that read alike. The organiser finds them.', true],
  ['noteLink', 'Note link', 'A [[link]] you wrote in a note. It arcs between the two notes.', true],
  ['hubSpoke', 'Hub spoke', 'Joins a hub to each entry it holds. Faint until you light the entries.', true],
  ['timeChain', 'Time chain', 'Joins entries in date order, so you can follow a day or a week.', false],
  ['labelSpark', 'Label spark', 'Flashes from a label to its points while you hover the label.', false],
  ['labelLeader', 'Label leader', 'Holds a label close to the point it names.', false],
];

/**
 * A short stroke drawn the way the brain draws the line: in the points' colour (the palette's first, for the person's
 * theme), at the line's own opacity with its entries lit, and with its bend. Kinds the brain draws no line for get an
 * empty box, so the names stay in a column.
 */
function Swatch({ kind, color, light }: { kind: LineKind; color: string; light: boolean }) {
  const d = SWATCH_PATH[kind];
  const opacity = swatchOpacity(kind, light);
  return (
    <svg class="s1-swatch" width="28" height="12" viewBox="0 0 28 12" aria-hidden="true">
      {d && opacity !== null && (
        <g stroke={color} fill="none" stroke-width="2" stroke-linecap="round" stroke-opacity={opacity}>
          <path d={d} />
          {kind === 'hubSpoke' && <circle cx="4" cy="6" r="2.5" fill={color} fill-opacity={opacity} stroke="none" />}
        </g>
      )}
    </svg>
  );
}

export function GuidePanel() {
  const hubs = useApp((s) => s.organiser.hubs.length);
  const themeKey = useApp((s) => s.config?.appearance.theme ?? 'dusk');
  const paletteKey = useApp((s) => s.config?.appearance.palette ?? 'ember');
  const t = theme(themeKey);
  const color = pointColors(palette(paletteKey), t)[0]!;
  return (
    <SidePanel title="Reading your brain" label="Reading your brain" onClose={closePanel}>
      <div class="prose guide-panel">
        <h3>Hubs</h3>
        <p>
          Hubs are the large labelled points. Each one stands for an idea the organiser found across many entries, and
          a faint spoke joins it to each of them. Double-click a hub to read what it found.
          {hubs ? '' : ' There are none yet: run the organiser to make hubs.'}
        </p>
        <h3>The stem</h3>
        <p>
          In the Brain layout, the originals, your messages and files, wind up the stem below the brain in date order:
          the oldest at the bottom, the newest at the top. The notes you wrote and the hubs sit in the two lobes.
        </p>
        <h3>Clusters</h3>
        <p>Points close together have something in common: the same thread, the same group, or links between them.</p>
        <h3>The index</h3>
        <p>
          Search reads every word in the record, not only titles, and ranks your own words a little above the
          assistants'. Press {MOD}K to search or ask a question.
        </p>
        <h3>Colour and labels</h3>
        <p>
          Colour shows one grouping at a time: project, folder, source or speaker. Change it in the legend at the foot
          of the brain, and click a group to show it alone. Labels name the hubs first, then the most-linked notes; they
          hide when they would crowd each other or sit behind the cloud.
        </p>
        <h3>The lines</h3>
        <p class="s1-lines-head" aria-hidden="true">
          <span>Line</span>
          <span>Made by</span>
        </p>
        <dl class="line-list s1-lines">
          {LINES.map(([kind, name, text, drawn]) => (
            <div key={kind}>
              <dt>
                <Swatch kind={kind} color={color} light={t.light} />
                {name}
                {!drawn && <span class="tag">Later</span>}
              </dt>
              <dd class="s1-maker">
                <span class="sr-only">Made by </span>
                {MAKER_WORDS[LINE_MAKERS[kind]]}
              </dd>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        <p class="soft">Lines marked Later are not drawn yet. A line takes the colour of the points it joins.</p>
      </div>
    </SidePanel>
  );
}
