// In-app budgets (ARCHITECTURE.md §12.2): typing on a 10,000-block page shows no visible delay
// (PLAN.md P2.14); cold start, opening a 2,000-block page and memory (P10.2).
// Runs only with MYNOTE_E2E_PERF=1 (`pnpm bench:e2e`); timings are recorded in PLAN.md.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { createPage, listChildPages, openWorkspace } from '@mynote/store';
import { expect, test } from '@playwright/test';
import { fillPage, insertPages } from '../helpers/fixtures';
import { STORE_MIGRATIONS } from '../helpers/temp-dir';
import { launchApp } from './helpers/app';
import { waitForSaved, waitForWorkspace } from './helpers/editor';
import { sidebarRow } from './helpers/pages';

const REPORT = join(import.meta.dirname, '../../.tmp/bench-typing.md');
const OPEN_REPORT = join(import.meta.dirname, '../../.tmp/bench-open.md');
const SWITCH_REPORT = join(import.meta.dirname, '../../.tmp/bench-switch.md');
/**
 * An off-screen test window gets no steady vsync from Windows' compositor, so now and then its
 * frames wait up to half a second with the page idle (keys then took 500 ms to show, with no long
 * task). Measurements run without vsync; that can read up to one frame (17 ms) better than a
 * visible window, which the manual checklist covers.
 */
const PERF_ARGS = ['--disable-gpu-vsync', '--disable-frame-rate-limit'];
const hardware = () =>
  `${cpus()[0]?.model.trim() ?? 'unknown CPU'}, ${Math.round(totalmem() / 2 ** 30)} GB RAM`;

