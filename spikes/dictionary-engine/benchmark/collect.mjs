import { createReadStream } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { createGunzip } from "node:zlib";
import { DictionaryEngine, keysForEntry, normalize } from "../dist/engine.js";

const [data, output] = process.argv.slice(2);
if (!data || !output) throw new Error("Usage: node benchmark/collect.mjs DATA_DIR RESULTS_DIR");
const cases = JSON.parse(await readFile(new URL("./fixtures/cases.json", import.meta.url), "utf8"));
const keys = new Set(cases.filter(c => c.lemma).flatMap(c => [normalize(c.surface), normalize(c.lemma)]));
for (const [scheme, source, name] of [
  ["W", "wordnet", "wordnet.jsonl.gz"],
  ["U-A", "simple", "simple.unpruned-probe.jsonl.gz"],
  ["U-B", "english", "english.unpruned-probe.jsonl.gz"],
]) {
  const index = new Map();
  const input = createReadStream(resolve(data, "built", name));
  const decompressed = createGunzip();
  input.on("error", error => decompressed.destroy(error));
  const lines = createInterface({ input: input.pipe(decompressed), crlfDelay: Infinity });
  for await (const line of lines) {
    const row = JSON.parse(line);
    for (const key of keysForEntry(row)) {
      if (!keys.has(key)) continue;
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(row);
    }
  }
  const engine = new DictionaryEngine(async key => index.get(key) ?? [], [source]);
  const found = [];
  for (const { id, surface } of cases) found.push({ id, ...await engine.lookup(surface) });
  await writeFile(resolve(output, `candidates-${scheme}.json`), JSON.stringify(found, null, 2) + "\n");
}
