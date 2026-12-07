// Typing on a 10,000-block page (PLAN.md P2.14, ARCHITECTURE.md §12.2): no visible delay.
// Runs only with MYNOTE_E2E_PERF=1 (`pnpm bench:e2e`); timings are recorded in PLAN.md.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { listChildPages, openWorkspace } from '@mynote/store';
import { expect, test } from '@playwright/test';
import { fillPage } from '../helpers/fixtures';
import { STORE_MIGRATIONS } from '../helpers/temp-dir';
import { launchApp } from './helpers/app';
import { waitForSaved } from './helpers/editor';

const REPORT = join(import.meta.dirname, '../../.tmp/bench-typing.md');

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
    const { app, page } = await launchApp({ userDataDir: profile });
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
      `Electron app, ${cpus()[0]?.model.trim() ?? 'unknown CPU'}, ${Math.round(totalmem() / 2 ** 30)} GB RAM`,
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
