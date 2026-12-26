import { test, expect } from '@playwright/test';
import * as path from 'node:path';

// Load the real dashboard without a local server, external assets or BLE hardware.
test.beforeEach(async ({ page }) => {
  const files = new Set(['index.html', 'games/registry.js', 'assets/app.js']);
  await page.route('**/*', route => {
    const name = new URL(route.request().url()).pathname.slice(1);
    if (!files.has(name)) return route.abort();
    return route.fulfill({ path: path.resolve(__dirname, '..', name) });
  });
  await page.clock.install();
  await page.addInitScript(() => {
    const sockets: any[] = [];
    Object.assign(window, {
      sockets,
      WebSocket: class {
        readyState = 0;
        onclose?: () => void;
        constructor() { sockets.push(this); }
        send() {}
        close() { this.readyState = 3; this.onclose?.(); }
      },
    });
  });
  await page.goto('/index.html#/dashboard');
  expect(await page.evaluate(() => (window as any).sockets.length)).toBe(1);
});

test('a manual retry during backoff does not disable the next automatic retry', async ({ page }) => {
  await page.evaluate(() => {
    const sockets = (window as any).sockets;
    sockets[0].close();
    document.getElementById('dashRetry')!.click();
    sockets[1].close();
  });
  await page.clock.fastForward(5000);
  expect(await page.evaluate(() => (window as any).sockets.length)).toBe(3);
});

test('a late message cannot restore a disconnected watch', async ({ page }) => {
  await page.evaluate(() => {
    const socket = (window as any).sockets[0];
    document.getElementById('dashDisconnect')!.click();
    socket.onmessage({ data: JSON.stringify({ type: 'status', connected: true }) });
  });
  await expect(page.locator('#watchChipText')).toHaveText('Bridge offline', { timeout: 1000 });
  await page.clock.fastForward(20000);
  expect(await page.evaluate(() => (window as any).sockets.length)).toBe(1);
});

test('a failed socket constructor clears the linking state and retries', async ({ page }) => {
  await page.evaluate(() => {
    document.getElementById('dashDisconnect')!.click();
    const original = window.WebSocket;
    Object.assign(window, { WebSocket: class { constructor() { throw new Error('unavailable'); } } });
    document.getElementById('dashRetry')!.click();
    window.WebSocket = original;
  });
  await expect(page.locator('#watchChipText')).toHaveText('Bridge offline', { timeout: 1000 });
  await page.clock.fastForward(5000);
  expect(await page.evaluate(() => (window as any).sockets.length)).toBe(2);
});
