'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const RELEASE_DIR = path.join(REPO_ROOT, 'release');

const PLUGINS = {
  'wispr-flow': {
    dir: path.join(REPO_ROOT, 'plugins', 'wispr-flow'),
    expectedFiles: ['manifest.json', 'main.js', 'backend.cjs', 'assets/WindowsShortcut.exe']
  },
  'auto-dictation': {
    dir: path.join(REPO_ROOT, 'plugins', 'auto-dictation'),
    expectedFiles: ['manifest.json', 'main.js']
  }
};

const SEMVER_RE = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const WIN_DEVICE_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;

// Standard IEEE 802.3 CRC-32 table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getUTCFullYear());
  const dosTime = ((date.getUTCHours() & 0x1f) << 11) | ((date.getUTCMinutes() & 0x3f) << 5) | ((date.getUTCSeconds() >> 1) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | (((date.getUTCMonth() + 1) & 0x0f) << 5) | (date.getUTCDate() & 0x1f);
  return { dosTime, dosDate };
}

// Write a single-volume, non-ZIP64 archive with forward-slash paths only.
function createZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const stamp = dosDateTime(new Date());

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length;
    const method = useDeflate ? 8 : 0;
    const body = useDeflate ? deflated : data;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed 2.0
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(stamp.dosTime, 10);
    lfh.writeUInt16LE(stamp.dosDate, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(body.length, 18);
    lfh.writeUInt32LE(data.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBuf, body);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4); // version made by
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(stamp.dosTime, 12);
    cdh.writeUInt16LE(stamp.dosDate, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(body.length, 20);
    cdh.writeUInt32LE(data.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + body.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

// Parse and verify ZIP integrity and LearnHarness catalog archive constraints.
function preflightZip(zipPath, expectedFiles) {
  const buf = fs.readFileSync(zipPath);
  if (buf.length > 16 * 1024 * 1024) throw Error(`Archive exceeds 16 MiB compressed limit: ${zipPath}`);

  // Locate EOCD
  const eocdOffset = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocdOffset < 0) throw Error('Invalid ZIP: missing EOCD');
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw Error('ZIP64 archives are disallowed by LearnHarness');
  }
  if (totalEntries > 768) throw Error(`Too many ZIP entries: ${totalEntries}`);

  const extracted = new Map();
  const seenLower = new Set();
  let expandedTotal = 0;
  let pos = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) throw Error('Corrupt central directory header');
    const flags = buf.readUInt16LE(pos + 8);
    if (flags & 1) throw Error('Encrypted ZIP entries are disallowed');
    const method = buf.readUInt16LE(pos + 10);
    if (method !== 0 && method !== 8) throw Error(`Unsupported compression method: ${method}`);
    const expectedCrc = buf.readUInt32LE(pos + 16);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.includes('\\') || name.startsWith('/') || name.includes('..') || name.endsWith('.')) {
      throw Error(`Non-portable ZIP path: ${name}`);
    }
    const segments = name.split('/');
    if (segments.length > 16 || name.length > 240) throw Error(`Path exceeds LearnHarness limits: ${name}`);
    for (const seg of segments) {
      if (!SEGMENT_RE.test(seg) || seg.endsWith('.') || WIN_DEVICE_RE.test(seg)) {
        throw Error(`Invalid path segment "${seg}" in ${name}`);
      }
    }
    const lower = name.toLowerCase();
    if (seenLower.has(lower)) throw Error(`Duplicate/case-colliding ZIP path: ${name}`);
    seenLower.add(lower);

    if (buf.readUInt32LE(localOffset) !== 0x04034b50) throw Error(`Bad local header for ${name}`);
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    const plain = method === 8 ? zlib.inflateRawSync(raw) : raw;
    if (plain.length !== uncompSize) throw Error(`Size mismatch for ${name}`);
    if (crc32(plain) !== expectedCrc) throw Error(`CRC-32 mismatch for ${name}`);
    if (plain.length > 16 * 1024 * 1024) throw Error(`Expanded entry exceeds 16 MiB: ${name}`);
    expandedTotal += plain.length;
    extracted.set(name, plain);
  }

  if (expandedTotal > 48 * 1024 * 1024) throw Error('Expanded archive exceeds 48 MiB limit');

  const actualNames = [...extracted.keys()].sort();
  const wantNames = [...expectedFiles].sort();
  if (JSON.stringify(actualNames) !== JSON.stringify(wantNames)) {
    throw Error(`Archive contents mismatch.\nExpected: ${JSON.stringify(wantNames)}\nActual:   ${JSON.stringify(actualNames)}`);
  }

  const manifestBuf = extracted.get('manifest.json');
  if (!manifestBuf || manifestBuf.length > 32 * 1024) throw Error('Missing or oversized archived manifest.json');
  const manifest = JSON.parse(manifestBuf.toString('utf8'));
  if (manifest.apiVersion !== 1) throw Error(`Expected apiVersion 1, got ${manifest.apiVersion}`);
  if (typeof manifest.id !== 'string' || !ID_RE.test(manifest.id) || manifest.id.length > 80) {
    throw Error(`Invalid manifest id: ${manifest.id}`);
  }
  if (typeof manifest.name !== 'string' || !manifest.name.trim() || manifest.name.length > 128) {
    throw Error(`Invalid manifest name: ${manifest.name}`);
  }
  if (manifest.author !== undefined && (typeof manifest.author !== 'string' || manifest.author.length > 128)) {
    throw Error('Invalid manifest author (must be a string of at most 128 characters)');
  }
  if (manifest.description !== undefined && (typeof manifest.description !== 'string' || manifest.description.length > 512)) {
    throw Error('Invalid manifest description (must be a string of at most 512 characters)');
  }
  if (typeof manifest.version !== 'string' || !SEMVER_RE.test(manifest.version)) {
    throw Error(`Invalid manifest version: ${manifest.version}`);
  }
  if (typeof manifest.minAppVersion !== 'string' || !SEMVER_RE.test(manifest.minAppVersion)) {
    throw Error(`Invalid manifest minAppVersion: ${manifest.minAppVersion}`);
  }
  if (!manifest.main && !manifest.backend) {
    throw Error('Manifest must declare at least one of "main" (.js) or "backend" (.cjs)');
  }
  if (manifest.styles && !manifest.main) {
    throw Error('Manifest "styles" requires "main"');
  }
  const entryExtensions = { main: '.js', backend: '.cjs', styles: '.css' };
  for (const [field, ext] of Object.entries(entryExtensions)) {
    if (!manifest[field]) continue;
    const rel = manifest[field];
    if (typeof rel !== 'string' || rel.includes('/') || rel.includes('\\') || !rel.endsWith(ext)) {
      throw Error(`Invalid manifest ${field} entry "${rel}" (expected a ${ext} file next to manifest.json)`);
    }
    const entry = extracted.get(rel);
    if (!entry || entry.length === 0) throw Error(`Declared entry "${rel}" missing or empty in archive`);
  }

  return { manifest, entries: actualNames, compressedBytes: buf.length, expandedBytes: expandedTotal };
}

