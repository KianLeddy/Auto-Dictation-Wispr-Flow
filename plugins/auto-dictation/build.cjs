const fs = require('node:fs');
const path = require('node:path');
const output = path.join(__dirname, 'dist');
if (!fs.existsSync(output)) fs.mkdirSync(output);
if (!fs.lstatSync(output).isDirectory()) throw Error('Expected a local dist directory');
for (const file of ['manifest.json', 'src/main.js']) {
  fs.copyFileSync(path.join(__dirname, file), path.join(output, path.basename(file)));
}
