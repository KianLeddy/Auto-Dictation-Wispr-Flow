const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');
const code = fs.readFileSync(path.join(__dirname, '../dist/main.js'), 'utf8');
function setup(t, kind = 'answer') {
  const dom = new JSDOM('<body><button data-testid="dictation-toggle" aria-label="Start dictation"></button></body>',
    { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, d = w.document, button = d.querySelector('button');
  const clock = new Map(), starts = [];
  let id = 0, focused = true;
  w.setTimeout = fn => { clock.set(++id, fn); return id; };
  w.clearTimeout = key => clock.delete(key);
  w.HTMLElement.prototype.getClientRects = () => [1];
  d.hasFocus = () => focused;
  function question() {
    const dock = d.createElement('div');
    dock.dataset.testid = 'question-dock';
    dock.innerHTML = '<form><div data-testid="' + kind + '-field"><div tabindex="0" contenteditable="true"></div><button type="submit">Submit</button></div></form>';
    d.body.append(dock);
    return dock;
  }
  const dock = question(), editor = dock.querySelector('[contenteditable]');
  button.onclick = () => starts.push(d.activeElement);
  const controller = new w.AbortController();
  const activate = w.eval(code.replace('export function activate','function activate') + '\nactivate');
  let hook, updates = 0;
  const start = () => activate({ signal: controller.signal,
    registerSubmissionInterceptor(value) { hook = value; return () => { hook = null; }; },
    refreshSubmissions() { updates++; },
  });
  async function tick(expected) {
    await Promise.resolve();
    for (const [key, fn] of [...clock]) if (clock.delete(key)) fn();
    await Promise.resolve();
    assert.equal(starts.length, expected);
    if (expected && kind === "answer") assert.ok(starts.every(el => el.matches('[contenteditable]')));
  }
  t.after(() => { controller.abort(); w.close(); });
  return { hook: () => hook, updates: () => updates, w, d, dock, editor, button, start, tick, question, controller,
    focus(value) { focused = value; w.dispatchEvent(new w.Event(value ? 'focus' : 'blur')); } };
}
for (const kind of ['answer','thinking']) test(kind + ' starts once, then allows a new question', async t => {
  const {start,tick,dock,question,focus,button} = setup(t,kind);
  start(); await tick(1);
  button.setAttribute('aria-label','Stop dictation'); await tick(1);
  button.setAttribute('aria-label','Start dictation'); focus(false); focus(true);
  dock.className = 'invisible h-0 overflow-hidden'; await tick(1);
  dock.className = ''; await tick(1);
  dock.remove(); question(); await tick(2);
});
for (const [name,change] of Object.entries({
  'draft': x => x.editor.textContent = 'typed',
  'active recording': x => x.button.setAttribute('aria-label','Stop dictation'),
  'Wispr controls': x => x.dock.dataset.wisprControls = '',
  'error': x => x.button.setAttribute('aria-label','Dictation failed: setup'),
  'disabled': x => x.button.disabled = true,
  'read-only': x => x.editor.setAttribute('readonly',''),
  'hidden': x => x.dock.hidden = true,
  'another question': x => x.question(),
  'ambiguous buttons': x => x.d.body.append(x.button.cloneNode()),
  'settings dialog': x => x.d.body.appendChild(x.d.createElement('dialog')).setAttribute('open',''),
  'another editor': x => { const input=x.d.createElement('input'); x.d.body.append(input); input.focus(); },
  'manual shortcut': x => x.w.dispatchEvent(new x.w.Event('lh:kbd-toggle-dictation')),
  'Escape': x => x.d.dispatchEvent(new x.w.KeyboardEvent('keydown',{key:'Escape'})),
  'Enter': x => x.editor.dispatchEvent(new x.w.KeyboardEvent('keydown',{key:'Enter',bubbles:true})),
  'submit': x => assert.ok(x.editor.closest('form').dispatchEvent(new x.w.Event('submit',{cancelable:true,bubbles:true}))),
  'abort': x => x.controller.abort(),
  'type and delete': x => x.editor.dispatchEvent(new x.w.Event('input',{bubbles:true})),
  'focus side effect': x => x.editor.onfocus = () => x.button.disabled = true
})) test('pending start respects ' + name, async t => {
  const x = setup(t); x.start(); change(x); await x.tick(0); await x.tick(0);
});
test('blur delays start until focus returns', async t => {
  const x=setup(t); x.start(); x.focus(false); await x.tick(0); x.focus(true); await x.tick(1);
});
test('manual click prevents automatic retry', async t => {
  const x=setup(t); x.start(); x.editor.focus(); x.button.click(); await x.tick(1); await x.tick(1);
});
test('clearing an existing draft does not restart', async t => {
  const x=setup(t); x.editor.textContent='draft'; x.start(); x.editor.textContent=''; await x.tick(0);
});
test('dispose cancels and removes listeners', async t => {
  const x=setup(t); x.start()(); x.focus(true); x.dock.remove(); x.question(); await x.tick(0);
});
test('moving focus from a choice button starts on the first delay', async t => {
  const x=setup(t); const choice=x.d.createElement('button'); x.dock.append(choice);
  choice.focus(); x.start(); await x.tick(1);
});
test('removing Wispr controls never starts mid-question', async t => {
  const x=setup(t); x.dock.dataset.wisprControls=''; x.start();
  delete x.dock.dataset.wisprControls; await x.tick(0);
});
test('a late arriving button is usable', async t => {
  const x=setup(t); x.button.remove(); x.start(); await x.tick(0);
  x.d.body.append(x.button); await x.tick(1);
});
test('choice recording preserves keyboard navigation and requires a choice', async t => {
  const x = setup(t, 'thinking');
  const row = x.d.createElement('button');
  x.dock.append(row);
  row.focus();
  x.start();
  await x.tick(1);
  assert.equal(x.d.activeElement, row);
  x.button.dataset.testid = 'dictation-bar';
  await x.tick(1);
  assert.equal(x.hook().hasPendingInput({type:'answer'}), false);
});
for (const end of ['stop','replace','dispose']) test('only the active text recording is pending until ' + end, async t => {
  const x = setup(t);
  const dispose = x.start();
  await x.tick(1);
  const hook = x.hook(), pending = () => hook.hasPendingInput({type:'answer'});
  assert.equal(pending(),false);
  const bar = x.d.createElement('div');
  bar.dataset.testid = 'dictation-bar';
  x.d.body.append(bar);
  await x.tick(1);
  assert.equal(pending(),true);
  assert.equal(hook.hasPendingInput({type:'thinking'}),false);
  assert.equal(await hook.intercept({type:'answer'}),undefined);
  assert.equal(x.updates(),1);
  if (end === 'stop') bar.remove();
  if (end === 'replace') { x.dock.remove(); x.question(); }
  if (end === 'dispose') { dispose(); assert.equal(x.hook(),null); }
  await x.tick(1);
  assert.equal(pending(),false);
  if (end !== 'dispose') assert.equal(x.updates(),2);
});

for (const order of ['native first', 'wispr first', 'settings delayed']) {
  test('both frontends start only once with ' + order, async t => {
    const x = setup(t, 'thinking');
    const source = fs.readFileSync(path.join(__dirname, '../../wispr-flow/src/main.js'), 'utf8');
    const activate = x.w.eval(source.replace('export async function activate', 'async function activate') + '\nactivate');
    let release, starts = 0;
    const settings = new Promise(resolve => { release = resolve; });
    const load = () => activate({
      registerSettings: () => ({dispose() {}}),
      registerSubmissionInterceptor: () => () => {},
      refreshSubmissions() {},
      async call(name) {
        if (name === 'get-settings') return settings;
        if (name === 'start') { starts++; return {token:'fixture'}; }
        throw Error(name);
      }
    });
    if (order === 'native first') { x.start(); await x.tick(1); }
    const loading = load();
    if (order === 'settings delayed') { x.start(); await x.tick(1); }
    release({autoWispr:true});
    const dispose = await loading;
    if (order === 'wispr first') x.start();
    const expected = order === 'wispr first' ? 0 : 1;
    await x.tick(expected);
    await x.tick(expected);
    assert.equal(starts, 1 - expected);
    dispose();
    await x.tick(expected);
  });
}

test('mutations before dictation-bar mounts preserve pending input ownership', async t => {
  const x = setup(t, 'answer');
  x.start();
  await x.tick(1);
  // Trigger a scan/focusin before React commits dictation-bar
  x.d.body.append(x.d.createElement('span'));
  x.w.dispatchEvent(new x.w.Event('focus'));
  await Promise.resolve();
  const bar = x.d.createElement('div');
  bar.dataset.testid = 'dictation-bar';
  x.d.body.append(bar);
  await Promise.resolve();
  assert.equal(x.hook().hasPendingInput({ type: 'answer' }), true);
});

test('dispose cancels only plugin-started active recordings, not manual ones', async t => {
  const x = setup(t, 'answer');
  let cancels = 0;
  x.w.addEventListener('lh:kbd-cancel-dictation', () => cancels++);
  const dispose = x.start();
  await x.tick(1);
  const bar = x.d.createElement('div');
  bar.dataset.testid = 'dictation-bar';
  x.d.body.append(bar);
  await Promise.resolve();
  dispose();
  assert.equal(cancels, 1);

  const y = setup(t, 'answer');
  let manualCancels = 0;
  y.w.addEventListener('lh:kbd-cancel-dictation', () => manualCancels++);
  const manualBar = y.d.createElement('div');
  manualBar.dataset.testid = 'dictation-bar';
  y.d.body.append(manualBar);
  const disposeManual = y.start();
  await y.tick(0);
  disposeManual();
  assert.equal(manualCancels, 0);
});

test('cross-window Web Lock prevents duplicate starts across windows and releases on stop', async t => {
  const held = new Set();
  const locks = {
    async request(name, opts, cb) {
      if (opts?.ifAvailable && held.has(name)) return cb(null);
      held.add(name);
      try { return await cb({ name }); }
      finally { held.delete(name); }
    }
  };
  const x = setup(t, 'answer');
  Object.defineProperty(x.w.navigator, 'locks', { value: locks, configurable: true });
  const y = setup(t, 'answer');
  Object.defineProperty(y.w.navigator, 'locks', { value: locks, configurable: true });

  x.start();
  await x.tick(1);
  await Promise.resolve();
  assert.equal(held.size, 1);
  const bar = x.d.createElement('div');
  bar.dataset.testid = 'dictation-bar';
  x.d.body.append(bar);
  await Promise.resolve();

  // Second window opens while first window holds the recording lock
  y.start();
  await y.tick(0);
  await Promise.resolve();
  assert.equal(held.size, 1);

  // First window stops recording -> lock releases
  bar.remove();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(held.size, 0);
});

test('dictation-meter style ticks do not trigger layout scans while recording', async t => {
  const x = setup(t, 'answer');
  x.start();
  await x.tick(1);
  const bar = x.d.createElement('div');
  bar.dataset.testid = 'dictation-bar';
  const meter = x.d.createElement('div');
  meter.dataset.testid = 'dictation-meter';
  const cell = x.d.createElement('span');
  meter.append(cell);
  bar.append(meter);
  x.d.body.append(bar);
  await Promise.resolve();

  let rectReads = 0;
  const origRects = x.w.HTMLElement.prototype.getClientRects;
  x.w.HTMLElement.prototype.getClientRects = function () { rectReads++; return origRects.call(this); };
  for (let i = 0; i < 20; i++) cell.style.height = `${4 + (i % 10)}px`;
  await Promise.resolve();
  assert.equal(rectReads, 0);
});
