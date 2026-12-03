import assert from "node:assert/strict";
import test from "node:test";
import { DictionaryEngine, keysForEntry } from "../dist/engine.js";

const entry = (source, word, pos, definitions, other) => ({
  source, word, pos, senses: definitions.map((text, n) => ({ n, glosses: [text] })), ...other,
});
const records = [
  entry("simple", "overhead", "adj", ["Above one's head."]),
  entry("english", "overhead", "noun", ["Extra resources needed to run an operation."]),
  entry("simple", "go", "verb", ["Move."], { forms: [["went", ["past"]]] }),
  entry("english", "went", "verb", [], { targets: ["go", "unreachable"] }),
  entry("english", "go", "verb", ["Travel.", "Proceed."]),
  entry("english", "saw", "noun", ["Tool."]),
  entry("english", "saw", "verb", [], { targets: ["see"] }),
  entry("english", "see", "verb", ["Perceive."], { forms: [["saw", []]] }),
  entry("english", "figure out", "verb", ["Understand."]),
];
const engine = (sources = ["simple", "english"]) =>
  new DictionaryEngine(async key => records.filter(row => keysForEntry(row).includes(key)), sources);

test("same spelling preserves POS and sources regardless of primary hit", async () => {
  const result = await engine().lookup("  OvErHeAd ");
  assert.equal(result.status, "found");
  assert.deepEqual(result.candidates.map(c => [c.source, c.pos]),
    [["simple", "adj"], ["english", "noun"]]);
  assert.match(result.candidates[1].sourceUrl, /\/overhead#English$/);
  assert.equal(result.candidates[1].license, "CC BY-SA 4.0");
  assert.equal((await engine(["simple"]).lookup("overhead")).candidates.length, 1);
});

test("aliases, redirect edges and exact homographs coexist without duplicate routes", async () => {
  const went = await engine().lookup("WENT");
  assert.deepEqual(went.candidates.map(c => [c.lemma, c.match]),
    [["go", "form"], ["go", "link"], ["go", "link"]]);
  const saw = await engine().lookup("saw");
  assert.deepEqual(saw.candidates.map(c => [c.lemma, c.match]), [["saw", "exact"], ["see", "form"]]);
});

test("normalizes full phrase and returns explicit misses", async () => {
  assert.equal((await engine().lookup(" FIGURE\u00a0 \tOUT ")).candidates[0].lemma, "figure out");
  assert.deepEqual(await engine().lookup("xyzzy"), { status: "not-found", key: "xyzzy", reason: "no-entry" });
  for (const query of ["", "1234", null, "a".repeat(257), "a\0b"]) {
    assert.equal((await engine().lookup(query)).reason, "invalid");
  }
});

test("store errors propagate rather than masquerading as a missing word", async () => {
  const failing = new DictionaryEngine(async () => { throw new Error("store error"); }, ["simple"]);
  await assert.rejects(failing.lookup("overhead"), /store error/);
});
