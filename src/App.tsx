import { createMemo, createSignal, Index, onCleanup, onMount, Show } from 'solid-js';
import { createStore } from 'solid-js/store';
import {
  BLANK_PAGE,
  CaretPosition,
  DEFAULT_RESTRICTIONS,
  layoutLines,
  LINE_WIDTH,
  locateCaret,
  MoveDirection,
  NO_RESTRICTIONS,
  offsetAt,
  PageCommand,
  PageLine,
  PageState,
  Restrictions,
  runCommand,
  selectedText,
  selectionRange,
} from './typewriter';

const TOAST_DURATION_MS = 1800;
const MINIMUM_SHEET_ROWS = 40;
const ROWS_BELOW_TYPING_LINE = 14;
const EDIT_TOGGLE_KEY = 'F2';

const MOVE_KEYS: Record<string, MoveDirection> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  Home: 'lineStart',
  End: 'lineEnd',
  PageUp: 'pageStart',
  PageDown: 'pageEnd',
};
const PAGE_MOVE_KEYS: Record<string, MoveDirection> = { Home: 'pageStart', End: 'pageEnd' };

interface ToastMessage {
  text: string;
}

interface PaperGlide {
  line: number;
  isLineChange: boolean;
}

interface SelectedColumns {
  start: number;
  end: number;
}

