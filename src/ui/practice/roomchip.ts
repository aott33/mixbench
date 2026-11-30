// "Room sim ON" chip for the top bar: shown while a practice scenario colours Main LR with a room preset.
import './roomchip.css';
import type { AppState } from '../../state/model';

/** Chip text, or '' when no room is on. Pure for unit tests. */
export function roomChipText(state: Readonly<AppState>): string {
  return state.scenario?.room ? 'Room sim ON' : '';
}
