import { test as base, expect, type TestDetails } from '@playwright/test';

export const E2E_V2_ENABLED = true;

export function isE2eV2Enabled(): boolean {
  return true;
}

export const test = base;

export function gateV2Suite(): void {
  // No-op: E2E_V2 gate removed; all E2E suites run by default.
}

export function v2Describe(title: string, details: TestDetails, callback: () => void): void {
  test.describe(title, details, callback);
}

/**
 * Shorthand suite wrapper taking a tag array directly.
 */
export function describeV2(title: string, tags: readonly string[], body: () => void): void {
  v2Describe(title, { tag: [...tags] }, body);
}

export { expect };
export type {
  APIRequestContext,
  Browser,
  BrowserContext,
  Locator,
  Page,
  TestDetails,
  TestInfo,
} from '@playwright/test';
