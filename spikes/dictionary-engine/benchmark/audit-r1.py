#!/usr/bin/env python3
"""Audit pinned English/Simple source rows and example-field coverage for R1."""
import argparse
from collections import Counter
import gzip
import json
from pathlib import Path

from score import sign_candidate

HERE = Path(__file__).resolve().parent
LEXICAL_FIELDS = {"word", "pos", "lang_code", "etymology_number", "redirect", "redirects"}
SENSE_FIELDS = {"glosses", "raw_glosses", "tags", "raw_tags", "topics", "form_of", "alt_of", "senseid", "links"}


def load(name):
    return json.loads((HERE / name).read_text())


def qualifies_legacy(example):
    return (example.get("text") and example.get("type", "example") == "example"
            and not any(example.get(k) for k in ("ref", "reference", "translation", "english")))


def scan(file, words, source):
    stats, rows = Counter(), []
    with gzip.open(file, "rb") as stream:
        for line_id, line in enumerate(stream, 1):
            if b'"lang_code": "en"' not in line and b'"lang_code":"en"' not in line:
                continue
            item = json.loads(line)
            if item.get("lang_code") != "en":
                continue
            senses = item.get("senses", [])
            all_examples = [e for sense in senses for e in sense.get("examples", [])]
            for example in all_examples:
                stats["total"] += 1
                stats["type:" + example.get("type", "(missing)")] += 1
                stats.update("field:" + key for key in example)
                if qualifies_legacy(example):
                    stats["legacy-permitted-raw"] += 1
                    stats.update("legacy-field:" + key for key in example)
            if item["word"].lower() in words:
                row = {k: v for k, v in item.items() if k in LEXICAL_FIELDS}
                row["rawLine"] = line_id
                row["senses"] = [{k: v for k, v in s.items() if k in SENSE_FIELDS} for s in senses]
                row["rawExampleFieldNames"] = sorted({k for e in all_examples for k in e})
                rows.append(row)
    return {"source": source, "searched": sorted(words), "records": rows, "rawExampleMetadataCounts": stats}


def accepted(scheme, marks):
    return {row["id"]: next(c for c in row["candidates"] if sign_candidate(c) == marks[row["id"]])
            for row in load(f"results/candidates-{scheme}.json") if marks.get(row["id"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("results", type=Path)
    args = parser.parse_args()
    cases = load("fixtures/cases.json")
    marks = load("fixtures/review.json")["senseSignatures"]
    a = accepted("A", marks["A"])
    b = accepted("B", marks["B"])
    deltas = {c["lemma"].lower() for i, c in a.items() if c.get("examples") and i in b and not b[i].get("examples")}
    targets = {c["surface"].lower() for c in cases if c["category"] == "technical" and not marks["B"][c["id"]]}
    related = {"proxy server", "duplex stream", "memory fragmentation", "buffer", "package registry", "software registry"}
    targets |= related
    args.results.mkdir(parents=True, exist_ok=True)
    for source, words, filename in (("english", targets, "raw-english-audit.json"),
                                    ("simple", deltas, "raw-simple-example-counts.json")):
        data = scan(args.data / "raw" / f"{source}.jsonl.gz", words, source)
        if source == "simple":
            del data["records"]
        (args.results / filename).write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
