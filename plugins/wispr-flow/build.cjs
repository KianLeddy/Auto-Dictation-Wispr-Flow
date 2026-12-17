const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

process.chdir(__dirname);
if (process.platform !== 'win32') throw Error('Build on Windows with .NET Framework 4.x.');
const manifest = require('./manifest.json');
if (!/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(manifest.version))
  throw Error('Manifest version must be plain numeric x.y.z: ' + manifest.version);
for (const dir of ['dist', 'dist/assets']) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir);
  if (!fs.lstatSync(dir).isDirectory()) throw Error('Expected a local directory at ' + dir);
}
const compiler = path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
execFileSync(compiler, ['/nologo', '/optimize+', '/target:exe',
  '/out:' + path.resolve('dist/assets/WindowsShortcut.exe'), path.resolve('src/WindowsShortcut.cs')], {stdio:'inherit'});
for (const file of ['main.js','backend.cjs','manifest.json'])
  fs.copyFileSync(file === 'manifest.json' ? file : 'src/' + file, 'dist/' + file);

