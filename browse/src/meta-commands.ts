/**
 * Meta commands — tabs, server control, screenshots, chain, diff, snapshot, QA
 */

import type { BrowserManager } from './browser-manager';
import { handleSnapshot } from './snapshot';
import { getCleanText } from './read-commands';
import { TCParser, getTCCache } from './tc-parser';
import { ErrorCorrelator, ConsoleErrorSource, NetworkErrorSource } from './error-correlator';
import { getTrendStore } from './trend-store';
import { findResponsesByUrl } from './response-capture';
import { SmartElementMatcher } from './element-matcher';
import { consoleBuffer, networkBuffer } from './buffers';
import { resolveConfig } from './config';
import * as Diff from 'diff';
import * as fs from 'fs';
import * as path from 'path';

// Security: Path validation to prevent path traversal attacks
const SAFE_DIRECTORIES = ['/tmp', process.cwd()];

function validateOutputPath(filePath: string): void {
  const resolved = path.resolve(filePath);
  const isSafe = SAFE_DIRECTORIES.some(dir => resolved === dir || resolved.startsWith(dir + '/'));
  if (!isSafe) {
    throw new Error(`Path must be within: ${SAFE_DIRECTORIES.join(', ')}`);
  }
}

// Command sets for chain routing (mirrors server.ts — kept local to avoid circular import)
const CHAIN_READ = new Set([
  'text', 'html', 'links', 'forms', 'accessibility',
  'js', 'eval', 'css', 'attrs',
  'console', 'network', 'cookies', 'storage', 'perf',
  'dialog', 'is',
]);
const CHAIN_WRITE = new Set([
  'goto', 'back', 'forward', 'reload',
  'click', 'fill', 'select', 'hover', 'type', 'press', 'scroll', 'wait',
  'viewport', 'cookie', 'cookie-import', 'header', 'useragent',
  'upload', 'dialog-accept', 'dialog-dismiss',
  'cookie-import-browser',
]);
const CHAIN_META = new Set([
  'tabs', 'tab', 'newtab', 'closetab',
  'status', 'stop', 'restart',
  'screenshot', 'pdf', 'responsive',
  'chain', 'diff',
  'url', 'snapshot',
]);

