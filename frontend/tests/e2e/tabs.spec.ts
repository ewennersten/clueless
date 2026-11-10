import { expect, test, type Locator, type Page } from '@playwright/test';

type MockWindow = {
  __cluelessMock: { handlers: Record<string, (a: unknown) => unknown> };
  __reorderCalls: number;
  __cluelessMockLatency: number;
  __offOrder: number;
};

const tablist = (page: Page) => page.getByRole('tablist', { name: 'Boards' });
const tab = (page: Page, name: string) => tablist(page).getByRole('tab', { name: new RegExp(`^${name}`) });
const order = (page: Page) =>
  tablist(page)
    .getByRole('tab')
    .evaluateAll((els) => els.map((el) => el.querySelector('.truncate')?.textContent ?? ''));

/**
 * Drag a tab with real pointer moves (dnd-kit activates after 4 px) to the point `to`
 * (page coordinates). `beforeUp` runs while the pointer still holds the tab.
 */
async function dragTab(page: Page, source: Locator, to: { x: number; y: number }, beforeUp?: () => Promise<void>) {
  const from = await source.boundingBox();
  if (!from) throw new Error('dragTab: tab not visible');
  const x = from.x + from.width / 2;
  const y = from.y + from.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 8, y, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  // dnd-kit resolves the target on the next frame; hover briefly like a person would.
  await page.waitForTimeout(150);
  await beforeUp?.();
  await page.mouse.up();
  // The drop animation (200 ms) and dnd-kit's click guard (50 ms).
  await page.waitForTimeout(250);
}

/** A point inside `target`: `fx` of its width from the left, at its vertical middle. */
async function at(target: Locator, fx: number) {
  const box = await target.boundingBox();
  if (!box) throw new Error('at: element not visible');
  return { x: box.x + box.width * fx, y: box.y + box.height / 2 };
}

/** Count `board_reorder` calls from now on. */
async function countReorders(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as MockWindow;
    w.__reorderCalls = 0;
    const original = w.__cluelessMock.handlers.board_reorder;
    w.__cluelessMock.handlers.board_reorder = (args) => {
      w.__reorderCalls++;
      return original(args);
    };
  });
  return () => page.evaluate(() => (window as unknown as MockWindow).__reorderCalls);
}

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  (page as unknown as { __errors: string[] }).__errors = errors;
  await page.goto('/?mock=reset');
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  await expect.poll(() => order(page)).toEqual(['Product launch', 'Home', 'Team rituals']);
  await expect(tab(page, 'Product launch')).toHaveAttribute('aria-selected', 'true');
});

test.afterEach(async ({ page }) => {
  expect((page as unknown as { __errors: string[] }).__errors, 'uncaught page errors').toEqual([]);
});

test('dragging a tab reorders the boards', async ({ page }) => {
  await dragTab(page, tab(page, 'Team rituals'), await at(tab(page, 'Home'), 0.25));
  await expect.poll(() => order(page)).toEqual(['Product launch', 'Team rituals', 'Home']);
  await expect(tab(page, 'Product launch')).toHaveAttribute('aria-selected', 'true');
  // The order is saved, not only shown.
  await page.reload();
  await expect.poll(() => order(page)).toEqual(['Product launch', 'Team rituals', 'Home']);
});

test('the active tab can be dragged to the end', async ({ page }) => {
  const last = await tab(page, 'Team rituals').boundingBox();
  if (!last) throw new Error('no tab');
  await dragTab(page, tab(page, 'Product launch'), { x: last.x + last.width + 30, y: last.y + last.height / 2 });
  await expect.poll(() => order(page)).toEqual(['Home', 'Team rituals', 'Product launch']);
  await expect(tab(page, 'Product launch')).toHaveAttribute('aria-selected', 'true');
});

test('a click still selects and a tiny move is a click', async ({ page }) => {
  const box = await tab(page, 'Home').boundingBox();
  if (!box) throw new Error('no tab');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2, { steps: 2 });
  await page.mouse.up();
  await expect(tab(page, 'Home')).toHaveAttribute('aria-selected', 'true');
  expect(await order(page)).toEqual(['Product launch', 'Home', 'Team rituals']);
});

