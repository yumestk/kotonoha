#!/usr/bin/env python3
"""Stream the three upstream snapshots into compact UTF-8 JSONL gzip files."""
import argparse
from collections import Counter
from contextlib import contextmanager
import gzip
import hashlib
import json
import re
from pathlib import Path
import time
import unicodedata
from xml.etree import ElementTree as ET

OLD = {"archaic", "obsolete"}
EXCLUDED_POS = {"character", "punct", "punctuation", "symbol", "affix", "prefix", "suffix",
                "infix", "interfix", "circumfix"}
SIMPLE_FORM = re.compile(
    r"^the (?:plural form|singular form|comparative(?: form)?|superlative(?: form)?|"
    r"(?:simple )?past tense(?: and past participle)?|simple past|past participle|present participle|"
    r"third-person singular(?: form)?) of ", re.I)
FORM_METADATA = {"canonical", "table-tags", "inflection-template", "class", "romanization"}
FILES = {"simple": "simple.jsonl.gz", "english": "english.jsonl.gz", "wordnet": "wordnet.xml.gz"}
HERE = Path(__file__).resolve().parents[1]


def normalize(text):
    return " ".join(unicodedata.normalize("NFC", text).replace("’", "'").lower().split())


def unique(values):
    return list(dict.fromkeys(value for value in values if value))


def valid_key(word):
    return bool(word and any(letter.isalpha() for letter in word))


def labels(obj):
    return unique([*obj.get("tags", []), *obj.get("raw_tags", [])])


def historical(tags):
    return any(tag.casefold().strip(" ()") in OLD for tag in tags)


def transform(row, source, counts, prune=True, research_examples=False):
    word, pos = row["word"], row["pos"]
    if prune and (pos in EXCLUDED_POS or not valid_key(word)):
        counts["entries_filtered_pos_or_key"] += 1
        counts["senses_filtered_pos_or_key"] += len(row.get("senses", []))
        return None
    senses = []
    targets = []
    table = row.get("forms", [])
    canonical = []
    if source == "simple":
        canonical = unique(f.get("form", "") for f in table
                           if {tag.casefold() for tag in labels(f)} in ({"canonical"}, {"singular"}, {"positive"})
                           and normalize(f.get("form", "")) != normalize(word))
    has_inflection = False
    for index, sense in enumerate(row.get("senses", [])):
        tags = unique([*labels(row), *labels(sense)])
        if prune and historical(tags):
            counts["senses_filtered_historical"] += 1
            continue
        links = [item["word"] for item in sense.get("form_of", []) if item.get("word")]
        glosses = sense.get("glosses", [])
        form_gloss = SIMPLE_FORM.match(glosses[-1]) if canonical and glosses else None
        if form_gloss:
            # A table alone can point at the wrong base on irregular forms.
            # Only replace a gloss with a link when the table and the gloss agree.
            has_inflection = True
            tail = normalize(glosses[-1][form_gloss.end():])
            inferred = [base for base in canonical
                        if re.match(re.escape(normalize(base)) + r"(?=$|[\s.,;:)!?])", tail)]
            links.extend(inferred)
            counts["simple_inferred_form_links" if inferred else "simple_conflicting_form_glosses"] += 1
        targets.extend(links)
        targets.extend(item["word"] for item in sense.get("alt_of", []) if item.get("word"))
        if links:
            counts["senses_replaced_by_form_links"] += 1
            continue
        if not glosses:
            counts["senses_filtered_no_gloss"] += 1
            continue
        item = {"n": index, "glosses": glosses}
        if sense.get("senseid"):
            item["sourceIds"] = sense["senseid"]
        if tags:
            item["labels"] = tags
        if sense.get("topics"):
            item["domains"] = sense["topics"]
        if research_examples:
            examples = unique(ex.get("text") for ex in sense.get("examples", [])
                              if ex.get("type", "example") == "example"
                              and not any(ex.get(k) for k in ("ref", "reference", "translation", "english")))
            if examples:
                item["examples"] = examples
        senses.append(item)
    if not senses and not targets:
        counts["entries_without_content"] += 1
        return None
    out = {"source": source, "word": word, "pos": pos, "senses": senses}
    forms = []
    for form in ([] if has_inflection else table):
        surface = form.get("form", "")
        tags = labels(form)
        if (valid_key(surface) and normalize(surface) != normalize(word)
                and not FORM_METADATA.intersection(tags) and not (prune and historical(tags))):
            forms.append([surface, tags])
    if forms:
        out["forms"] = forms
    if targets:
        out["targets"] = unique(targets)
    pronunciation = unique(sound.get("ipa") for sound in row.get("sounds", []))
    if pronunciation:
        out["ipa"] = pronunciation
    if "etymology_number" in row:
        out["homograph"] = row["etymology_number"]
    return out


