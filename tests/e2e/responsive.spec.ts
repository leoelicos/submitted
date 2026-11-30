import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations, signUp, uniqueName } from './helpers';

/**
 * Mobile-first from 320px (WCAG 1.4.10 Reflow): no horizontal scrolling and no
 * clipped content at any common width, on public and signed-in pages.
 */
const widths = [320, 360, 390, 768, 1024, 1280] as const;

const publicPaths = [
  '/',
  '/?q=zzzznothing',
  '/blog/1',
  '/blog/3',
  '/login',
  '/accessibility',
  '/nope',
];

async function horizontalOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

async function offscreenElements(page: Page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    return [...document.querySelectorAll<HTMLElement>('main *, header *, footer *')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return false;
        const style = getComputedStyle(el);
        if (style.position === 'fixed' || style.visibility === 'hidden') return false;
        // Decorative art (stamps, paper card) may bleed while animating; it's aria-hidden.
        if (el.closest('[aria-hidden="true"]')) return false;
        // Visually-hidden helpers (skip link, sr-only) are clipped on purpose.
        if (r.width <= 1 || style.clipPath !== 'none' || style.clip !== 'auto') return false;
        return r.right > vw + 1 || r.left < -1;
      })
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${el.className}`);
  });
}

for (const width of widths) {
  test.describe(`${width}px wide`, () => {
    test.use({ viewport: { width, height: 800 } });

    test(`public pages reflow without horizontal scroll at ${width}px`, async ({ page }) => {
      for (const path of publicPaths) {
        await page.goto(path);
        expect(await horizontalOverflow(page), `${path} overflows`).toBeLessThanOrEqual(0);
        expect(await offscreenElements(page), `${path} has clipped content`).toEqual([]);
      }
    });

    test(`signed-in pages reflow without horizontal scroll at ${width}px`, async ({ page }) => {
      await signUp(page);
      for (const path of ['/dashboard', '/dashboard/new', '/blog/2']) {
        await page.goto(path);
        expect(await horizontalOverflow(page), `${path} overflows`).toBeLessThanOrEqual(0);
        expect(await offscreenElements(page), `${path} has clipped content`).toEqual([]);
      }
    });
  });
}

test.describe('long unbroken user content at 320px', () => {
  test.use({ viewport: { width: 320, height: 800 } });

  test('a 32-character username, long title, URL and comment never force sideways scrolling', async ({
    page,
  }) => {
    const username = uniqueName('w').padEnd(32, 'x');
    await signUp(page, username);
    expect(await horizontalOverflow(page), '/dashboard overflows').toBeLessThanOrEqual(0);

    const longWord = 'Supercalifragilisticexpialidocious'.repeat(3);
    const longUrl = `https://example.com/${'a-very-long-path-segment-'.repeat(6)}end`;
    await page.goto('/dashboard/new');
    await page.getByLabel('Title').fill(`Reflow ${longWord}`);
    await page.getByLabel('Summary').fill(`Summary ${longWord}`);
    await page.getByLabel('Post').fill(`See ${longUrl}\n\n${longWord}`);
    await page.getByRole('button', { name: 'Submit post' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /^Reflow/ })).toBeVisible();
    expect(await horizontalOverflow(page), 'post overflows').toBeLessThanOrEqual(0);

    await page.getByLabel(`Comment as ${username}`).fill(longUrl);
    await page.getByRole('button', { name: 'Post comment' }).click();
    await expect(page.getByRole('article', { name: `Comment by ${username}` })).toBeVisible();
    expect(await horizontalOverflow(page), 'comment overflows').toBeLessThanOrEqual(0);

    for (const path of ['/', '/dashboard']) {
      await page.goto(path);
      expect(await horizontalOverflow(page), `${path} overflows`).toBeLessThanOrEqual(0);
    }

    // Clean up so tests that count the seeded posts stay independent.
    await page.getByRole('button', { name: /^Delete “Reflow/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Yes, delete' }).click();
    await expect(page.getByText('No blogs yet.')).toBeVisible();
  });
});

test.describe('320px accessibility', () => {
  test.use({ viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' });

  test('home, post and login pass axe at 320px', async ({ page }) => {
    for (const path of ['/', '/blog/1', '/login']) {
      await page.goto(path);
      await expectNoAxeViolations(page);
    }
  });

  test('primary navigation is reachable and usable at 320px', async ({ page }) => {
    await page.goto('/');
    const nav = page.getByRole('navigation').first();
    await expect(nav).toBeVisible();
    await nav.getByRole('link', { name: /log in/i }).click();
    await expect(page).toHaveURL(/\/login/);
  });

  test('interactive targets are at least 24 by 24 CSS pixels (WCAG 2.5.8)', async ({ page }) => {
    for (const path of ['/', '/login']) {
      await page.goto(path);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea')]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) return false;
            // Inline links inside running text are exempt under 2.5.8.
            if (el.tagName === 'A' && el.closest('p, li p, .prose')) return false;
            if (getComputedStyle(el).clipPath !== 'none') return false;
            return r.width < 24 || r.height < 24;
          })
          .map(
            (el) => `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 30)}"`,
          ),
      );
      expect(small, `${path} small targets`).toEqual([]);
    }
  });
});
