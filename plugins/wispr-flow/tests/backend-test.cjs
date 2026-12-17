const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const { promisify } = require('node:util');
const child = require('node:child_process');

test('backend checks ownership, rejects repeats and hashes only the stopped session', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wispr-fixture-'));
  const folder = path.join(tmp, 'Wispr Flow');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'config.json'), JSON.stringify({ prefs: { user: { shortcuts: { '162+32+91': 'popo' } } } }));
  const db = new DatabaseSync(path.join(folder, 'flow.sqlite'));
  db.exec('CREATE TABLE History(timestamp TEXT, status TEXT, duration REAL, pastedText TEXT, formattedText TEXT)');
  const old = process.env.APPDATA;
  process.env.APPDATA = tmp;
  const original = child.execFile;
  let calls = 0;
  const fake = () => {};
  fake[promisify.custom] = async () => {
    calls++;
    if (calls === 1 || calls === 3) db.prepare('INSERT INTO History(timestamp) VALUES(?)').run(new Date().toISOString());
    else db.exec("UPDATE History SET duration=1, status='formatted', pastedText=' Test response ' WHERE rowid=1");
  };
  child.execFile = fake;
  t.after(() => {
    process.env.APPDATA = old;
    child.execFile = original;
    db.close();
    fs.rmSync(tmp, {recursive:true});
  });
  const api = {};
  const dataDirectory = path.join(tmp, 'plugin');
  const load = handlers => require('../dist/backend.cjs').activate({
    dataDirectory, handle: (key, handler) => handlers[key] = handler
  });
  load(api);
  const session = await api.start({});
  assert.equal(api['recording-state']().active, true);
  assert.equal((await api.start({})).recovery.active, true);
  await assert.rejects(api.stop({token:'wrong'}), /no longer/);
  const first = await api.stop(session);
  assert.ok(first.key);
  assert.equal(fs.readFileSync(path.join(dataDirectory,'pending-recording.json'),'utf8').includes('Test response'),false);
  assert.equal(api['recording-state']().active, false);
  await assert.rejects(api.stop(session), /Already stopped/);
  assert.equal(calls, 2);
  assert.deepEqual(api.result(session), {ready:true, transcript:' Test response ', digests:[createHash('sha256').update('Test response').digest('hex')]});
  const manual = await api.start({});
  db.exec("UPDATE History SET duration=5, status='formatted', formattedText='Copied text' WHERE rowid=2");
  assert.equal((await api.stop(manual)).manual, true);
  assert.equal(calls, 3);
  assert.deepEqual(api.result(manual), {ready:true, transcript:'Copied text', digests:[createHash('sha256').update('Copied text').digest('hex')]});
  db.exec("ALTER TABLE History ADD COLUMN speechDuration REAL; ALTER TABLE History ADD COLUMN numWords INTEGER; ALTER TABLE History ADD COLUMN e2eLatency REAL; ALTER TABLE History ADD COLUMN asrText TEXT; ALTER TABLE History ADD COLUMN serverFinalizedText TEXT");
  db.exec("UPDATE History SET formattedText='', status='raw_transcript', numWords=0, speechDuration=38.36, serverFinalizedText='', asrText='' WHERE rowid=2");
  assert.deepEqual(api.result(manual),{ready:false});
  db.exec("UPDATE History SET e2eLatency=400 WHERE rowid=2");
  assert.deepEqual(api.result(manual),{empty:true,silent:false});
  db.exec("UPDATE History SET speechDuration=0 WHERE rowid=2");
  assert.deepEqual(api.result(manual),{empty:true,silent:true});
  db.exec("UPDATE History SET asrText='still processing' WHERE rowid=2");
  assert.deepEqual(api.result(manual),{ready:false});
  db.exec("UPDATE History SET status='formatted', formattedText='Copied text' WHERE rowid=2");
  const insert = db.prepare('INSERT INTO History(timestamp) VALUES(?)');
  for (const age of [156000, 152000, 150000]) insert.run(new Date(Date.now() - age).toISOString());
  assert.deepEqual(api.result(manual), {cancelled:true}, "new recording supersedes old transcript");
  const restored = {};
  load(restored);
  const key = restored['get-settings']().recoveryKey;
  assert.ok(key);
  assert.notEqual(key,first.key);
  assert.throws(()=>restored['recover-recording']({key:first.key}));
  restored['forget-recording']({key:first.key});
  assert.equal(restored['recover-recording']({key}).transcript,'Copied text');
  db.exec("UPDATE History SET timestamp='different', formattedText='Wrong recording' WHERE rowid=2");
  assert.deepEqual(restored['recover-recording']({key}),{cancelled:true});
  restored['forget-recording']({key});
  assert.equal(restored['get-settings']().recoveryKey,undefined);
  const stale = api['recording-state']();
  assert.equal(stale.active, false);
  assert.equal(stale.uncertain, true);
  assert.deepEqual((await api.start({})).recovery, stale);
  insert.run(new Date().toISOString());
  await assert.rejects(api['reset-recording'](stale), /changed/);
  await api['reset-recording'](api['recording-state']());
  assert.deepEqual(api['recording-state'](), {active:false, uncertain:false});
  assert.equal(calls, 3);
  assert.equal(db.prepare('SELECT count(*) AS n FROM History WHERE status IS NULL').get().n, 4);
});

