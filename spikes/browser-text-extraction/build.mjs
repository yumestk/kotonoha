import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { mkdir, cp, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dictionary = resolve(here, '../dictionary-engine');
const [archive, install = join(here, 'install')] = process.argv.slice(2);
if (!archive) throw new Error('Usage: node build.mjs PATH/english.jsonl.gz [INSTALL_DIR]');
const target = resolve(install);
const expected = JSON.parse(await readFile(join(dictionary, 'benchmark/results-r1/english.metadata.json'), 'utf8'));
const hash = createHash('sha256');
for await (const piece of createReadStream(archive)) hash.update(piece);
if (hash.digest('hex') !== expected.artifactSha256) throw new Error('Use the frozen Phase 0A-R1 English artifact.');
const tsc = process.env.PHASE0B_TSC || join(dictionary, 'node_modules/typescript/bin/tsc');
for (const [project, outDir] of [[here, target], [dictionary, join(target, 'engine')]]) {
  execFileSync(process.execPath, [tsc, '-p', join(project, 'tsconfig.json'), '--outDir', outDir], { stdio: 'inherit' });
}
await mkdir(join(target, 'artifacts'), { recursive: true });
for (const name of ['manifest.json', 'worker.js', 'options.html', 'options.js']) {
  await cp(join(here, 'src', name), join(target, name));
}
await cp(archive, join(target, 'artifacts/english.jsonl.gz'));
await cp(join(dictionary, 'benchmark/results-r1/english.metadata.json'), join(target, 'artifacts/english.metadata.json'));
for (const name of ['NOTICE.md', 'LICENSE-dictionary-data.md']) {
  await cp(resolve(here, '../../licenses', name), join(target, 'artifacts', name));
}
console.log(target);
