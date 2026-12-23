export const LINE_WIDTH = 65;
export const TAB_SPACES = '    ';

/** Each typewriter rule is its own switch so a settings screen can flip them one by one. */
export interface Restrictions {
  /** Backspace, Delete, cut and undo are refused, and typing never replaces a selection. */
  preventErase: boolean;
  /** Shift+arrows, Ctrl+A and mouse dragging cannot select text. */
  preventSelection: boolean;
  /** Arrow keys, Home, End, Page Up and Page Down cannot move the caret. */
  preventArrowKeys: boolean;
  /** Clicking the paper cannot move the caret. */
  preventMouseCaret: boolean;
  preventPaste: boolean;
  hidePointer: boolean;
}

export const DEFAULT_RESTRICTIONS: Restrictions = {
  preventErase: true,
  preventSelection: true,
  preventArrowKeys: true,
  preventMouseCaret: true,
  preventPaste: true,
  hidePointer: true,
};

export const NO_RESTRICTIONS: Restrictions = {
  preventErase: false,
  preventSelection: false,
  preventArrowKeys: false,
  preventMouseCaret: false,
  preventPaste: false,
  hidePointer: false,
};

/** `caret` and `anchor` are offsets into `text`; they differ only while text is selected. */
export interface PageState {
  text: string;
  caret: number;
  anchor: number;
}

export const BLANK_PAGE: PageState = { text: '', caret: 0, anchor: 0 };

export interface PageLine {
  start: number;
  text: string;
}

export interface CaretPosition {
  line: number;
  column: number;
}

export interface SelectionRange {
  start: number;
  end: number;
}

export type MoveDirection =
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'lineStart'
  | 'lineEnd'
  | 'pageStart'
  | 'pageEnd';

export type PageCommand =
  | { type: 'insert'; text: string }
  | { type: 'paste'; text: string }
  | { type: 'eraseBackward' }
  | { type: 'eraseForward' }
  | { type: 'cut' }
  | { type: 'undo' }
  | { type: 'move'; direction: MoveDirection; extend: boolean }
  | { type: 'selectAll' }
  | { type: 'pointTo'; offset: number; extend: boolean };

export interface CommandOutcome {
  page: PageState;
  isEraseRefused: boolean;
}

/** Word-wraps the text into lines; the space a line breaks on is swallowed by the break. */
export function layoutLines(text: string, lineWidth = LINE_WIDTH): PageLine[] {
  const pageLines: PageLine[] = [];
  let paragraphStart = 0;

  for (const paragraph of text.split('\n')) {
    let lineStart = 0;

    while (paragraph.length - lineStart > lineWidth) {
      const breakSpaceIndex = paragraph.lastIndexOf(' ', lineStart + lineWidth);
      const hasBreakSpace = breakSpaceIndex > lineStart;
      const lineEnd = hasBreakSpace ? breakSpaceIndex : lineStart + lineWidth;

      pageLines.push({
        start: paragraphStart + lineStart,
        text: paragraph.slice(lineStart, lineEnd),
      });
      lineStart = hasBreakSpace ? lineEnd + 1 : lineEnd;
    }

    pageLines.push({ start: paragraphStart + lineStart, text: paragraph.slice(lineStart) });
    paragraphStart += paragraph.length + 1;
  }

  return pageLines;
}

export function locateCaret(pageLines: PageLine[], offset: number): CaretPosition {
  let line = pageLines.length - 1;
  while (line > 0 && pageLines[line].start > offset) {
    line--;
  }
  return { line, column: offset - pageLines[line].start };
}

export function offsetAt(pageLines: PageLine[], position: CaretPosition): number {
  const line = Math.min(Math.max(position.line, 0), pageLines.length - 1);
  const column = Math.min(Math.max(position.column, 0), pageLines[line].text.length);
  return pageLines[line].start + column;
}

export function selectionRange(page: PageState): SelectionRange {
  return {
    start: Math.min(page.caret, page.anchor),
    end: Math.max(page.caret, page.anchor),
  };
}

export function selectedText(page: PageState): string {
  const range = selectionRange(page);
  return page.text.slice(range.start, range.end);
}

export function normalizeTypedText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, TAB_SPACES)
    .replace(/[^\n\P{Cc}]/gu, '');
}

