// Bug and feature links: open GitHub's issue form with basic details filled in.
// No personal data: app version, browser, window size and the current view only.
import type { AppState } from '../state/model';

export const REPO_URL = 'https://github.com/aott33/mixbench';
declare const __APP_VERSION__: string | undefined;

export type FeedbackKind = 'bug' | 'feature';

export function feedbackDetails(state: Readonly<AppState>, ua: string, width: number, height: number): string {
  const version = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
  return [
    `Version: ${version}`,
    `Browser: ${ua}`,
    `Window: ${width} x ${height}`,
    `View: ${state.ui.viewMode}, page: ${state.ui.screen === 'processing' ? state.ui.tab : state.ui.screen}`,
  ].join('\n');
}

export function feedbackUrl(kind: FeedbackKind, details: string): string {
  const q = new URLSearchParams({ template: kind === 'bug' ? 'bug.yml' : 'feature.yml', details });
  return `${REPO_URL}/issues/new?${q.toString()}`;
}

export function openFeedback(kind: FeedbackKind, state: Readonly<AppState>): void {
  const url = feedbackUrl(kind, feedbackDetails(state, navigator.userAgent, window.innerWidth, window.innerHeight));
  window.open(url, '_blank', 'noopener');
}
