const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { setTimeout: wait } = require('node:timers/promises');
const code = fs.readFileSync(path.join(__dirname, '../dist/main.js'), 'utf8');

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
  const accepted = [];
  const guard = input => hook.intercept(input, { signal: controller.signal, onAccepted: fn => accepted.push(fn) });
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
    .replace('Date.now() + 30000', 'Date.now() + 450')
    .replace('const pasteGraceMs = 1500', 'const pasteGraceMs = 120')
    .replaceAll('Date.now() + 350', 'Date.now() + 60') + '\nactivate');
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
  return { accepted, setting: () => schema.rows[0], overrides, w, d, question, calls, controls, submit, paste, editor, count: () => deliveries.length, deliveries, controller,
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
test('abort keeps the answer open', async t => {
  const f = await fixture(t, 'thinking', 'match');
  f.controls()[0].click();
  await wait(30);
  f.editor().dispatchEvent(new f.w.KeyboardEvent('keydown', { key:'Enter', bubbles:true, cancelable:true }));
  f.controller.abort();
  f.paste();
  await wait(600);
  assert.equal(f.count(), 0);
  assert.equal(f.calls.filter(c => c === 'stop').length, 1);
});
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
    // The recorder starts after a render frame and a debounce. Under load a
    // fixed sleep can submit five times while the fixture is still idle.
    const deadline = Date.now() + 2500;
    while (!f.d.querySelector('[data-wispr-controls]')?.textContent.includes('Wispr started') && Date.now() < deadline)
      await wait(20);
    assert.equal(f.calls.filter(name => name === 'start').length, i + 1);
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
  for (const scenario of ['auto','manual','manual during stop','dismissed','superseded','wrong transcript','history only','blocked once','uncertain delivery','manual on retry']) {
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
        if (scenario === 'history only') {
          db.exec("UPDATE History SET formattedText=pastedText,pastedText=NULL");
        } else if (!dismissed) f.paste();
        if (scenario === 'superseded') begin();
      }
      let toggles = 0;
      const fake = () => {};
      fake[require('node:util').promisify.custom] = async () => {
        if (++toggles === 1) begin();
        else if (toggles === 2 && ['blocked once','manual on retry'].includes(scenario)) {
          if (scenario === 'manual on retry') complete();
          throw Object.assign(Error('no keys sent'), {code:12});
        } else {
          complete();
          if (scenario === 'uncertain delivery') throw Object.assign(Error('unknown'), {code:1});
        }
      };
      const backend = {};
      const api = {};
      const source = fs.readFileSync(path.join(__dirname,'../dist/backend.cjs'),'utf8');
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
      assert.equal(toggles,scenario==='blocked once'?3:['manual','manual during stop'].includes(scenario)?1:2);
      assert.equal(f.count(),Number(['auto','manual','manual during stop','blocked once','history only','uncertain delivery','manual on retry'].includes(scenario)));
      if(f.count()) assert.equal(f.deliveries[0][mode].text.trim(),'My spoken answer');
    });
  }
}

