import { describe, expect, it } from 'vitest';
import { LEARN_CARDS, LEARN_LINE_MAX, getLearnCard } from '../../src/learn/cards';

const IDS = ['preamp', 'hpf', 'gate', 'peq', 'comp', 'overview', 'fader', 'pan', 'mute', 'pafl', 'mainlr', 'meters', 'layers', 'setup-layers', 'fx', 'scenes', 'library'];
const FIELDS = ['title', 'what', 'why', 'start', 'mistake'] as const;

describe('learn cards', () => {
  it('has one card for each topic, with unique ids', () => {
    expect(LEARN_CARDS.map((c) => c.id).sort()).toEqual([...IDS].sort());
  });

  it.each(IDS)('%s has every field, one short line each', (id) => {
    const card = getLearnCard(id as never);
    for (const f of FIELDS) {
      const v = card[f];
      expect(v.trim().length, `${id}.${f} is empty`).toBeGreaterThan(0);
      if (f !== 'title') expect(v.length, `${id}.${f} is ${v.length} chars`).toBeLessThanOrEqual(LEARN_LINE_MAX);
    }
    if (card.how !== undefined) expect(card.how.length, `${id}.how is ${card.how.length} chars`).toBeLessThanOrEqual(LEARN_LINE_MAX);
    if (card.more !== undefined) expect(card.more.length, `${id}.more is ${card.more.length} chars`).toBeLessThanOrEqual(LEARN_LINE_MAX);
  });

  it('follows the style rules: no emoji, no exclamation marks, no em dashes', () => {
    for (const c of LEARN_CARDS) {
      for (const f of [...FIELDS, 'how', 'more'] as const) {
        expect(c[f] ?? '', `${c.id}.${f}`).not.toMatch(/[!—–]|\p{Extended_Pictographic}/u);
      }
    }
  });

  it('gate and comp cards explain the side-chain filter and Mix', () => {
    expect(getLearnCard('gate').more).toMatch(/SC HPF/);
    expect(getLearnCard('comp').more).toMatch(/SC HPF/);
    expect(getLearnCard('comp').more).toMatch(/Mix/);
  });

  it('does not use trademarked names', () => {
    for (const c of LEARN_CARDS) expect(JSON.stringify(c)).not.toMatch(/allen|heath|\bSQ\b/i);
  });
});
