from collections import Counter
import sys
from pathlib import Path
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from build import transform


class CleaningTest(unittest.TestCase):
    def test_simple_directs_formulaic_form_to_matching_lemma(self):
        raw = {"word": "went", "pos": "verb",
               "forms": [{"form": "go", "tags": ["canonical"]}, {"form": "gone", "tags": ["past"]}],
               "senses": [{"glosses": ["The simple past of go."]}]}
        result = transform(raw, "simple", Counter())
        self.assertEqual(result["targets"], ["go"])
        self.assertEqual(result["senses"], [])
        self.assertNotIn("forms", result)

    def test_simple_never_reverses_a_conflicting_form_table(self):
        raw = {"word": "worst", "pos": "adj",
               "forms": [{"form": "good", "tags": ["positive"]},
                         {"form": "better", "tags": ["comparative"]}],
               "senses": [{"glosses": ["The superlative form of bad."]}]}
        counts = Counter()
        result = transform(raw, "simple", counts)
        self.assertEqual(result["senses"][0]["glosses"], ["The superlative form of bad."])
        self.assertNotIn("targets", result)
        self.assertNotIn("forms", result)
        self.assertEqual(counts["simple_conflicting_form_glosses"], 1)

    def test_english_keeps_unlabeled_modern_sense_and_filters_quotation(self):
        raw = {"word": "thread", "pos": "noun", "sounds": [{"ipa": "/θɹɛd/"}],
               "senses": [
                   {"glosses": ["An unused historical sense."], "tags": ["archaic"]},
                   {"glosses": ["A series of messages."], "examples": [{"text": "His first thread."},
                    {"text": "A cited example.", "ref": "a media source"}]},
                   {"glosses": ["A separate field of execution."], "topics": ["computing"]},
               ]}
        result = transform(raw, "english", Counter(), research_examples=True)
        self.assertEqual(result["ipa"], ["/θɹɛd/"])
        self.assertEqual([s["n"] for s in result["senses"]], [1, 2])
        self.assertEqual(result["senses"][0]["examples"], ["His first thread."])
        self.assertEqual(result["senses"][1]["domains"], ["computing"])

    def test_release_drops_text_only_examples_in_both_wiktionaries(self):
        raw = {"word": "signal", "pos": "noun", "senses": [{"glosses": ["A sign."],
               "examples": [{"text": "A bare example."},
                            {"text": "Example with citation embedded in the text only."}]}]}
        for source in ("english", "simple"):
            with self.subTest(source=source):
                public = transform(raw, source, Counter())
                research = transform(raw, source, Counter(), research_examples=True)
                self.assertEqual(public["senses"][0]["glosses"], ["A sign."])
                self.assertNotIn("examples", public["senses"][0])
                self.assertEqual(len(research["senses"][0]["examples"]), 2)


if __name__ == "__main__":
    unittest.main()