test('plugin preference persists across activation, question overrides stay temporary', async t => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'wispr-pref-'));
  t.after(()=>fs.rmSync(dir,{recursive:true}));
  function load() {
    const api = {};
    require('../dist/backend.cjs').activate({dataDirectory:dir,handle:(name,fn)=>api[name]=fn});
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

for (const mode of ['answer','thinking']) {
  for (const scenario of ['focus storm','late','conflict','retry stop','retry manual','no focus','draft recovery','review recovery','cancel retry']) {
    test('recovery / '+mode+' / '+scenario, async t => {
      const f=await fixture(t,mode);
      const text='Recovered words';
      const ready={ready:true,transcript:text,digests:[crypto.createHash('sha256').update(text).digest('hex')]};
      let attempts=0, available=scenario!=='late';
      f.overrides.result=()=>available?ready:{ready:false};
      f.overrides.stop=()=>{
        attempts++;
        if (scenario==='retry stop' && attempts<=5 || scenario==='cancel retry') return {retry:true};
        return {ok:true,manual:scenario==='retry manual'};
      };
      if(scenario==='draft recovery') f.editor().textContent='Typed prefix';
      f.controls()[0].click();
      await wait(20);
      if (scenario==='review recovery') f.controls()[1].click();
      else f.submit();
      if (scenario==='cancel retry') f.editor().dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
      if (scenario==='focus storm' || scenario==='no focus') {
        for(let i=0;i<8;i++) {
          f.d.hasFocus=()=>false;
          f.w.dispatchEvent(new f.w.Event('blur'));
          await wait(12);
          f.d.hasFocus=()=>true;
          f.w.dispatchEvent(new f.w.Event('focus'));
        }
        if(scenario==='no focus') f.d.hasFocus=()=>false;
      }
      if(scenario==='conflict') f.editor().textContent='My own edit';
      await wait(650);
      if(['late','retry stop','no focus'].includes(scenario)){
        assert.equal(f.count(),0);
        f.d.hasFocus=()=>true;
        available=true;
        f.submit();
        await wait(350);
      }
      assert.equal(attempts,scenario==='retry stop'?6:1);
      if(scenario==='cancel retry'||scenario==='conflict'||scenario==='review recovery'){
        assert.equal(f.count(),0);
        if(scenario==='conflict'){
          assert.equal(f.editor().textContent,'My own edit');
          assert.equal(f.d.querySelector('[data-wispr-controls] textarea').value,text);
        }
        if(scenario==='review recovery') assert.equal(f.editor().textContent,text);
      }else{
        assert.equal(f.count(),1);
        assert.equal(f.deliveries[0][mode].text,(scenario==='draft recovery'?'Typed prefix ':'')+text);
      }
    });
  }
}

test('reopening a bookmark requires explicit review and leaves new question untouched', async t => {
  const f=await fixture(t,'answer','match',{'get-settings':()=>({recoveryKey:'older'})});
  f.overrides['recover-recording']=({key})=>({transcript:key==='older'?'Earlier speech':'Wrong'});
  f.overrides['forget-recording']=()=>({ok:true});
  f.editor().textContent='Current draft';
  assert.deepEqual(f.calls,[]);
  f.controls()[3].click();
  await wait(15);
  assert.equal(f.d.querySelector('[data-wispr-controls] textarea').value,'Earlier speech');
  assert.equal(f.editor().textContent,'Current draft');
  assert.equal(f.count(),0);
  f.controls()[4].click();
  assert.equal(f.controls()[3].hidden,true);
  assert.equal(f.d.querySelector('[data-wispr-controls] textarea').value,'');
});

test('bookmark stays available until the host accepts the answer', async t => {
  const f=await fixture(t);
  f.overrides.stop=()=>({ok:true,key:'current'});
  f.overrides['forget-recording']=()=>({ok:true});
  f.controls()[0].click();
  await wait(10);
  f.submit();
  f.paste();
  await wait(270);
  assert.equal(f.count(),1);
  assert.equal(f.controls()[3].hidden,false);
  assert.equal(f.accepted.length,1);
  f.accepted[0]();
  assert.equal(f.controls()[3].hidden,true);
  assert.equal(f.calls.at(-1),'forget-recording');
});

for (const mode of ['answer','thinking']) {
  for (const stage of ['starting','listening','waiting','closed']) {
    test('scroll collapse / '+mode+' / '+stage, async t => {
      const f=await fixture(t,mode);
      const dock=f.d.querySelector('[data-testid="question-dock"]');
      const wrapper=f.d.createElement('div');
      dock.before(wrapper);
      wrapper.append(dock);
      const collapse=()=>{
        wrapper.className='invisible h-0 overflow-hidden';
        wrapper.style.visibility='hidden';
      };
      const expand=()=>{
        wrapper.className='dock-variant';
        wrapper.style.visibility='visible';
      };
      const late=Promise.withResolvers();
      if(stage==='starting') f.overrides.start=()=>late.promise;
      f.controls()[0].click();
      await wait(35);
      if(stage==='waiting') { f.submit(); f.paste(); }
      collapse();
      await wait(55);
      if(stage==='starting') late.resolve({token:'owned'});
      await wait(stage==='waiting'?140:30);
      assert.equal(f.count(),0);
      if(stage==='closed'){
        f.question();
        await wait(70);
        assert.equal(f.controls()[0].getAttribute('aria-pressed'),'false');
        assert.deepEqual(f.calls,['start']);
        return;
      }
      expand();
      await wait(55);
      assert.equal(f.controls()[0].getAttribute('aria-pressed'),'true');
      if(stage!=='waiting'){
        assert.equal(f.controls()[1].hidden,false);
        collapse();
        await wait(45);
        expand();
        await wait(45);
        f.submit();
        f.paste();
      }
      await wait(280);
      assert.equal(f.count(),1);
      assert.equal(f.deliveries[0][mode].text.trim(),'My spoken answer');
      for(const name of ['start','stop']) assert.equal(f.calls.filter(c=>c===name).length,1);
    });
  }
}

for(const scenario of ['silent selection','silent typed','empty text','possible speech','late words']) {
  test('zero words / '+scenario, async t=>{
    const mode=['silent typed','empty text'].includes(scenario)?'answer':'thinking';
    const f=await fixture(t,mode);
    if(scenario==='silent typed') f.editor().textContent='Typed answer';
    f.controls()[0].click();
    await wait(25);
    let polls=0;
    f.overrides.result=()=>{
      if(scenario==='late words' && ++polls===2) {
        f.paste();
        return {ready:true,digests:[crypto.createHash('sha256').update('My spoken answer').digest('hex')]};
      }
      return scenario==='late words' ? {ready:false} : {empty:true,silent:scenario!=='possible speech'};
    };
    f.submit();
    if(scenario==='late words') await wait(230);
    await wait(260);
    if(scenario==='possible speech'){
      assert.equal(f.count(),0);
      f.submit();
      await wait(30);
    }
    assert.equal(f.count(),scenario==='empty text'?0:1);
    assert.equal(f.calls.filter(n=>n==='stop').length,1);
    if(scenario==='empty text') assert.equal(f.d.querySelector('button[type=submit]').disabled,true);
    if(scenario==='late words') assert.equal(f.deliveries[0].thinking.text.trim(),'My spoken answer');
    if(scenario==='silent typed') assert.equal(f.deliveries[0].answer.text,'Typed answer');
  });
}
for (const mode of ['answer','thinking']) {
  for (const scenario of ['late insertion','no event','prefix','edited','wrong words','wrong prefix','edited while waiting','dismissed']) {
    test('manual verification / '+mode+' / '+scenario, async t => {
      const f=await fixture(t,mode,'manual');
      const prefix=['prefix','wrong prefix'].includes(scenario)?'Typed first. ':'';
      f.editor().textContent=prefix;
      f.controls()[0].click();
      await wait(15);
      f.overrides.result=()=>scenario==='dismissed'?{cancelled:true}:{
        ready:true, transcript:'My spoken answer ',
        digests:[crypto.createHash('sha256').update('My spoken answer').digest('hex')]
      };
      if(['late insertion','edited'].includes(scenario)){
        const e=new f.w.Event('paste',{bubbles:true});
        Object.defineProperty(e,'clipboardData',{value:{getData:()=> 'My spoken answer '}});
        f.editor().dispatchEvent(e);
        await Promise.resolve(); // browser may run microtasks before target paste handling
      }
      f.editor().textContent=(scenario==='wrong prefix'?'Replaced. ':prefix)+
        (scenario==='wrong words'?'Other words':'My spoken answer');
      if(scenario==='edited'){
        await wait(15);
        f.editor().textContent='My deliberate edit';
      }
      f.submit();
      if(scenario==='edited while waiting') f.editor().textContent='New edit';
      await wait(250);
      const allowed=['late insertion','no event','prefix','edited'].includes(scenario);
      assert.equal(f.count(),Number(allowed));
      if(allowed) assert.equal(f.deliveries[0][mode].text,f.editor().textContent);
      assert.deepEqual(f.calls,['start','stop','result']);
    });
  }
}

for (const scenario of [
  'typing only','typed before start','typed while listening','typed then silence',
  'typed then uncertain silence','edited after paste','typed after Submit',
  'typed during processing','manual paste with prefix','manual exact without event',
  'missing paste','manual missing paste','typed after review','math and line breaks',
  'deleted before Submit','multiple edits','selection and confidence','Shift Enter',
  'no trailing space','edited while idle check pending'
]) {
  test('Thinking typing / '+scenario, async t=>{
    const manual=scenario.startsWith('manual')||scenario==='edited after paste';
    const f=await fixture(t,'thinking',manual?'manual':'match');
    const box=f.editor();
    const speech='My spoken answer ';
    const prefix='I chose C because ';
    function type(text,replace=false) {
      const inputType=replace?'insertReplacementText':'insertText';
      const event=name=>new f.w.InputEvent(name,{bubbles:true,cancelable:name==='beforeinput',inputType,data:text});
      if(box.dispatchEvent(event('beforeinput'))){
        box.textContent=(replace?'':box.textContent)+text;
        box.dispatchEvent(event('input'));
      }
    }
    const expectSent=text=>{
      assert.equal(f.count(),1);
      assert.equal(f.deliveries[0].thinking.text,text);
    };
    if(scenario==='typing only'||scenario==='edited while idle check pending'){
      type(prefix);
      f.submit();
      if(scenario==='edited while idle check pending') type('late correction');
      await wait(25);
      // LearnHarness saves post-click edits separately from the outgoing snapshot.
      expectSent(prefix);
      if(scenario==='edited while idle check pending') assert.equal(box.textContent,prefix+'late correction');
      assert.deepEqual(f.calls,[]);
      return;
    }
    if(scenario==='typed before start') type(prefix);
    f.controls()[0].click();
    await wait(20);
    if(scenario==='Shift Enter'){
      box.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Enter',shiftKey:true,bubbles:true}));
      assert.deepEqual(f.calls,['start']);
      assert.equal(f.count(),0);
      return;
    }
    if(scenario!=='typed before start'&&scenario!=='manual exact without event') type(prefix);
    if(scenario==='math and line breaks') type('x\u00b2 + y\u00b2 = 1\n\u03bb > 0\n');
    if(scenario==='no trailing space') type('My reason.',true);
    if(scenario==='deleted before Submit') type('',true);
    if(scenario==='multiple edits'){
      type('Wrong',true);
      type('Updated reason: ',true);
    }
    const before=box.textContent;
    if(scenario.includes('silence')) {
      f.overrides.result=()=>({empty:true,silent:scenario==='typed then silence'});
      f.submit();
      await wait(245);
      if(scenario.includes('uncertain')){
        assert.equal(f.count(),0);
        f.submit();
        await wait(20);
      }
      expectSent(before);
      return;
    }
    if(scenario==='selection and confidence'){
      const answer=Object.freeze({values:['C'],confidence:90});
      const request=f.guard(Object.freeze({type:'answer',answer,thinking:Object.freeze({text:before})}));
      f.paste();
      const output=await request;
      assert.equal(output.answer,answer);
      assert.equal(output.thinking.text,before+speech);
      return;
    }
    if(scenario.includes('missing paste')||scenario==='manual exact without event'){
      f.overrides.result=()=>({ready:true,transcript:speech,digests:[crypto.createHash('sha256').update(speech.trim()).digest('hex')]});
      if(scenario==='manual exact without event') type(speech);
      f.submit();
      await wait(365);
      if(scenario==='manual missing paste'){
        assert.equal(f.count(),0);
        assert.equal(box.textContent,before);
        assert.equal(f.d.querySelector('[data-wispr-controls] textarea').value,speech);
      }else expectSent(before+(manual?speech:speech.trim()));
      return;
    }
    if(manual){
      f.paste();
      await wait(25);
      if(scenario==='edited after paste') type('Edited conclusion.');
      f.submit();
      await wait(245);
      expectSent(before+speech+(scenario==='edited after paste'?'Edited conclusion.':''));
      return;
    }
    if(scenario==='typed after review') f.controls()[1].click();
    else f.submit();
    if(scenario==='typed after Submit') type('Late change. ');
    f.paste();
    if(scenario==='typed during processing') type('More text.');
    await wait(245);
    if(['typed after Submit','typed during processing','typed after review'].includes(scenario)){
      assert.equal(f.count(),0);
      assert.equal(box.textContent,before+(scenario==='typed after Submit'?'Late change. ':'')+speech+(scenario==='typed during processing'?'More text.':''));
      if(scenario==='typed after review') type('Reviewed.');
      f.submit();
      await wait(20);
      expectSent(box.textContent);
    }else if(scenario==='no trailing space'){
      // Preserve exact text from the editor. Automatic word spacing is an open UX issue.
      assert.equal(box.textContent,before+speech);
      expectSent(box.textContent);
    }else expectSent(before+speech);
    assert.equal(f.calls.filter(c=>c==='stop').length,1);
  });
}
test('automatic choice dictation keeps the row focused until stop', async t => {
  const f = await fixture(t, 'thinking', 'match', { 'get-settings': () => ({autoWispr:true}) });
  const row = f.d.createElement('button');
  f.d.querySelector('main').append(row);
  row.focus();
  await wait(300);
  assert.ok(f.calls.includes('start'));
  assert.equal(f.d.activeElement, row);
  f.submit();
  await wait(45);
  assert.ok(f.calls.includes('stop'));
  assert.equal(f.d.activeElement, f.editor());
  f.paste();
  await wait(220);
  assert.equal(f.count(), 1);
});
test('clicking disabled Submit again while waiting does not interrupt submission', async t => {
  const f = await fixture(t, 'answer', 'match', { 'get-settings': () => ({ autoWispr: true }) });
  await wait(220);
  const btn = f.d.querySelector('button[type=submit]');
  f.submit();
  await wait(40);
  btn.disabled = true;
  btn.dispatchEvent(new f.w.Event('pointerdown', { bubbles: true }));
  f.paste();
  await wait(220);
  assert.equal(f.count(), 1);
  assert.equal(f.calls.filter(c => c === 'stop').length, 1);
});
test('paste wakes result polling immediately without waiting for the 160ms interval', async t => {
  const f = await fixture(t, 'answer', 'match', { 'get-settings': () => ({ autoWispr: true }) });
  await wait(220);
  f.submit();
  await wait(25);
  const t0 = Date.now();
  f.paste();
  await wait(70);
  assert.equal(f.count(), 1, 'should finish well before the 160ms poll timer');
  assert.ok(Date.now() - t0 < 140);
});

async function customFixture(t, options = {}) {
  const dom = new JSDOM('<main></main>', { pretendToBeVisual: true, runScripts: 'outside-only' });
  const w = dom.window;
  const d = w.document;
  w.HTMLElement.prototype.getClientRects = () => [{}];
  d.hasFocus = () => !options.background;
  Object.defineProperty(w, 'crypto', { value: crypto.webcrypto });
  w.TextEncoder = TextEncoder;
  if (options.locks) Object.defineProperty(w.navigator, 'locks', { value: options.locks, configurable: true });
  if (options.html) d.querySelector('main').innerHTML = options.html;

  const calls = [];
  const overrides = options.overrides ? { ...options.overrides } : {};
  let hook = null;
  let refreshCount = 0;
  let registeredSettings = null;
  let unregisterSettingsCalls = 0;
  const accepted = [];
  const controller = new AbortController();

  const activate = w.eval(code.replace('export async function activate', 'async function activate')
    .replace('!event.isTrusted || !q.editor.contains', 'false || !q.editor.contains')
    .replace('Date.now() + 30000', 'Date.now() + 450')
    .replace('const pasteGraceMs = 1500', 'const pasteGraceMs = 120')
    .replaceAll('Date.now() + 350', 'Date.now() + 60') + '\nactivate');

  let currentAuto = options.autoWispr === true;
  const ctx = {
    registerSettings(value) {
      registeredSettings = value;
      if (typeof value === 'function') {
        return () => { unregisterSettingsCalls++; };
      }
      return {
        update(next) { registeredSettings = next; },
        dispose() { registeredSettings = null; unregisterSettingsCalls++; },
      };
    },
    registerSubmissionInterceptor(definition) {
      hook = definition;
      return () => { hook = null; };
    },
    refreshSubmissions() {
      refreshCount++;
      options.onRefresh?.(hook, d);
    },
    call: async (name, input) => {
      calls.push(name);
      if (overrides[name]) return overrides[name](input);
      if (name === 'get-settings') return { autoWispr: currentAuto };
      if (name === 'set-auto-wispr') {
        currentAuto = input.autoWispr === true;
        return { autoWispr: currentAuto };
      }
      if (name === 'recording-state') return { active: false, uncertain: false };
      if (name === 'start') return { token: 'owned' };
      if (name === 'stop') return { ok: true, manual: false };
      if (name === 'result') {
        const text = options.spokenText ?? 'My spoken answer';
        return { ready: true, digests: [crypto.createHash('sha256').update(text).digest('hex')] };
      }
      return {};
    },
  };
  if (options.ui) ctx.ui = options.ui;

  const dispose = await activate(ctx);
  t.after(() => { dispose(); w.close(); });

  function pasteInto(el, text = 'My spoken answer ') {
    const event = new w.Event('paste', { bubbles: true });
    Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } });
    el.dispatchEvent(event);
    el.textContent += text;
  }

  return {
    w, d, calls, overrides, accepted, controller, dispose, pasteInto,
    hook: () => hook,
    refreshCount: () => refreshCount,
    registeredSettings: () => registeredSettings,
    unregisterSettingsCalls: () => unregisterSettingsCalls,
    controls: () => [...d.querySelectorAll('[data-wispr-controls] button')],
    guard: input => hook.intercept(input, { signal: controller.signal, onAccepted: fn => accepted.push(fn) }),
  };
}

