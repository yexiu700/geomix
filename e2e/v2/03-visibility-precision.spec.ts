import { expect, test, v2Describe } from './support/v2-test';
import {
  apiRequest,
  createBrand,
  extractItems,
  getWallet,
  pollVisibilityRunDone,
  provisionTenant,
  type VisibilityEngineOption,
  type VisibilityRunData,
} from './support/api-client';
import {
  buildCnBrandPayload,
  buildDualMarketBrandPayload,
  CN_ENGINE_KEYS,
  E2E_SENTINELS,
  GLOBAL_ENGINE_KEYS,
  uniqueIdemKey,
  uniqueTag,
} from './support/fixtures';
import {
  createAuthenticatedContext,
  openVisibilityTab,
  switchGlobalMarket,
} from './support/ui-actions';

// ============================================================================
// Spec 03 — M2 Visibility Workspace & Precision Fixes: F9–F10 (10 T1 + 11 T2 = 21)
// Progressive rule: ZERO calls to /briefs, /articles, /batch-jobs,
// /publish-records, or /home.
// ============================================================================

async function fetchEngines(
  token: string,
  brandId: string,
  market: 'CN' | 'GLOBAL',
): Promise<VisibilityEngineOption[]> {
  const res = await apiRequest<
    | { items?: VisibilityEngineOption[]; engines?: VisibilityEngineOption[] }
    | VisibilityEngineOption[]
  >('v2', 'GET', `/brands/${brandId}/visibility/engines?market=${market}`, { token });
  expect(res.status).toBe(200);
  expect(res.body?.code).toBe(0);
  return extractItems(res.body?.data);
}

function pickOnlineEngines(engines: VisibilityEngineOption[], max = 2): string[] {
  const online = engines
    .filter((e) => e.available !== false && e.online !== false && e.status !== 'offline')
    .map((e) => e.key);
  return (online.length > 0 ? online : engines.map((e) => e.key)).slice(0, max);
}

