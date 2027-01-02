import { appInfo } from '@konjir/kaldero-core/app-info';
import { expect, storageIds, test } from './fixtures.ts';

test('shows the shell, and moves between screens by keyboard alone', async ({ page, browserName }) => {
  // Safari on a Mac moves between links and buttons with Option+Tab, unless its "Press Tab to
  // highlight each item" setting is on.
  const back = browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab';
  await page.goto('./');
  await expect(page).toHaveTitle(`Sessions · ${appInfo.name}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Sessions' })).toBeFocused();

  // Shift+Tab from the heading walks back through the header: theme, then the navigation.
  await page.keyboard.press(back);
  await expect(page.getByRole('button', { name: /^Theme: / })).toBeFocused();
  await page.keyboard.press(back);
  await expect(page.getByRole('link', { name: 'Settings' })).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeFocused();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', { name: 'Sessions' })).not.toHaveAttribute('aria-current');

  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Sessions' })).toBeVisible();
});

test('offers a way past the navigation, and explains an address with no screen', async ({ page }) => {
  await page.goto('./#/no-such-screen');
  await expect(page.getByRole('heading', { level: 1, name: 'Not found' })).toBeVisible();
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await skip.focus();
  await expect(skip).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await page.getByRole('link', { name: 'Go to the home screen' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sessions' })).toBeVisible();
});

test('switches between light and dark, and remembers the choice', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('./');
  const html = page.locator('html');
  await expect(html).toHaveClass(/light/);

  await page.getByRole('button', { name: 'Theme: System. Change theme.' }).click();
  await page.getByRole('button', { name: 'Theme: Light. Change theme.' }).click();
  await expect(html).toHaveClass(/dark/);
  const dark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);

  await page.reload();
  await expect(html).toHaveClass(/dark/);
  await expect(page.getByRole('button', { name: 'Theme: Dark. Change theme.' })).toBeVisible();

  // Back to following the system, which then decides.
  await page.getByRole('button', { name: 'Theme: Dark. Change theme.' }).click();
  await expect(html).toHaveClass(/light/);
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(dark);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveClass(/dark/);
});

test('fits a phone without scrolling sideways', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('./');
  await storageIds(page);
  await expect(page.getByRole('button', { name: 'Export' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('allows nothing from outside its own files', async ({ page, errors }) => {
  await page.goto('./');
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(policy).toContain("default-src 'self'");
  expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval'");
  expect(policy).not.toContain('unsafe-inline');
  expect(policy).not.toContain('http');
  // A script from elsewhere is refused by the browser itself.
  const blocked = await page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        addEventListener('securitypolicyviolation', () => resolve(true), { once: true });
        const script = document.createElement('script');
        script.src = 'https://example.com/not-ours.js';
        script.addEventListener('load', () => resolve(false));
        document.head.append(script);
      }),
  );
  expect(blocked).toBe(true);
  // The browser also says so in the console, which is the one error this test expects. Firefox
  // says it a moment later than the others, and writes the policy's name with hyphens.
  await expect.poll(() => errors.length).toBeGreaterThan(0);
  expect(errors.splice(0).every((error) => /Content[ -]Security[ -]Policy/.test(error))).toBe(true);
});
