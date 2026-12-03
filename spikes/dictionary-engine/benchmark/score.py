#!/usr/bin/env python3
"""Validate candidate evidence and summarize frozen coverage and lookup timings."""
import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import re
import statistics
import unicodedata

HERE = Path(__file__).resolve().parent
METRICS = ("p50", "p95", "p99")


def read(path):
    return json.loads(path.read_text())


def sign_candidate(row):
    raw = json.dumps(row, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()
    return hashlib.sha256(raw).hexdigest()


def key(text):
    return " ".join(unicodedata.normalize("NFC", text).replace("’", "'").lower().split())


def ratio(count, total):
    return {"count": count, "total": total, "percent": round(count / total * 100, 2) if total else None}


def latency(samples):
    values = sorted(row["ms"] for row in samples)
    return {"n": len(values), **{metric: round(values[math.ceil(q * len(values)) - 1], 4)
            for metric, q in zip(METRICS, (.50, .95, .99))}} if values else {"n": 0}


def time_groups(samples):
    return {"all": latency(samples), "hits": latency([r for r in samples if r["status"] == "found"]),
            **{k: latency([r for r in samples if r["kind"] == k])
               for k in ("exact", "inflected", "phrase")}}


def gloss_key(candidate):
    return (key(candidate["lemma"]), candidate["pos"],
            tuple(re.sub(r"[^\w\s]", "", key(line)) for line in candidate["glosses"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("results", type=Path, nargs="?", default=HERE / "results")
    args = parser.parse_args()
    cases = read(HERE / "fixtures/cases.json")
    review = read(HERE / "fixtures/review.json")
    case_ids = [case["id"] for case in cases]
    assert len(set(case_ids)) == len(case_ids)
    positives = [case for case in cases if case["lemma"]]
    assert all(key(c["surface"]) in key(c["context"]) and c["sourceUrl"] for c in positives)
    categories = Counter(c["category"] for c in cases)
    results = {}
    for scheme in ["A", "B", "C", "W", "U-A", "U-B"]:
        rows = read(args.results / f"candidates-{scheme}.json")
        assert [row["id"] for row in rows] == case_ids
        for row in rows:
            assert (row["status"] == "found") == bool(row.get("candidates"))
        results[scheme] = {r["id"]: r.get("candidates", []) for r in rows}

    approved = {}
    for scheme, decisions in review["senseSignatures"].items():
        wanted = [c["id"] for c in positives if scheme != "W" or c["category"] == "technical"]
        assert set(decisions) == set(wanted)
        approved[scheme] = {}
        for id_, signature in decisions.items():
            if signature:
                matches = [c for c in results[scheme][id_] if sign_candidate(c) == signature]
                assert len(matches) == 1, f"{scheme}/{id_}: stale or ambiguous sense reference"
                approved[scheme][id_] = matches[0]

    for id_ in case_ids:
        assert results["C"][id_] == results["A"][id_] + results["B"][id_], id_
    # Both sources were independently reviewed. Count availability if either
    # accepted sense has a usage example for that same context.
    approved["C"] = approved["B"] | approved["A"]
    for id_, candidate in approved["B"].items():
        if candidate.get("examples") and not approved["C"][id_].get("examples"):
            approved["C"][id_] = candidate
    summary = {"cases": len(cases), "categories": categories, "schemes": {}}
    for scheme in ["A", "B", "C", "W"]:
        rows = results[scheme]
        reviewed = approved[scheme]
        scored = {category: [c for c in cases if c["category"] == category] for category in categories}
        out = {"anyWord": {}, "sense": {}, "selectedSenseWithExample": {}}
        for cat, group in scored.items():
            if cat == "negative":
                out["negativePass"] = ratio(sum(not rows[c["id"]] for c in group), len(group))
                continue
            out["anyWord"][cat] = ratio(sum(bool(rows[c["id"]]) for c in group), len(group))
            if scheme == "W" and cat != "technical":
                continue
            matched = [reviewed[c["id"]] for c in group if c["id"] in reviewed]
            out["sense"][cat] = ratio(len(matched), len(group))
            out["selectedSenseWithExample"][cat] = ratio(sum(bool(c.get("examples")) for c in matched), len(matched))

        infl = [c for c in positives if key(c["surface"]) != key(c["lemma"])]
        phrases = [c for c in positives if " " in key(c["surface"])]
        out["morphologyRecall"] = ratio(sum(any(key(s["lemma"]) == key(c["lemma"]) and s["pos"] == c["pos"]
                                               for s in rows[c["id"]]) for c in infl), len(infl))
        out["phraseLookup"] = ratio(sum(any(key(s["lemma"]) == key(c["lemma"]) and s["match"] == "exact"
                                            for s in rows[c["id"]]) for c in phrases), len(phrases))
        denominator = categories["technical"] if scheme == "W" else len(positives)
        out["contextSense"] = ratio(len(reviewed), denominator)
        out["contextSenseWithExample"] = ratio(sum(bool(c.get("examples")) for c in reviewed.values()), len(reviewed))
        out["rowsWithAnyExample"] = ratio(sum(any(c.get("examples") for c in rows[r["id"]]) for r in positives),
                                          len(positives))
        out["totalCandidates"] = sum(map(len, rows.values()))
        out["technicalMissIds"] = [c["id"] for c in scored["technical"] if c["id"] not in reviewed]
        if scheme != "W":
            browser = read(args.results / f"browser-{scheme}.json")
            cold = [row for trial in browser["cold"] for row in trial["timings"]]
            warm = browser["warm"]["timings"]
            assert browser["externalRequests"] == [] and browser["offlinePostLoadRequests"] == 0
            assert all(boot["marker"] == browser["imported"]["count"] for boot in browser["cold"])
            out["performance"] = {
                "warmMs": time_groups(warm), "coldMs": time_groups(cold),
                "firstLookupEachBootMs": [round(boot["timings"][0]["ms"], 4) for boot in browser["cold"]],
                "openAndMarkerEachBootMs": [round(boot["openAndMarkerMs"], 4) for boot in browser["cold"]],
                "firstLookupIncludingOpenMs": [
                    round(boot["openAndMarkerMs"] + boot["timings"][0]["ms"], 4) for boot in browser["cold"]
                ],
                "importMs": round(browser["imported"]["ms"], 3),
                "importedRows": browser["imported"]["count"],
                "payloadBytes": browser["payloadBytes"], "unpackedHarnessBytes": browser["unpackedHarnessBytes"],
                "physicalIndexedDBBytes": browser["diskBytesAfterClose"],
                "originUsageEstimate": browser["imported"]["estimate"].get("usage"),
                "warmHeapBeforeBytes": browser["warm"]["jsHeapBefore"],
                "warmHeapAfterBytes": browser["warm"]["jsHeapAfter"],
            }
        summary["schemes"][scheme] = out

    both = approved["A"].keys() & approved["B"].keys()
    # The comparison uses original normalized gloss arrays, as a lower bound on overlap.
    summary["twoSources"] = {
        "casesWithSenseInBoth": len(both),
        "casesGainedByAddingAToB": sorted(approved["A"].keys() - approved["B"].keys()),
        "casesGainedByAddingBToA": sorted(approved["B"].keys() - approved["A"].keys()),
        "casesWithExactSameGloss": sum(bool({gloss_key(c) for c in results["A"][i]}
                                            & {gloss_key(c) for c in results["B"][i]}) for i in case_ids),
        "correctBSenseLostByStopAfterAnyAHit": sorted(i for i in approved["B"].keys() - both
                                                     if results["A"][i]),
    }
    summary["pruning"] = {
        s: {
            "reviewedHitAbsentFromScopedUnprunedProbe": sorted(
                i for i, candidate in approved[s].items()
                if gloss_key(candidate) not in {gloss_key(r) for r in results[f"U-{s}"][i]}),
            "casesWithProbeCandidatesRemoved": sorted(
                i for i in case_ids
                if {gloss_key(c) for c in results[f"U-{s}"][i]} - {gloss_key(c) for c in results[s][i]})
        } for s in ("A", "B")}
    rating = review["readability"]
    assert all(id_ in both for id_ in rating)
    summary["readability"] = {s: {"n": len(rating), "ratingCounts": Counter(row[s] for row in rating.values()),
                                  "median": statistics.median(row[s] for row in rating.values())}
                              for s in ("A", "B")}
    (args.results / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print("Wrote", args.results / "summary.json")


if __name__ == "__main__":
    main()