test('settings custom mount renders Check Wispr setup with pass, fail, RPC error, live toggle, and cleanup', async t => {
  let rowsProps = null;
  let rowsDisposed = 0;
  let buttonDisposed = 0;
  let buttonProps = null;
  let buttonEl = null;

  const ui = {
    mountSettingsRows(container, schema) {
      rowsProps = schema;
      const el = container.ownerDocument.createElement('div');
      el.dataset.testid = 'mock-settings-rows';
      el.textContent = schema.rows[0].label + ':' + schema.rows[0].value;
      container.append(el);
      return {
        update(next) {
          rowsProps = next;
          el.textContent = next.rows[0].label + ':' + next.rows[0].value;
        },
        dispose() { rowsDisposed++; el.remove(); },
      };
    },
    mountButton(container, props) {
      buttonProps = { ...props };
      buttonEl = container.ownerDocument.createElement('button');
      buttonEl.type = 'button';
      buttonEl.textContent = props.label;
      buttonEl.disabled = Boolean(props.disabled);
      buttonEl.onclick = () => buttonProps.onClick();
      container.append(buttonEl);
      return {
        update(partial) {
          buttonProps = { ...buttonProps, ...partial };
          buttonEl.textContent = buttonProps.label;
          buttonEl.disabled = Boolean(buttonProps.disabled);
        },
        dispose() { buttonDisposed++; buttonEl.remove(); },
      };
    },
  };

  let setupResponse = {
    ok: true,
    shortcutLabel: 'Ctrl + Win + Space',
    checks: [
      { id: 'platform-helper', label: 'Windows shortcut helper', ok: true, detail: 'Helper ready.' },
      { id: 'wispr-running', label: 'Wispr Flow running', ok: true, detail: 'Wispr Flow is running.' },
      { id: 'wispr-shortcut', label: 'Hands-free shortcut', ok: true, detail: 'Detected: Ctrl + Win + Space' },
      { id: 'wispr-history', label: 'Local history database', ok: true, detail: 'Local history database is readable.' },
    ],
  };

  const f = await customFixture(t, {
    ui,
    overrides: {
      'check-setup': async () => {
        if (setupResponse instanceof Error) throw setupResponse;
        return setupResponse;
      },
    },
  });

  const mountFn = f.registeredSettings();
  assert.equal(typeof mountFn, 'function', 'custom settings should register a mount function');

  const container = f.d.createElement('div');
  f.d.body.append(container);
  const mountController = new f.w.AbortController();
  const cleanup = mountFn(container, mountController.signal);
  assert.equal(rowsProps.rows[0].label, 'Auto Wispr on startup');
  assert.equal(rowsProps.rows[0].value, false);
  assert.equal(buttonEl.textContent, 'Check Wispr setup');

  // Toggle updates mounted settings rows live
  await rowsProps.rows[0].onChange(true);
  assert.equal(rowsProps.rows[0].value, true);
  assert.equal(container.querySelector('[data-testid="mock-settings-rows"]').textContent, 'Auto Wispr on startup:true');

  // Pass state (all 4 checks)
  await buttonProps.onClick();
  const passItems = [...container.querySelectorAll('[data-wispr-setup] li')];
  assert.equal(passItems.length, 4);
  assert.match(container.querySelector('[data-wispr-setup] [role="status"]').textContent, /All checks passed \(Ctrl \+ Win \+ Space\)/);
  assert.ok(passItems.every(li => li.dataset.checkOk === 'true' && li.textContent.includes('Pass')));
  assert.ok(passItems[2].textContent.includes('Detected: Ctrl + Win + Space'));

  // Fail state (mix of pass and action needed)
  setupResponse = {
    ok: false,
    shortcutLabel: null,
    checks: [
      { id: 'platform-helper', label: 'Windows shortcut helper', ok: true, detail: 'Helper ready.' },
      { id: 'wispr-running', label: 'Wispr Flow running', ok: false, detail: 'Start Wispr Flow first.' },
      { id: 'wispr-shortcut', label: 'Hands-free shortcut', ok: false, detail: 'Set a Hands-Free shortcut.' },
      { id: 'wispr-history', label: 'Local history database', ok: true, detail: 'Local history database is readable.' },
    ],
  };
  await buttonProps.onClick();
  const failItems = [...container.querySelectorAll('[data-wispr-setup] li')];
  assert.equal(failItems.length, 4);
  assert.match(container.querySelector('[data-wispr-setup] [role="status"]').textContent, /Action needed/);
  assert.equal(failItems[0].dataset.checkOk, 'true');
  assert.match(failItems[0].textContent, /Pass/);
  assert.equal(failItems[1].dataset.checkOk, 'false');
  assert.match(failItems[1].textContent, /Action needed/);
  assert.match(failItems[1].textContent, /Start Wispr Flow first\./);

  // RPC error state
  setupResponse = new Error('Backend timeout');
  await buttonProps.onClick();
  assert.equal(container.querySelector('[data-wispr-setup] ul').hidden, true);
  assert.match(container.querySelector('[data-wispr-setup] [role="status"]').textContent, /Backend timeout/);
  assert.equal(buttonEl.disabled, false);

  // Signal abort cleans up handles and DOM
  mountController.abort();
  assert.equal(rowsDisposed, 1);
  assert.equal(buttonDisposed, 1);
  assert.equal(container.children.length, 0);
  // Idempotent cleanup
  cleanup();
  assert.equal(rowsDisposed, 1);
  assert.equal(buttonDisposed, 1);
});