test('missing, incompatible and locked history allow idle typed submits and protect active sessions', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wispr-fail-'));
  const folder = path.join(tmp, 'Wispr Flow');
  fs.mkdirSync(folder);
  const old = process.env.APPDATA;
  process.env.APPDATA = tmp;
  const original = child.execFile;
  let calls = 0;
  let onExec = async () => { calls++; };
  const fake = () => {};
  fake[promisify.custom] = (...args) => onExec(...args);
  child.execFile = fake;
  const backendPath = require.resolve('../dist/backend.cjs');
  delete require.cache[backendPath];
  const dbPath = path.join(folder, 'flow.sqlite');
  let lockDb;
  t.after(() => {
    try { lockDb?.exec('ROLLBACK'); } catch {}
    try { lockDb?.close(); } catch {}
    process.env.APPDATA = old;
    child.execFile = original;
    delete require.cache[backendPath];
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const api = {};
  require(backendPath).activate({
    dataDirectory: path.join(tmp, 'plugin'),
    handle: (key, handler) => api[key] = handler
  });

  // 1. Missing flow.sqlite & config.json
  assert.deepEqual(api['recording-state']({ ownedOnly: true }), { active: false, uncertain: false });
  assert.deepEqual(api['recording-state'](), { active: false, uncertain: false, unavailable: 'missing' });
  await assert.rejects(api.start({}), /history was not found/i);
  await assert.rejects(api.toggle({}), /settings were not found/i);
  assert.equal(calls, 0);

  // 2. Incompatible schema (no History table)
  const badDb = new DatabaseSync(dbPath);
  badDb.exec('CREATE TABLE Other(id INTEGER)');
  badDb.close();
  assert.deepEqual(api['recording-state'](), { active: false, uncertain: false, unavailable: 'incompatible' });
  await assert.rejects(api.start({}), /incompatible/i);
  assert.equal(calls, 0);
  fs.rmSync(dbPath, { force: true });

  // 3. Locked database when idle vs when a recording session is active
  fs.writeFileSync(path.join(folder, 'config.json'), JSON.stringify({ prefs: { user: { shortcuts: { '162+32+91': 'popo' } } } }));
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE History(timestamp TEXT, status TEXT, duration REAL, pastedText TEXT, formattedText TEXT)');
  db.close();
  lockDb = new DatabaseSync(dbPath);
  lockDb.exec('BEGIN EXCLUSIVE');
  assert.deepEqual(api['recording-state'](), { active: false, uncertain: false, unavailable: 'locked' });
  await assert.rejects(api.start({}), /temporarily busy/i);
  lockDb.exec('ROLLBACK');
  lockDb.close();
  lockDb = null;

  // Start a real session, then lock DB -> recording-state must hold submission (active+uncertain)
  onExec = async () => {
    calls++;
    const w = new DatabaseSync(dbPath);
    w.prepare('INSERT INTO History(timestamp) VALUES(?)').run(new Date().toISOString());
    w.close();
  };
  await api.start({});
  lockDb = new DatabaseSync(dbPath);
  lockDb.exec('BEGIN EXCLUSIVE');
  const heldOwned = api['recording-state']({ ownedOnly: true });
  assert.equal(heldOwned.active, true);
  assert.equal(heldOwned.uncertain, true);
  const held = api['recording-state']();
  assert.equal(held.active, true);
  assert.equal(held.uncertain, true);
  assert.equal(held.unavailable, 'locked');
  await api['reset-recording'](held);
  assert.deepEqual(api['recording-state'](), { active: false, uncertain: false, unavailable: 'locked' });
});

test('dynamic hands-free shortcut detection resolves default, custom, and rejects invalid chords', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wispr-shortcut-'));
  const folder = path.join(tmp, 'Wispr Flow');
  fs.mkdirSync(folder);
  const configPath = path.join(folder, 'config.json');
  const old = process.env.APPDATA;
  process.env.APPDATA = tmp;
  const original = child.execFile;
  const calls = [];
  const fake = () => {};
  fake[promisify.custom] = async (file, args) => {
    calls.push({ file, args });
  };
  child.execFile = fake;
  const backendPath = require.resolve('../dist/backend.cjs');
  delete require.cache[backendPath];
  t.after(() => {
    process.env.APPDATA = old;
    child.execFile = original;
    delete require.cache[backendPath];
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const backend = require(backendPath);
  const api = {};
  backend.activate({
    dataDirectory: path.join(tmp, 'plugin'),
    handle: (key, handler) => api[key] = handler
  });

  // 1. Default 162+32+91 sends ["--toggle"] for backward compatibility
  fs.writeFileSync(configPath, JSON.stringify({ prefs: { user: { shortcuts: { '162+32+91': 'popo' } } } }));
  await api.toggle({});
  assert.deepEqual(calls.at(-1).args, ['--toggle']);
  assert.deepEqual(
    backend.resolveHandsFreeShortcut({ prefs: { user: { shortcuts: { '162+32+91': 'popo' } } } }),
    { keys: [162, 91, 32], label: 'Ctrl + Win + Space', isDefault: true }
  );

  // 2. Custom chord 162+164+86 sends ["--toggle", "--keys", "162,164,86"] and formats "Ctrl + Alt + V"
  fs.writeFileSync(configPath, JSON.stringify({ prefs: { user: { shortcuts: { '86+164+162': 'popo' } } } }));
  await api.toggle({});
  assert.deepEqual(calls.at(-1).args, ['--toggle', '--keys', '162,164,86']);
  assert.deepEqual(
    backend.resolveHandsFreeShortcut({ prefs: { user: { shortcuts: { '162+164+86': 'popo' } } } }),
    { keys: [162, 164, 86], label: 'Ctrl + Alt + V', isDefault: false }
  );

  // 3. Single-key chords and multiple "popo" entries (prefers 162+32+91 if present, else first valid)
  assert.deepEqual(
    backend.resolveHandsFreeShortcut({ prefs: { user: { shortcuts: { '20': 'popo' } } } }),
    { keys: [20], label: 'Caps Lock', isDefault: false }
  );
  assert.deepEqual(
    backend.resolveHandsFreeShortcut({ prefs: { user: { shortcuts: { '120': 'popo' } } } }),
    { keys: [120], label: 'F9', isDefault: false }
  );
  assert.deepEqual(
    backend.resolveHandsFreeShortcut({ prefs: { user: { shortcuts: { '162+164+86': 'popo', '162+32+91': 'popo' } } } }),
    { keys: [162, 91, 32], label: 'Ctrl + Win + Space', isDefault: true }
  );
  assert.deepEqual(
    backend.resolveHandsFreeShortcut({ prefs: { user: { shortcuts: { '162+164+86': 'popo', '162+91+32': 'popo' } } } }),
    { keys: [162, 91, 32], label: 'Ctrl + Win + Space', isDefault: true }
  );
  assert.deepEqual(
    backend.resolveHandsFreeShortcut({ prefs: { user: { shortcuts: { '1+32': 'popo', '162+164+86': 'popo' } } } }),
    { keys: [162, 164, 86], label: 'Ctrl + Alt + V', isDefault: false }
  );

  const countBeforeRejects = calls.length;

  // 4. handsFreeShortcutRemoved: true fails with clear message even if shortcut entry remains
  fs.writeFileSync(configPath, JSON.stringify({
    prefs: { user: { handsFreeShortcutRemoved: true, shortcuts: { '162+32+91': 'popo' } } }
  }));
  await assert.rejects(api.toggle({}), /Enable a Hands-Free shortcut in Wispr Flow settings, then try again\./);

  // 5. Missing "popo" entry
  fs.writeFileSync(configPath, JSON.stringify({ prefs: { user: { shortcuts: { '162+91': 'ptt' } } } }));
  await assert.rejects(api.toggle({}), /Enable a Hands-Free shortcut in Wispr Flow settings, then try again\./);

  // 6. Invalid chords: mouse button (1..6), >254, duplicates, empty, >5 keys, non-numeric
  const invalidChords = ['1+32', '6+65', '255', '162+162+32', '', '162+91+164+160+65+66', '162+abc'];
  for (const bad of invalidChords) {
    fs.writeFileSync(configPath, JSON.stringify({ prefs: { user: { shortcuts: { [bad]: 'popo' } } } }));
    await assert.rejects(api.toggle({}), /Hands-Free shortcut/i, `expected chord "${bad}" to be rejected`);
  }

  assert.equal(calls.length, countBeforeRejects, 'invalid shortcuts must never invoke WindowsShortcut.exe');
});

test('check-setup reports platform-helper, wispr-running, wispr-shortcut, and wispr-history cleanly', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wispr-setup-'));
  const folder = path.join(tmp, 'Wispr Flow');
  fs.mkdirSync(folder);
  const configPath = path.join(folder, 'config.json');
  const dbPath = path.join(folder, 'flow.sqlite');
  const old = process.env.APPDATA;
  process.env.APPDATA = tmp;
  const original = child.execFile;
  const probeCalls = [];
  let onProbe = async () => {};
  const fake = () => {};
  fake[promisify.custom] = async (file, args) => {
    probeCalls.push({ file, args });
    return onProbe(file, args);
  };
  child.execFile = fake;
  const backendPath = require.resolve('../dist/backend.cjs');
  delete require.cache[backendPath];
  t.after(() => {
    process.env.APPDATA = old;
    child.execFile = original;
    delete require.cache[backendPath];
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const api = {};
  require(backendPath).activate({
    dataDirectory: path.join(tmp, 'plugin'),
    handle: (key, handler) => api[key] = handler
  });

  // 1. All-pass case with custom shortcut
  fs.writeFileSync(configPath, JSON.stringify({ prefs: { user: { shortcuts: { '162+164+86': 'popo' } } } }));
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE History(timestamp TEXT, status TEXT, duration REAL, pastedText TEXT, formattedText TEXT)');
  db.close();

  const allPass = await api['check-setup']({});
  assert.equal(allPass.ok, true);
  assert.equal(allPass.shortcutLabel, 'Ctrl + Alt + V');
  assert.deepEqual(allPass.checks.map(c => c.id), ['platform-helper', 'wispr-running', 'wispr-shortcut', 'wispr-history']);
  assert.deepEqual(allPass.checks.map(c => c.label), ['Windows helper', 'Wispr Flow app', 'Hands-free shortcut', 'Local history database']);
  assert.equal(allPass.checks.every(c => c.ok), true);
  assert.match(allPass.checks[2].detail, /Detected: Ctrl \+ Alt \+ V/);
  assert.deepEqual(probeCalls.at(-1).args, ['--probe']);

  // 2. Wispr not running (exit 10): helper ok=true, wispr-running ok=false
  onProbe = async () => {
    const err = new Error('not running');
    err.code = 10;
    err.stderr = 'Open Wispr Flow for Windows, then try again.\n';
    throw err;
  };
  const notRunning = await api['check-setup']({});
  assert.equal(notRunning.ok, false);
  assert.equal(notRunning.shortcutLabel, 'Ctrl + Alt + V');
  assert.equal(notRunning.checks[0].ok, true);
  assert.equal(notRunning.checks[1].ok, false);
  assert.equal(notRunning.checks[1].detail, 'Open Wispr Flow for Windows, then try again.');
  assert.equal(notRunning.checks[2].ok, true);
  assert.equal(notRunning.checks[3].ok, true);

  // 3. Helper crashes (non-10 exit): platform-helper ok=false, wispr-running ok=false
  onProbe = async () => {
    const err = new Error('helper broken');
    err.code = 1;
    err.stderr = 'Windows keyboard input layout is unsupported.';
    throw err;
  };
  const brokenHelper = await api['check-setup']({});
  assert.equal(brokenHelper.ok, false);
  assert.equal(brokenHelper.checks[0].ok, false);
  assert.match(brokenHelper.checks[0].detail, /unsupported/i);
  assert.equal(brokenHelper.checks[1].ok, false);

  // 3b. Helper fails without stderr (e.g., EACCES with local path in error.message): must sanitize path
  onProbe = async () => {
    const err = new Error('spawn EACCES C:\\Users\\private-user\\AppData\\Roaming\\LearnHarness\\WindowsShortcut.exe');
    err.code = 'EACCES';
    throw err;
  };
  const sanitizedHelper = await api['check-setup']({});
  assert.equal(sanitizedHelper.checks[0].ok, false);
  assert.doesNotMatch(sanitizedHelper.checks[0].detail, /private-user|C:\\Users/i);
  assert.match(sanitizedHelper.checks[0].detail, /blocked/i);

  // Reset probe to succeed
  onProbe = async () => {};

  // 4. Missing history database
  fs.rmSync(dbPath, { force: true });
  const missingHistory = await api['check-setup']({});
  assert.equal(missingHistory.ok, false);
  assert.equal(missingHistory.checks[0].ok, true);
  assert.equal(missingHistory.checks[1].ok, true);
  assert.equal(missingHistory.checks[2].ok, true);
  assert.equal(missingHistory.checks[3].ok, false);
  assert.match(missingHistory.checks[3].detail, /history was not found/i);

  // 5. Incompatible history database
  const badDb = new DatabaseSync(dbPath);
  badDb.exec('CREATE TABLE Other(id INTEGER)');
  badDb.close();
  const incompatibleHistory = await api['check-setup']({});
  assert.equal(incompatibleHistory.ok, false);
  assert.equal(incompatibleHistory.checks[3].ok, false);
  assert.match(incompatibleHistory.checks[3].detail, /incompatible/i);

  // 6. Missing config.json
  fs.rmSync(configPath, { force: true });
  const missingConfig = await api['check-setup']({});
  assert.equal(missingConfig.ok, false);
  assert.equal(missingConfig.shortcutLabel, null);
  assert.equal(missingConfig.checks[2].ok, false);
  assert.match(missingConfig.checks[2].detail, /settings were not found/i);

  // 7. handsFreeShortcutRemoved: true
  fs.writeFileSync(configPath, JSON.stringify({ prefs: { user: { handsFreeShortcutRemoved: true, shortcuts: { '162+32+91': 'popo' } } } }));
  const removedShortcut = await api['check-setup']({});
  assert.equal(removedShortcut.ok, false);
  assert.equal(removedShortcut.shortcutLabel, null);
  assert.equal(removedShortcut.checks[2].ok, false);
  assert.match(removedShortcut.checks[2].detail, /Enable a Hands-Free shortcut/i);

  // Verify check-setup never invoked --toggle
  assert.equal(probeCalls.every(c => c.args.length === 1 && c.args[0] === '--probe'), true);
});
