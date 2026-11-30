import { describe, expect, it } from 'vitest';
import { defaultAppState, type AppState } from '../../src/state/model';
import { applyPreset, WORSHIP_24 } from '../../src/state/presets';
import { assignStemsToDesk } from '../../src/state/assign';
import { scenarioText } from '../../src/scenarios/catalog';
import { buildScenario } from '../../src/scenarios/checks';
import { fillCh } from '../../src/ui/practice/practice';
import { roomChipText } from '../../src/ui/practice/roomchip';

function desk(files: string[]): AppState {
  const st = defaultAppState();
  applyPreset(st, WORSHIP_24);
  assignStemsToDesk(st, files.map((f) => ({ id: f, fileName: f, channels: 1 as const, duration: 30, peakDb: -6 })));
  return st;
}

describe('practice view helpers', () => {
  it('fills every {ch} with the target name, or the usual desk name before there is one', () => {
    const band = desk(['01_Kick.wav', '06_Bass.wav', '10_LeadVox.wav']);
    const s = scenarioText('boomy-room');
    expect(fillCh(s.task, s, band, 5)).toBe('Cut Bass by at least 3 dB between 100 and 250 Hz, and put the HPF in on every channel except Bass and Kick.');
    const v = scenarioText('thin-vocal');
    expect(fillCh(v.hints[1], v, band, 15)).toBe('Sel VOX 1 and check the HPF tab.');
    expect(fillCh(v.task, v, defaultAppState(), null)).toContain('HPF on VOX 1');
  });

  it('Room sim chip text follows the scenario room', () => {
    const band = desk(['01_Kick.wav', '06_Bass.wav', '10_LeadVox.wav']);
    const boomy = buildScenario('boomy-room', band, {}, 'practice', 7);
    if (!boomy.ok) throw new Error(boomy.reason);
    expect(roomChipText({ ...band, scenario: boomy.state })).toBe('Room sim ON');
    const thin = buildScenario('thin-vocal', band, {}, 'practice', 7);
    if (!thin.ok) throw new Error(thin.reason);
    expect(roomChipText({ ...band, scenario: thin.state })).toBe('');
    expect(roomChipText(band)).toBe('');
  });
});
