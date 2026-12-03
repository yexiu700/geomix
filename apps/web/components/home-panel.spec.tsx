// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import MarketingRootPage, {
  generateMetadata as generateRootMetadata,
} from '../app/(marketing)/page';

const redirectMock = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
  redirect: (url: string) => redirectMock(url),
}));

afterEach(() => {
  cleanup();
  redirectMock.mockClear();
});

describe('Marketing root entry (/)', () => {
  it('renders the Global-First EN brand homepage at / without redirecting to /login and exports hreflang metadata', () => {
    render(<MarketingRootPage />);

    expect(redirectMock).not.toHaveBeenCalled();
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /Make Your Brand the Source AI Cites/i,
      }),
    ).toBeTruthy();

    const demoCta = screen.getByTestId('hero-primary-cta');
    expect(demoCta.getAttribute('href')).toBe('/demo');

    const rootMetadata = generateRootMetadata();
    expect(rootMetadata.alternates?.canonical).toBeTruthy();
    const languages = rootMetadata.alternates?.languages as Record<string, string> | undefined;
    expect(languages?.en).toBeTruthy();
    expect(languages?.['zh-CN']).toBeTruthy();
    expect(languages?.['x-default']).toBe(languages?.en);
  });
});