def jsonline(obj):
    return (json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n").encode()


@contextmanager
def output(path):
    temp = path.with_suffix(path.suffix + ".part")
    try:
        with temp.open("wb") as file, gzip.GzipFile(filename="", mode="wb", fileobj=file,
                                                   compresslevel=5, mtime=0) as compressed:
            yield compressed
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def count_out(row, counts, keys, forms):
    counts["entries"] += 1
    counts["definition_senses"] += len(row["senses"])
    counts["examples"] += sum(len(s.get("examples", [])) for s in row["senses"])
    counts["senses_with_examples"] += sum(bool(s.get("examples")) for s in row["senses"])
    counts["entries_with_ipa"] += bool(row.get("ipa"))
    counts["multiword_entries"] += " " in normalize(row["word"])
    counts["form_rows"] += len(row.get("forms", []))
    counts["target_links"] += len(row.get("targets", []))
    if row["senses"]:
        keys.add(normalize(row["word"]))
    forms.update(normalize(form) for form, _ in row.get("forms", []))


def build_wiki(infile, outdir, source, probes, research_examples):
    raw, cleaned = Counter(), Counter()
    headings, keys, forms = set(), set(), set()
    destination = outdir / f"{source}.jsonl.gz"
    with gzip.open(infile, "rb") as lines, output(destination) as out, output(
            outdir / f"{source}.unpruned-probe.jsonl.gz") as probe:
        for line in lines:
            raw["all_rows"] += 1
            raw["uncompressed_bytes"] += len(line)
            # Fast prefilter for the pinned JSONL upstream formatting. JSON object still
            # decides language because a non-English record may contain nested en metadata.
            if b'"lang_code": "en"' not in line and b'"lang_code":"en"' not in line:
                continue
            entry = json.loads(line)
            if entry.get("lang_code") != "en":
                continue
            raw["english_rows"] += 1
            raw["english_bytes"] += len(line)
            heading = normalize(entry["word"])
            headings.add(heading)
            senses = entry.get("senses", [])
            raw["senses"] += len(senses)
            raw["examples"] += sum(len(s.get("examples", [])) for s in senses)
            raw["form_rows"] += len(entry.get("forms", []))
            is_prune_candidate = (heading in probes or any(normalize(f.get("form", "")) in probes
                                                            for f in entry.get("forms", [])))
            if is_prune_candidate:
                unpruned = transform(entry, source, Counter(), prune=False, research_examples=research_examples)
                if unpruned:
                    probe.write(jsonline(unpruned))
            row = transform(entry, source, cleaned, research_examples=research_examples)
            if row:
                count_out(row, cleaned, keys, forms)
                data = jsonline(row)
                cleaned["uncompressed_bytes"] += len(data)
                out.write(data)
    raw["distinct_english_headings"] = len(headings)
    cleaned["distinct_definition_headings"] = len(keys)
    cleaned["distinct_indexed_form_spellings"] = len(forms)
    cleaned["compressed_bytes"] = destination.stat().st_size
    return raw, cleaned


def wordnet_elements(infile):
    # Remove only completed top-level records, leaving their children available for extraction.
    with gzip.open(infile, "rb") as xml:
        lexicon = None
        for event, element in ET.iterparse(xml, events=("start", "end")):
            if event == "start" and element.tag == "Lexicon":
                lexicon = element
            if event == "end" and element.tag in {"LexicalEntry", "Synset"}:
                yield element
                lexicon.remove(element)


def build_wordnet(infile, outdir):
    pos_names = {"n": "noun", "v": "verb", "a": "adj", "s": "adj", "r": "adv"}
    raw, cleaned = Counter(), Counter()
    keys, forms = set(), set()
    synsets = {}
    for el in wordnet_elements(infile):
        if el.tag != "Synset":
            continue
        raw["synsets"] += 1
        synsets[el.get("id")] = (el.findtext("Definition"), [x.text for x in el.findall("Example") if x.text])
    destination = outdir / "wordnet.jsonl.gz"
    with output(destination) as out:
        for el in wordnet_elements(infile):
            if el.tag != "LexicalEntry":
                continue
            raw["lexical_entries"] += 1
            lemma = el.find("Lemma")
            senses = []
            for index, sense in enumerate(el.findall("Sense")):
                raw["lexical_senses"] += 1
                definition, examples = synsets[sense.get("synset")]
                if definition:
                    item = {"n": index, "glosses": [definition], "sourceIds": [sense.get("id")]}
                    if examples:
                        item["examples"] = examples
                    senses.append(item)
            row = {"source": "wordnet", "word": lemma.get("writtenForm"),
                   "pos": pos_names[lemma.get("partOfSpeech")], "senses": senses}
            variants = [[node.get("writtenForm"), []] for node in el.findall("Form")
                        if valid_key(node.get("writtenForm"))]
            if variants:
                row["forms"] = variants
            count_out(row, cleaned, keys, forms)
            data = jsonline(row)
            cleaned["uncompressed_bytes"] += len(data)
            out.write(data)
    with gzip.open(infile, "rb") as xml:
        raw["uncompressed_bytes"] = sum(len(chunk) for chunk in iter(lambda: xml.read(1024 * 1024), b""))
    raw["unique_synset_examples"] = sum(len(examples) for _, examples in synsets.values())
    cleaned["distinct_definition_headings"] = len(keys)
    cleaned["distinct_indexed_form_spellings"] = len(forms)
    cleaned["compressed_bytes"] = destination.stat().st_size
    return raw, cleaned


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("sources", nargs="*", choices=tuple(FILES), default=None)
    parser.add_argument("--research-examples", action="store_true",
                        help="include legacy unverified Wiktionary usage examples for local research")
    args = parser.parse_args()
    outdir = args.data / "built"
    outdir.mkdir(parents=True, exist_ok=True)
    fixture = HERE / "benchmark/fixtures/cases.json"
    cases = json.loads(fixture.read_text())
    probes = {normalize(c[k]) for c in cases if c["lemma"] for k in ("surface", "lemma")}
    snapshots = json.loads(Path(__file__).with_name("snapshots.json").read_text())
    for source in args.sources or FILES:
        started = time.monotonic()
        infile = args.data / "raw" / FILES[source]
        raw, cleaned = (build_wordnet(infile, outdir) if source == "wordnet"
                        else build_wiki(infile, outdir, source, probes, args.research_examples))
        raw["compressed_bytes"] = infile.stat().st_size
        artifact = outdir / f"{source}.jsonl.gz"
        stats = {"source": source, "rawSha256": sha256(infile), "artifactSha256": sha256(artifact),
                 "fixtureSha256": sha256(fixture), "raw": raw, "processed": cleaned,
                 "buildSeconds": round(time.monotonic() - started, 3)}
        (outdir / f"{source}.stats.json").write_text(json.dumps(stats, indent=2) + "\n")
        name, page_base, license_id = {
            "simple": ("Simple English Wiktionary contributors", "https://simple.wiktionary.org/wiki/", "CC-BY-SA-4.0"),
            "english": ("English Wiktionary contributors", "https://en.wiktionary.org/wiki/", "CC-BY-SA-4.0"),
            "wordnet": ("Open English WordNet team and Princeton WordNet", "https://en-word.net/", "CC-BY-4.0 + Princeton WordNet License"),
        }[source]
        example_policy = ("upstream-wordnet-research" if source == "wordnet" else
                          "local-research-only-unverified" if args.research_examples else "omit-unverified")
        metadata = {"source": source, "snapshot": snapshots[source], "rawSha256": stats["rawSha256"],
                    "artifactSha256": stats["artifactSha256"], "attribution": name,
                    "sourcePageBase": page_base, "license": license_id, "examplePolicy": example_policy,
                    "exampleCount": cleaned["examples"],
                    "changes": "English selection, field projection, lexical filters and directed forms; original definitions retained."}
        (outdir / f"{source}.metadata.json").write_text(json.dumps(metadata, indent=2) + "\n")
        print(json.dumps(stats), flush=True)


if __name__ == "__main__":
    main()
