import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RESTRICTIONS,
  layoutLines,
  LINE_WIDTH,
  locateCaret,
  NO_RESTRICTIONS,
  normalizeTypedText,
  offsetAt,
  PageCommand,
  PageState,
  Restrictions,
  runCommand,
  selectedText,
} from './typewriter';

const NARROW_WIDTH = 10;

function pageWith(text: string, caret = text.length, anchor = caret): PageState {
  return { text, caret, anchor };
}

function allowing(...allowedKeys: (keyof Restrictions)[]): Restrictions {
  const restrictions = { ...DEFAULT_RESTRICTIONS };
  for (const allowedKey of allowedKeys) {
    restrictions[allowedKey] = false;
  }
  return restrictions;
}

function run(page: PageState, command: PageCommand, restrictions: Restrictions) {
  return runCommand(page, command, restrictions, NARROW_WIDTH);
}

function typeText(text: string, lineWidth: number): PageState {
  let page = pageWith('');
  for (const character of text) {
    page = runCommand(
      page,
      { type: 'insert', text: character },
      DEFAULT_RESTRICTIONS,
      lineWidth
    ).page;
  }
  return page;
}

function lineTexts(text: string, lineWidth = NARROW_WIDTH): string[] {
  return layoutLines(text, lineWidth).map((line) => line.text);
}

describe('layoutLines', () => {
  it('keeps a blank page as one empty line', () => {
    expect(layoutLines('')).toEqual([{ start: 0, text: '' }]);
  });

  it('keeps text that exactly fills the line on one line', () => {
    expect(lineTexts('abcde fghi')).toEqual(['abcde fghi']);
  });

  it('moves the word that does not fit to the next line', () => {
    expect(lineTexts('abcde fghij')).toEqual(['abcde', 'fghij']);
  });

  it('starts a new line when a space is typed at the end of a full line', () => {
    expect(lineTexts('abcde fghi ')).toEqual(['abcde fghi', '']);
  });

  it('hard-breaks a word longer than the line', () => {
    expect(lineTexts('abcdefghijklm')).toEqual(['abcdefghij', 'klm']);
  });

  it('starts a new line at every Enter, including blank ones', () => {
    expect(lineTexts('ab\n\ncd')).toEqual(['ab', '', 'cd']);
  });

  it('records where each line starts in the text', () => {
    expect(layoutLines('abcde fghij\nkl', NARROW_WIDTH)).toEqual([
      { start: 0, text: 'abcde' },
      { start: 6, text: 'fghij' },
      { start: 12, text: 'kl' },
    ]);
  });

  it('never produces a line wider than the page', () => {
    const longText = 'The quick brown fox jumps over the lazy dog. '.repeat(20);
    for (const line of layoutLines(longText)) {
      expect(line.text.length).toBeLessThanOrEqual(LINE_WIDTH);
    }
  });
});

describe('locateCaret and offsetAt', () => {
  const pageLines = layoutLines('abcde fghij\nkl', NARROW_WIDTH);

  it('puts the caret at the end of a wrapped line before its break space', () => {
    expect(locateCaret(pageLines, 5)).toEqual({ line: 0, column: 5 });
  });

  it('puts the caret at the start of the next line after the break space', () => {
    expect(locateCaret(pageLines, 6)).toEqual({ line: 1, column: 0 });
  });

  it('puts the caret at the end of the text on the last line', () => {
    expect(locateCaret(pageLines, 14)).toEqual({ line: 2, column: 2 });
  });

  it('round-trips every offset', () => {
    for (let offset = 0; offset <= 14; offset++) {
      expect(offsetAt(pageLines, locateCaret(pageLines, offset))).toBe(offset);
    }
  });

  it('clamps a position outside the text', () => {
    expect(offsetAt(pageLines, { line: 9, column: 99 })).toBe(14);
    expect(offsetAt(pageLines, { line: -1, column: -4 })).toBe(0);
  });
});

describe('normalizeTypedText', () => {
  it('turns tabs into spaces and Windows line endings into Enter', () => {
    expect(normalizeTypedText('a\tb\r\nc')).toBe('a    b\nc');
  });

  it('drops control characters', () => {
    expect(normalizeTypedText('a\u0000b\u001bc')).toBe('abc');
  });
});

