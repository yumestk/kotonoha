#!/usr/bin/env python3
"""Compare the release-policy results to the preserved benchmark and score browser phases."""
import argparse
import json
import math
from pathlib import Path

from score import key, ratio, sign_candidate

HERE = Path(__file__).resolve().parent
FIELDS = ("endToEndMs", "messageDispatchMs", "workerStartupMs", "startupToListenerMs", "databaseOpenMs",
          "importMarkerMs", "indexLookupMs", "engineLookupMs", "resultSerializationMs", "responseDeliveryMs",
          "pageParseMs", "browserLaunchToPageReadyMs")


def read(path):
    return json.loads(path.read_text())


def candidate_without_examples(candidate):
    return {k: v for k, v in candidate.items() if k != "examples"}


def stats(values):
    ordered = sorted(values)
    if not ordered:
        return None
    return {"n": len(ordered), "p50": round(ordered[math.ceil(len(ordered) * .50) - 1], 3),
            "p95": round(ordered[math.ceil(len(ordered) * .95) - 1], 3) if len(ordered) >= 20 else None,
            "max": round(ordered[-1], 3)}


def index(rows):
    return {row["id"]: row.get("candidates", []) for row in rows}


def context_metrics(cases, old, actual, marks):
    positive = [row for row in cases if row["lemma"]]
    technical = [row for row in positive if row["category"] == "technical"]
    general = [row for row in positive if row["category"] == "general"]
    morphology = [row for row in positive if key(row["surface"]) != key(row["lemma"])]
    phrases = [row for row in positive if " " in key(row["surface"])]
    negatives = [row for row in cases if row["category"] == "negative"]
    approved = {}
    for id_, signatures in marks.items():
        approved[id_] = []
        for signature in signatures:
            prior, = [c for c in old[id_] if sign_candidate(c) == signature]
            hits = [c for c in actual[id_] if candidate_without_examples(c) == candidate_without_examples(prior)]
            assert hits, f"Approved original sense no longer returned for {id_}"
            approved[id_].extend(hits)
    return {
        "generalWord": ratio(sum(bool(actual[c["id"]]) for c in general), len(general)),
        "technicalWord": ratio(sum(bool(actual[c["id"]]) for c in technical), len(technical)),
        "technicalSense": ratio(sum(bool(approved.get(c["id"])) for c in technical), len(technical)),
        "contextSense": ratio(sum(bool(approved.get(c["id"])) for c in positive), len(positive)),
        "morphologyRecall": ratio(sum(any(key(a["lemma"]) == key(c["lemma"]) and a["pos"] == c["pos"]
                                         for a in actual[c["id"]]) for c in morphology), len(morphology)),
        "exactPhrase": ratio(sum(any(key(a["lemma"]) == key(c["lemma"]) and a["match"] == "exact"
                                    for a in actual[c["id"]]) for c in phrases), len(phrases)),
        "approvedWithExamples": ratio(sum(any(c.get("examples") for c in a) for a in approved.values()),
                                      sum(bool(a) for a in approved.values())),
        "negative": ratio(sum(not actual[c["id"]] for c in negatives), len(negatives)),
        "candidates": sum(map(len, actual.values())),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("results", type=Path, nargs="?", default=HERE / "results-r1")
    args = parser.parse_args()
    cases = read(HERE / "fixtures/cases.json")
    review = read(HERE / "fixtures/review.json")["senseSignatures"]
    correction = read(HERE / "evaluation-r1.json")
    id_ = correction["id"]
    original = next(row for row in cases if row["id"] == id_)
    assert original["pos"] == correction["original"]["pos"] and original["meaning"] == correction["original"]["meaning"]
    assert review["B"][id_] is None
    out = {"benchmarkCases": len(cases), "evaluationCorrection": correction, "measurements": {}}
    for file in sorted(args.results.glob("lifecycle-*.json")):
        run = read(file)
        scheme = run["scheme"]
        label = f'{run["browser"]}-{scheme}'
        old = index(read(HERE / f"results/candidates-{scheme}.json"))
        rows = read(args.results / f"candidates-{label}.json")
        assert [row["id"] for row in rows] == [row["id"] for row in cases]
        actual = index(rows)
        case_differences = {}
        for row in rows:
            row_id = row["id"]
            expected = [candidate_without_examples(s) for s in old[row_id]]
            assert not any(s.get("examples") for s in actual[row_id]), row_id
            assert (row["status"] == "found") == bool(actual[row_id]), row_id
            if actual[row_id] != expected:
                # Removing examples can collapse two otherwise identical candidate rows.
                old_set = {sign_candidate(s) for s in expected}
                new_set = {sign_candidate(s) for s in actual[row_id]}
                assert new_set == old_set, f"Unexpected candidate change {label}/{row_id}"
                case_differences[row_id] = [len(expected), len(actual[row_id])]
        marks = {k: [v] for k, v in review["B"].items() if v}
        if scheme == "C":
            for k, v in review["A"].items():
                if v:
                    marks.setdefault(k, []).append(v)
        original_scores = context_metrics(cases, old, actual, marks)
        marks[id_] = [correction["phase0CandidateSha256"]]
        revised_scores = context_metrics(cases, old, actual, marks)
        assert revised_scores["technicalSense"]["count"] == original_scores["technicalSense"]["count"] + 1
        assert all(v == [] for v in run["diagnostics"].values())
        out["measurements"][label] = {
            "beforeEvaluationCorrection": original_scores, "afterEvaluationCorrection": revised_scores,
            "caseCandidateCountDifferences": case_differences,
            "browserVersion": run["version"]["product"], "importMs": run["imported"]["ms"],
            "databaseBytes": run["diskBytesAfterImport"], "compressedBytes": sum(x["bytes"] for x in run["installedArtifacts"]),
            "acceptance": run["acceptance"],
            "lifecycleMs": {name: {field: result for field in FIELDS
                                   if (result := stats([r[field] for r in records if field in r]))}
                            for name, records in run["records"].items()},
        }
    assert out["measurements"], "No R1 measurements"
    (args.results / "summary-r1.json").write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n")
    print(args.results / "summary-r1.json")


if __name__ == "__main__":
    main()
