// The made-up sample record behind the Questions tab's "Show with sample data" switch (src/server/questionSample.ts):
// the same every time, all in the past, and enough for every question to draw something worth seeing.

import { describe, expect, it } from 'vitest';
import { sampleRows } from '../../src/server/questionSample.ts';
import { answerQuestion, QUESTION_KEYS, type AloneAnswer, type ComebackAnswer, type StreamAnswer } from '../../src/server/questions.ts';

const now = '2026-11-28T12:00:00.000Z';
const rows = sampleRows(now);

describe('sampleRows', () => {
  it('is the same on every call, in time order, and ends by now', () => {
    expect(sampleRows(now)).toEqual(rows);
    expect(rows.length).toBeGreaterThan(200);
    const times = rows.map((r) => Date.parse(r.createdAt));
    expect(times.every((t, i) => i === 0 || t >= times[i - 1]!)).toBe(true);
    expect(Math.max(...times)).toBeLessThanOrEqual(Date.parse(now));
    expect(Math.min(...times)).toBeGreaterThanOrEqual(Date.parse(now) - 366 * 86_400_000);
  });

  it('has enough for every question', () => {
    for (const key of QUESTION_KEYS) {
      const a = answerQuestion(key, rows, { now, zone: 'UTC' });
      expect(a.need.have, key).toBeGreaterThanOrEqual(a.need.want);
    }
  });

  it('draws something in each chart: rises and falls, comebacks and a project left alone', () => {
    const rose = answerQuestion('rose', rows, { now, zone: 'UTC', by: 'project' }) as StreamAnswer;
    expect(rose.series.length).toBeGreaterThanOrEqual(3);
    expect(rose.rose).not.toBeNull();
    const back = answerQuestion('back', rows, { now, zone: 'UTC' }) as ComebackAnswer;
    expect(back.arcs.length).toBeGreaterThan(0);
    const alone = answerQuestion('alone', rows, { now, zone: 'UTC' }) as AloneAnswer;
    expect(alone.groups[0]).toMatchObject({ name: 'Bike repairs' });
    expect(alone.groups[0]!.quiet).toBeGreaterThan(120);
  });
});