export function runCommand(
  page: PageState,
  command: PageCommand,
  restrictions: Restrictions,
  lineWidth = LINE_WIDTH
): CommandOutcome {
  switch (command.type) {
    case 'insert':
      return accept(insertText(page, command.text, restrictions));

    case 'paste':
      return accept(
        restrictions.preventPaste ? page : insertText(page, command.text, restrictions)
      );

    case 'eraseBackward':
    case 'eraseForward':
    case 'cut':
    case 'undo':
      if (restrictions.preventErase) {
        return { page, isEraseRefused: true };
      }
      return accept(eraseText(page, command.type));

    case 'move': {
      if (restrictions.preventArrowKeys) {
        return accept(page);
      }
      const isExtending = command.extend && !restrictions.preventSelection;
      const target = moveTarget(page, command.direction, isExtending, lineWidth);
      return accept(placeCaret(page, target, isExtending));
    }

    case 'selectAll':
      return accept(
        restrictions.preventSelection
          ? page
          : { ...page, anchor: 0, caret: page.text.length }
      );

    case 'pointTo': {
      if (restrictions.preventMouseCaret) {
        return accept(page);
      }
      const isExtending = command.extend && !restrictions.preventSelection;
      const target = Math.min(Math.max(command.offset, 0), page.text.length);
      return accept(placeCaret(page, target, isExtending));
    }
  }
}

function accept(page: PageState): CommandOutcome {
  return { page, isEraseRefused: false };
}

function placeCaret(page: PageState, caret: number, isExtending: boolean): PageState {
  return { ...page, caret, anchor: isExtending ? page.anchor : caret };
}

function removeRange(page: PageState, range: SelectionRange): PageState {
  return {
    text: page.text.slice(0, range.start) + page.text.slice(range.end),
    caret: range.start,
    anchor: range.start,
  };
}

function insertText(page: PageState, rawText: string, restrictions: Restrictions): PageState {
  const typedText = normalizeTypedText(rawText);
  if (!typedText) {
    return page;
  }

  const range = selectionRange(page);
  const hasSelection = range.start !== range.end;
  let basePage = page;
  if (hasSelection) {
    basePage = (
      restrictions.preventErase ? placeCaret(page, page.caret, false) : removeRange(page, range)
    );
  }

  const caret = basePage.caret + typedText.length;
  return {
    text: basePage.text.slice(0, basePage.caret) + typedText + basePage.text.slice(basePage.caret),
    caret,
    anchor: caret,
  };
}

function eraseText(
  page: PageState,
  eraseType: 'eraseBackward' | 'eraseForward' | 'cut' | 'undo'
): PageState {
  if (eraseType === 'undo') {
    return page;
  }

  const range = selectionRange(page);
  if (range.start !== range.end) {
    return removeRange(page, range);
  }

  if (eraseType === 'eraseBackward' && page.caret > 0) {
    return removeRange(page, { start: page.caret - 1, end: page.caret });
  }

  if (eraseType === 'eraseForward' && page.caret < page.text.length) {
    return removeRange(page, { start: page.caret, end: page.caret + 1 });
  }

  return page;
}

function moveTarget(
  page: PageState,
  direction: MoveDirection,
  isExtending: boolean,
  lineWidth: number
): number {
  const pageLines = layoutLines(page.text, lineWidth);
  const position = locateCaret(pageLines, page.caret);
  const range = selectionRange(page);
  const isCollapsing = !isExtending && range.start !== range.end;

  switch (direction) {
    case 'left':
      return isCollapsing ? range.start : Math.max(0, page.caret - 1);
    case 'right':
      return isCollapsing ? range.end : Math.min(page.text.length, page.caret + 1);
    case 'up':
      return position.line === 0
        ? page.caret
        : offsetAt(pageLines, { line: position.line - 1, column: position.column });
    case 'down':
      return position.line === pageLines.length - 1
        ? page.caret
        : offsetAt(pageLines, { line: position.line + 1, column: position.column });
    case 'lineStart':
      return pageLines[position.line].start;
    case 'lineEnd':
      return pageLines[position.line].start + pageLines[position.line].text.length;
    case 'pageStart':
      return 0;
    case 'pageEnd':
      return page.text.length;
  }
}
