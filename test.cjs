const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { setTimeout: wait } = require('node:timers/promises');
const code = fs.readFileSync(path.join(__dirname, 'dist/main.js'), 'utf8');

async function fixture(t, mode = 'answer', result = 'match', settingsApi) {
  const dom = new JSDOM('<main></main>', { pretendToBeVisual: true, runScripts: 'outside-only' });
  const w = dom.window;
  const d = w.document;
  w.HTMLElement.prototype.getClientRects = () => [{}];
  d.hasFocus = () => !settingsApi?.background;
  Object.defineProperty(w, 'crypto', { value: crypto.webcrypto });
  w.TextEncoder = TextEncoder;
  const calls = [];
  const overrides = {};
  let hook;
  const controller = new AbortController();
  const guard = input => hook.intercept(input, { signal: controller.signal });
  const deliveries = [];
  let active = false;
  let uncertain = false;
  let snapshot;

  function question(next = mode) {
    mode = next;
    d.querySelector('main').innerHTML = '<div data-testid="question-dock"><form><div data-testid="' + mode +
      '-field"><div contenteditable="true"></div><button type="submit">Submit answer</button></div></form></div>';
    d.querySelector('form').onsubmit = async event => {
      event.preventDefault();
      const text = snapshot ?? editor().textContent;
      const input = { type: 'answer', answer: { text }, thinking: { text } };
      const prepared = await guard(input);
      if (prepared !== null) deliveries.push(prepared ?? input);
    };
    d.querySelector('[contenteditable]').onkeydown = event => {
      if (event.key === 'Enter' && !event.shiftKey) d.querySelector('form').requestSubmit();
    };
  }
  question();
  const editor = () => d.querySelector('[contenteditable]');
  const submit = () => d.querySelector('button[type=submit]').click();
  const controls = () => [...d.querySelectorAll('[data-wispr-controls] button')];
  // jsdom cannot deliver OS-trusted paste. Substitute only the trust flag in this harness.
  const activate = w.eval(code.replace('export async function activate', 'async function activate')
    .replace('!event.isTrusted || !q.editor.contains', 'false || !q.editor.contains')
    .replace('Date.now() + 12000', 'Date.now() + 450') + '\nactivate');
  let schema;
  const dispose = await activate({
    registerSettings(value) {
      schema = value;
      return { update(next) { schema = next; }, dispose() { schema = null; } };
    },
    registerSubmissionInterceptor(definition) {
    hook = definition;
    return () => {};
  }, refreshSubmissions() {
    if (mode === 'answer') d.querySelector('button[type=submit]').disabled =
      !editor().textContent && !hook.hasPendingInput({ type: 'answer' });
  }, call: async (name, input) => {
    if (name === 'get-settings' || name === 'set-auto-wispr')
      return settingsApi ? settingsApi[name](input) : { autoWispr:false };
    if (name === 'recording-state') return { active, uncertain, id: 452 };
    calls.push(name);
    if (overrides[name]) return overrides[name](input);
    if (name === 'reset-recording') {
      assert.equal(input.id, 452);
      active = uncertain = false;
      return { ok: true };
    }
    if (name === 'start' && uncertain) return { recovery: { active, uncertain, id: 452 } };
    if (name === 'start') return { token: 'owned' };
    assert.equal(input.token, 'owned');
    if (name === 'stop') return { ok: true, manual: result.startsWith('manual') };
    if (result === 'cancel') return { cancelled: true };
    const text = ['match', 'manual'].includes(result) ? 'My spoken answer' : 'Different text';
    return { ready: true, digests: [crypto.createHash('sha256').update(text).digest('hex')] };
  } });
  t.after(() => { dispose(); w.close(); });
  function paste() {
    const event = new w.Event('paste', { bubbles: true });
    Object.defineProperty(event, 'clipboardData', { value: { getData: () => 'My spoken answer ' } });
    editor().dispatchEvent(event);
    editor().textContent += 'My spoken answer ';
  }
  return { setting: () => schema.rows[0], overrides, w, d, question, calls, controls, submit, paste, editor, count: () => deliveries.length, deliveries, controller,
    guard, setActive(value) { active = value; }, setUncertain(value) { uncertain = value; },
    setSnapshot(value) { snapshot = value; } };
}

