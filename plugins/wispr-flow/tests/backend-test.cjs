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
  const held = api['recording-state']();
  assert.equal(held.active, true);
  assert.equal(held.uncertain, true);
  assert.equal(held.unavailable, 'locked');
  await api['reset-recording'](held);
  assert.deepEqual(api['recording-state'](), { active: false, uncertain: false, unavailable: 'locked' });
});
