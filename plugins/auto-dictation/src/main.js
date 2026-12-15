const dockSelector = '[data-testid="question-dock"]';
const fieldSelector = 'form [data-testid="answer-field"], form [data-testid="thinking-field"]';
const toggleSelector = 'button[data-testid="dictation-toggle"]';
const editable = '[contenteditable="true"], textarea, input';
const blocked = '[hidden], [inert], [aria-hidden="true"], .invisible.h-0.overflow-hidden';

function visible(element) {
  return element && !element.closest(blocked) && element.getClientRects().length > 0
    && getComputedStyle(element).visibility === 'visible';
}

function singleVisible(selector) {
  const matches = [...document.querySelectorAll(selector)].filter(visible);
  return matches.length === 1 ? matches[0] : null;
}

export function activate(ctx) {
  if (ctx.signal?.aborted) return;
  const handled = new WeakSet();
  let pending, timer, disposed = false;

  function cancel() {
    clearTimeout(timer);
    pending = null;
  }

  function candidate() {
    const docks = document.querySelectorAll(dockSelector);
    if (!docks.length || (docks.length === 1 && handled.has(docks[0]))) return null;
    const dock = singleVisible(dockSelector);
    if (!dock || handled.has(dock)) return null;
    const field = dock.querySelector(fieldSelector);
    const editor = field?.querySelector('[contenteditable="true"], textarea');
    // A draft, existing recorder or competing plugin consumes this question,
    // even if that state disappears before the start delay expires.
    if (document.querySelector('[data-wispr-controls], [data-testid="dictation-bar"], ' +
        toggleSelector + '[aria-label="Stop dictation"]') ||
        (editor && ((editor.value ?? editor.textContent).trim() || field.querySelector('img, video')))) {
      handled.add(dock);
      return null;
    }
    if (!document.hasFocus() || document.visibilityState !== 'visible' ||
        document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') ||
        !visible(editor) || editor.matches(':disabled, [readonly], [aria-disabled="true"]')) return null;
    const active = document.activeElement;
    if (active !== editor && active?.closest(editable)) return null;
    const button = singleVisible(toggleSelector);
    if (!button || button.matches(':disabled, [aria-disabled="true"]') ||
        button.getAttribute('aria-label') !== 'Start dictation') return null;
    return { dock, editor, button };
  }

  function same(a, b) {
    return a && b && a.dock === b.dock && a.editor === b.editor && a.button === b.button;
  }

  function scan() {
    if (disposed) return;
    const next = candidate();
    if (same(pending, next)) return;
    cancel();
    if (!next) return;
    pending = next;
    timer = setTimeout(() => {
      if (disposed || pending !== next) return;
      if (!same(next, candidate())) { cancel(); return scan(); }
      const { dock, editor, button } = next;
      editor.focus({ preventScroll: true });
      if (disposed || pending !== next) return;
      if (document.activeElement !== editor || !same(next, candidate())) return cancel();
      handled.add(dock);
      cancel();
      button.click();
    }, 350);
  }

  function manual(event) {
    const target = event.target;
    if (event.type === 'keydown' && event.key !== 'Escape' &&
        !(event.key === 'Enter' && target.closest?.(dockSelector))) return;
    if (event.type === 'click' && !target.closest?.(toggleSelector + ', button[type="submit"]')) return;
    const dock = target.closest?.(dockSelector) ?? singleVisible(dockSelector);
    if (!dock || (event.type === 'input' && !dock.contains(target))) return;
    handled.add(dock);
    cancel();
  }

  const observer = new MutationObserver(scan);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true,
    attributes: true, attributeFilter: ['aria-label', 'disabled', 'aria-disabled', 'class',
      'style', 'hidden', 'aria-hidden', 'inert', 'contenteditable', 'readonly', 'open'] });
  const listeners = [[window, 'lh:kbd-toggle-dictation', manual],
    [window, 'lh:kbd-cancel-dictation', manual], [window, 'focus', scan], [window, 'blur', event => { if (event.target === window) cancel(); }], [window, 'resize', scan],
    [document, 'visibilitychange', scan], [document, 'focusin', scan],
    ...['input', 'click', 'keydown', 'submit'].map(type => [document, type, manual])];
  for (const [target, type, handler] of listeners) target.addEventListener(type, handler, true);
  function dispose() {
    disposed = true;
    cancel();
    observer.disconnect();
    for (const [target, type, handler] of listeners) target.removeEventListener(type, handler, true);
    ctx.signal?.removeEventListener('abort', dispose);
  }
  ctx.signal?.addEventListener('abort', dispose, { once: true });
  scan();
  return dispose;
}