function collectDistFiles(distDir, rel = '') {
  const found = [];
  for (const item of fs.readdirSync(path.join(distDir, rel), { withFileTypes: true })) {
    const childRel = rel ? `${rel}/${item.name}` : item.name;
    const full = path.join(distDir, childRel);
    const st = fs.lstatSync(full);
    if (st.isSymbolicLink()) throw Error(`Refusing to package symlink: ${full}`);
    if (st.isDirectory()) found.push(...collectDistFiles(distDir, childRel));
    else if (st.isFile()) found.push(childRel);
  }
  return found;
}

function packagePlugin(key) {
  const cfg = PLUGINS[key];
  if (!cfg) throw Error(`Unknown plugin "${key}". Expected one of: ${Object.keys(PLUGINS).join(', ')}`);

  execFileSync(process.execPath, [path.join(cfg.dir, 'build.cjs')], { stdio: 'inherit' });

  const distDir = path.join(cfg.dir, 'dist');
  const distFiles = collectDistFiles(distDir).sort();
  const expected = [...cfg.expectedFiles].sort();
  if (JSON.stringify(distFiles) !== JSON.stringify(expected)) {
    throw Error(`Unexpected dist/ files in ${key}.\nExpected: ${JSON.stringify(expected)}\nFound:    ${JSON.stringify(distFiles)}`);
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(distDir, 'manifest.json'), 'utf8'));
  const assetName = `${manifest.id}-${manifest.version}.zip`;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,123}\.zip$/.test(assetName)) {
    throw Error(`Invalid asset filename: ${assetName}`);
  }

  fs.mkdirSync(RELEASE_DIR, { recursive: true });
  const entries = expected.map(name => ({ name, data: fs.readFileSync(path.join(distDir, name)) }));
  const zipBuf = createZip(entries);
  const zipPath = path.join(RELEASE_DIR, assetName);
  fs.writeFileSync(zipPath, zipBuf);

  const check = preflightZip(zipPath, expected);
  const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');

  console.log(`Packaged ${assetName}`);
  console.log(`  id=${check.manifest.id} version=${check.manifest.version} minAppVersion=${check.manifest.minAppVersion}`);
  console.log(`  entries=${check.entries.join(', ')}`);
  console.log(`  compressed=${check.compressedBytes} B | expanded=${check.expandedBytes} B`);
  console.log(`  sha256=${sha256}`);

  return { assetName, sha256, zipPath, check };
}

function main() {
  const args = process.argv.slice(2);
  const targets = [...new Set(args.length ? args : Object.keys(PLUGINS))];
  const built = targets.map(packagePlugin);

  // Write SHA256SUMS.txt cleanly for only the requested target(s)
  const sumsPath = path.join(RELEASE_DIR, 'SHA256SUMS.txt');
  const lines = built
    .slice()
    .sort((a, b) => a.assetName.localeCompare(b.assetName))
    .map(item => `${item.sha256}  ${item.assetName}`);
  fs.writeFileSync(sumsPath, lines.join('\n') + '\n', 'utf8');
  console.log(`Wrote ${path.relative(REPO_ROOT, sumsPath)} (${lines.length} ${lines.length === 1 ? 'entry' : 'entries'})`);
}

main();
