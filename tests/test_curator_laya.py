import json
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from curator_laya import RATINGS, RUBRIC, ReviewerHints, describe, fit_profile, hint, partition, read_reviews


class FixtureAgent:
    """Deterministic answers to exercise the adapter without downloading model weights."""

    def predict(self, state=None, questions=None, image=None):
        if image is not None:
            assert image.size == (480, 240)
            return {"answers": {"focus": {"route": "auto", "choice": "one focal point"},
                                "layout": {"route": "review", "choice": "sparse layout"}}}
        label = dict(zip(("sparse layout", "moderately filled layout", "dense layout"), RATINGS))[state]
        return {"answers": {"rating": {"choice": label, "route": "auto", "readout": "ttt"}}}

    def fit(self, rows, questions, calibration_rows):
        assert rows and calibration_rows
        assert set(rows[0]) == {"state", "gold"}
        return {"serving": ["rating"]}

    def save_calibration(self, directory):
        (Path(directory) / "heads.npz").write_bytes(b"test head")

    def load_calibration(self, path):
        with ZipFile(path) as archive:
            assert archive.read("heads.npz") == b"test head"


class CuratorTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.profile = self.root / "reviewer.zip"

    def test_image_descriptor_keeps_only_accepted_observations(self):
        from PIL import Image
        image = self.root / "fixture.png"
        Image.new("RGB", (1200, 600)).save(image)
        descriptor = describe(image, FixtureAgent())
        self.assertEqual(descriptor["features"], {"focus": "one focal point"})
        self.assertEqual(len(descriptor["asset_version"]), 64)

    def test_snapshot_keeps_independent_authorized_current_ratings(self):
        source = self.root / "reviews.jsonl"
        row = {"reviewer": "me", "asset_version": "a", "features": {"text": "legible text"},
               "rubric_version": RUBRIC, "rating": 2, "training_eligible": True, "independent": True}
        rows = [row, row, dict(row, rating="Skip"), dict(row, reviewer="friend", rating="Bad"),
                dict(row, independent=False, rating="Bad"), dict(row, training_eligible=False, rating="Bad"),
                dict(row, rubric_version="different", rating="Bad")]
        source.write_text("\n".join(map(json.dumps, rows)))
        self.assertEqual(read_reviews(source, "me"), {"a": ("a", ("legible text",), "Good")})
        with source.open("a") as out:
            out.write("\n" + json.dumps(dict(row, rating="Bad")))
        with self.assertRaisesRegex(ValueError, "conflicting current rows"):
            read_reviews(source, "me")

    def test_profile_fit_reload_isolation_blind_and_replacement(self):
        items = {}
        choices = ("sparse layout", "moderately filled layout", "dense layout")
        for i in range(360):
            items[str(i)] = (f"template-{i // 3}", (choices[i % 3],), RATINGS[i % 3])
        report = fit_profile(items, "me", self.profile, FixtureAgent)
        self.assertTrue(report["enabled"])
        self.assertEqual(report["correct"], report["shown"])
        self.assertEqual(report["split_counts"]["test"], sum(partition(row[0]) == "test" for row in items.values()))
        session = ReviewerHints(self.profile, "me", FixtureAgent)
        design = {"asset_version": "unseen", "rubric_version": RUBRIC, "features": {"layout": "dense layout"}}
        result = session.suggest(design)
        self.assertEqual(result["rating"], "Good")
        self.assertIn("earlier designs with dense layout", result["reason"])
        self.assertIsNone(session.suggest(design, blind=True))
        self.assertIsNone(session.suggest(dict(design, rubric_version="different")))
        self.assertIsNone(session.suggest(dict(design, asset_version="0")))
        self.assertIsNone(ReviewerHints(self.profile, "friend", self.fail).suggest(design))
        self.assertIsNone(session.suggest(dict(design, features={})))
        fit_profile({}, "me", self.profile, self.fail)
        self.assertIsNone(ReviewerHints(self.profile, "me", self.fail).suggest(design))

    def test_underperforming_model_and_no_evidence_stay_silent(self):
        rows = {}
        for i in range(360):
            family = str(i)
            idx = i % 3
            label = RATINGS[(idx + (partition(family) == "test")) % 3]
            rows[family] = (family, (("sparse layout", "moderately filled layout", "dense layout")[idx],), label)
        self.assertFalse(fit_profile(rows, "me", self.profile, FixtureAgent)["enabled"])
        self.assertIsNone(hint(FixtureAgent(), ("dense layout",), {"dense layout": {"Good": 2}}))
        class GenericAgent:
            def predict(self, state, questions):
                return {"answers": {"rating": {"choice": "Good", "route": "auto", "readout": "engine"}}}
        self.assertIsNone(hint(GenericAgent(), ("dense layout",), {"dense layout": {"Good": 50}}))


if __name__ == "__main__":
    unittest.main()