test('abandoned entries allow manual answers and recovery before restarting Auto Wispr', async t => {
  const f = await fixture(t, 'thinking');
  f.setUncertain(true);
  f.submit();
  await wait(20);
  assert.equal(f.count(), 1);
  f.controls()[0].click();
  await wait(30);
  assert.equal(f.controls()[0].getAttribute('aria-pressed'), 'false');
  assert.equal(f.controls()[2].hidden, false);
  f.controls()[2].click();
  await wait(20);
  assert.deepEqual(f.calls, ['start', 'reset-recording']);
  assert.equal(f.count(), 1);
  f.controls()[0].click();
  await wait(20);
  assert.equal(f.controls()[1].hidden, false);
});

test('reset during listening needs explicit confirmation and sends no stop shortcut', async t => {
  const f = await fixture(t, 'thinking');
  f.controls()[0].click();
  await wait(20);
  f.setActive(true);
  f.controls()[2].click();
  await wait(20);
  assert.deepEqual(f.calls, ['start']);
  f.controls()[2].click();
  await wait(20);
  assert.deepEqual(f.calls, ['start', 'reset-recording']);
  assert.equal(f.count(), 0);
  f.submit();
  await wait(20);
  assert.equal(f.count(), 1);
});

for (const mode of ['answer', 'thinking']) {
  test('manual stop away from LearnHarness honours the verified paste and edits: ' + mode, async t => {
    const f = await fixture(t, mode, 'manual');
    f.controls()[0].click();
    await wait(30);
    f.w.dispatchEvent(new f.w.Event('blur'));
    f.w.dispatchEvent(new f.w.Event('focus'));
    f.paste();
    await wait(10);
    f.editor().textContent = 'My corrected answer';
    f.submit();
    await wait(260);
    assert.equal(f.count(), 1);
    assert.equal(f.deliveries[0][mode].text, 'My corrected answer');
  });
}

for (const scenario of ['manual-mismatch', 'manual-missing']) {
  test(scenario + ' requires review', async t => {
    const f = await fixture(t, 'thinking', scenario);
    f.controls()[0].click();
    await wait(30);
    if (scenario === 'manual-mismatch') f.paste();
    f.submit();
    await wait(260);
    assert.equal(f.count(), 0);
  });
}

for (const mode of ['answer', 'thinking']) {
  test('Alt+Tab while listening allows verified submission on return: ' + mode, async t => {
    const f = await fixture(t, mode);
    f.controls()[0].click();
    await wait(30);
    f.d.hasFocus = () => false;
    f.w.dispatchEvent(new f.w.Event('blur'));
    f.submit();
    await wait(20);
    assert.equal(f.count(), 0);
    assert.deepEqual(f.calls, ['start']);
    f.d.hasFocus = () => true;
    f.w.dispatchEvent(new f.w.Event('focus'));
    f.submit();
    f.paste();
    await wait(260);
    assert.equal(f.count(), 1);
    assert.equal(f.deliveries[0][mode].text, 'My spoken answer ');
    assert.deepEqual(f.calls, ['start', 'stop', 'result']);
  });
}

test('native quiz submission merges the transcript into a frozen snapshot and preserves the selection', async t => {
  const f = await fixture(t, 'thinking');
  f.controls()[0].click();
  await wait(30);
  const input = Object.freeze({ type: 'answer', answer: Object.freeze({ values: ['A'], confidence: 90 }),
    thinking: Object.freeze({ text: '', images: ['image'] }), readingThinking: { text: 'notes' } });
  const pending = f.guard(input);
  f.paste();
  const output = await pending;
  assert.equal(output.thinking.text, 'My spoken answer ');
  assert.equal(output.thinking.images, input.thinking.images);
  assert.equal(output.readingThinking, input.readingThinking);
  assert.equal(output.answer, input.answer);
  assert.equal(input.thinking.text, '');
  assert.deepEqual(f.calls, ['start', 'stop', 'result']);
  assert.equal(f.count(), 0);
});

