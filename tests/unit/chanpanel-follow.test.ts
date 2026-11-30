import { describe, expect, it } from 'vitest';
import { tabForKnob } from '../../src/ui/chanpanel/chanpanel';

describe('knob panel tab follow', () => {
  it('maps knobs to pages', () => {
    expect(tabForKnob('hpf', true)).toBe('hpf');
    expect(tabForKnob('gain', true)).toBe('preamp');
  });
});