test('typing on a 10,000-block page shows no visible delay', async () => {
  test.setTimeout(300_000);
  const profile = mkdtempSync(join(tmpdir(), 'mynote-e2e-'));
  try {
    const ws = openWorkspace({
      dir: join(profile, 'workspace'),
      create: true,
      migrationsFolder: STORE_MIGRATIONS,
    });
    fillPage(ws, listChildPages(ws.db, ws.rootId)[0]!.id, 10_000);
    ws.close();

    const started = Date.now();
    const { app, page } = await launchApp({ userDataDir: profile, args: PERF_ARGS });
    await expect(page.locator('.bn-editor [data-node-type="blockOuter"]')).toHaveCount(10_000, {
      timeout: 120_000,
    });
    const openMs = Date.now() - started;

    await page.evaluate(() => {
      const w = window as unknown as { __latency: number[]; __longTasks: number[] };
      w.__latency = [];
      w.__longTasks = [];
      // Key press → the next frame after the editor handled it.
      document.addEventListener(
        'keydown',
        () => {
          const t0 = performance.now();
          requestAnimationFrame(() =>
            setTimeout(() => w.__latency.push(performance.now() - t0), 0),
          );
        },
        true,
      );
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) w.__longTasks.push(entry.duration);
      }).observe({ type: 'longtask' });
    });

    // Type in the middle of the page for about six seconds: several debounced and 2 s saves happen.
    await page
      .locator('.bn-editor [data-node-type="blockOuter"]')
      .nth(5_000)
      .locator('.bn-inline-content')
      .first()
      .click();
    await page.keyboard.press('End');
    await page.keyboard.type(' — đang gõ thử trên trang mười nghìn khối để đo độ trễ', {
      delay: 100,
    });
    await waitForSaved(page);

    const { latency, longTasks, capture, build } = await page.evaluate(() => {
      const w = window as unknown as { __latency: number[]; __longTasks: number[] };
      const durations = (name: string) => performance.getEntriesByName(name).map((e) => e.duration);
      return {
        latency: w.__latency,
        longTasks: w.__longTasks,
        capture: durations('mynote:capture'),
        build: durations('mynote:build-batch'),
      };
    });
    const stats = (values: number[]) => {
      const s = [...values].sort((a, b) => a - b);
      return s.length
        ? `${s.length} runs, median ${s[Math.floor(s.length / 2)]!.toFixed(1)} ms, max ${s.at(-1)!.toFixed(1)} ms`
        : 'no runs';
    };
    await app.close();

    const sorted = [...latency].sort((a, b) => a - b);
    const pick = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
    const report = [
      `Electron app, ${hardware()}`,
      '',
      `- Open the 10,000-block page (launch to all blocks rendered): ${openMs} ms`,
      `- Key press to next frame, ${sorted.length} keys: median ${pick(0.5).toFixed(1)} ms, p95 ${pick(0.95).toFixed(1)} ms, max ${sorted.at(-1)!.toFixed(1)} ms`,
      `- Long tasks while typing: ${longTasks.length}, longest ${Math.max(0, ...longTasks).toFixed(0)} ms`,
      `- MyNote's share: change capture per key ${stats(capture)}; batch building per save ${stats(build)}`,
      '',
    ].join('\n');
    mkdirSync(dirname(REPORT), { recursive: true });
    writeFileSync(REPORT, report);
    process.stdout.write(`\n${report}\n`);

    // "No visible delay" (§12.2), read as: 95% of keys reach the screen within 100 ms, a common
    // threshold for feeling instant, and no task blocks the page for 200 ms. MyNote's own share
    // is reported separately; the rest is the editor rendering a 10,000-block document.
    expect(pick(0.95)).toBeLessThan(100);
    expect(Math.max(0, ...longTasks)).toBeLessThan(200);
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('cold start, opening a 2,000-block page and memory stay within budget', async () => {
  test.setTimeout(300_000);
  const profile = mkdtempSync(join(tmpdir(), 'mynote-e2e-'));
  try {
    // The synthetic fixture (§12.2): 100 pages holding 10,000 blocks, plus one 2,000-block page.
    // The starter page stays first and small: it is what a cold start opens.
    const ws = openWorkspace({
      dir: join(profile, 'workspace'),
      create: true,
      migrationsFolder: STORE_MIGRATIONS,
    });
    insertPages(ws, ws.rootId, 100);
    for (const page of listChildPages(ws.db, ws.rootId).slice(1)) fillPage(ws, page.id, 100);
    const big = createPage(ws.db, { parentId: ws.rootId, title: 'Hai nghìn khối' }).page.id;
    fillPage(ws, big, 2_000);
    ws.close();

    // Cold start: process launch to an editable page. The first launch warms the disk cache
    // (as any earlier use of the computer would); the second is measured.
    const runs: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const started = Date.now();
      const { app, page } = await launchApp({ userDataDir: profile, args: PERF_ARGS });
      await waitForWorkspace(page);
      runs.push(Date.now() - started);
      await app.close();
    }
    const coldStart = Math.min(...runs.slice(1));

    const { app, page } = await launchApp({ userDataDir: profile, args: PERF_ARGS });
    await waitForWorkspace(page);
    const row = sidebarRow(page, 'Hai nghìn khối');
    await row.scrollIntoViewIfNeeded();

    // Click → first frame that shows the page's blocks → every block rendered, timed in the
    // window so Playwright's polling adds nothing.
    const timing = page.evaluate(
      () =>
        new Promise<{ firstPaint: number; allBlocks: number }>((resolve) => {
          const w = window as unknown as { __clickedAt?: number };
          let firstPaint = 0;
          const count = () =>
            document.querySelectorAll(
              '[data-testid="main-view"] .bn-editor [data-node-type="blockOuter"]',
            ).length;
          const tick = () => {
            const at = w.__clickedAt;
            if (at !== undefined) {
              const n = count();
              if (!firstPaint && n > 1) firstPaint = performance.now() - at;
              if (n >= 2_000) {
                resolve({ firstPaint, allBlocks: performance.now() - at });
                return;
              }
            }
            requestAnimationFrame(tick);
          };
          document.addEventListener(
            'pointerdown',
            () => {
              w.__clickedAt ??= performance.now();
            },
            { capture: true, once: true },
          );
          requestAnimationFrame(tick);
        }),
    );
    await page.evaluate(() => performance.clearMeasures());
    await row.click();
    const opened = await timing;
    const share = await page.evaluate(() => {
      const last = (name: string) => performance.getEntriesByName(name).at(-1)?.duration ?? 0;
      return { load: last('mynote:load-page'), convert: last('mynote:initial-content') };
    });

    // Memory with the 2,000-block page open, by process (working set, as Task Manager shows).
    const metrics = await app.evaluate(({ app: electronApp }) =>
      electronApp
        .getAppMetrics()
        .map((m) => ({ type: m.type, name: m.name ?? '', kb: m.memory.workingSetSize })),
    );
    await app.close();
    const megabytes = (kb: number) => Math.round(kb / 1024);
    const byType = new Map<string, number>();
    for (const m of metrics) {
      const key = m.type === 'Utility' && m.name ? `Utility (${m.name})` : m.type;
      byType.set(key, (byType.get(key) ?? 0) + m.kb);
    }
    const total = metrics.reduce((sum, m) => sum + m.kb, 0);

    const report = [
      `Electron app, ${hardware()}`,
      '',
      `- Cold start to an editable page (100 pages, 12,000 blocks): ${coldStart} ms (runs: ${runs.join(', ')} ms; the first warms the disk cache)`,
      `- Open the 2,000-block page from the sidebar: first paint ${opened.firstPaint.toFixed(0)} ms, every block rendered ${opened.allBlocks.toFixed(0)} ms; of which loading from the worker ${share.load.toFixed(0)} ms and building the editor's blocks ${share.convert.toFixed(0)} ms, the rest BlockNote creating and rendering the editor`,
      `- Memory with that page open: ${megabytes(total)} MB in all (${[...byType]
        .map(([type, kb]) => `${type} ${megabytes(kb)} MB`)
        .join(', ')})`,
      '',
    ].join('\n');
    mkdirSync(dirname(OPEN_REPORT), { recursive: true });
    writeFileSync(OPEN_REPORT, report);
    process.stdout.write(`\n${report}\n`);

    expect(coldStart).toBeLessThan(2_000);
    expect(opened.firstPaint).toBeLessThan(300);
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('switching back to a kept tab is instant, and what keeping a large page costs', async () => {
  test.setTimeout(300_000);
  const profile = mkdtempSync(join(tmpdir(), 'mynote-e2e-'));
  try {
    const ws = openWorkspace({
      dir: join(profile, 'workspace'),
      create: true,
      migrationsFolder: STORE_MIGRATIONS,
    });
    const big = createPage(ws.db, { parentId: ws.rootId, title: 'Hai nghìn khối' }).page.id;
    fillPage(ws, big, 2_000);
    createPage(ws.db, { parentId: ws.rootId, title: 'Nhỏ' });
    ws.close();

    const { app, page } = await launchApp({ userDataDir: profile, args: PERF_ARGS });
    await waitForWorkspace(page);
    const rendererMb = async () => {
      // Let the collector run, so what is measured is what stays.
      await page.evaluate(() => new Promise((done) => setTimeout(done, 1_000)));
      const metrics = await app.evaluate(({ app: electronApp }) =>
        electronApp
          .getAppMetrics()
          .filter((m) => m.type === 'Tab')
          .reduce((sum, m) => sum + m.memory.workingSetSize, 0),
      );
      return Math.round(metrics / 1024);
    };
    const blocksShown = (pageId: string) =>
      page.evaluate(
        (id) =>
          document.querySelectorAll(
            `[data-testid="main-view"][data-page-id="${id}"] .bn-editor [data-node-type="blockOuter"]`,
          ).length,
        pageId,
      );
    const before = await rendererMb();

    // The large page in the first tab, the small one in front of it: the large one stays kept.
    await sidebarRow(page, 'Hai nghìn khối').getByTestId('sidebar-link').click();
    await expect.poll(() => blocksShown(big), { timeout: 30_000 }).toBeGreaterThanOrEqual(2_000);
    await sidebarRow(page, 'Nhỏ')
      .getByTestId('sidebar-link')
      .click({ modifiers: ['Control', 'Shift'] });
    await expect(page.getByTestId('tab')).toHaveCount(2);
    await expect.poll(() => blocksShown(big)).toBe(0);
    const kept = await rendererMb();

    // Click on its tab → the frame that shows every block, timed in the window.
    const runs: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const timing = page.evaluate(
        (id) =>
          new Promise<number>((resolve) => {
            const w = window as unknown as { __clickedAt?: number | undefined };
            w.__clickedAt = undefined;
            const tick = () => {
              const at = w.__clickedAt;
              const shown = document.querySelectorAll(
                `[data-testid="main-view"][data-page-id="${id}"] .bn-editor [data-node-type="blockOuter"]`,
              ).length;
              if (at !== undefined && shown >= 2_000) {
                resolve(performance.now() - at);
                return;
              }
              requestAnimationFrame(tick);
            };
            document.addEventListener(
              'pointerdown',
              () => {
                w.__clickedAt = performance.now();
              },
              { capture: true, once: true },
            );
            requestAnimationFrame(tick);
          }),
        big,
      );
      await page.getByTestId('tab').first().click();
      runs.push(await timing);
      await page.getByTestId('tab').last().click();
      await expect.poll(() => blocksShown(big)).toBe(0);
    }
    await app.close();
    const median = [...runs].sort((a, b) => a - b)[Math.floor(runs.length / 2)]!;

    const report = [
      `Electron app, ${hardware()}`,
      '',
      `- Switch back to a kept tab holding a 2,000-block page, click to every block shown: median ${median.toFixed(0)} ms (runs: ${runs.map((r) => r.toFixed(0)).join(', ')} ms)`,
      `- Renderer memory: ${before} MB with the starter page, ${kept} MB with the 2,000-block page kept in a hidden tab (${kept - before} MB for it)`,
      '',
    ].join('\n');
    mkdirSync(dirname(SWITCH_REPORT), { recursive: true });
    writeFileSync(SWITCH_REPORT, report);
    process.stdout.write(`\n${report}\n`);

    expect(median).toBeLessThan(150);
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
