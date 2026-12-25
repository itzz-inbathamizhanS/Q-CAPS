import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signInAsDemoLearner } from './fixtures';

// Real Python in the browser. Pyodide comes from its CDN; where the CDN is blocked, set PYODIDE_DIR to an unpacked
// Pyodide release of the version pinned in src/features/code/python.worker.ts and the files are served from there.
test.beforeEach(async ({ page, context }) => {
  test.setTimeout(120_000); // the first run downloads and starts Python
  const dir = process.env.PYODIDE_DIR;
  if (dir) {
    await context.route('https://cdn.jsdelivr.net/pyodide/**', (route) =>
      route.fulfill({ path: join(dir, route.request().url().split('/full/')[1]), headers: { 'access-control-allow-origin': '*' } }),
    );
  }
  await signInAsDemoLearner(page);
});

const status = (page: Page) => page.getByRole('status');
const output = (page: Page) => page.getByLabel('Program output');

async function runCode(page: Page, code: string) {
  await page.getByLabel('Python code').fill(code);
  await page.getByRole('button', { name: 'Run', exact: true }).click();
}

test('the code lab runs programs, shows errors and stops endless loops', async ({ page }) => {
  await page.goto('/code-lab');

  await page.getByLabel('Open an example').selectOption('ML-KEM-768 key exchange');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(status(page)).toContainText('Finished', { timeout: 90_000 });
  await expect(output(page)).toContainText('both sides share the same key: True');

  await page.getByLabel('Open an example').selectOption('AES-256-GCM tamper check');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(output(page)).toContainText('tampered ciphertext rejected', { timeout: 60_000 });

  // A traceback shows the learner's own program only.
  await runCode(page, 'print("before")\nprint(1 / 0)');
  await expect(status(page)).toContainText('Stopped with an error');
  await expect(output(page)).toHaveText(/^before\s*Traceback \(most recent call last\):\s*File "main\.py", line 2.*ZeroDivisionError: division by zero\s*$/s);

  await runCode(page, 'print("open"');
  await expect(output(page)).toContainText('SyntaxError');

  await runCode(page, 'name = input("Name: ")\nprint("Hello", name)');
  await expect(output(page)).toContainText('EOFError'); // no input given
  await page.getByLabel(/input for the program/i).fill('Ada');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(output(page)).toContainText('Name: Hello Ada');

  // Each run starts with fresh variables, and the session token is out of reach.
  await runCode(page, 'print("name" in globals())\nimport js\nprint(hasattr(js, "localStorage"), hasattr(js, "document"))');
  await expect(output(page)).toContainText('False\nFalse False');

  await runCode(page, 'print("start")\nwhile True: pass');
  await expect(status(page)).toHaveText('Running…');
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(status(page)).toHaveText('Stopped');

  // An endless print loop is cut off and the page stays usable.
  await runCode(page, 'while True: print("x" * 50)');
  await expect(page.getByText(/output was too long/i)).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Stop' }).click();

  await runCode(page, 'print("still works")');
  await expect(output(page)).toContainText('still works', { timeout: 60_000 });
});

test('a lesson example runs in place and prints its expected output', async ({ page }) => {
  await page.goto('/learning/track_a_a5_cryptography_foundations');
  await page.getByRole('link', { name: /Hash functions/ }).click();
  const example = page.locator('figure').filter({ has: page.getByRole('button', { name: 'Run', exact: true }) }).first();
  await example.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(example.getByRole('status')).toContainText('Finished', { timeout: 90_000 });
  const expected = page.locator('figure', { hasText: 'Expected output' }).first().locator('pre');
  expect((await example.getByLabel('Program output').innerText()).trim()).toBe((await expected.innerText()).trim());
});