test('lost tracking blocks submission while Flow is active and allows manual retry once stopped', async t => {
  const f = await fixture(t, 'thinking');
  f.setActive(true);
  f.submit();
  await wait(20);
  assert.equal(f.count(), 0);
  assert.equal(await f.guard({type:'text'}), undefined);
  f.setActive(false);
  f.submit();
  await wait(20);
  assert.equal(f.count(), 1);
});

test('a conflicting existing draft prevents submission', async t => {
  const f = await fixture(t, 'thinking');
  f.controls()[0].click();
  await wait(30);
  f.setSnapshot('different draft');
  f.submit();
  f.paste();
  await wait(260);
  assert.equal(f.count(), 0);
});

test('opt-in and repeated submit wait for a matching paste, once per question', async t => {
  const f = await fixture(t);
  assert.deepEqual(f.calls, []);
  f.controls()[0].click();
  await wait(30);
  assert.equal(f.d.activeElement, f.editor());
  f.submit();
  f.submit();
  await wait(40);
  assert.equal(f.count(), 0);
  f.paste();
  await wait(200);
  assert.equal(f.count(), 1);
  assert.deepEqual(f.calls, ['start', 'stop', 'result']);
  f.question();
  await wait(240);
  assert.equal(f.calls.filter(c => c === 'start').length, 2);
});
for (const scenario of ['mismatch', 'cancel', 'missing', 'changed', 'blur', 'review', 'abort', 'overwritten']) {
  test(scenario + ' keeps the answer open', async t => {
    const f = await fixture(t, 'thinking', ['mismatch', 'cancel'].includes(scenario) ? scenario : 'match');
    f.controls()[0].click();
    await wait(30);
    if (scenario === 'review') f.controls()[1].click();
    else f.editor().dispatchEvent(new f.w.KeyboardEvent('keydown', { key:'Enter', bubbles:true, cancelable:true }));
    if (scenario === 'abort') f.controller.abort();
    if (scenario === 'changed') f.question();
    if (scenario === 'blur') f.w.dispatchEvent(new f.w.Event('blur'));
    if (scenario !== 'missing') f.paste();
    if (scenario === 'overwritten') f.editor().textContent = 'Unexpected edit My spoken answer ';
    await wait(600);
    assert.equal(f.count(), 0);
    assert.equal(f.calls.filter(c => c === 'stop').length, 1);
  });
}
test('empty text answer can finish and submit only after the host enables it', async t => {
  const f = await fixture(t);
  const send = f.d.querySelector('button[type=submit]');
  send.disabled = true;
  f.controls()[0].click();
  await wait(30);
  assert.equal(send.disabled, false);
  f.submit();
  f.paste();
  await wait(260);
  assert.equal(f.deliveries[0].answer.text, 'My spoken answer ');
  assert.equal(f.count(), 1);
});

