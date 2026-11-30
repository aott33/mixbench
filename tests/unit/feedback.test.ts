import { describe, expect, it } from 'vitest';
import { feedbackDetails, feedbackUrl, REPO_URL } from '../../src/ui/feedback';
import { defaultAppState } from '../../src/state/model';

describe('feedback links', () => {
  it('opens the right GitHub issue form with details and no personal data', () => {
    const d = feedbackDetails(defaultAppState(), 'TestBrowser/1.0', 1366, 768);
    expect(d).toContain('Window: 1366 x 768');
    expect(d).toContain('Browser: TestBrowser/1.0');
    expect(d).toMatch(/View: balanced, page: preamp/);
    const url = new URL(feedbackUrl('bug', d));
    expect(`${url.origin}${url.pathname}`).toBe(`${REPO_URL}/issues/new`);
    expect(url.searchParams.get('template')).toBe('bug.yml');
    expect(url.searchParams.get('details')).toBe(d);
    expect(new URL(feedbackUrl('feature', d)).searchParams.get('template')).toBe('feature.yml');
  });
});
