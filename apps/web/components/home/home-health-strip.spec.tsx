// @vitest-environment jsdom
import type { ActionHomeResponse } from '@geomix/shared';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { HomeHealthStrip } from './home-health-strip';

function makeHealth(
  overrides: Partial<ActionHomeResponse['health']> = {},
): ActionHomeResponse['health'] {
  return {
    days: 7,
    completedChecks: 3,
    mentionRatePct: 100,
    shareOfVoicePct: 100,
    top1RatePct: 100,
    top3RatePct: 100,
    avgPosition: 1,
    ownedCitationRatePct: 50,
    hasSimulatedObservations: false,
    ...overrides,
  };
}

describe('HomeHealthStrip low-sample warning (#463)', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows 样本少 warning badge on 100% mention/SoV when completedChecks < 10 and hides when >= 10', () => {
    const { rerender } = render(<HomeHealthStrip activeMarket="GLOBAL" health={makeHealth()} />);

    expect(screen.getByTestId('home-kpi-mention-low-sample').textContent).toBe('样本少');
    expect(screen.getByTestId('home-kpi-sov-low-sample').textContent).toBe('样本少');

    rerender(
      <HomeHealthStrip
        activeMarket="GLOBAL"
        health={makeHealth({ completedChecks: 10, mentionRatePct: 100, shareOfVoicePct: 100 })}
      />,
    );

    expect(screen.queryByTestId('home-kpi-mention-low-sample')).toBeNull();
    expect(screen.queryByTestId('home-kpi-sov-low-sample')).toBeNull();
  });
});