test('native Enter keeps typed text and adds repeated spoken words exactly once', async t => {
  const f = await fixture(t);
  f.editor().textContent = 'My spoken answer ';
  f.controls()[0].click();
  await wait(30);
  f.editor().dispatchEvent(new f.w.KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
  f.paste();
  await wait(260);
  assert.equal(f.count(), 1);
  assert.equal(f.deliveries[0].answer.text, 'My spoken answer My spoken answer ');
});

for (const mode of ['answer','thinking']) {
  for (const problem of ['start','stop','result','missing paste','double paste','edit','pointer','different question','cancel and restart','late start error','delayed result']) {
    test(mode + ' / ' + problem, async t => {
      const f = await fixture(t,mode);
      const late = Promise.withResolvers();
      if (problem === 'late start error') f.overrides.start = () => late.promise;
      if (['start','stop','result'].includes(problem)) f.overrides[problem] = () => { throw Error('simulated failure'); };
      if (problem === 'delayed result') f.overrides.result = () => {
        delete f.overrides.result;
        return { ready:false };
      };
      f.controls()[0].click();
      await wait(10);
      if (problem === 'start') {
        delete f.overrides.start;
        f.controls()[0].click();
        f.controls()[0].click();
        await wait(15);
        assert.equal(f.controls()[1].hidden,false);
        return;
      }
      if (problem !== 'late start error') f.submit();
      if (problem === 'cancel and restart' || problem === 'late start error') {
        f.editor().dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Escape', bubbles:true}));
        delete f.overrides.start;
        f.controls()[0].click();
        f.controls()[0].click();
        await wait(10);
        assert.equal(f.controls()[1].hidden,false);
        if (problem === 'late start error') late.reject(Error('old request'));
        await wait(210);
        assert.equal(f.controls()[1].hidden,false,'new recording must survive old callback');
        assert.equal(f.count(),0);
        return;
      }
      if (problem !== 'missing paste') f.paste();
      if (problem === 'double paste') f.paste();
      if (problem === 'edit') f.editor().textContent += 'edited';
      if (problem === 'pointer') f.editor().dispatchEvent(new f.w.Event('pointerdown',{bubbles:true}));
      if (problem === 'different question') f.question();
      await wait(560);
      assert.equal(f.count(), Number(problem === 'delayed result'));
      assert.equal(f.controls()[0].disabled,false);
    });
  }
}

test('24 successive questions with repeated submits and DOM changes', async t => {
  const f = await fixture(t);
  for (let i=0;i<24;i++) {
    const mode = i%2 ? 'thinking' : 'answer';
    if (i) f.question(mode);
    else f.controls()[0].click();
    await wait(240);
    for (let j=0;j<10;j++) f.d.querySelector('main').append(f.d.createElement('span'));
    for (let j=0;j<5;j++) f.submit();
    f.paste();
    await wait(220);
    assert.equal(f.count(),i+1);
    assert.equal(f.deliveries[i][mode].text.trim(),'My spoken answer');
    for (const name of ['start','stop','result']) assert.equal(f.calls.filter(c=>c===name).length,i+1);
  }
});

for (const mode of ['answer','thinking']) {
  for (const scenario of ['auto','manual','manual during stop','dismissed','superseded','wrong transcript']) {
    test('integrated ' + mode + ' / ' + scenario, async t => {
      const f = await fixture(t,mode);
      const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'wispr-integrated-'));
      const folder = path.join(tmp,'Wispr Flow');
      fs.mkdirSync(folder);
      fs.writeFileSync(path.join(folder,'config.json'),JSON.stringify({prefs:{user:{shortcuts:{'162+32+91':'popo'}}}}));
      const db = new (require('node:sqlite').DatabaseSync)(path.join(folder,'flow.sqlite'));
      t.after(()=>{db.close(); fs.rmSync(tmp,{recursive:true});});
      db.exec('CREATE TABLE History(timestamp TEXT,status TEXT,duration REAL,pastedText TEXT,formattedText TEXT)');
      const begin = () => db.prepare('INSERT INTO History(timestamp) VALUES(?)').run(new Date().toISOString());
      function complete() {
        const dismissed = scenario === 'dismissed';
        db.prepare('UPDATE History SET status=?,duration=2,pastedText=? WHERE rowid=1')
          .run(dismissed?'dismissed':'formatted',dismissed?null:scenario==='wrong transcript'?'Other words':'My spoken answer');
        if (!dismissed) f.paste();
        if (scenario === 'superseded') begin();
      }
      let toggles = 0;
      const fake = () => {};
      fake[require('node:util').promisify.custom] = async () => {
        if (++toggles === 1) begin();
        else complete();
      };
      const backend = {};
      const api = {};
      const source = fs.readFileSync(path.join(__dirname,'dist/backend.cjs'),'utf8');
      new Function('exports','require','process','__dirname',source)(backend,
        id => id==='node:child_process'?{execFile:fake}:require(id),
        {platform:'win32',env:{APPDATA:tmp}},__dirname);
      backend.activate({handle:(key,handler)=>api[key]=handler});
      Object.assign(f.overrides,api);
      f.controls()[0].click();
      for(let i=0;i<60 && f.controls()[1].hidden;i++) await wait(20);
      assert.equal(f.controls()[1].hidden,false);
      assert.equal(api['recording-state']().active,true);
      if (scenario==='manual') {complete(); await wait(20);}
      f.submit();
      f.submit();
      if (scenario==='manual during stop') {await wait(80); complete();}
      for(let i=0;i<140 && f.controls()[0].disabled;i++) await wait(20);
      assert.equal(f.controls()[0].disabled,false);
      assert.equal(toggles,scenario.startsWith('manual')?1:2);
      assert.equal(f.count(),Number(['auto','manual','manual during stop'].includes(scenario)));
      if(f.count()) assert.equal(f.deliveries[0][mode].text.trim(),'My spoken answer');
    });
  }
}

