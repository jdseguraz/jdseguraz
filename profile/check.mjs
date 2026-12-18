// Checks every rendered card: well-formed XML, no scripts, no outside files,
// a light and dark version of each, and every README image present on disk.
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const cardsDir = join(here, 'cards');
const files = (await readdir(cardsDir)).filter((f) => f.endsWith('.svg') && !f.startsWith('._'));
const problems = [];

function checkXml(name, src) {
  if (!src.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')) problems.push(`${name}: does not start with an <svg> root`);
  if (/<script/i.test(src)) problems.push(`${name}: contains a script`);
  if (/(href|src)="(?!#)/i.test(src) || /url\((?!#|data:)/i.test(src)) problems.push(`${name}: references an outside file`);
  const body = src.replace(/<style>[\s\S]*?<\/style>/, '<style/>');
  const stack = [];
  for (const m of body.matchAll(/<(\/?)([a-zA-Z][\w:-]*)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>/g)) {
    const [, closing, tag, , selfClosing] = m;
    if (selfClosing) continue;
    if (closing) {
      const open = stack.pop();
      if (open !== tag) return problems.push(`${name}: </${tag}> closes <${open}>`);
    } else stack.push(tag);
  }
  if (stack.length) problems.push(`${name}: unclosed <${stack.join('>, <')}>`);
  const stray = body.replace(/<[^>]+>/g, '').match(/[<>]|&(?!amp;|lt;|gt;|quot;|#\d+;)/);
  if (stray) problems.push(`${name}: unescaped "${stray[0]}" in text`);
}

let bytes = 0;
for (const f of files) {
  const src = await readFile(join(cardsDir, f), 'utf8');
  bytes += src.length;
  checkXml(f, src);
  const twin = f.endsWith('-light.svg') ? f.replace('-light.svg', '-dark.svg') : f.replace('-dark.svg', '-light.svg');
  if (!files.includes(twin)) problems.push(`${f}: missing ${twin}`);
}

const readme = await readFile(join(here, '..', 'README.md'), 'utf8');
for (const [, file] of readme.matchAll(/profile\/cards\/([\w-]+\.svg)/g)) {
  if (!files.includes(file)) problems.push(`README.md: ${file} does not exist`);
}
for (const m of readme.matchAll(/<img [^>]*>/g)) if (!/alt="[^"]+"/.test(m[0])) problems.push(`README.md: image without alt text`);

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`${files.length} SVG cards OK (${(bytes / 1024).toFixed(0)} KB in total).`);