describe('typing with the default restrictions', () => {
  it('moves the column forward one character at a time', () => {
    const page = typeText('abc', NARROW_WIDTH);
    expect(locateCaret(layoutLines(page.text, NARROW_WIDTH), page.caret)).toEqual({
      line: 0,
      column: 3,
    });
  });

  it('returns the carriage to column zero after Enter', () => {
    const page = typeText('abc\n', NARROW_WIDTH);
    expect(locateCaret(layoutLines(page.text, NARROW_WIDTH), page.caret)).toEqual({
      line: 1,
      column: 0,
    });
  });

  it('carries the caret down with a wrapped word', () => {
    const page = typeText('abcde fghij', NARROW_WIDTH);
    expect(locateCaret(layoutLines(page.text, NARROW_WIDTH), page.caret)).toEqual({
      line: 1,
      column: 5,
    });
  });
});

describe('preventErase', () => {
  const eraseCommands: PageCommand[] = [
    { type: 'eraseBackward' },
    { type: 'eraseForward' },
    { type: 'cut' },
    { type: 'undo' },
  ];

  it.each(eraseCommands)('refuses $type and leaves the page alone', (command) => {
    const page = pageWith('hello');
    expect(run(page, command, DEFAULT_RESTRICTIONS)).toEqual({ page, isEraseRefused: true });
  });

  it('inserts next to a selection instead of replacing it', () => {
    const outcome = run(
      pageWith('hello', 5, 0),
      { type: 'insert', text: '!' },
      allowing('preventSelection')
    );
    expect(outcome.page).toEqual(pageWith('hello!'));
  });

  it('erases the character before the caret when switched off', () => {
    const outcome = run(pageWith('hello'), { type: 'eraseBackward' }, allowing('preventErase'));
    expect(outcome).toEqual({ page: pageWith('hell'), isEraseRefused: false });
  });

  it('erases the character after the caret when switched off', () => {
    const outcome = run(pageWith('hello', 0), { type: 'eraseForward' }, NO_RESTRICTIONS);
    expect(outcome.page).toEqual(pageWith('ello', 0));
  });

  it('does nothing at the edges of the text when switched off', () => {
    expect(run(pageWith('hi', 0), { type: 'eraseBackward' }, NO_RESTRICTIONS).page.text).toBe('hi');
    expect(run(pageWith('hi'), { type: 'eraseForward' }, NO_RESTRICTIONS).page.text).toBe('hi');
  });

  it('erases and replaces a selection when switched off', () => {
    const selectedPage = pageWith('hello world', 5, 0);
    expect(run(selectedPage, { type: 'cut' }, NO_RESTRICTIONS).page).toEqual(pageWith(' world', 0));
    expect(run(selectedPage, { type: 'insert', text: 'bye' }, NO_RESTRICTIONS).page).toEqual(
      pageWith('bye world', 3)
    );
  });

  it('stays switched on when only the other restrictions are off', () => {
    const restrictions = { ...NO_RESTRICTIONS, preventErase: true };
    expect(run(pageWith('hello'), { type: 'eraseBackward' }, restrictions).isEraseRefused).toBe(
      true
    );
  });
});

describe('preventArrowKeys', () => {
  it('ignores every move while switched on', () => {
    const page = pageWith('hello');
    const outcome = run(
      page,
      { type: 'move', direction: 'left', extend: false },
      DEFAULT_RESTRICTIONS
    );
    expect(outcome).toEqual({ page, isEraseRefused: false });
  });

  it('moves the caret when switched off', () => {
    const restrictions = allowing('preventArrowKeys');
    const page = pageWith('abcde fghij\nkl', 8);
    const moveTo = (direction: PageCommand & { type: 'move' }) => run(page, direction, restrictions).page.caret;

    expect(moveTo({ type: 'move', direction: 'left', extend: false })).toBe(7);
    expect(moveTo({ type: 'move', direction: 'right', extend: false })).toBe(9);
    expect(moveTo({ type: 'move', direction: 'up', extend: false })).toBe(2);
    expect(moveTo({ type: 'move', direction: 'down', extend: false })).toBe(14);
    expect(moveTo({ type: 'move', direction: 'lineStart', extend: false })).toBe(6);
    expect(moveTo({ type: 'move', direction: 'lineEnd', extend: false })).toBe(11);
    expect(moveTo({ type: 'move', direction: 'pageStart', extend: false })).toBe(0);
    expect(moveTo({ type: 'move', direction: 'pageEnd', extend: false })).toBe(14);
  });

  it('lets text be inserted where the caret was moved to', () => {
    const restrictions = allowing('preventArrowKeys');
    const movedPage = run(
      pageWith('hllo'),
      { type: 'move', direction: 'pageStart', extend: false },
      restrictions
    ).page;
    const afterRight = run(movedPage, { type: 'move', direction: 'right', extend: false }, restrictions);
    expect(run(afterRight.page, { type: 'insert', text: 'e' }, restrictions).page).toEqual(
      pageWith('hello', 2)
    );
  });
});