test('settings falls back to schema registration when ctx.ui.mountSettingsRows is absent', async t => {
  const f = await customFixture(t, { ui: {} });
  const schema = f.registeredSettings();
  assert.equal(typeof schema, 'object');
  assert.equal(schema.rows[0].key, 'autoWispr');
  assert.equal(schema.rows[0].value, false);
  await schema.rows[0].onChange(true);
  assert.equal(f.registeredSettings().rows[0].value, true);
});

test('practice mode dock mounts controls without form, enables practice-send, and returns content channel', async t => {
  const f = await customFixture(t, {
    autoWispr: true,
    html: '<div data-testid="practice-dock" data-problem="p1"><div>' +
      '<div data-dock-scroll-area="">Problem statement</div>' +
      '<div data-testid="practice-thinking-field">' +
      '<div>YOUR THINKING</div>' +
      '<div contenteditable="true" data-file-path-input=""></div>' +
      '<div><button type="button" data-testid="practice-send" disabled>Submit thinking</button></div>' +
      '</div></div></div>',
    onRefresh(hook, d) {
      const btn = d.querySelector('[data-testid="practice-send"]');
      const ed = d.querySelector('[data-testid="practice-thinking-field"] [contenteditable="true"]');
      if (btn && ed) btn.disabled = !ed.textContent.trim() && !hook.hasPendingInput({ type: 'thinking' });
    },
  });

  await wait(240);
  const field = f.d.querySelector('[data-testid="practice-thinking-field"]');
  const editor = field.querySelector('[contenteditable="true"]');
  const sendBtn = field.querySelector('[data-testid="practice-send"]');

  assert.ok(field.contains(f.d.querySelector('[data-wispr-controls]')), 'controls mount inside practice-thinking-field');
  assert.deepEqual(f.calls.filter(c => c === 'start'), ['start']);
  assert.equal(f.hook().hasPendingInput({ type: 'thinking' }), true);
  assert.equal(sendBtn.disabled, false);

  const img = Object.freeze({ type: 'image', data: 'abc', mimeType: 'image/png' });
  const input = Object.freeze({
    type: 'thinking',
    content: Object.freeze({ text: '', images: Object.freeze([img]) }),
  });
  const pending = f.guard(input);
  await wait(30);
  // Clicking disabled practice-send while waiting must not interrupt submission
  sendBtn.disabled = true;
  sendBtn.dispatchEvent(new f.w.Event('pointerdown', { bubbles: true }));
  f.pasteInto(editor);
  const output = await pending;

  assert.ok(output, 'practice thinking submission should succeed');
  assert.equal(output.type, 'thinking');
  assert.equal(output.content.text, 'My spoken answer ');
  assert.equal(output.content.images, input.content.images);
  assert.deepEqual(f.calls.filter(c => ['start', 'stop', 'result'].includes(c)), ['start', 'stop', 'result']);
});