export async function handleMetaCommand(
  command: string,
  args: string[],
  bm: BrowserManager,
  shutdown: () => Promise<void> | void
): Promise<string> {
  switch (command) {
    // ─── Tabs ──────────────────────────────────────────
    case 'tabs': {
      const tabs = await bm.getTabListWithTitles();
      return tabs.map(t =>
        `${t.active ? '→ ' : '  '}[${t.id}] ${t.title || '(untitled)'} — ${t.url}`
      ).join('\n');
    }

    case 'tab': {
      const id = parseInt(args[0], 10);
      if (isNaN(id)) throw new Error('Usage: browse tab <id>');
      bm.switchTab(id);
      return `Switched to tab ${id}`;
    }

    case 'newtab': {
      const url = args[0];
      const id = await bm.newTab(url);
      return `Opened tab ${id}${url ? ` → ${url}` : ''}`;
    }

    case 'closetab': {
      const id = args[0] ? parseInt(args[0], 10) : undefined;
      await bm.closeTab(id);
      return `Closed tab${id ? ` ${id}` : ''}`;
    }

    // ─── Server Control ────────────────────────────────
    case 'status': {
      const page = bm.getPage();
      const tabs = bm.getTabCount();
      return [
        `Status: healthy`,
        `URL: ${page.url()}`,
        `Tabs: ${tabs}`,
        `PID: ${process.pid}`,
      ].join('\n');
    }

    case 'url': {
      return bm.getCurrentUrl();
    }

    case 'stop': {
      await shutdown();
      return 'Server stopped';
    }

    case 'restart': {
      // Signal that we want a restart — the CLI will detect exit and restart
      console.log('[browse] Restart requested. Exiting for CLI to restart.');
      await shutdown();
      return 'Restarting...';
    }

    // ─── Visual ────────────────────────────────────────
    case 'screenshot': {
      // Parse priority: flags (--viewport, --clip) → selector (@ref, CSS) → output path
      const page = bm.getPage();
      let outputPath = '/tmp/browse-screenshot.png';
      let clipRect: { x: number; y: number; width: number; height: number } | undefined;
      let targetSelector: string | undefined;
      let viewportOnly = false;

      const remaining: string[] = [];
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--viewport') {
          viewportOnly = true;
        } else if (args[i] === '--clip') {
          const coords = args[++i];
          if (!coords) throw new Error('Usage: screenshot --clip x,y,w,h [path]');
          const parts = coords.split(',').map(Number);
          if (parts.length !== 4 || parts.some(isNaN))
            throw new Error('Usage: screenshot --clip x,y,width,height — all must be numbers');
          clipRect = { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
        } else if (args[i].startsWith('--')) {
          throw new Error(`Unknown screenshot flag: ${args[i]}`);
        } else {
          remaining.push(args[i]);
        }
      }

      // Separate target (selector/@ref) from output path
      for (const arg of remaining) {
        if (arg.startsWith('@e') || arg.startsWith('@c') || arg.startsWith('.') || arg.startsWith('#') || arg.includes('[')) {
          targetSelector = arg;
        } else {
          outputPath = arg;
        }
      }

      validateOutputPath(outputPath);

      if (clipRect && targetSelector) {
        throw new Error('Cannot use --clip with a selector/ref — choose one');
      }
      if (viewportOnly && clipRect) {
        throw new Error('Cannot use --viewport with --clip — choose one');
      }

      if (targetSelector) {
        const resolved = bm.resolveRef(targetSelector);
        const locator = 'locator' in resolved ? resolved.locator : page.locator(resolved.selector);
        await locator.screenshot({ path: outputPath, timeout: 5000 });
        return `Screenshot saved (element): ${outputPath}`;
      }

      if (clipRect) {
        await page.screenshot({ path: outputPath, clip: clipRect });
        return `Screenshot saved (clip ${clipRect.x},${clipRect.y},${clipRect.width},${clipRect.height}): ${outputPath}`;
      }

      await page.screenshot({ path: outputPath, fullPage: !viewportOnly });
      return `Screenshot saved${viewportOnly ? ' (viewport)' : ''}: ${outputPath}`;
    }

    case 'pdf': {
      const page = bm.getPage();
      const pdfPath = args[0] || '/tmp/browse-page.pdf';
      validateOutputPath(pdfPath);
      await page.pdf({ path: pdfPath, format: 'A4' });
      return `PDF saved: ${pdfPath}`;
    }

    case 'responsive': {
      const page = bm.getPage();
      const prefix = args[0] || '/tmp/browse-responsive';
      validateOutputPath(prefix);
      const viewports = [
        { name: 'mobile', width: 375, height: 812 },
        { name: 'tablet', width: 768, height: 1024 },
        { name: 'desktop', width: 1280, height: 720 },
      ];
      const originalViewport = page.viewportSize();
      const results: string[] = [];

      for (const vp of viewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const path = `${prefix}-${vp.name}.png`;
        await page.screenshot({ path, fullPage: true });
        results.push(`${vp.name} (${vp.width}x${vp.height}): ${path}`);
      }

      // Restore original viewport
      if (originalViewport) {
        await page.setViewportSize(originalViewport);
      }

      return results.join('\n');
    }

    // ─── Chain ─────────────────────────────────────────
    case 'chain': {
      // Read JSON array from args[0] (if provided) or expect it was passed as body
      const jsonStr = args[0];
      if (!jsonStr) throw new Error('Usage: echo \'[["goto","url"],["text"]]\' | browse chain');

      let commands: string[][];
      try {
        commands = JSON.parse(jsonStr);
      } catch {
        throw new Error('Invalid JSON. Expected: [["command", "arg1", "arg2"], ...]');
      }

      if (!Array.isArray(commands)) throw new Error('Expected JSON array of commands');

      const results: string[] = [];
      const { handleReadCommand } = await import('./read-commands');
      const { handleWriteCommand } = await import('./write-commands');

      for (const cmd of commands) {
        const [name, ...cmdArgs] = cmd;
        try {
          let result: string;
          if (CHAIN_WRITE.has(name))      result = await handleWriteCommand(name, cmdArgs, bm);
          else if (CHAIN_READ.has(name))  result = await handleReadCommand(name, cmdArgs, bm);
          else if (CHAIN_META.has(name))  result = await handleMetaCommand(name, cmdArgs, bm, shutdown);
          else throw new Error(`Unknown command: ${name}`);
          results.push(`[${name}] ${result}`);
        } catch (err: any) {
          results.push(`[${name}] ERROR: ${err.message}`);
        }
      }

      return results.join('\n\n');
    }

    // ─── Diff ──────────────────────────────────────────
    case 'diff': {
      const [url1, url2] = args;
      if (!url1 || !url2) throw new Error('Usage: browse diff <url1> <url2>');

      const page = bm.getPage();
      await page.goto(url1, { waitUntil: 'domcontentloaded', timeout: 15000 });
      const text1 = await getCleanText(page);

      await page.goto(url2, { waitUntil: 'domcontentloaded', timeout: 15000 });
      const text2 = await getCleanText(page);

      const changes = Diff.diffLines(text1, text2);
      const output: string[] = [`--- ${url1}`, `+++ ${url2}`, ''];

      for (const part of changes) {
        const prefix = part.added ? '+' : part.removed ? '-' : ' ';
        const lines = part.value.split('\n').filter(l => l.length > 0);
        for (const line of lines) {
          output.push(`${prefix} ${line}`);
        }
      }

      return output.join('\n');
    }

    // ─── Snapshot ─────────────────────────────────────
    case 'snapshot': {
      return await handleSnapshot(args, bm);
    }

    // ─── Testcase-driven QA ─────────────────────────────
    case 'tc-parse': {
      const filePath = args[0];
      if (!filePath) throw new Error('Usage: tc-parse <file>');

      const content = fs.readFileSync(filePath, 'utf-8');
      const parser = new TCParser();
      const tc = await parser.parse(content);

      return JSON.stringify(tc, null, 2);
    }

    case 'tc-run': {
      const filePath = args[0];
      if (!filePath) throw new Error('Usage: tc-run <file|tc-id>');

      // Parse test case
      const content = fs.readFileSync(filePath, 'utf-8');
      const parser = new TCParser();
      const parseResult = await parser.parse(content);
      const tc = parseResult.tc;

      const page = bm.getPage();
      const matcher = new SmartElementMatcher(page);
      const results: string[] = [];
      let stepNum = 0;

      for (const step of tc.steps) {
        stepNum++;
        try {
          let stepResult: string;

          switch (step.action) {
            case 'goto':
              if (!step.value) throw new Error('goto requires URL');
              await page.goto(step.value, { waitUntil: 'domcontentloaded', timeout: 15000 });
              stepResult = `Navigated to ${step.value}`;
              break;

            case 'click': {
              // Prefer semantic target over selector
              const target = step.target || step.selector;
              if (!target) throw new Error('click requires target or selector');

              // Try smart matching first, fall back to direct selector
              if (step.target && !step.selector?.startsWith('@') && !step.selector?.match(/^[.#\[:]/)) {
                const clickResult = await matcher.clickElement(target);
                if (clickResult.success) {
                  stepResult = `Clicked "${target}" (${clickResult.selector})`;
                } else {
                  // Fallback to direct selector
                  const clickSelector = bm.resolveRef(target);
                  await page.click('locator' in clickSelector ? clickSelector.locator : clickSelector.selector);
                  stepResult = `Clicked ${target}`;
                }
              } else {
                const clickSelector = bm.resolveRef(target);
                await page.click('locator' in clickSelector ? clickSelector.locator : clickSelector.selector);
                stepResult = `Clicked ${target}`;
              }
              break;
            }

            case 'fill': {
              const target = step.target || step.selector;
              if (!target) throw new Error('fill requires target or selector');
              if (!step.value) throw new Error('fill requires value');

              // Try smart matching first
              if (step.target && !step.selector?.startsWith('@') && !step.selector?.match(/^[.#\[:]/)) {
                const fillResult = await matcher.fillElement(target, step.value);
                if (fillResult.success) {
                  stepResult = `Filled "${target}" with "${step.value}" (${fillResult.selector})`;
                } else {
                  // Fallback to direct selector
                  const fillSelector = bm.resolveRef(target);
                  await page.fill('locator' in fillSelector ? fillSelector.locator : fillSelector.selector, step.value);
                  stepResult = `Filled ${target} with "${step.value}"`;
                }
              } else {
                const fillSelector = bm.resolveRef(target);
                await page.fill('locator' in fillSelector ? fillSelector.locator : fillSelector.selector, step.value);
                stepResult = `Filled ${target} with "${step.value}"`;
              }
              break;
            }

            case 'verify': {
              const target = step.target || step.selector;
              if (!target) throw new Error('verify requires target or selector');
              const assertion = step.assertion || 'visible';

              // Try smart matching first
              if (step.target && !step.selector?.startsWith('@') && !step.selector?.match(/^[.#\[:]/)) {
                const verifyResult = await matcher.verifyElement(target, assertion);
                if (verifyResult.success) {
                  stepResult = `Verified "${target}" is ${assertion}`;
                } else {
                  // Fallback to direct selector
                  const verifySelector = bm.resolveRef(target);
                  if (assertion === 'visible') {
                    await page.waitForSelector('locator' in verifySelector ? verifySelector.locator : verifySelector.selector, { state: 'visible', timeout: 10000 });
                  } else if (assertion === 'hidden') {
                    await page.waitForSelector('locator' in verifySelector ? verifySelector.locator : verifySelector.selector, { state: 'hidden', timeout: 10000 });
                  }
                  stepResult = `Verified ${target} is ${assertion}`;
                }
              } else {
                const verifySelector = bm.resolveRef(target);
                if (assertion === 'visible') {
                  await page.waitForSelector('locator' in verifySelector ? verifySelector.locator : verifySelector.selector, { state: 'visible', timeout: 10000 });
                } else if (assertion === 'hidden') {
                  await page.waitForSelector('locator' in verifySelector ? verifySelector.locator : verifySelector.selector, { state: 'hidden', timeout: 10000 });
                }
                stepResult = `Verified ${target} is ${assertion}`;
              }
              break;
            }

            case 'wait':
              if (typeof step.value === 'number') {
                // Time-based wait
                await new Promise(r => setTimeout(r, step.value));
                stepResult = `Waited ${step.value}ms`;
              } else if (step.target) {
                // Smart wait for element
                const locator = await matcher.waitForElement(step.target, step.timeout || 15000);
                if (locator) {
                  stepResult = `Waited for "${step.target}"`;
                } else {
                  throw new Error(`Element "${step.target}" not found within timeout`);
                }
              } else if (step.selector) {
                await page.waitForSelector(step.selector, { timeout: step.timeout || 15000 });
                stepResult = `Waited for ${step.selector}`;
              } else {
                await page.waitForLoadState('networkidle', { timeout: step.timeout || 15000 });
                stepResult = 'Waited for network idle';
              }
              break;

            default:
              stepResult = `Skipped unknown action: ${step.action}`;
          }

          results.push(`✓ Step ${stepNum}: ${stepResult}`);
        } catch (err: any) {
          results.push(`✗ Step ${stepNum} FAILED: ${err.message}`);
          break; // Stop on failure
        }
      }

      return results.join('\n');
    }

    case 'tc-list': {
      const config = resolveConfig();
      const tcDir = path.join(config.stateDir, 'testcases');

      if (!fs.existsSync(tcDir)) {
        return 'No testcases directory found. Create .gstack/testcases/';
      }

      const files = fs.readdirSync(tcDir).filter(f => f.endsWith('.tc.md') || f.endsWith('.json'));
      if (files.length === 0) {
        return 'No test cases found in .gstack/testcases/';
      }

      return 'Available test cases:\n' + files.map(f => `  - ${f}`).join('\n');
    }

    case 'tc-templates': {
      return `Available templates:
  - login-flow: Basic login flow test
  - form-validation: Form submission with validation
  - crud-create: Create operation test
  - search-flow: Search functionality test`;
    }

    case 'response-body': {
      const pattern = args[0];
      if (!pattern) throw new Error('Usage: response-body <url-pattern>');

      const bodies = findResponsesByUrl(pattern);

      if (bodies.length === 0) {
        return `No response bodies matching "${pattern}"`;
      }

      return bodies.map(b => `--- ${b.url} ---\n${b.body.slice(0, 1000)}${b.body.length > 1000 ? '... (truncated)' : ''}`).join('\n\n');
    }

    case 'correlate-errors': {
      const sinceStr = args.find(a => a === '--since');
      const sinceIndex = sinceStr ? args.indexOf(sinceStr) : -1;
      const since = sinceIndex >= 0 && args[sinceIndex + 1]
        ? Date.now() - parseInt(args[sinceIndex + 1], 10) * 1000
        : 0;

      const consoleSource = new ConsoleErrorSource(consoleBuffer.toArray());
      const networkSource = new NetworkErrorSource(networkBuffer.toArray());

      const correlator = new ErrorCorrelator(consoleSource, networkSource);
      const errors = correlator.correlate(since);

      if (errors.length === 0) {
        return 'No errors found';
      }

      return errors.map(e =>
        `[${e.severity.toUpperCase()}] ${e.sources.join('+')}: ${e.consoleError?.text || e.networkError?.url || 'unknown'}`
      ).join('\n');
    }

    case 'trends': {
      const daysStr = args.find(a => a.startsWith('--days'));
      const daysIndex = daysStr ? args.indexOf(daysStr) : -1;
      const days = daysIndex >= 0 && args[daysIndex + 1]
        ? parseInt(args[daysIndex + 1], 10)
        : 7;

      const config = resolveConfig();
      const store = getTrendStore(config.stateDir);
      const metrics = store.getTrendMetrics(days);

      if (!metrics) {
        return 'No trend data available';
      }

      return `QA Trends (last ${days} days):
  Total runs: ${metrics.totalRuns}
  Avg health score: ${metrics.avgHealthScore}
  Trend: ${metrics.healthTrend}
  Fix success rate: ${metrics.fixSuccessRate}%
  Top errors: ${metrics.topErrors.slice(3).map(e => e.message).join(', ')}`;
    }

    default:
      throw new Error(`Unknown meta command: ${command}`);
  }
}
