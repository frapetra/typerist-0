import { expect, Page, test } from '@playwright/test';

const LINE_WIDTH = 65;
const ERASE_REFUSAL = 'A typewriter cannot erase.';
const LONG_SENTENCE = (
  'The quick brown fox jumps over the lazy dog and keeps running along the river bank.'
);

interface TypingPointGap {
  horizontal: number;
  vertical: number;
}

/**
 * Distance between the fixed typing point and the spot in the text where the next
 * character goes: `column` characters into line `lineIndex` (default: the end of the text).
 */
async function typingPointGap(
  page: Page,
  lineIndex?: number,
  column?: number
): Promise<TypingPointGap> {
  return page.evaluate(
    ({ lineIndex, column }) => {
      const lines = [...document.querySelectorAll('.line')];
      const line = lines[lineIndex ?? lines.length - 1];
      const lineBox = line.getBoundingClientRect();
      const inkNode = line.querySelector('.ink')!.firstChild;
      const characterCount = column ?? inkNode?.textContent?.length ?? 0;

      let caretX = lineBox.left;
      if (inkNode && characterCount > 0) {
        const range = document.createRange();
        range.setStart(inkNode, 0);
        range.setEnd(inkNode, characterCount);
        caretX = range.getBoundingClientRect().right;
      }

      const typingPoint = document.querySelector('.typing-point')!.getBoundingClientRect();
      return {
        horizontal: Math.abs(caretX - typingPoint.left),
        vertical: Math.abs(lineBox.top - typingPoint.top),
      };
    },
    { lineIndex, column }
  );
}

async function expectTypingPointOn(page: Page, lineIndex?: number, column?: number) {
  await expect
    .poll(async () => (await typingPointGap(page, lineIndex, column)).horizontal)
    .toBeLessThan(1.5);
  await expect
    .poll(async () => (await typingPointGap(page, lineIndex, column)).vertical)
    .toBeLessThan(1.5);
}

function lineTexts(page: Page) {
  return page.locator('.line .ink').allTextContents();
}

async function copyToClipboard(page: Page, text: string) {
  await page.evaluate((clipboardText) => navigator.clipboard.writeText(clipboardText), text);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
});

test.describe('typewriter mode', () => {
  test('the welcome gives way to moving text on a stationary canvas', async ({ page }) => {
    const typingPoint = page.locator('.typing-point');
    const startBox = await typingPoint.boundingBox();
    const canvas = page.locator('.workspace');
    const canvasBox = await canvas.boundingBox();
    await expect(page.getByRole('heading', { name: 'Type first.' })).toBeVisible();
    await expect(page.getByText('Write now. Edit later.')).toBeVisible();
    await expectTypingPointOn(page);

    await page.keyboard.type('Hello, typewriter');

    expect(await lineTexts(page)).toEqual(['Hello, typewriter']);
    await expect(page.getByRole('heading', { name: 'Type first.' })).toHaveCount(0);
    await expectTypingPointOn(page);
    expect(await typingPoint.boundingBox()).toEqual(startBox);
    expect(await canvas.boundingBox()).toEqual(canvasBox);
  });

  test('a full line wraps the last word and returns the carriage', async ({ page }) => {
    const startBox = await page.locator('.typing-point').boundingBox();

    await page.keyboard.type(LONG_SENTENCE);

    const lines = await lineTexts(page);
    expect(lines).toEqual([
      'The quick brown fox jumps over the lazy dog and keeps running',
      'along the river bank.',
    ]);
    for (const line of lines) {
      expect(line.length).toBeLessThanOrEqual(LINE_WIDTH);
    }
    await expectTypingPointOn(page);
    expect(await page.locator('.typing-point').boundingBox()).toEqual(startBox);
  });

  test('Enter moves the text up and starts at the left margin', async ({ page }) => {
    await page.keyboard.type('First line');
    await page.keyboard.press('Enter');

    expect(await lineTexts(page)).toEqual(['First line', '']);
    await expectTypingPointOn(page);

    const firstLineBox = await page.locator('.line').first().boundingBox();
    const typingPointBox = await page.locator('.typing-point').boundingBox();
    expect(firstLineBox!.y).toBeLessThan(typingPointBox!.y);

    await page.keyboard.type('Second');
    expect(await lineTexts(page)).toEqual(['First line', 'Second']);
    await expectTypingPointOn(page);
  });

  for (const eraseKey of ['Backspace', 'Delete', 'Control+x', 'Control+z']) {
    test(`${eraseKey} is refused with a toast`, async ({ page }) => {
      await page.keyboard.type('permanent');
      await page.keyboard.press(eraseKey);

      await expect(page.locator('.toast')).toHaveText(ERASE_REFUSAL);
      expect(await lineTexts(page)).toEqual(['permanent']);
    });
  }

  test('arrow keys, clicks and select-all cannot move the caret', async ({ page }) => {
    await page.keyboard.type('abc');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Control+a');
    await page.locator('.line').first().click({ position: { x: 2, y: 5 } });
    await page.keyboard.type('d');

    expect(await lineTexts(page)).toEqual(['abcd']);
    await expect(page.locator('.selection')).toHaveCount(0);
    await expectTypingPointOn(page);
  });

  test('paste is blocked', async ({ page }) => {
    await page.keyboard.type('typed');
    await copyToClipboard(page, ' PASTED');
    await page.keyboard.press('Control+v');
    await page.keyboard.type('!');

    expect(await lineTexts(page)).toEqual(['typed!']);
  });

  test('the mouse pointer is hidden over the page', async ({ page }) => {
    await expect(page.locator('.desk')).toHaveCSS('cursor', 'none');
  });

  test('narrow screens wrap the text to keep the current line readable', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.keyboard.type(LONG_SENTENCE);

    expect((await lineTexts(page)).join(' ')).toBe(LONG_SENTENCE);
    expect(await page.locator('.line').count()).toBeGreaterThan(2);
    await expectTypingPointOn(page);

    const deskBox = await page.locator('.desk').boundingBox();
    const lastLineBox = await page.locator('.line').last().boundingBox();
    expect(lastLineBox!.x).toBeGreaterThan(deskBox!.x);
  });
});