test('coding question (plugin-question-dock + .cm-editor) never auto-starts and submits only thinking channel', async t => {
  const f = await customFixture(t, {
    autoWispr: true,
    html: '<div data-testid="plugin-question-dock"><div class="dock-variant">' +
      '<div class="cm-editor"><div class="cm-content" contenteditable="true">function solve() {}</div></div>' +
      '<form><div data-testid="thinking-field">' +
      '<div>Your thinking</div>' +
      '<div contenteditable="true" data-file-path-input=""></div>' +
      '<div><button type="submit">Submit answer</button></div>' +
      '</div></form></div></div>',
  });

  const cmContent = f.d.querySelector('.cm-content');
  const thinkingEditor = f.d.querySelector('[data-testid="thinking-field"] [contenteditable="true"]');
  cmContent.focus();

  // Must NOT auto-start or steal focus from CodeMirror
  await wait(260);
  assert.deepEqual(f.calls.filter(c => c === 'start'), []);
  assert.equal(f.d.activeElement, cmContent);
  assert.equal(f.controls()[0].textContent, 'Start Wispr');
  assert.equal(f.hook().hasPendingInput({ type: 'plugin-question-answer' }), false);

  // Manual start targets YOUR THINKING, not .cm-editor
  f.controls()[0].click();
  await wait(30);
  assert.deepEqual(f.calls.filter(c => c === 'start'), ['start']);
  assert.equal(f.d.activeElement, thinkingEditor);
  assert.equal(f.controls()[1].hidden, false);

  const codeAnswer = Object.freeze({ language: 'python', code: 'return 42' });
  const answerImages = Object.freeze([]);
  const thinkingImages = Object.freeze([{ type: 'image', data: 'img', mimeType: 'image/png' }]);
  const readingThinking = Object.freeze({ text: 'prior note', images: Object.freeze([]) });
  const input = Object.freeze({
    type: 'plugin-question-answer',
    answer: codeAnswer,
    answerImages,
    thinking: Object.freeze({ text: '', images: thinkingImages }),
    readingThinking,
  });

  const pending = f.guard(input);
  await wait(30);
  f.pasteInto(thinkingEditor);
  const output = await pending;

  assert.ok(output);
  assert.equal(output.type, 'plugin-question-answer');
  assert.equal(output.answer, codeAnswer);
  assert.equal(output.answerImages, answerImages);
  assert.equal(output.readingThinking, readingThinking);
  assert.equal(output.thinking.text, 'My spoken answer ');
  assert.equal(output.thinking.images, thinkingImages);
  assert.equal(cmContent.textContent, 'function solve() {}');
  assert.deepEqual(f.calls.filter(c => ['start', 'stop', 'result'].includes(c)), ['start', 'stop', 'result']);
});

test('coding problem (plugin-problem-dock wrapping practice-dock + .cm-editor) never auto-starts and submits only thinking channel', async t => {
  const f = await customFixture(t, {
    autoWispr: true,
    html: '<div data-testid="plugin-problem-dock">' +
      '<div data-testid="practice-dock" data-problem="cp1"><div>' +
      '<div data-dock-scroll-area="">Write merge sort</div>' +
      '<div class="px-4 py-2"><div class="cm-editor"><div class="cm-content" contenteditable="true">def sort(xs): pass</div></div></div>' +
      '<div data-testid="practice-thinking-field">' +
      '<div>YOUR THINKING</div>' +
      '<div contenteditable="true" data-file-path-input=""></div>' +
      '<div><button type="button" data-testid="practice-send">Submit</button></div>' +
      '</div></div></div></div>',
  });

  const cmContent = f.d.querySelector('.cm-content');
  const thinkingEditor = f.d.querySelector('[data-testid="practice-thinking-field"] [contenteditable="true"]');
  cmContent.focus();

  // Must NOT auto-start and must NOT misidentify nested practice-dock as native thinking
  await wait(260);
  assert.deepEqual(f.calls.filter(c => c === 'start'), []);
  assert.equal(f.d.activeElement, cmContent);
  assert.equal(f.controls()[0].textContent, 'Start Wispr');
  assert.equal(f.hook().hasPendingInput({ type: 'thinking' }), false);
  assert.equal(f.hook().hasPendingInput({ type: 'plugin-problem-submission' }), false);

  // Manual start + submit returns plugin-problem-submission with only thinking updated
  f.controls()[0].click();
  await wait(30);
  assert.equal(f.d.activeElement, thinkingEditor);
  assert.equal(f.hook().hasPendingInput({ type: 'plugin-problem-submission' }), false);

  const codeSubmission = Object.freeze({ language: 'python', code: 'def sort(xs): return sorted(xs)' });
  const submissionImages = Object.freeze([]);
  const thinkingImages = Object.freeze([{ type: 'image', data: 'sketch', mimeType: 'image/png' }]);
  const input = Object.freeze({
    type: 'plugin-problem-submission',
    submission: codeSubmission,
    submissionImages,
    thinking: Object.freeze({ text: '', images: thinkingImages }),
  });

  const pending = f.guard(input);
  await wait(30);
  f.pasteInto(thinkingEditor);
  const output = await pending;

  assert.ok(output);
  assert.equal(output.type, 'plugin-problem-submission');
  assert.equal(output.submission, codeSubmission);
  assert.equal(output.submissionImages, submissionImages);
  assert.equal(output.thinking.text, 'My spoken answer ');
  assert.equal(output.thinking.images, thinkingImages);
  assert.equal(cmContent.textContent, 'def sort(xs): pass');
  assert.deepEqual(f.calls.filter(c => ['start', 'stop', 'result'].includes(c)), ['start', 'stop', 'result']);
});

test('cross-window Web Lock prevents duplicate auto-starts and releases on stop', async t => {
  const held = new Set();
  const seenNames = [];
  const locks = {
    async request(name, opts, cb) {
      seenNames.push(name);
      if (opts?.ifAvailable && held.has(name)) return cb(null);
      held.add(name);
      try { return await cb({ name }); }
      finally { held.delete(name); }
    },
  };

  const questionHtml = '<div data-testid="question-dock"><form><div data-testid="answer-field">' +
    '<div contenteditable="true"></div><button type="submit">Submit answer</button>' +
    '</div></form></div>';

  const first = await customFixture(t, { autoWispr: true, locks, html: questionHtml });
  await wait(240);
  assert.deepEqual(first.calls.filter(c => c === 'start'), ['start']);
  assert.ok(held.has('learnharness-dictation.recording.v1'));

  // Second window opens while first holds the shared recording lock
  const second = await customFixture(t, { autoWispr: true, locks, html: questionHtml });
  await wait(240);
  assert.deepEqual(second.calls.filter(c => c === 'start'), []);
  assert.ok(seenNames.every(name => name === 'learnharness-dictation.recording.v1'));

  // First window submits -> lock releases
  const firstEditor = first.d.querySelector('[contenteditable="true"]');
  const pending = first.guard({ type: 'answer', answer: { text: '' }, thinking: { text: '' } });
  await wait(30);
  first.pasteInto(firstEditor);
  const output = await pending;
  assert.equal(output.answer.text, 'My spoken answer ');
  await wait(20);
  assert.equal(held.size, 0, 'lock must be released after submission completes');

  // New question in second window can now acquire the lock and auto-start
  second.d.querySelector('main').innerHTML = questionHtml;
  await wait(240);
  assert.deepEqual(second.calls.filter(c => c === 'start'), ['start']);
  assert.ok(held.has('learnharness-dictation.recording.v1'));

  // Disposing second window releases the lock
  second.dispose();
  await wait(20);
  assert.equal(held.size, 0, 'lock must be released on dispose');
});