v2Describe(
  'F9: Dual-Market Isolated Visibility Workspace (/visibility)',
  { tag: ['@F9', '@M2'] },
  () => {
    test(
      'T1-F09-01 /visibility renders 3 consolidated Tabs locked to active global brandId + market',
      { tag: ['@tier1', '@F9', '@M2'] },
      async ({ browser }, testInfo) => {
        const tag = uniqueTag(testInfo, 'f09t1');
        const tenant = await provisionTenant({ tag });
        const brandId = (await createBrand(tenant.accessToken, buildCnBrandPayload(tag))).body!.data
          .id;

        const { context, page } = await createAuthenticatedContext(browser, tenant);
        try {
          await page.goto(`/visibility?brandId=${brandId}&market=CN`, {
            waitUntil: 'domcontentloaded',
          });
          await expect(
            page
              .getByTestId('visibility-tab-overview')
              .or(page.getByRole('tab', { name: /诊断总览/ }))
              .first(),
          ).toBeVisible();
          await expect(
            page
              .getByTestId('visibility-tab-runs')
              .or(page.getByRole('tab', { name: /监测任务/ }))
              .first(),
          ).toBeVisible();
          await expect(
            page
              .getByTestId('visibility-tab-citations')
              .or(page.getByRole('tab', { name: /信源阵地/ }))
              .first(),
          ).toBeVisible();
          await expect(page.locator('body')).not.toContainText('全部监测档案');
        } finally {
          await context.close();
        }
      },
    );

    test(
      'T1-F09-02 Engine list strictly isolates CN (4 engines incl. tongyi) vs GLOBAL (5 engines)',
      { tag: ['@tier1', '@F9', '@M2'] },
      async ({ browser }, testInfo) => {
        const tag = uniqueTag(testInfo, 'f09t2');
        const tenant = await provisionTenant({ tag });
        const brandId = (await createBrand(tenant.accessToken, buildDualMarketBrandPayload(tag)))
          .body!.data.id;

        const cnEngines = await fetchEngines(tenant.accessToken, brandId, 'CN');
        const globalEngines = await fetchEngines(tenant.accessToken, brandId, 'GLOBAL');

        expect(cnEngines.map((e) => e.key).sort()).toEqual([...CN_ENGINE_KEYS].sort());
        expect(cnEngines.some((e) => e.key === 'tongyi')).toBe(true);
        expect(cnEngines.some((e) => e.key === 'qwen')).toBe(false);
        expect(globalEngines.map((e) => e.key).sort()).toEqual([...GLOBAL_ENGINE_KEYS].sort());

        const { context, page } = await createAuthenticatedContext(browser, tenant);
        try {
          await page.goto(`/visibility?brandId=${brandId}&market=CN`, {
            waitUntil: 'domcontentloaded',
          });
          await openVisibilityTab(page, 'runs');
          await expect(page.locator('body')).toContainText(/DeepSeek|豆包/);

          await switchGlobalMarket(page, 'GLOBAL');
          await openVisibilityTab(page, 'runs');
          await expect(page.locator('body')).toContainText(/ChatGPT|Perplexity/);
        } finally {
          await context.close();
        }
      },
    );

    test(
      'T1-F09-03 Create and complete CN VisibilityRun with exact visibility_check=2 billing',
      { tag: ['@tier1', '@F9', '@M2'] },
      async ({}, testInfo) => {
        const tag = uniqueTag(testInfo, 'f09t3');
        const tenant = await provisionTenant({ tag, billingMode: 'STRICT', initialPoints: 100 });
        const brandId = (await createBrand(tenant.accessToken, buildCnBrandPayload(tag))).body!.data
          .id;

        const cnEngines = await fetchEngines(tenant.accessToken, brandId, 'CN');
        const selected = pickOnlineEngines(cnEngines, 2);

        const createRes = await apiRequest<VisibilityRunData>(
          'v2',
          'POST',
          `/brands/${brandId}/visibility/runs`,
          {
            token: tenant.accessToken,
            headers: { 'idempotency-key': uniqueIdemKey(`f09t3_${tag}`) },
            body: {
              market: 'CN',
              prompts: ['2026 四盘位家用 NAS 推荐哪个品牌？'],
              engines: selected,
            },
          },
        );
        expect([200, 201]).toContain(createRes.status);
        expect(createRes.body?.code).toBe(0);

        const run = await pollVisibilityRunDone(
          tenant.accessToken,
          brandId,
          createRes.body!.data.id,
        );
        expect(['COMPLETED', 'PARTIAL']).toContain(run.status);
        expect((run.observations ?? []).length).toBeGreaterThanOrEqual(1);
        const obs = run.observations![0];
        expect(typeof obs.promptText).toBe('string');
        expect(typeof obs.engine).toBe('string');
        expect(typeof obs.brandMentioned).toBe('boolean');
        expect(Array.isArray(obs.fanOutQueries)).toBe(true);
        expect(Array.isArray(obs.citations)).toBe(true);

        const walletAfter = (await getWallet(tenant.accessToken)).body!.data;
        const expectedCost = selected.length * 2;
        expect(walletAfter.points).toBe(100 - expectedCost);
        expect(walletAfter.pointsReserved).toBe(0);
      },
    );

    test(
      'T1-F09-04 Overview API and UI strictly isolate CN runs from GLOBAL overview on dual-market brand',
      { tag: ['@tier1', '@F9', '@M2'] },
      async ({}, testInfo) => {
        const tag = uniqueTag(testInfo, 'f09t4');
        const tenant = await provisionTenant({ tag });
        const brandId = (await createBrand(tenant.accessToken, buildDualMarketBrandPayload(tag)))
          .body!.data.id;
        const cnEngines = pickOnlineEngines(
          await fetchEngines(tenant.accessToken, brandId, 'CN'),
          1,
        );

        const created = await apiRequest<VisibilityRunData>(
          'v2',
          'POST',
          `/brands/${brandId}/visibility/runs`,
          {
            token: tenant.accessToken,
            headers: { 'idempotency-key': uniqueIdemKey(`f09t4_${tag}`) },
            body: { market: 'CN', prompts: ['四盘位NAS推荐'], engines: cnEngines },
          },
        );
        await pollVisibilityRunDone(tenant.accessToken, brandId, created.body!.data.id);

        const cnOverview = await apiRequest<Record<string, unknown>>(
          'v2',
          'GET',
          `/brands/${brandId}/visibility/overview?market=CN`,
          { token: tenant.accessToken },
        );
        const globalOverview = await apiRequest<Record<string, unknown>>(
          'v2',
          'GET',
          `/brands/${brandId}/visibility/overview?market=GLOBAL`,
          { token: tenant.accessToken },
        );
        expect(cnOverview.status).toBe(200);
        expect(globalOverview.status).toBe(200);

        const cnRuns = extractItems(
          (
            await apiRequest<{ items?: VisibilityRunData[] }>(
              'v2',
              'GET',
              `/brands/${brandId}/visibility/runs?market=CN`,
              { token: tenant.accessToken },
            )
          ).body?.data,
        );
        const globalRuns = extractItems(
          (
            await apiRequest<{ items?: VisibilityRunData[] }>(
              'v2',
              'GET',
              `/brands/${brandId}/visibility/runs?market=GLOBAL`,
              { token: tenant.accessToken },
            )
          ).body?.data,
        );
        expect(cnRuns.length).toBeGreaterThanOrEqual(1);
        expect(globalRuns).toHaveLength(0);
      },
    );

    test(
      'T1-F09-05 Tab 2 Answer Lens and Tab 3 Citation Topology render observations, citations, and Fan-Out leaderboard',
      { tag: ['@tier1', '@F9', '@M2'] },
      async ({ browser }, testInfo) => {
        const tag = uniqueTag(testInfo, 'f09t5');
        const tenant = await provisionTenant({ tag });
        const brandId = (await createBrand(tenant.accessToken, buildCnBrandPayload(tag))).body!.data
          .id;
        const cnEngines = pickOnlineEngines(
          await fetchEngines(tenant.accessToken, brandId, 'CN'),
          1,
        );

        const runRes = await apiRequest<VisibilityRunData>(
          'v2',
          'POST',
          `/brands/${brandId}/visibility/runs`,
          {
            token: tenant.accessToken,
            headers: { 'idempotency-key': uniqueIdemKey(`f09t5_${tag}`) },
            body: {
              market: 'CN',
              prompts: [
                `四盘位家用NAS对比 ${E2E_SENTINELS.COMP_DOMAIN} ${E2E_SENTINELS.FANOUT_SEMI}`,
              ],
              engines: cnEngines,
            },
          },
        );
        await pollVisibilityRunDone(tenant.accessToken, brandId, runRes.body!.data.id);

        const { context, page } = await createAuthenticatedContext(browser, tenant);
        try {
          await page.goto(`/visibility?brandId=${brandId}&market=CN`, {
            waitUntil: 'domcontentloaded',
          });
          await openVisibilityTab(page, 'runs');
          await expect(page.locator('body')).toContainText(/四盘位家用NAS对比|COMPLETED|已完成/);

          await openVisibilityTab(page, 'citations');
          await expect(page.locator('body')).toContainText(/信源|引用|Fan-Out|拆解/);
        } finally {
          await context.close();
        }
      },
    );

    test(
      'T2-F09-01 Offline engines are transparently marked 暂未上线 and unchecked by default',
      { tag: ['@tier2', '@F9', '@M2'] },
      async ({ browser }, testInfo) => {
        const tag = uniqueTag(testInfo, 'f09b1');
        const tenant = await provisionTenant({ tag });
        const brandId = (await createBrand(tenant.accessToken, buildCnBrandPayload(tag))).body!.data
          .id;

        const engines = await fetchEngines(tenant.accessToken, brandId, 'CN');
        expect(engines).toHaveLength(4);
        const offline = engines.filter(
          (e) => e.available === false || e.online === false || e.status === 'offline',
        );
        expect(
          offline.length,
          'Expected at least one offline CN engine (暂未上线) in CN 4-engine catalog',
        ).toBeGreaterThan(0);

        const { context, page } = await createAuthenticatedContext(browser, tenant);
        try {
          await page.goto(`/visibility?brandId=${brandId}&market=CN`, {
            waitUntil: 'domcontentloaded',
          });
          await openVisibilityTab(page, 'runs');
          await expect(page.locator('body')).toContainText('暂未上线');

          const targetOffline = offline[0];
          const labelPattern = (
            targetOffline.label ||
            targetOffline.name ||
            targetOffline.key
          ).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const offlineOpt = page
            .getByTestId(`engine-option-${targetOffline.key}`)
            .or(page.getByRole('checkbox', { name: new RegExp(labelPattern, 'i') }))
            .first();
          await expect(offlineOpt).toBeVisible();

          const nestedCheckbox = offlineOpt
            .locator('input[type="checkbox"], [role="checkbox"]')
            .first();
          const control = (await nestedCheckbox.count()) > 0 ? nestedCheckbox : offlineOpt;
          const isNativeInput = await control.evaluate(
            (el) => el.tagName.toLowerCase() === 'input',
          );
          if (isNativeInput) {
            await expect(control).not.toBeChecked();
          } else {
            const ariaChecked = await control.getAttribute('aria-checked');
            const isDisabled = await control.evaluate(
              (el) =>
                el.hasAttribute('disabled') ||
                el.getAttribute('aria-disabled') === 'true' ||
                el.classList.contains('ant-checkbox-wrapper-disabled') ||
                el.classList.contains('ant-checkbox-disabled') ||
                Boolean(el.closest('.ant-checkbox-wrapper-disabled, [aria-disabled="true"]')),
            );
            expect(
              ariaChecked === 'false' || isDisabled,
              `Expected offline engine ${targetOffline.key} to be unchecked or disabled by default`,
            ).toBe(true);
            expect(ariaChecked).not.toBe('true');
          }
        } finally {
          await context.close();
        }
      },
    );

    test(
      'T2-F09-02 Mismatched market engines and ambiguous dual-market overview without ?market= return 400',
      { tag: ['@tier2', '@F9', '@M2'] },
      async ({}, testInfo) => {
        const tag = uniqueTag(testInfo, 'f09b2');
        const tenant = await provisionTenant({ tag });
        const brandId = (await createBrand(tenant.accessToken, buildDualMarketBrandPayload(tag)))
          .body!.data.id;

        const badCn = await apiRequest('v2', 'POST', `/brands/${brandId}/visibility/runs`, {
          token: tenant.accessToken,
          body: { market: 'CN', prompts: ['test'], engines: ['chatgpt'] },
        });
        expect(badCn.status).toBe(400);
        expect(badCn.body?.code).toBe(40001);

        const badGlobal = await apiRequest('v2', 'POST', `/brands/${brandId}/visibility/runs`, {
          token: tenant.accessToken,
          body: { market: 'GLOBAL', prompts: ['test'], engines: ['doubao'] },
        });
        expect(badGlobal.status).toBe(400);
        expect(badGlobal.body?.code).toBe(40001);

        const ambiguousOverview = await apiRequest(
          'v2',
          'GET',
          `/brands/${brandId}/visibility/overview`,
          { token: tenant.accessToken },
        );
        expect(ambiguousOverview.status).toBe(400);
        expect(ambiguousOverview.body?.code).toBe(40001);
      },
    );

    test(
      'T2-F09-03 Idempotency-Key replay avoids double charge and STRICT 1-pt tenant gets 402 / 40201',
      { tag: ['@tier2', '@F9', '@M2'] },
      async ({}, testInfo) => {
        const tag = uniqueTag(testInfo, 'f09b3');
        const rich = await provisionTenant({
          tag: `${tag}r`,
          billingMode: 'STRICT',
          initialPoints: 100,
        });
        const brandRich = (await createBrand(rich.accessToken, buildCnBrandPayload(`${tag}r`)))
          .body!.data.id;
        const cnEngines = pickOnlineEngines(
          await fetchEngines(rich.accessToken, brandRich, 'CN'),
          1,
        );
        const idemKey = uniqueIdemKey(`f09b3_${tag}`);

        const r1 = await apiRequest<VisibilityRunData>(
          'v2',
          'POST',
          `/brands/${brandRich}/visibility/runs`,
          {
            token: rich.accessToken,
            headers: { 'idempotency-key': idemKey },
            body: { market: 'CN', prompts: ['NAS 推荐'], engines: cnEngines },
          },
        );
        expect([200, 201]).toContain(r1.status);
        await pollVisibilityRunDone(rich.accessToken, brandRich, r1.body!.data.id);

        const r2 = await apiRequest<VisibilityRunData>(
          'v2',
          'POST',
          `/brands/${brandRich}/visibility/runs`,
          {
            token: rich.accessToken,
            headers: { 'idempotency-key': idemKey },
            body: { market: 'CN', prompts: ['NAS 推荐'], engines: cnEngines },
          },
        );
        expect([200, 201, 409]).toContain(r2.status);
        if (r2.status < 300 && r2.body?.data?.id) {
          expect(r2.body.data.id).toBe(r1.body!.data.id);
        }
        expect((await getWallet(rich.accessToken)).body!.data.points).toBe(
          100 - cnEngines.length * 2,
        );

        const poor = await provisionTenant({
          tag: `${tag}p`,
          billingMode: 'STRICT',
          initialPoints: 1,
        });
        const brandPoor = (await createBrand(poor.accessToken, buildCnBrandPayload(`${tag}p`)))
          .body!.data.id;
        const lowRes = await apiRequest('v2', 'POST', `/brands/${brandPoor}/visibility/runs`, {
          token: poor.accessToken,
          body: { market: 'CN', prompts: ['NAS 推荐'], engines: cnEngines },
        });
        expect(lowRes.status).toBe(402);
        expect(lowRes.body?.code).toBe(40201);
      },
    );

    test(
      'T2-F09-05 Cross-tenant access to visibility overview, runs, and run detail returns 404',
      { tag: ['@tier2', '@F9', '@M2'] },
      async ({}, testInfo) => {
        const tag = uniqueTag(testInfo, 'f09b5');
        const tenantA = await provisionTenant({ tag: `${tag}a` });
        const tenantB = await provisionTenant({ tag: `${tag}b` });
        const brandA = (await createBrand(tenantA.accessToken, buildCnBrandPayload(tag))).body!.data
          .id;
        const cnEngines = pickOnlineEngines(
          await fetchEngines(tenantA.accessToken, brandA, 'CN'),
          1,
        );

        const runA = (
          await apiRequest<VisibilityRunData>('v2', 'POST', `/brands/${brandA}/visibility/runs`, {
            token: tenantA.accessToken,
            body: { market: 'CN', prompts: ['NAS 对比'], engines: cnEngines },
          })
        ).body!.data.id;

        const checks = await Promise.all([
          apiRequest('v2', 'GET', `/brands/${brandA}/visibility/overview?market=CN`, {
            token: tenantB.accessToken,
          }),
          apiRequest('v2', 'GET', `/brands/${brandA}/visibility/runs?market=CN`, {
            token: tenantB.accessToken,
          }),
          apiRequest('v2', 'GET', `/brands/${brandA}/visibility/runs/${runA}`, {
            token: tenantB.accessToken,
          }),
          apiRequest('v2', 'POST', `/brands/${brandA}/visibility/runs`, {
            token: tenantB.accessToken,
            body: { market: 'CN', prompts: ['hijack'], engines: cnEngines },
          }),
        ]);
        for (const r of checks) {
          expect(r.status).toBe(404);
        }
      },
    );
  },
);