test.describe('edit mode', () => {
  const editButton = (page: Page) => page.getByRole('button', { name: 'Edit' });
  const doneButton = (page: Page) => page.getByRole('button', { name: 'Done' });

  test('the Edit button sits at the top right and toggles', async ({ page }) => {
    const buttonBox = await editButton(page).boundingBox();
    const viewport = page.viewportSize()!;
    expect(buttonBox!.y).toBeLessThan(60);
    expect(viewport.width - (buttonBox!.x + buttonBox!.width)).toBeLessThan(60);

    await editButton(page).click();
    await expect(doneButton(page)).toBeVisible();
    await expect(page.locator('.desk')).not.toHaveCSS('cursor', 'none');

    await doneButton(page).click();
    await expect(editButton(page)).toBeVisible();
    await expect(page.locator('.desk')).toHaveCSS('cursor', 'none');
  });

  test('F2 toggles edit mode from the keyboard', async ({ page }) => {
    await page.keyboard.press('F2');
    await expect(doneButton(page)).toBeVisible();
    await page.keyboard.press('F2');
    await expect(editButton(page)).toBeVisible();
  });

  test('typing still works after clicking the button', async ({ page }) => {
    await editButton(page).click();
    await page.keyboard.type('still typing');
    expect(await lineTexts(page)).toEqual(['still typing']);
  });

  test('Backspace and Delete erase without a toast', async ({ page }) => {
    await page.keyboard.type('helloo');
    await editButton(page).click();
    await page.keyboard.press('Backspace');
    expect(await lineTexts(page)).toEqual(['hello']);

    await page.keyboard.press('Home');
    await page.keyboard.press('Delete');
    expect(await lineTexts(page)).toEqual(['ello']);
    await expect(page.locator('.toast')).toHaveCount(0);
  });

  test('arrow keys move the text so the caret stays on the typing point', async ({ page }) => {
    const startBox = await page.locator('.typing-point').boundingBox();
    await page.keyboard.type('hello world');
    await editButton(page).click();

    for (let step = 0; step < 5; step++) {
      await page.keyboard.press('ArrowLeft');
    }
    await expectTypingPointOn(page, 0, 6);

    await page.keyboard.type('big ');
    expect(await lineTexts(page)).toEqual(['hello big world']);
    await expectTypingPointOn(page, 0, 10);
    expect(await page.locator('.typing-point').boundingBox()).toEqual(startBox);
  });

  test('arrow up and down move between lines', async ({ page }) => {
    await page.keyboard.type('first');
    await page.keyboard.press('Enter');
    await page.keyboard.type('second');
    await editButton(page).click();

    await page.keyboard.press('ArrowUp');
    await expectTypingPointOn(page, 0, 5);
    await page.keyboard.press('ArrowDown');
    await expectTypingPointOn(page, 1, 5);
  });

  test('clicking the text brings that spot to the typing point', async ({ page }) => {
    await page.keyboard.type('hello world');
    await editButton(page).click();

    await page.locator('.line').first().click({ position: { x: 2, y: 5 } });
    await expectTypingPointOn(page, 0, 0);

    await page.keyboard.type('> ');
    expect(await lineTexts(page)).toEqual(['> hello world']);
  });

  test('a Shift+arrow selection is replaced by what is typed', async ({ page }) => {
    await page.keyboard.type('hello world');
    await editButton(page).click();

    for (let step = 0; step < 5; step++) {
      await page.keyboard.press('Shift+ArrowLeft');
    }
    await expect(page.locator('.selection')).toHaveCount(1);

    await page.keyboard.type('there');
    expect(await lineTexts(page)).toEqual(['hello there']);
    await expect(page.locator('.selection')).toHaveCount(0);
  });

  test('cut removes the selection and paste types it back', async ({ page }) => {
    await page.keyboard.type('hello world');
    await editButton(page).click();

    await page.keyboard.press('Control+a');
    await page.keyboard.press('Control+x');
    expect(await lineTexts(page)).toEqual(['']);

    await page.keyboard.press('Control+v');
    await page.keyboard.press('Control+v');
    expect(await lineTexts(page)).toEqual(['hello worldhello world']);
    await expectTypingPointOn(page);
  });

  test('leaving edit mode restores every restriction at the end of the text', async ({ page }) => {
    await page.keyboard.type('hello world');
    await editButton(page).click();
    await page.keyboard.press('Home');
    await doneButton(page).click();

    await expectTypingPointOn(page);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Backspace');
    await expect(page.locator('.toast')).toHaveText(ERASE_REFUSAL);

    await copyToClipboard(page, 'PASTED');
    await page.keyboard.press('Control+v');
    await page.keyboard.type('!');
    expect(await lineTexts(page)).toEqual(['hello world!']);
  });
});