test('practice mode clears YOUR THINKING on acceptance and preserves tracking across practice-dock-bar collapse', async t => {
  const practiceHtml = '<div data-testid="practice-dock" data-problem="p2"><div>' +
    '<div data-testid="practice-thinking-field">' +
    '<div>YOUR THINKING</div>' +
    '<div contenteditable="true" data-file-path-input=""></div>' +
    '<div><button type="button" data-testid="practice-send">Send</button></div>' +
    '</div></div></div>';

  const f = await customFixture(t, { autoWispr: true, html: practiceHtml });
  await wait(240);
  assert.deepEqual(f.calls.filter(c => c === 'start'), ['start']);

  // Simulate scroll-up: LearnHarness unmounts practice-dock and renders practice-dock-bar
  const main = f.d.querySelector('main');
  main.innerHTML = '<button type="button" data-testid="practice-dock-bar">Return to problem</button>';
  await wait(40);
  assert.equal(f.d.querySelectorAll('[role="alert"]').length, 0, 'scrolling up in practice mode must not drop recording with Question closed');

  // Simulate scroll-down: LearnHarness remounts practice-dock
  main.innerHTML = practiceHtml;
  await wait(40);
  const remountedEditor = f.d.querySelector('[data-testid="practice-thinking-field"] [contenteditable="true"]');
  assert.ok(f.d.querySelector('[data-wispr-controls]'), 'controls must reattach on remounted practice-dock');

  // Submit and trigger onAccepted -> editor clears cleanly so text is not stuck for next turn
  const acceptedCallbacks = [];
  let inputEvents = 0;
  remountedEditor.addEventListener('input', () => inputEvents++);
  const pending = f.hook().intercept(
    { type: 'thinking', content: { text: '', images: [] } },
    { signal: new AbortController().signal, onAccepted: cb => acceptedCallbacks.push(cb) }
  );
  await wait(30);
  f.pasteInto(remountedEditor);
  const output = await pending;
  assert.equal(output.content.text, 'My spoken answer ');
  assert.equal(acceptedCallbacks.length, 1);
  acceptedCallbacks[0]();
  assert.equal(remountedEditor.textContent, '', 'onAccepted must clear submitted text from practice-thinking-field');
  assert.ok(inputEvents >= 1, 'clearing practice-thinking-field must dispatch input so LearnHarness syncs draft');
});

test('plugin-question-dock never auto-starts even before .cm-editor mounts', async t => {
  const f = await customFixture(t, {
    autoWispr: true,
    html: '<div data-testid="plugin-question-dock"><div class="dock-variant">' +
      '<p role="status">Preparing question…</p>' +
      '<form><div data-testid="thinking-field">' +
      '<div contenteditable="true" data-file-path-input=""></div>' +
      '<button type="submit">Submit answer</button>' +
      '</div></form></div></div>',
  });
  await wait(260);
  assert.deepEqual(f.calls.filter(c => c === 'start'), [], 'plugin-question-dock must stay manual-only even during syncing');
  assert.equal(f.controls()[0].textContent, 'Start Wispr');
});

test('practice mode restarts Auto Wispr after tutor reply even if LearnHarness collapsed and cleared the dock, but not after manual Escape scroll', async t => {
  const practiceHtml = '<div data-testid="practice-dock" data-problem="p-retry"><div>' +
    '<div data-testid="practice-thinking-field">' +
    '<div>YOUR THINKING</div>' +
    '<div contenteditable="true" data-file-path-input=""></div>' +
    '<div><button type="button" data-testid="practice-send">Submit thinking</button></div>' +
    '</div></div></div>';

  const f = await customFixture(t, { autoWispr: true, html: practiceHtml });
  await wait(240);
  assert.equal(f.calls.filter(c => c === 'start').length, 1);

  const editor = f.d.querySelector('[data-testid="practice-thinking-field"] [contenteditable="true"]');
  const acceptedCallbacks = [];
  const pending = f.hook().intercept(
    { type: 'thinking', content: { text: '', images: [] } },
    { signal: new AbortController().signal, onAccepted: cb => acceptedCallbacks.push(cb) }
  );
  await wait(30);
  f.pasteInto(editor);
  const output = await pending;
  assert.equal(output.content.text, 'My spoken answer ');

  // Simulate LearnHarness clearing the editor itself before onAccepted, then collapsing during tutor streaming
  editor.textContent = '';
  acceptedCallbacks[0]();
  const main = f.d.querySelector('main');
  main.innerHTML = '<button type="button" data-testid="practice-dock-bar">Problem</button>';
  await wait(200);
  assert.equal(f.calls.filter(c => c === 'start').length, 1, 'must not start while practice-dock is collapsed during streaming');

  // Tutor finishes streaming and re-expands the same problem
  main.innerHTML = practiceHtml;
  await wait(240);
  assert.equal(f.calls.filter(c => c === 'start').length, 2, 'Auto Wispr must restart for next attempt on same practice problem');

  // Now simulate user pressing Escape (manual cancel) while idle/listening, then scrolling up and back down
  f.w.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await wait(30);
  main.innerHTML = '<button type="button" data-testid="practice-dock-bar">Problem</button>';
  await wait(40);
  main.innerHTML = practiceHtml;
  await wait(240);
  assert.equal(f.calls.filter(c => c === 'start').length, 2, 'scrolling up/down after Escape without submitting must not restart Auto Wispr');
});