test('escape cancels a tab drag', async ({ page }) => {
  const calls = await countReorders(page);
  await dragTab(page, tab(page, 'Home'), await at(tab(page, 'Team rituals'), 0.6), async () => {
    await page.keyboard.press('Escape');
  });
  await expect.poll(() => order(page)).toEqual(['Product launch', 'Home', 'Team rituals']);
  expect(await calls()).toBe(0);
});

test('dropping below the tab row cancels', async ({ page }) => {
  const calls = await countReorders(page);
  // Over "Team rituals" first (the preview changes), then 200 px down into the board.
  const over = await at(tab(page, 'Team rituals'), 0.6);
  await dragTab(page, tab(page, 'Home'), over, async () => {
    await page.mouse.move(over.x, over.y + 200, { steps: 8 });
    await page.waitForTimeout(150);
  });
  await expect.poll(() => order(page)).toEqual(['Product launch', 'Home', 'Team rituals']);
  expect(await calls()).toBe(0);
});

/** Mid-drag (pointer over "Team rituals"): the folder tab's computed transform and inline transition. */
async function neighbourMotion(page: Page) {
  let motion = { transform: '', transition: '' };
  await dragTab(page, tab(page, 'Home'), await at(tab(page, 'Team rituals'), 0.6), async () => {
    // The folder tab is the button's parent: it carries the sortable transform and stacking.
    motion = await tab(page, 'Team rituals')
      .locator('xpath=..')
      .evaluate((el) => ({ transform: getComputedStyle(el).transform, transition: (el as HTMLElement).style.transition }));
    await page.keyboard.press('Escape');
  });
  return motion;
}

test('neighbours slide while a tab is dragged', async ({ page }) => {
  const motion = await neighbourMotion(page);
  expect(motion.transform).not.toBe('none');
  expect(motion.transition).toContain('220ms');
});

test('neighbours do not slide with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const motion = await neighbourMotion(page);
  // A sort is in progress (the neighbour moved), yet without the slide transition.
  expect(motion.transform).not.toBe('none');
  expect(motion.transition).not.toContain('220ms');
});

