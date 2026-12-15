const dictationButton = 'button[data-testid="dictation-toggle"]';
const editorSelector = 'textarea, [contenteditable="true"], input[type="text"]';

function available(editor) {
  return editor instanceof HTMLElement && editor.matches(editorSelector)
    && !editor.matches(':disabled, [readonly], [aria-disabled="true"]')
    && !editor.closest('[inert], [aria-hidden="true"], aside, nav, [role="search"]')
    && editor.getClientRects().length > 0;
}

function surface(element) {
  return element?.closest('[role="dialog"], dialog, main, [role="main"]') ?? document.body;
}

function targetFor(button, previous) {
  const region = surface(button);
  if (available(previous) && surface(previous) === region) return previous;
  for (let parent = button.parentElement; parent; parent = parent.parentElement) {
    const candidates = [...parent.querySelectorAll(editorSelector)]
      .filter(editor => available(editor) && surface(editor) === region);
    if (candidates.length === 1) return candidates[0];
    if (candidates.length > 1 || parent === region) break;
  }
  return null;
}

export async function activate(ctx) {
  let lastEditor = available(document.activeElement) ? document.activeElement : null;
  let waiting = false;
  let notice = null;
  let timer;
  let enabled = true;
  let preference = false;
  try {
    preference = (await ctx.call('get-settings', {})).autoWispr === true;
  } catch {
    report('Could not load Auto Wispr. Automatic recording is off.');
  }
  if (ctx.signal?.aborted) return;
  const schema = () => ({ rows: [{
    key: 'autoWispr', type: 'toggle', label: 'Auto Wispr on startup',
    description: 'Start Wispr when a new empty question opens. The question button overrides this for the current window only. Changing this setting leaves any current recording alone.',
    value: preference,
    async onChange(autoWispr) {
      const saved = await ctx.call('set-auto-wispr', { autoWispr });
      if (!enabled || ctx.signal?.aborted) return;
      preference = saved.autoWispr === true;
      questions.setAuto(preference);
      settings.update(schema());
    },
  }] });
  const settings = ctx.registerSettings(schema());
  const questions = attachQuestions(ctx, report, preference);
  function report(message) {
    if (!enabled) return;
    clearTimeout(timer);
    notice?.remove();
    notice = document.createElement('div');
    notice.setAttribute('role', 'alert');
    notice.style.cssText = 'position:fixed;bottom:1rem;left:50%;transform:translateX(-50%);z-index:99999;background:#202124;color:#fff;border-radius:6px;padding:10px 14px;max-width:32rem';
    notice.textContent = message;
    document.body.append(notice);
    timer = setTimeout(() => notice?.remove(), 6000);
  }
  function remember(event) {
    if (available(event.target)) lastEditor = event.target;
  }
  async function click(event) {
    const button = event.target instanceof Element && event.target.closest(dictationButton);
    if (!event.isTrusted || !button || button.disabled || button.getAttribute('aria-label') === 'Stop dictation') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (questions.interceptDictate() || waiting) return;
    const editor = targetFor(button, lastEditor);
    if (!editor) {
      report('Click the field you want to dictate into, then click Dictate.');
      return;
    }
    editor.focus({ preventScroll: true });
    if (document.activeElement !== editor) {
      report('LearnHarness could not focus the dictation field.');
      return;
    }
    waiting = true;
    try {
      await ctx.call('toggle', {});
    } catch (error) {
      report(error instanceof Error ? error.message : 'Could not start Wispr Flow.');
    } finally {
      waiting = false;
    }
  }
  document.addEventListener('focusin', remember, true);
  window.addEventListener('click', click, true);
  return () => {
    settings.dispose();
    questions.dispose();
    enabled = false;
    clearTimeout(timer);
    notice?.remove();
    document.removeEventListener('focusin', remember, true);
    window.removeEventListener('click', click, true);
  };
}

const questionSelector = '[data-testid="question-dock"]';
const fieldSelector = '[data-testid="answer-field"], [data-testid="thinking-field"]';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const normal = text => text.replace(/\r\n/g, '\n').trim();

async function fingerprint(text) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normal(text)));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