test('practice mode restarts Auto Wispr on the SAME mounted dock after tutor feedback settles, and does not falsely start when problem concludes', async t => {
  const html = '<div id="transcript"></div>' +
    '<div data-testid="practice-dock" data-problem="p-same"><div>' +
    '<div data-testid="practice-thinking-field">' +
    '<div>YOUR THINKING</div>' +
    '<div contenteditable="true" data-file-path-input=""></div>' +
    '<div><button type="button" data-testid="practice-send">Submit thinking</button></div>' +
    '</div></div></div>';

  const f = await customFixture(t, { autoWispr: true, html });
  await wait(240);
  assert.equal(f.calls.filter(c => c === 'start').length, 1);

  const dock = f.d.querySelector('[data-testid="practice-dock"]');
  const editor = dock.querySelector('[contenteditable="true"]');
  const transcript = f.d.querySelector('#transcript');

  // Turn 1: submit wrong attempt; practice-dock stays the EXACT SAME DOM element
  const accepted1 = [];
  const p1 = f.hook().intercept(
    { type: 'thinking', content: { text: '', images: [] } },
    { signal: new AbortController().signal, onAccepted: cb => accepted1.push(cb) }
  );
  await wait(30);
  f.pasteInto(editor);
  await p1;
  accepted1[0]();
  assert.equal(editor.textContent, '', 'editor must clear on acceptance');

  // Tutor begins evaluating/streaming in transcript above the SAME practice-dock
  const spinner = f.d.createElement('span');
  spinner.setAttribute('aria-label', 'Evaluating');
  transcript.append(spinner);
  await wait(300);
  assert.equal(f.calls.filter(c => c === 'start').length, 1, 'must NOT start while tutor is evaluating/streaming');

  // Tutor finishes streaming hint and removes spinner; practice-dock remains mounted
  spinner.remove();
  const reply = f.d.createElement('p');
  reply.textContent = 'Check the weighted sum of columns 1 and 3.';
  transcript.append(reply);
  await wait(850);
  assert.equal(f.calls.filter(c => c === 'start').length, 2, 'must restart Auto Wispr on the same practice-dock once tutor feedback settles');

  // Turn 2: submit correct attempt -> tutor concludes and unmounts practice-dock
  const accepted2 = [];
  const p2 = f.hook().intercept(
    { type: 'thinking', content: { text: '', images: [] } },
    { signal: new AbortController().signal, onAccepted: cb => accepted2.push(cb) }
  );
  await wait(30);
  f.pasteInto(editor);
  await p2;
  accepted2[0]();
  const congrats = f.d.createElement('p');
  congrats.textContent = 'Correct!';
  transcript.append(congrats);
  await wait(100);
  dock.remove();
  await wait(850);
  assert.equal(f.calls.filter(c => c === 'start').length, 2, 'must NOT start after tutor concludes and closes practice-dock');
});

test('practice mode: typing a draft while tutor streams suppresses Auto Wispr restart', async t => {
  const html = '<div id="transcript"></div>' +
    '<div data-testid="practice-dock" data-problem="p-draft"><div>' +
    '<div data-testid="practice-thinking-field">' +
    '<div contenteditable="true" data-file-path-input=""></div>' +
    '<button type="button" data-testid="practice-send">Submit thinking</button>' +
    '</div></div></div>';
  const f = await customFixture(t, { autoWispr: true, html });
  await wait(240);
  assert.equal(f.calls.filter(c => c === 'start').length, 1);

  const editor = f.d.querySelector('[data-testid="practice-thinking-field"] [contenteditable="true"]');
  const accepted = [];
  const p = f.hook().intercept(
    { type: 'thinking', content: { text: '', images: [] } },
    { signal: new AbortController().signal, onAccepted: cb => accepted.push(cb) }
  );
  await wait(30);
  f.pasteInto(editor);
  await p;
  accepted[0]();

  // User starts typing a new draft while tutor is replying
  editor.textContent = 'Wait, maybe v = [2, 0, -1]';
  const reply = f.d.createElement('p');
  reply.textContent = 'Close! Check the sign.';
  f.d.querySelector('#transcript').append(reply);
  await wait(850);
  assert.equal(f.calls.filter(c => c === 'start').length, 1, 'must NOT auto-start over a user draft typed during feedback');
  assert.equal(editor.textContent, 'Wait, maybe v = [2, 0, -1]');
});

test('practice mode: typed-only idle submission restarts Auto Wispr only when Auto Wispr is enabled', async t => {
  const html = '<div id="transcript"></div>' +
    '<div data-testid="practice-dock" data-problem="p-typed"><div>' +
    '<div data-testid="practice-thinking-field">' +
    '<div contenteditable="true" data-file-path-input="">Initial typed guess</div>' +
    '<button type="button" data-testid="practice-send">Submit thinking</button>' +
    '</div></div></div>';

  // Case A: Auto Wispr ON (initial draft suppressed start on Turn 1, then typed submit -> tutor replies -> Auto Wispr starts on Turn 2)
  const fOn = await customFixture(t, { autoWispr: true, html });
  await wait(240);
  assert.equal(fOn.calls.filter(c => c === 'start').length, 0);
  const editorOn = fOn.d.querySelector('[data-testid="practice-thinking-field"] [contenteditable="true"]');
  const acceptedOn = [];
  await fOn.hook().intercept(
    { type: 'thinking', content: { text: 'Initial typed guess', images: [] } },
    { signal: new AbortController().signal, onAccepted: cb => acceptedOn.push(cb) }
  );
  editorOn.textContent = '';
  acceptedOn[0]();
  const r1 = fOn.d.createElement('p');
  r1.textContent = 'Try again.';
  fOn.d.querySelector('#transcript').append(r1);
  await wait(850);
  assert.equal(fOn.calls.filter(c => c === 'start').length, 1, 'Auto Wispr ON should start after typed attempt feedback');

  // Case B: Auto Wispr OFF -> must stay off after feedback
  const fOff = await customFixture(t, { autoWispr: false, html });
  await wait(240);
  const editorOff = fOff.d.querySelector('[data-testid="practice-thinking-field"] [contenteditable="true"]');
  const acceptedOff = [];
  await fOff.hook().intercept(
    { type: 'thinking', content: { text: 'Initial typed guess', images: [] } },
    { signal: new AbortController().signal, onAccepted: cb => acceptedOff.push(cb) }
  );
  editorOff.textContent = '';
  acceptedOff[0]();
  const r2 = fOff.d.createElement('p');
  r2.textContent = 'Try again.';
  fOff.d.querySelector('#transcript').append(r2);
  await wait(850);
  assert.equal(fOff.calls.filter(c => c === 'start').length, 0, 'Auto Wispr OFF must stay off after typed attempt feedback');
});

test('practice mode: manual stop before Submit submits once, clears field, and restarts after feedback', async t => {
  const html = '<div id="transcript"></div>' +
    '<div data-testid="practice-dock" data-problem="p-manual"><div>' +
    '<div data-testid="practice-thinking-field">' +
    '<div contenteditable="true" data-file-path-input=""></div>' +
    '<button type="button" data-testid="practice-send">Submit thinking</button>' +
    '</div></div></div>';
  const f = await customFixture(t, {
    autoWispr: true,
    html,
    overrides: { stop: () => ({ ok: true, manual: true, key: 'k-manual' }) },
  });
  await wait(240);
  const editor = f.d.querySelector('[data-testid="practice-thinking-field"] [contenteditable="true"]');
  // User manually stopped Wispr and text pasted before hitting Submit
  f.pasteInto(editor);
  await wait(30);
  const accepted = [];
  const out = await f.hook().intercept(
    { type: 'thinking', content: { text: editor.textContent, images: [] } },
    { signal: new AbortController().signal, onAccepted: cb => accepted.push(cb) }
  );
  assert.equal(out.content.text, 'My spoken answer ');
  accepted[0]();
  assert.equal(editor.textContent, '');
  const reply = f.d.createElement('p');
  reply.textContent = 'Almost there.';
  f.d.querySelector('#transcript').append(reply);
  await wait(850);
  assert.equal(f.calls.filter(c => c === 'start').length, 2);
});