describe('preventSelection', () => {
  it('moves without selecting when Shift is held and selection is prevented', () => {
    const outcome = run(
      pageWith('hello'),
      { type: 'move', direction: 'left', extend: true },
      allowing('preventArrowKeys')
    );
    expect(outcome.page).toEqual(pageWith('hello', 4));
  });

  it('extends the selection with Shift when switched off', () => {
    const outcome = run(
      pageWith('hello'),
      { type: 'move', direction: 'left', extend: true },
      allowing('preventArrowKeys', 'preventSelection')
    );
    expect(outcome.page).toEqual(pageWith('hello', 4, 5));
    expect(selectedText(outcome.page)).toBe('o');
  });

  it('only selects everything when switched off', () => {
    const page = pageWith('hello');
    expect(run(page, { type: 'selectAll' }, DEFAULT_RESTRICTIONS).page).toEqual(page);
    expect(run(page, { type: 'selectAll' }, allowing('preventSelection')).page).toEqual(
      pageWith('hello', 5, 0)
    );
  });

  it('collapses a selection to its edge on an unshifted arrow', () => {
    const selectedPage = pageWith('hello world', 8, 2);
    expect(
      run(selectedPage, { type: 'move', direction: 'left', extend: false }, NO_RESTRICTIONS).page
    ).toEqual(pageWith('hello world', 2));
    expect(
      run(selectedPage, { type: 'move', direction: 'right', extend: false }, NO_RESTRICTIONS).page
    ).toEqual(pageWith('hello world', 8));
  });
});

describe('preventMouseCaret', () => {
  it('ignores a click while switched on', () => {
    const page = pageWith('hello');
    expect(run(page, { type: 'pointTo', offset: 1, extend: false }, DEFAULT_RESTRICTIONS).page).toEqual(
      page
    );
  });

  it('moves the caret to the clicked offset when switched off', () => {
    const outcome = run(
      pageWith('hello'),
      { type: 'pointTo', offset: 1, extend: false },
      allowing('preventMouseCaret')
    );
    expect(outcome.page).toEqual(pageWith('hello', 1));
  });

  it('only drags out a selection when selection is also allowed', () => {
    const dragCommand: PageCommand = { type: 'pointTo', offset: 1, extend: true };
    expect(run(pageWith('hello'), dragCommand, allowing('preventMouseCaret')).page).toEqual(
      pageWith('hello', 1)
    );
    expect(
      run(pageWith('hello'), dragCommand, allowing('preventMouseCaret', 'preventSelection')).page
    ).toEqual(pageWith('hello', 1, 5));
  });

  it('clamps a click outside the text', () => {
    const outcome = run(pageWith('hello'), { type: 'pointTo', offset: 99, extend: false }, NO_RESTRICTIONS);
    expect(outcome.page.caret).toBe(5);
  });
});

describe('preventPaste', () => {
  it('ignores pasted text while switched on', () => {
    const page = pageWith('hello');
    expect(run(page, { type: 'paste', text: ' world' }, DEFAULT_RESTRICTIONS).page).toEqual(page);
  });

  it('types pasted text at the caret when switched off', () => {
    const outcome = run(pageWith('hello'), { type: 'paste', text: ' world' }, allowing('preventPaste'));
    expect(outcome.page).toEqual(pageWith('hello world'));
  });
});
