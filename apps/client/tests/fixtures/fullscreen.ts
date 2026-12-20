import { expect, type Page } from '@playwright/test';

export async function enterExamFullscreen(page: Page) {
  const gate = page.getByRole('dialog', { name: 'Cần bật toàn màn hình' });
  await expect(gate).toBeVisible();
  await gate
    .getByRole('button', { name: 'Vào toàn màn hình để làm bài', exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () => document.fullscreenElement === document.documentElement,
      ),
    )
    .toBe(true);
  await expect(gate).toHaveCount(0);
}