v2Describe('F10: Visibility Precision Fixes', { tag: ['@F10', '@M2'] }, () => {
  test(
    'T1-F10-02 Rule-fallback rank judge skips CN intro prompt-echo and extracts ordered-list position #3',
    { tag: ['@tier1', '@F10', '@M2'] },
    async ({}, testInfo) => {
      const tag = uniqueTag(testInfo, 'f10t2');
      const tenant = await provisionTenant({ tag });
      const brandId = (await createBrand(tenant.accessToken, buildCnBrandPayload(tag))).body!.data
        .id;
      const cnEngines = pickOnlineEngines(await fetchEngines(tenant.accessToken, brandId, 'CN'), 1);

      const runRes = await apiRequest<VisibilityRunData>(
        'v2',
        'POST',
        `/brands/${brandId}/visibility/runs`,
        {
          token: tenant.accessToken,
          body: {
            market: 'CN',
            prompts: [`星曜智储${tag}和竞品NAS推荐排序 ${E2E_SENTINELS.ECHO_TRAP}`],
            engines: cnEngines,
          },
        },
      );
      const run = await pollVisibilityRunDone(tenant.accessToken, brandId, runRes.body!.data.id);
      const obs = run.observations![0];
      expect(obs.brandMentioned).toBe(true);
      expect(obs.brandPosition).toBe(3);
    },
  );

  test(
    'T1-F10-04 Citation classifier dynamically maps ownedDomains to OWNED and competitors[].domains to COMPETITOR',
    { tag: ['@tier1', '@F10', '@M2'] },
    async ({}, testInfo) => {
      const tag = uniqueTag(testInfo, 'f10t4');
      const tenant = await provisionTenant({ tag });
      const brandId = (await createBrand(tenant.accessToken, buildCnBrandPayload(tag))).body!.data
        .id;
      const cnEngines = pickOnlineEngines(await fetchEngines(tenant.accessToken, brandId, 'CN'), 1);

      const runRes = await apiRequest<VisibilityRunData>(
        'v2',
        'POST',
        `/brands/${brandId}/visibility/runs`,
        {
          token: tenant.accessToken,
          body: {
            market: 'CN',
            prompts: [`NAS信源分类验证 ${E2E_SENTINELS.COMP_DOMAIN}`],
            engines: cnEngines,
          },
        },
      );
      const run = await pollVisibilityRunDone(tenant.accessToken, brandId, runRes.body!.data.id);
      const citations = run.observations!.flatMap((o) => o.citations);
      expect(citations.length).toBeGreaterThan(0);
      const compCitation = citations.find(
        (c) => c.url.includes('jikong.example') || c.url.includes('synology.example'),
      );
      expect(compCitation, 'Expected competitor domain citation').toBeTruthy();
      expect(compCitation!.sourceKind).toBe('COMPETITOR');
    },
  );
});