export default function App() {
  let keyCatcher!: HTMLTextAreaElement;
  let carriage!: HTMLDivElement;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let isDraggingSelection = false;

  const [restrictions] = createStore<Restrictions>({ ...DEFAULT_RESTRICTIONS });
  const [page, setPage] = createSignal<PageState>(BLANK_PAGE);
  const [isEditing, setIsEditing] = createSignal(false);
  const [heldPaperPosition, setHeldPaperPosition] = createSignal<CaretPosition | null>(null);
  const [toastMessage, setToastMessage] = createSignal<ToastMessage | null>(null);

  const activeRestrictions = () => (isEditing() ? NO_RESTRICTIONS : restrictions);
  const pageLines = createMemo(() => layoutLines(page().text));
  const caretPosition = createMemo(() => locateCaret(pageLines(), page().caret));
  const paperPosition = () => heldPaperPosition() ?? caretPosition();
  const paperGlide = createMemo<PaperGlide>(
    (previous) => {
      const line = paperPosition().line;
      return { line, isLineChange: line !== previous.line };
    },
    { line: 0, isLineChange: false }
  );
  const sheetRows = () => Math.max(MINIMUM_SHEET_ROWS, pageLines().length + ROWS_BELOW_TYPING_LINE);
  const isPageBlank = () => page().text === '';

  const selectedColumns = (line: PageLine): SelectedColumns | null => {
    const range = selectionRange(page());
    const lineEnd = line.start + line.text.length;
    if (range.start === range.end || range.end <= line.start || range.start > lineEnd) {
      return null;
    }
    const lineBreakCell = range.end > lineEnd ? 1 : 0;
    return {
      start: Math.max(range.start - line.start, 0),
      end: Math.min(range.end - line.start, line.text.length) + lineBreakCell,
    };
  };

  const showEraseRefusal = () => {
    setToastMessage({ text: 'A typewriter cannot erase.' });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => setToastMessage(null), TOAST_DURATION_MS);
  };

  const runPageCommand = (command: PageCommand) => {
    const outcome = runCommand(page(), command, activeRestrictions());
    setPage(outcome.page);
    if (outcome.isEraseRefused) {
      showEraseRefusal();
    }
  };

  const toggleEditing = () => {
    if (isEditing()) {
      const pageEnd = page().text.length;
      setPage({ ...page(), caret: pageEnd, anchor: pageEnd });
    }
    setIsEditing(!isEditing());
  };

  const emptyKeyCatcher = () => {
    keyCatcher.value = '';
  };

  const focusKeyCatcher = () => keyCatcher.focus({ preventScroll: true });

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing) {
      return;
    }

    if (event.key === EDIT_TOGGLE_KEY) {
      event.preventDefault();
      toggleEditing();
      return;
    }

    const isShortcut = (event.ctrlKey || event.metaKey) && !event.altKey;
    const shortcutKey = event.key.toLowerCase();

    if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      runPageCommand({ type: event.key === 'Backspace' ? 'eraseBackward' : 'eraseForward' });
      return;
    }

    if (isShortcut && (shortcutKey === 'z' || shortcutKey === 'y')) {
      event.preventDefault();
      runPageCommand({ type: 'undo' });
      return;
    }

    const moveDirection = (isShortcut && PAGE_MOVE_KEYS[event.key]) || MOVE_KEYS[event.key];
    if (moveDirection) {
      event.preventDefault();
      runPageCommand({ type: 'move', direction: moveDirection, extend: event.shiftKey });
      return;
    }

    if (isShortcut && shortcutKey === 'a') {
      event.preventDefault();
      runPageCommand({ type: 'selectAll' });
      return;
    }

    if (isShortcut) {
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      runPageCommand({ type: 'insert', text: '\n' });
      return;
    }

    if (event.key === 'Tab') {
      event.preventDefault();
      runPageCommand({ type: 'insert', text: '\t' });
    }
  };

  const handleBeforeInput = (event: InputEvent) => {
    if (event.inputType.startsWith('delete')) {
      event.preventDefault();
      const isForward = event.inputType.endsWith('Forward');
      runPageCommand({ type: isForward ? 'eraseForward' : 'eraseBackward' });
      return;
    }

    if (event.inputType.startsWith('history')) {
      event.preventDefault();
      runPageCommand({ type: 'undo' });
      return;
    }

    if (event.inputType === 'insertFromPaste' || event.inputType === 'insertFromDrop') {
      event.preventDefault();
    }
  };

  const handleInput = (event: InputEvent) => {
    if (event.isComposing) {
      return;
    }
    runPageCommand({ type: 'insert', text: keyCatcher.value });
    emptyKeyCatcher();
  };

  const handleCompositionEnd = (event: CompositionEvent) => {
    runPageCommand({ type: 'insert', text: event.data });
    emptyKeyCatcher();
  };

  const handleCopy = (event: ClipboardEvent) => {
    event.preventDefault();
    const copiedText = selectedText(page());
    if (copiedText) {
      event.clipboardData?.setData('text/plain', copiedText);
    }
  };

  const handleCut = (event: ClipboardEvent) => {
    if (!activeRestrictions().preventErase) {
      handleCopy(event);
    }
    event.preventDefault();
    runPageCommand({ type: 'cut' });
  };

  const handlePaste = (event: ClipboardEvent) => {
    event.preventDefault();
    runPageCommand({ type: 'paste', text: event.clipboardData?.getData('text/plain') ?? '' });
  };

  const offsetAtPointer = (event: MouseEvent): number => {
    const paperOrigin = carriage.getBoundingClientRect();
    const firstLine = carriage.querySelector('.line')!.getBoundingClientRect();
    const characterWidth = firstLine.width / LINE_WIDTH;
    return offsetAt(pageLines(), {
      line: Math.floor((event.clientY - paperOrigin.top) / firstLine.height),
      column: Math.round((event.clientX - paperOrigin.left) / characterWidth),
    });
  };

  const handleMouseDown = (event: MouseEvent) => {
    event.preventDefault();
    focusKeyCatcher();
    if (event.button !== 0 || activeRestrictions().preventMouseCaret) {
      return;
    }

    const pointedOffset = offsetAtPointer(event);
    // The paper stays put until the button is released, or it would slide under a drag.
    setHeldPaperPosition(paperPosition());
    isDraggingSelection = true;
    runPageCommand({ type: 'pointTo', offset: pointedOffset, extend: event.shiftKey });
  };

  const handleMouseMove = (event: MouseEvent) => {
    if (isDraggingSelection) {
      runPageCommand({ type: 'pointTo', offset: offsetAtPointer(event), extend: true });
    }
  };

  const releasePaper = () => {
    isDraggingSelection = false;
    setHeldPaperPosition(null);
  };

  const ignoreEvent = (event: Event) => event.preventDefault();

  onMount(() => {
    focusKeyCatcher();
    window.addEventListener('focus', focusKeyCatcher);
    window.addEventListener('mouseup', releasePaper);
  });

  onCleanup(() => {
    window.removeEventListener('focus', focusKeyCatcher);
    window.removeEventListener('mouseup', releasePaper);
    clearTimeout(toastTimer);
  });

  return (
    <>
      <div
        class="desk"
        classList={{
          'desk-editing': isEditing(),
          'desk-pointer-hidden': activeRestrictions().hidePointer,
          'desk-mouse-caret': !activeRestrictions().preventMouseCaret,
        }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onContextMenu={ignoreEvent}
        onDragStart={ignoreEvent}
        onDrop={ignoreEvent}
      >
        <div
          ref={carriage}
          class="carriage"
          classList={{ 'carriage-returning': paperGlide().isLineChange }}
          style={{
            '--column': paperPosition().column,
            '--line': paperPosition().line,
            '--rows': sheetRows(),
            '--line-width': LINE_WIDTH,
          }}
        >
          <div class="sheet" />
          <Index each={pageLines()}>
            {(line) => (
              <div class="line">
                <Show when={selectedColumns(line())}>
                  {(columns) => (
                    <div
                      class="selection"
                      style={{
                        left: `${columns().start}ch`,
                        width: `${columns().end - columns().start}ch`,
                      }}
                    />
                  )}
                </Show>
                <span class="ink">{line().text}</span>
              </div>
            )}
          </Index>
        </div>

        <div class="typing-point" />

        <Show when={isPageBlank()}>
          <div class="hint">Just start typing</div>
        </Show>

        <Show when={toastMessage()} keyed>
          {(message) => <div class="toast">{message.text}</div>}
        </Show>

        <textarea
          ref={keyCatcher}
          class="key-catcher"
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          onKeyDown={handleKeyDown}
          onBeforeInput={handleBeforeInput}
          onInput={handleInput}
          onCompositionEnd={handleCompositionEnd}
          onCopy={handleCopy}
          onCut={handleCut}
          onPaste={handlePaste}
          onBlur={() => queueMicrotask(focusKeyCatcher)}
        />
      </div>

      <button
        type="button"
        class="edit-toggle"
        classList={{ 'edit-toggle-active': isEditing() }}
        title={`Toggle edit mode (${EDIT_TOGGLE_KEY})`}
        onMouseDown={ignoreEvent}
        onClick={toggleEditing}
      >
        {isEditing() ? 'Done' : 'Edit'}
      </button>
    </>
  );
}