function attachQuestions(ctx, report, auto) {
  let current = null;
  let disposed = false;
  let pendingScan, pendingStart;
  const seen = new WeakSet();
  const controls = document.createElement('div');
  controls.dataset.wisprControls = '';
  controls.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:4px 8px;font-size:13px';
  function button(label, action) {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = label;
    el.style.cssText = 'cursor:pointer;border:1px solid currentColor;border-radius:6px;padding:4px 8px';
    el.onclick = action;
    controls.append(el);
    return el;
  }
  const toggle = button('Auto Wispr off', () => {
    cancelPending();
    if (current?.resume) {
      current.resume = false;
      current.recovery = null;
    }
    auto = !auto;
    if (auto && current?.phase === 'idle') start(current);
    else if (!auto && current?.phase === 'listening') finish(current);
    render();
  });
  const stop = button('Stop & review', () => finish(current));
  const reset = button('Reset tracking', async () => {
    const q = current;
    if (!q || reset.disabled) return;
    const run = q.run;
    reset.disabled = true;
    try {
      if (!q.recovery) {
        const state = await ctx.call('recording-state', {});
        if (current !== q || q.run !== run || q.phase !== 'listening') return;
        if (state.busy) return;
        if (!state.active && !state.uncertain) {
          release(q, 'Wispr has stopped. Review your answer before submitting.');
          return;
        }
        q.recovery = state;
        render();
        return;
      }
      // A manual stop may already have resolved the ambiguous history entry.
      const state = q.resume ? await ctx.call('recording-state', {}) : null;
      if (current !== q || q.run !== run || !q.recovery || state?.busy) return;
      if (!state || state.active || state.uncertain) await ctx.call('reset-recording', q.recovery);
      if (current !== q || q.run !== run) return;
      if (q.resume && eligible(q) && !normal(q.editor.textContent)) {
        auto = true;
        release(q);
        start(q, true);
        return;
      }
      auto = false;
      release(q, 'Tracking reset. Submit manually or turn Auto Wispr back on.');
    } catch (error) {
      if (current === q && q.run === run) {
        q.resume = false;
        q.recovery = null;
        render();
        report(error.message || 'Check the Flow Bar and try again.');
      }
    } finally {
      reset.disabled = false;
    }
  });
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  controls.append(status);

  function render() {
    const phase = current?.phase ?? 'idle';
    toggle.textContent = current?.resume ? 'Auto Wispr paused' : auto ? 'Auto Wispr on' : 'Auto Wispr off';
    toggle.setAttribute('aria-pressed', String(auto));
    toggle.disabled = phase === 'starting' || phase === 'waiting';
    stop.hidden = phase !== 'listening';
    reset.hidden = phase !== 'listening' && !current?.recovery;
    reset.textContent = current?.resume ? 'Flow Bar is idle - start Wispr' : current?.recovery ? 'Flow Bar is idle — reset' : 'Reset tracking';
    status.textContent = { starting: 'Starting Wispr…', listening: 'Wispr started', waiting: 'Waiting for transcript…' }[phase] || '';
    if (current?.resume) status.textContent = 'Auto Wispr paused. A previous recording may still be open. Check the Flow Bar first.';
    else if (current?.recovery) status.textContent = 'Check the Flow Bar. Stop any recording before resetting.';
  }

  function eligible(q) {
    return !disposed && current === q && q.editor.isConnected && available(q.editor)
      && document.hasFocus() && document.visibilityState === 'visible'
      && !document.querySelector('[role="dialog"][aria-modal="true"],dialog[open]')
      && getComputedStyle(q.editor).visibility === 'visible';
  }

  function focusEnd(q) {
    q.editor.focus({ preventScroll: true });
    if (document.activeElement !== q.editor) throw new Error('Could not focus the answer. Check the Flow Bar.');
    const selection = window.getSelection();
    selection.selectAllChildren(q.editor);
    selection.collapseToEnd();
  }

  function release(q, message) {
    if (current !== q) return;
    q.run = null;
    q.resume = false;
    q.phase = 'idle';
    q.token = null;
    q.recovery = null;
    q.manualPaste = null;
    q.paste = null;
    render();
    ctx.refreshSubmissions();
    if (message) report(message);
  }

  async function start(q, automatic = false) {
    if (!eligible(q) || q.phase !== 'idle') return;
    cancelPending();
    if (document.querySelector('button[data-testid="dictation-toggle"][aria-label="Stop dictation"]')) {
      report('Stop LearnHarness dictation first.');
      return;
    }
    q.resume = false;
    q.interrupted = false;
    q.recovery = null;
    // Escape can be followed by another recording in the same editor.
    const run = q.run = Symbol();
    q.phase = 'starting';
    render();
    try {
      focusEnd(q);
      const { token, recovery } = await ctx.call('start', {});
      if (q.run !== run) return;
      if (!eligible(q) || q.phase !== 'starting') {
        release(q);
        report('Question changed. Check Wispr’s Flow Bar and press Esc to cancel.');
        return;
      }
      if (recovery) {
        auto = Boolean(automatic && recovery.uncertain);
        release(q);
        q.resume = auto;
        q.recovery = recovery;
        render();
        return;
      }
      if (!token) throw new Error('Could not confirm Wispr started.');
      q.token = token;
      q.phase = 'listening';
      render();
      ctx.refreshSubmissions();
    } catch (error) {
      if (q.run !== run) return;
      release(q, error.message || 'Check Wispr’s Flow Bar.');
    }
  }

  async function finish(q, signal) {
    if (!q || q.phase !== 'listening' || !eligible(q)) return;
    const run = q.run;
    const before = q.editor.innerText ?? q.editor.textContent;
    q.recovery = null;
    q.phase = 'waiting';
    q.paste = null;
    render();
    try {
      focusEnd(q);
      const token = q.token;
      const { manual } = await ctx.call('stop', { token });
      if (q.run !== run) return;
      const deadline = Date.now() + 12000;
      while (eligible(q) && q.phase === 'waiting' && Date.now() < deadline) {
        await sleep(160);
        if (q.run !== run) return;
        if (!eligible(q) || q.phase !== 'waiting') break;
        const result = await ctx.call('result', { token });
        if (q.run !== run) return;
        if (result.cancelled) break;
        if (manual && result.ready && !q.paste) {
          const digest = await q.manualPaste;
          if (q.run !== run) return;
          if (!eligible(q) || q.phase !== 'waiting' || signal?.aborted) break;
          if (!digest || !result.digests.includes(digest) || !normal(before) ||
              q.interrupted || (q.editor.innerText ?? q.editor.textContent) !== before) break;
          // The host already captured the user's pasted and possibly edited draft.
          release(q);
          return { before, field: before };
        }
        if (!result.ready || !q.paste) continue;
        const pasted = q.paste;
        const digest = await fingerprint(pasted);
        if (q.run !== run) return;
        if (!eligible(q) || q.phase !== 'waiting' || q.paste !== pasted) break;
        const field = q.editor.innerText ?? q.editor.textContent;
        const transcript = normal(pasted);
        const finalText = normal(field);
        if (!transcript || !result.digests.includes(digest) || !finalText.endsWith(transcript)) break;
        if (normal(finalText.slice(0, -transcript.length)) !== normal(before)) break;
        const interrupted = q.interrupted || document.activeElement !== q.editor || signal?.aborted;
        release(q);
        if (interrupted) {
          report('Review the transcript before submitting.');
          return;
        }
        return { before, field };
      }
      release(q, 'Transcript unconfirmed. Review the answer and check the Flow Bar before sending.');
    } catch (error) {
      if (q.run !== run) return;
      release(q, error.message || 'Could not finish Wispr. Check the Flow Bar.');
    }
  }

  function cancelPending() {
    clearTimeout(pendingStart);
    pendingStart = null;
    if (current?.pending) { seen.add(current.dock); current.pending = false; }
  }

  // Restored questions can mount before focus, or be replaced during startup.
  function considerStart(q) {
    if (!q.pending) return;
    if (!auto || normal(q.editor.textContent)) {
      seen.add(q.dock);
      cancelPending();
      return;
    }
    if (!eligible(q) || pendingStart != null) return;
    pendingStart = setTimeout(() => {
      pendingStart = null;
      if (disposed || current !== q || !q.pending || !eligible(q)) return;
      seen.add(q.dock);
      q.pending = false;
      if (auto && !normal(q.editor.textContent)) start(q, true);
    }, 150);
  }

  function scan() {
    if (disposed) return;
    const editor = [...document.querySelectorAll(questionSelector)]
      .map(dock => dock.querySelector(fieldSelector)?.querySelector('[contenteditable="true"]'))
      .find(el => available(el) && getComputedStyle(el).visibility === 'visible');
    if (editor && editor === current?.editor) {
      if (!controls.isConnected) current.form.prepend(controls);
      considerStart(current);
      return;
    }
    clearTimeout(pendingStart);
    pendingStart = null;
    if (current && current.phase !== 'idle') {
      auto = false;
      report('Question closed. Check Wispr’s Flow Bar. Esc cancels recording.');
    }
    current = null;
    controls.remove();
    if (!editor) return;
    const dock = editor.closest(questionSelector);
    const form = editor.closest('form');
    if (!form) return;
    current = { editor, dock, form, phase: 'idle', textMode: !!editor.closest('[data-testid="answer-field"]') };
    form.prepend(controls);
    render();
    current.pending = !seen.has(dock) && auto && !normal(editor.textContent);
    if (!current.pending) seen.add(dock);
    considerStart(current);
  }

  function schedule() {
    if (pendingScan) return;
    pendingScan = requestAnimationFrame(() => { pendingScan = null; scan(); });
  }
  function cancelRecording(event) {
    if (event.key === 'Escape' && current?.pending) cancelPending();
    if (event.key !== 'Escape' || !current || current.phase === 'idle') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    release(current, 'Check Wispr’s Flow Bar before continuing.');
  }
  function paste(event) {
    const q = current;
    if (!q || !event.isTrusted || !q.editor.contains(event.target)) return;
    const text = event.clipboardData?.getData('text/plain') || '';
    if (q.phase === 'listening') {
      // Check insertion after LearnHarness handles paste. Retain only a fingerprint.
      q.manualPaste = Promise.resolve().then(() => {
        const field = q.editor.innerText ?? q.editor.textContent;
        return normal(text) && normal(field).includes(normal(text)) ? fingerprint(text) : null;
      }).catch(() => null);
      return;
    }
    if (q.phase !== 'waiting') return;
    if (q.paste) q.interrupted = true;
    q.paste = text;
  }
  function interrupt(event) {
    if (current?.phase === 'waiting' && (event.type === 'pointerdown' || event.type === 'beforeinput' && event.inputType !== 'insertFromPaste')) current.interrupted = true;
    // While listening, finish() checks focus again before stopping Wispr.
    // Once stopping starts, changing windows can redirect the pending paste.
    if (event.type === 'blur' && current?.phase === 'waiting') {
      current.interrupted = true;
      report('Window changed while waiting for Wispr. Review the transcript before submitting.');
    }
  }
  // LearnHarness captures a frozen draft before running this hook. Replace only
  // the dictated channel with the verified editor value, preserving all metadata.
  const unregister = ctx.registerSubmissionInterceptor({
    id: 'wispr-answer-guard',
    hasPendingInput(target) {
      return target.type === 'answer' && current?.textMode === true
        && current.phase === 'listening' && current.editor.isConnected;
    },
    async intercept(input, context) {
      if (input.type !== 'answer') return;
      const q = current;
      if (q?.pending) cancelPending();
      if (q?.phase === 'listening') {
        const result = await finish(q, context.signal);
        if (!result || context.signal.aborted || !eligible(q)) return null;
        const channel = q.textMode ? 'answer' : 'thinking';
        const captured = input[channel].text ?? '';
        if (normal(captured) !== normal(result.before)) {
          report('The draft changed while submitting. Review it and submit again.');
          return null;
        }
        return { ...input, [channel]: { ...input[channel], text: result.field } };
      }
      if (q && q.phase !== 'idle') return null;
      const state = await ctx.call('recording-state', {});
      if (disposed || context.signal.aborted || current !== q || (q && q.phase !== 'idle')) return null;
      if (state.active || (auto && state.uncertain)) {
        if (q && !state.busy) {
          q.recovery = state;
          render();
        }
        report('Answer held. Check the Flow Bar and reset tracking if Wispr is idle.');
        return null;
      }
    },
  });
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'inert', 'aria-hidden', 'aria-modal', 'open'] });
  const listeners = { focus: schedule, visibilitychange: schedule, pageshow: schedule, keydown: cancelRecording, paste, pointerdown: interrupt, beforeinput: interrupt };
  for (const [event, handler] of Object.entries(listeners)) window.addEventListener(event, handler, true);
  window.addEventListener('blur', interrupt);
  scan();
  return {
    setAuto(value) {
      cancelPending();
      if (current) current.resume = false;
      auto = value;
      render();
    },
    interceptDictate() {
      if (!current || !eligible(current)) return false;
      if (current.phase === 'idle') start(current);
      else if (current.phase === 'listening') finish(current);
      return true;
    },
    dispose() {
      disposed = true;
      cancelPending();
      unregister();
      observer.disconnect();
      cancelAnimationFrame(pendingScan);
      controls.remove();
      for (const [event, handler] of Object.entries(listeners)) window.removeEventListener(event, handler, true);
      window.removeEventListener('blur', interrupt);
    },
  };
}