test('the dropped order holds while saving', async ({ page }) => {
  const expected = ['Team rituals', 'Product launch', 'Home'];
  await dragTab(page, tab(page, 'Team rituals'), await at(tab(page, 'Product launch'), 0.2), () =>
    // From the drop on, count every frame where the tabs show another order.
    page.evaluate((want) => {
      const w = window as unknown as MockWindow;
      w.__cluelessMockLatency = 400;
      w.__offOrder = 0;
      const end = performance.now() + 1400;
      const check = () => {
        const names = [...document.querySelectorAll('[role="tablist"] [role="tab"] .truncate')].map((el) => el.textContent);
        if (names.join('|') !== want.join('|')) w.__offOrder++;
        if (performance.now() < end) requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    }, expected),
  );
  // Still saving (400 ms latency), yet already in the dropped order.
  expect(await order(page)).toEqual(expected);
  await page.waitForTimeout(1300);
  expect(await order(page)).toEqual(expected);
  expect(await page.evaluate(() => (window as unknown as MockWindow).__offOrder)).toBe(0);
});

test('works in the list view', async ({ page }) => {
  await page.getByRole('button', { name: 'List' }).click();
  await expect(page.getByRole('table', { name: 'Tasks' })).toBeVisible();
  const last = await tab(page, 'Team rituals').boundingBox();
  if (!last) throw new Error('no tab');
  await dragTab(page, tab(page, 'Home'), { x: last.x + last.width + 30, y: last.y + last.height / 2 });
  await expect.poll(() => order(page)).toEqual(['Product launch', 'Team rituals', 'Home']);
});

test('a card drag then a tab drag', async ({ page }) => {
  const home = tab(page, 'Home');
  const firstColumn = page.getByRole('tabpanel').getByRole('region').first();
  const card = firstColumn.locator('article').first().getByRole('button');
  const title = ((await card.textContent()) ?? '').trim();
  // Drop the card on the "Home" tab, as the smoke test does. Hover first: the board
  // reveals itself with a clip-path, and a press before that hits nothing.
  await card.hover();
  const from = await card.boundingBox();
  const to = await home.boundingBox();
  if (!from || !to) throw new Error('not visible');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2 + 10, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await expect(page.getByText(/^Also on Home/)).toBeVisible();
  await page.waitForTimeout(250);

  const last = await tab(page, 'Team rituals').boundingBox();
  if (!last) throw new Error('no tab');
  await dragTab(page, home, { x: last.x + last.width + 30, y: last.y + last.height / 2 });
  await expect.poll(() => order(page)).toEqual(['Product launch', 'Team rituals', 'Home']);
  await home.click();
  await expect(home).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel').getByRole('button', { name: title, exact: true })).toBeVisible();
});

test('alt+arrow moves the focused tab', async ({ page }) => {
  const home = tab(page, 'Home');
  await home.focus();
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(() => order(page)).toEqual(['Product launch', 'Team rituals', 'Home']);
  await expect(home).toBeFocused();
  await expect(tab(page, 'Product launch')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Moved to place 3 of 3')).toBeAttached();
  await page.reload();
  await expect.poll(() => order(page)).toEqual(['Product launch', 'Team rituals', 'Home']);
});

test('alt+arrow stops at the ends', async ({ page }) => {
  const calls = await countReorders(page);
  await tab(page, 'Product launch').focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await page.waitForTimeout(100);
  expect(await order(page)).toEqual(['Product launch', 'Home', 'Team rituals']);
  expect(await calls()).toBe(0);
});

test('plain arrows still move focus', async ({ page }) => {
  await tab(page, 'Product launch').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tab(page, 'Home')).toBeFocused();
  expect(await order(page)).toEqual(['Product launch', 'Home', 'Team rituals']);
});

/** From now on count every frame where the tabs show one of the `bad` orders. */
async function watchOrders(page: Page, bad: string[][]) {
  await page.evaluate((orders) => {
    const w = window as unknown as MockWindow;
    w.__offOrder = 0;
    const end = performance.now() + 3000;
    const check = () => {
      const names = [...document.querySelectorAll('[role="tablist"] [role="tab"] .truncate')].map((el) => el.textContent).join('|');
      if (orders.some((o) => o.join('|') === names)) w.__offOrder++;
      if (performance.now() < end) requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  }, bad);
}

test('alt+arrow there and back before the save lands keeps the last order', async ({ page }) => {
  await tab(page, 'Home').focus();
  await page.evaluate(() => ((window as unknown as MockWindow).__cluelessMockLatency = 400));
  await page.keyboard.press('Alt+ArrowRight');
  await page.keyboard.press('Alt+ArrowLeft');
  await page.waitForTimeout(1500);
  expect(await order(page)).toEqual(['Product launch', 'Home', 'Team rituals']);
  await page.reload();
  await expect.poll(() => order(page)).toEqual(['Product launch', 'Home', 'Team rituals']);
});

test('two quick alt+arrows never show the tabs going backwards', async ({ page }) => {
  await tab(page, 'Product launch').focus();
  await page.evaluate(() => ((window as unknown as MockWindow).__cluelessMockLatency = 400));
  await page.keyboard.press('Alt+ArrowRight');
  // The second key comes after the first save is applied but while the list it triggered is still
  // on its way (400 ms latency each way), so that list lands while the second save is in flight.
  await page.waitForTimeout(500);
  await page.keyboard.press('Alt+ArrowRight');
  // From the second key on, neither the old order nor the first key's order may show again.
  await watchOrders(page, [
    ['Product launch', 'Home', 'Team rituals'],
    ['Home', 'Product launch', 'Team rituals'],
  ]);
  await page.waitForTimeout(2000);
  expect(await order(page)).toEqual(['Home', 'Team rituals', 'Product launch']);
  expect(await page.evaluate(() => (window as unknown as MockWindow).__offOrder)).toBe(0);
  await page.reload();
  await expect.poll(() => order(page)).toEqual(['Home', 'Team rituals', 'Product launch']);
});
