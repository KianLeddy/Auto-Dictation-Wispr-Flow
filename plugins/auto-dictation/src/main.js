// Both standalone plugins claim the mounted question before starting a recorder.
const autoOwner = Symbol.for('learnharness-dictation.auto-owner.v1');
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

  // Only the free-text question whose recording we started may submit
  // before its transcript arrives. LearnHarness finalizes and validates it.
  let owner = null, pendingInput = false;
  let startedByPlugin = false, sawBar = false, startedAt = 0;
  let lockRelease = null, lockPending = false, lockGraceTimer;
  const lockName = 'learnharness-dictation.recording.v1';

  function recording() {
    return !!document.querySelector('[data-testid="dictation-bar"]');
  }
  function releaseLock() {
    clearTimeout(lockGraceTimer);
    lockGraceTimer = null;
    if (!lockRelease) return;
    const release = lockRelease;
    lockRelease = null;
    release();
  }
  function ensureLock() {
    if (lockRelease || lockPending || disposed || !navigator.locks?.request) return;
    lockPending = true;
    navigator.locks.request(lockName, { ifAvailable: true }, lock => {
      lockPending = false;
      if (!lock || disposed || (!recording() && !startedByPlugin)) return;
      return new Promise(resolve => { lockRelease = resolve; });
    }).catch(() => { lockPending = false; });
  }
  function ownsRecording() {
    return !disposed && owner?.isConnected && visible(owner) &&
      owner.closest(dockSelector) === singleVisible(dockSelector) && recording();
  }
  const unregister = ctx.registerSubmissionInterceptor({
    id: 'auto-dictation-answer',
    hasPendingInput(target) {
      return target.type === 'answer' && !!ownsRecording();
    },
    async intercept() {} // Leave the native answer unchanged.
  });
  function refresh() {
    const isRec = recording();
    if (isRec) {
      if (startedByPlugin) sawBar = true;
      clearTimeout(lockGraceTimer);
      lockGraceTimer = null;
      ensureLock();
    } else {
      const grace = startedByPlugin && !sawBar && (Date.now() - startedAt < 2500);
      if (!grace) {
        startedByPlugin = false;
        sawBar = false;
        owner = null;
        releaseLock();
      }
    }
    if (owner && !owner.isConnected) owner = null;
    const next = !!ownsRecording();
    if (next === pendingInput) return;
    pendingInput = next;
    ctx.refreshSubmissions();
  }

  function cancel() {
    clearTimeout(timer);
    pending = null;
  }

  function candidate() {
    const docks = document.querySelectorAll(dockSelector);
    if (!docks.length || (docks.length === 1 && handled.has(docks[0]))) return null;
    const dock = singleVisible(dockSelector);
    if (!dock || dock[autoOwner] || handled.has(dock)) return null;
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

  function commitStart(next) {
    if (disposed || pending !== next) return false;
    if (!same(next, candidate())) { cancel(); scan(); return false; }
    const { dock, editor, button } = next;
    const textMode = !!editor.closest('[data-testid="answer-field"]');
    if (textMode) editor.focus({ preventScroll: true });
    if (disposed || pending !== next) return false;
    if ((textMode && document.activeElement !== editor) || !same(next, candidate())) { cancel(); return false; }
    handled.add(dock);
    cancel();
    // LearnHarness already routes speech to the question without focus.
    dock[autoOwner] = 'native';
    startedByPlugin = true;
    sawBar = false;
    startedAt = Date.now();
    owner = textMode ? editor : null;
    button.click();
    return true;
  }

  function scan() {
    if (disposed) return;
    refresh();
    const next = candidate();
    if (same(pending, next)) return;
    cancel();
    if (!next) return;
    pending = next;
    timer = setTimeout(() => {
      if (disposed || pending !== next) return;
      if (navigator.locks?.request && !lockRelease) {
        if (lockPending) return;
        lockPending = true;
        navigator.locks.request(lockName, { ifAvailable: true }, lock => {
          lockPending = false;
          if (!lock) {
            if (!disposed && pending === next) { handled.add(next.dock); cancel(); }
            return;
          }
          if (!commitStart(next)) return;
          lockGraceTimer = setTimeout(refresh, 2600);
          return new Promise(resolve => { lockRelease = resolve; });
        }).catch(() => { lockPending = false; });
        return;
      }
      commitStart(next);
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

  function relevant(record) {
    const el = record.target.nodeType === 1 ? record.target : record.target.parentElement;
    if (!el) return true;
    if (el.closest('[data-testid="dictation-meter"]')) return false;
    if (record.type === 'characterData' && !el.closest(dockSelector)) return false;
    if (record.type === 'attributes' && record.attributeName === 'style' &&
        !el.closest(dockSelector) && !el.matches(dockSelector) && !el.querySelector(dockSelector) &&
        !el.closest(toggleSelector) && !el.matches('dialog, [role="dialog"]')) return false;
    return true;
  }

  const observer = new MutationObserver(records => { if (records.some(relevant)) scan(); });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true,
    attributes: true, attributeFilter: ['aria-label', 'disabled', 'aria-disabled', 'class',
      'style', 'hidden', 'aria-hidden', 'inert', 'contenteditable', 'readonly', 'open'] });
  const listeners = [[window, 'lh:kbd-toggle-dictation', manual],
    [window, 'lh:kbd-cancel-dictation', manual], [window, 'focus', scan], [window, 'blur', event => { if (event.target === window) cancel(); }], [window, 'resize', scan],
    [document, 'visibilitychange', scan], [document, 'focusin', scan],
    ...['input', 'click', 'keydown', 'submit'].map(type => [document, type, manual])];
  for (const [target, type, handler] of listeners) target.addEventListener(type, handler, true);
  function dispose() {
    if (disposed) return;
    const shouldCancel = startedByPlugin && recording();
    disposed = true;
    startedByPlugin = false;
    sawBar = false;
    owner = null;
    releaseLock();
    unregister();
    cancel();
    observer.disconnect();
    for (const [target, type, handler] of listeners) target.removeEventListener(type, handler, true);
    ctx.signal?.removeEventListener('abort', dispose);
    if (shouldCancel) window.dispatchEvent(new Event('lh:kbd-cancel-dictation'));
  }
  ctx.signal?.addEventListener('abort', dispose, { once: true });
  scan();
  return dispose;
}