test('plugin preference persists across activation, question overrides stay temporary', async t => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'wispr-pref-'));
  t.after(()=>fs.rmSync(dir,{recursive:true}));
  function load() {
    const api = {};
    require('./dist/backend.cjs').activate({dataDirectory:dir,handle:(name,fn)=>api[name]=fn});
    return api;
  }
  const open = () => fixture(t,'answer','match',load());
  const first = await open();
  assert.equal(first.setting().value,false);
  await first.setting().onChange(true);
  assert.equal(first.setting().value,true);
  assert.deepEqual(first.calls,[]);
  first.question();
  await wait(240);
  assert.deepEqual(first.calls,['start']);
  const second = await open();
  await wait(220);
  assert.deepEqual(second.calls,['start']);
  second.controls()[0].click();
  assert.equal(second.setting().value,true);
  const third = await open();
  await wait(220);
  assert.deepEqual(third.calls,['start']);
  await third.setting().onChange(false);
  assert.deepEqual(third.calls,['start']);
  assert.equal(third.controls()[1].hidden,false);
  const fourth = await open();
  assert.equal(fourth.setting().value,false);
  assert.deepEqual(fourth.calls,[]);
  assert.throws(()=>load()['set-auto-wispr']({autoWispr:'true'}));
});

test('unreadable preferences leave automatic recording off', async t => {
  const f = await fixture(t,'answer','match',{'get-settings':()=>{throw Error('read failed')}});
  assert.equal(f.setting().value,false);
  assert.deepEqual(f.calls,[]);
});

for (const scenario of ['focus','modal','draft','remount','escape','uncertain','disabled','submit']) {
  test('launch with restored question / '+scenario, async t => {
    const f=await fixture(t,'thinking','match',{background:true,'get-settings':()=>({autoWispr:true})});
    await wait(190);
    assert.deepEqual(f.calls,[]);
    if(scenario==='modal') f.d.body.insertAdjacentHTML('beforeend','<dialog open></dialog>');
    if(scenario==='uncertain') f.setUncertain(true);
    f.d.hasFocus=()=>true;
    for(let i=0;i<4;i++) f.w.dispatchEvent(new f.w.Event('focus'));
    await wait(55);
    if(scenario==='draft') f.editor().textContent='Restored draft';
    if(scenario==='escape') f.editor().dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    if(scenario==='disabled') f.controls()[0].click();
    if(scenario==='submit') f.submit();
    if(scenario==='remount') f.editor().replaceWith(f.editor().cloneNode());
    if(scenario==='modal') {
      await wait(200);
      assert.deepEqual(f.calls,[]);
      f.d.querySelector('dialog').removeAttribute('open');
    }
    await wait(250);
    assert.deepEqual(f.calls,['draft','escape','disabled','submit'].includes(scenario)?[]:['start']);
    if(scenario==='uncertain'){
      assert.equal(f.controls()[0].textContent,'Auto Wispr paused');
      assert.match(f.controls()[2].textContent,/start Wispr/);
      f.controls()[2].click();
      await wait(30);
      assert.deepEqual(f.calls,['start','reset-recording','start']);
      assert.equal(f.controls()[1].hidden,false);
    }
  });
}
