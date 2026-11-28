// The built-in views: the ones that exist with no model at all, and what a view falls back to when the model's spec
// doesn't pass. closestBuiltin picks the one nearest to what was asked, from the spec's fields that did pass and the
// words of the request. The Workbench's questions are built-in views too: each has a name and words, so the command
// bar and the Views page open one by name or by the words of a request (closestQuestion).

import type { QuestionKey } from '../server/questions.ts';
import type { Salvage, ViewSpec } from './spec.ts';

export interface Builtin {
  id: string;
  spec: ViewSpec;
  /** Words in a request that point at this view, singular and lower case. */
  words: readonly string[];
}

export const BUILTINS: readonly Builtin[] = [
  { id: 'by-month', spec: { v: 1, title: 'Entries by month', show: 'chart', form: 'bars', x: 'time' }, words: ['month', 'time', 'entry', 'activity', 'busy', 'when', 'how', 'many', 'count'] },
  { id: 'sources-by-month', spec: { v: 1, title: 'Each source by month', show: 'chart', form: 'lines', x: 'time', y: 'source' }, words: ['source', 'app', 'chat', 'import', 'where', 'from'] },
  { id: 'speakers-by-month', spec: { v: 1, title: 'You and the assistants by month', show: 'chart', form: 'stacked', x: 'time', y: 'speaker' }, words: ['speaker', 'you', 'assistant', 'ai', 'who', 'said', 'asked', 'talked'] },
  { id: 'projects-over-time', spec: { v: 1, title: 'Projects over time', show: 'chart', form: 'heatmap', x: 'time', y: 'project' }, words: ['project', 'work'] },
  { id: 'tags-by-month', spec: { v: 1, title: 'Tags by month', show: 'chart', form: 'heatmap', x: 'time', y: 'tag' }, words: ['tag', 'topic', 'mood', 'theme', 'subject'] },
  { id: 'folders-by-source', spec: { v: 1, title: 'Folders by source', show: 'chart', form: 'table', x: 'folder', y: 'source' }, words: ['folder', 'filed', 'inbox', 'table'] },
  { id: 'newest', spec: { v: 1, title: 'Newest entries', show: 'list', sort: 'newest', limit: 50 }, words: ['newest', 'latest', 'recent', 'recently', 'last', 'new', 'list', 'today', 'week'] },
  { id: 'notes', spec: { v: 1, title: 'Your notes', show: 'list', where: [{ prop: 'kind', is: 'note' }], sort: 'newest', limit: 100 }, words: ['note', 'journal', 'wrote', 'down', 'idea'] },
];

export function builtin(id: string): Builtin | undefined {
  return BUILTINS.find((b) => b.id === id);
}

/** One of the Workbench's questions, as a built-in view. */
export interface QuestionBuiltin {
  id: string;
  question: QuestionKey;
  title: string;
  /** Words in a request that point at this question, singular and lower case. Each counts once. */
  words: readonly string[];
  /** Words that point at it on their own: each counts twice. */
  strong: readonly string[];
}

export const QUESTION_BUILTINS: readonly QuestionBuiltin[] = [
  { id: 'when-i-write', question: 'when', title: 'When do I write?', words: ['when', 'write', 'writing', 'hour', 'time', 'usually', 'active', 'morning', 'evening', 'night'], strong: ['weekday', 'clock'] },
  { id: 'days-i-was-here', question: 'days', title: 'Which days was I here?', words: ['which', 'day', 'here', 'active'], strong: ['calendar', 'streak', 'daily'] },
  { id: 'rose-and-fell', question: 'rose', title: 'What rose and fell?', words: ['rose', 'rise', 'fell', 'fall', 'grew', 'grow', 'fade', 'faded', 'month', 'over', 'topic'], strong: ['trend', 'stream'] },
  { id: 'came-back', question: 'back', title: 'What came back?', words: ['came', 'come', 'back', 'return', 'returned', 'again', 'quiet', 'picked'], strong: ['comeback', 'revisit', 'revisited'] },
  { id: 'how-long-ideas-live', question: 'lifespan', title: 'How long do ideas live?', words: ['how', 'long', 'idea', 'live', 'thread', 'last', 'lasted'], strong: ['lifespan', 'lifetime', 'alive'] },
  { id: 'left-alone', question: 'alone', title: 'What have I left alone?', words: ['left', 'alone', 'dropped', 'untouched', 'forgot', 'forgotten', 'project'], strong: ['neglect', 'neglected', 'stale', 'abandoned'] },
  { id: 'who-did-the-talking', question: 'whose', title: 'Who did the talking?', words: ['who', 'talk', 'talked', 'me', 'mine', 'assistant', 'ai', 'word', 'more'], strong: ['whose', 'talking'] },
];

