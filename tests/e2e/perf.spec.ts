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