test('practice mode: conflicting edits while waiting hold submission and keep user draft intact', async t => {
  const html = '<div id="transcript"></div>' +
    '<div data-testid="practice-dock" data-problem="p-conflict"><div>' +
    '<div data-testid="practice-thinking-field">' +
    '<div contenteditable="true" data-file-path-input=""></div>' +
    '<button type="button" data-testid="practice-send">Submit thinking</button>' +
    '</div></div></div>';
  let ready = false;
  const f = await customFixture(t, {
    autoWispr: true,
    html,
    overrides: {
      result: () => ready
        ? { ready: true, digests: [crypto.createHash('sha256').update('Spoken words').digest('hex')], transcript: 'Spoken words' }
        : { ready: false },
    },
  });
  await wait(240);
  const editor = f.d.querySelector('[data-testid="practice-thinking-field"] [contenteditable="true"]');
  const pending = f.guard({ type: 'thinking', content: { text: '', images: [] } });
  await wait(30);
  editor.dispatchEvent(new f.w.InputEvent('beforeinput', { bubbles: true, inputType: 'insertText', data: 'My typed edit' }));
  editor.textContent = 'My typed edit';
  ready = true;
  const out = await pending;
  assert.equal(out, null, 'conflicting edit must hold submission for review');
  assert.equal(editor.textContent, 'My typed edit', 'user typed edit must be preserved');
  const savedBox = f.d.querySelector('[data-wispr-controls] textarea');
  assert.equal(savedBox.hidden, false);
  assert.equal(savedBox.value, 'Spoken words');
});

test('practice mode: silence blocks empty Practice submit but allows non-empty typed thinking', async t => {
  const html = '<div data-testid="practice-dock" data-problem="p-silence"><div>' +
    '<div data-testid="practice-thinking-field">' +
    '<div contenteditable="true" data-file-path-input=""></div>' +
    '<button type="button" data-testid="practice-send">Submit thinking</button>' +
    '</div></div></div>';
  const f = await customFixture(t, {
    autoWispr: true,
    html,
    overrides: { result: () => ({ empty: true, silent: true }) },
  });
  await wait(240);
  const editor = f.d.querySelector('[data-testid="practice-thinking-field"] [contenteditable="true"]');
  const emptyOut = await f.guard({ type: 'thinking', content: { text: '', images: [] } });
  assert.equal(emptyOut, null, 'silent empty practice thinking must not submit blank');

  // Now type thinking, manually start Wispr, stay silent -> should submit typed thinking cleanly
  editor.textContent = 'Typed reasoning';
  f.controls()[0].click(); // toggle auto off (if on) or on
  if (f.controls()[0].textContent.includes('off')) f.controls()[0].click();
  await wait(50);
  const typedOut = await f.guard({ type: 'thinking', content: { text: 'Typed reasoning', images: [] } });
  assert.ok(typedOut, 'silent recording with existing typed thinking should proceed');
  assert.equal(typedOut.content.text, 'Typed reasoning');
});

test('practice mode: Alt-Tab away during tutor reply waits and restarts Auto Wispr when focus returns', async t => {
  const html = '<div id="transcript"></div>' +
    '<div data-testid="practice-dock" data-problem="p-blur"><div>' +
    '<div data-testid="practice-thinking-field">' +
    '<div contenteditable="true" data-file-path-input=""></div>' +
    '<button type="button" data-testid="practice-send">Submit thinking</button>' +
    '</div></div></div>';
  let focused = true;
  const f = await customFixture(t, { autoWispr: true, html });
  f.d.hasFocus = () => focused;
  await wait(240);
  assert.equal(f.calls.filter(c => c === 'start').length, 1);

  const editor = f.d.querySelector('[data-testid="practice-thinking-field"] [contenteditable="true"]');
  const accepted = [];
  const p = f.hook().intercept(
    { type: 'thinking', content: { text: '', images: [] } },
    { signal: new AbortController().signal, onAccepted: cb => accepted.push(cb) }
  );
  await wait(30);
  f.pasteInto(editor);
  await p;
  accepted[0]();

  // User Alt-Tabs away while tutor replies
  focused = false;
  f.w.dispatchEvent(new f.w.Event('blur'));
  const reply = f.d.createElement('p');
  reply.textContent = 'Check your eigenvalues.';
  f.d.querySelector('#transcript').append(reply);
  await wait(850);
  assert.equal(f.calls.filter(c => c === 'start').length, 1, 'must NOT start while LearnHarness is unfocused');

  // User returns focus to LearnHarness -> Auto Wispr starts cleanly
  focused = true;
  f.w.dispatchEvent(new f.w.Event('focus'));
  await wait(260);
  assert.equal(f.calls.filter(c => c === 'start').length, 2, 'must start Auto Wispr once focus returns after feedback');
});

test('practice mode: Next problem transition (p1 -> p2) auto-starts Wispr on the new problem', async t => {
  const makePractice = id => '<div data-testid="practice-dock" data-problem="' + id + '"><div>' +
    '<div data-testid="practice-thinking-field">' +
    '<div contenteditable="true" data-file-path-input=""></div>' +
    '<button type="button" data-testid="practice-send">Submit thinking</button>' +
    '</div></div></div>';
  const f = await customFixture(t, { autoWispr: true, html: makePractice('p1') });
  await wait(240);
  assert.equal(f.calls.filter(c => c === 'start').length, 1);

  const editor1 = f.d.querySelector('[data-testid="practice-thinking-field"] [contenteditable="true"]');
  const accepted = [];
  const p = f.hook().intercept(
    { type: 'thinking', content: { text: '', images: [] } },
    { signal: new AbortController().signal, onAccepted: cb => accepted.push(cb) }
  );
  await wait(30);
  f.pasteInto(editor1);
  await p;
  accepted[0]();

  // Problem 1 concludes -> Next problem button -> Problem 2 mounts
  const main = f.d.querySelector('main');
  main.innerHTML = '<button type="submit" data-testid="next-problem-button">Next problem</button>';
  await wait(100);
  main.innerHTML = makePractice('p2');
  await wait(240);
  assert.equal(f.calls.filter(c => c === 'start').length, 2, 'Auto Wispr must start automatically on Problem 2');
});

test('Auto Wispr OFF uses ownedOnly recording-state and skips layout scans during unrelated streaming mutations', async t => {
  const html = '<div id="transcript"></div>' +
    '<div data-testid="question-dock"><form><div data-testid="answer-field">' +
    '<div contenteditable="true">Typed answer</div>' +
    '<button type="submit">Submit answer</button>' +
    '</div></form></div>';
  const recordingStateArgs = [];
  const f = await customFixture(t, {
    autoWispr: false,
    html,
    overrides: {
      'recording-state': input => {
        recordingStateArgs.push(input);
        return { active: false, uncertain: false };
      },
    },
  });
  await wait(60);

  // Count layout checks while streaming 30 unrelated transcript nodes
  let rectCalls = 0;
  const origRects = f.w.HTMLElement.prototype.getClientRects;
  f.w.HTMLElement.prototype.getClientRects = function () {
    rectCalls++;
    return origRects.call(this);
  };
  const transcript = f.d.querySelector('#transcript');
  for (let i = 0; i < 30; i++) {
    const p = f.d.createElement('p');
    const span = f.d.createElement('span');
    span.textContent = `Token ${i} `;
    p.append(span);
    transcript.append(p);
  }
  await wait(80);
  f.w.HTMLElement.prototype.getClientRects = origRects;
  assert.equal(rectCalls, 0, 'unrelated transcript streaming mutations must not trigger layout scans');

  // Typed submit with Auto Wispr OFF passes ownedOnly: true so backend skips SQLite when no session is owned
  await f.guard({ type: 'answer', answer: { text: 'Typed answer' }, thinking: { text: '' } });
  assert.equal(recordingStateArgs.length, 1);
  assert.equal(recordingStateArgs[0]?.ownedOnly, true);
});