/** A question by its name or its key. */
export function questionBuiltin(name: string): QuestionBuiltin | undefined {
  return QUESTION_BUILTINS.find((q) => q.id === name || q.question === name);
}

/** Words that make a request a question about what the record says, which the search answers, not about its shape. */
const TOPIC_WORDS = ['about', 'mention', 'mentioned', 'decide', 'decided', 'first'];

/** Words that name nothing in the record, so they leave a request about its shape. */
const PLAIN_WORDS = new Set(
  'am an and any are at be been but by can could did do does done ever for from get go had has have in into is it its just most much my of on or our out show so still tell than that the them then there these this those to up us was we were what whats where with would ve ll re you your'.split(' '),
);
const QUESTION_WORDS = new Set(QUESTION_BUILTINS.flatMap((q) => [...q.words, ...q.strong]));

/**
 * The question a request points at: the one with the most of its words in the request (a strong word counts twice),
 * at least two in all. A tie goes to the earlier question. A request about a topic points at none, since the search
 * answers it: one that says so ("when did I first mention…"), or one with a word no question uses ("who sent me the
 * recipe", "show me my AI chats"), unless a strong word points at the question ("which projects have I neglected").
 */
export function closestQuestion(request: string): QuestionBuiltin | null {
  const words = tokens(request);
  if (TOPIC_WORDS.some((w) => words.has(w))) return null;
  const named = request
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .some((t) => t.length > 1 && !/^\p{N}+$/u.test(t) && !PLAIN_WORDS.has(t) && !QUESTION_WORDS.has(t) && !(t.endsWith('s') && QUESTION_WORDS.has(t.slice(0, -1))));
  let best: QuestionBuiltin | null = null;
  let bestScore = 1;
  for (const q of QUESTION_BUILTINS) {
    let score = 0;
    for (const w of q.words) if (words.has(w)) score += 1;
    for (const w of q.strong) if (words.has(w)) score += 2;
    if (named && !q.strong.some((w) => words.has(w))) continue;
    if (score > bestScore) {
      best = q;
      bestScore = score;
    }
  }
  return best;
}

function tokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const t of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (!t) continue;
    out.add(t);
    if (t.length > 3 && t.endsWith('s')) out.add(t.slice(0, -1));
  }
  return out;
}

/**
 * The built-in view nearest to a request: by the fields of the spec that passed (what to show, the axes, the form,
 * the filters), then by the words of the request and the spec's title. A tie goes to the earlier view, so a request
 * with nothing to go by gets entries by month.
 */
export function closestBuiltin(salvage: Salvage, request = ''): Builtin {
  const words = tokens(`${request} ${salvage.title ?? ''}`);
  for (const p of [salvage.x, salvage.y, ...(salvage.where ?? []).map((w) => (w.prop === 'kind' ? w.is : w.prop))]) if (p) words.add(p);
  let best = BUILTINS[0]!;
  let bestScore = -1;
  for (const b of BUILTINS) {
    const s = b.spec;
    let score = 0;
    if (salvage.show === s.show) score += 3;
    if (s.show === 'chart') {
      if (salvage.x === s.x) score += 2;
      if (salvage.y !== undefined && salvage.y === s.y) score += 2;
      if (salvage.form === s.form) score += 1;
    } else if (salvage.sort === s.sort) score += 1;
    for (const w of b.words) if (words.has(w)) score += 2;
    if (score > bestScore) {
      best = b;
      bestScore = score;
    }
  }
  return best;
}
