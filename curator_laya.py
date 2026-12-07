"""Personal Laya hints for thumbnail design. Run with --help for the offline commands."""

import argparse
import hashlib
import json
import os
import shutil
import tempfile
from collections import Counter, defaultdict
from pathlib import Path
from zipfile import ZipFile


PRIVATE = Path(__file__).resolve().parent / ".framedna-private"
RUBRIC = "thumbnail-design-v1"
RATINGS = ("Bad", "Average", "Good")
RATING = {"rating": {"type": "choice", "instructions": "How would this reviewer rate this thumbnail design?",
                     "criteria": list(RATINGS)}}
VISUAL = {
    "focus": ("How is attention distributed?", ["one focal point", "several focal points", "no clear focal point"]),
    "text": ("How does the lettering read at this preview size?", ["legible text", "hard-to-read text", "no text"]),
    "layout": ("How densely is the frame composed?", ["sparse layout", "moderately filled layout", "dense layout"]),
    "subject": ("Which subject dominates?", ["portrait", "object", "scene", "lettering", "abstract artwork"]),
    "contrast": ("How distinct is the main subject from the background?", ["strong separation", "weak separation"]),
}
VISUAL_QUESTIONS = {key: {"type": "choice", "instructions": prompt, "criteria": values}
                    for key, (prompt, values) in VISUAL.items()}


def new_agent():
    from laya import VegaAgent
    return VegaAgent()


def describe(image_path, agent):
    """Extract once from an authorized local original, independently of all reviewer labels."""
    from PIL import Image, ImageOps

    with image_path.open("rb") as source:
        digest = hashlib.sha256()
        for chunk in iter(lambda: source.read(128 * 1024), b""):
            digest.update(chunk)
        source.seek(0)
        with Image.open(source) as original:
            preview = ImageOps.exif_transpose(original).convert("RGB")
        preview.thumbnail((480, 480), Image.Resampling.LANCZOS)
        answers = agent.predict(image=preview, questions=VISUAL_QUESTIONS)["answers"]
    features = {key: a["choice"] for key, a in answers.items()
                if key in VISUAL and a.get("route") == "auto" and not a.get("abstain")
                and a.get("choice") in VISUAL[key][1]}
    return {"asset_version": digest.hexdigest(), "rubric_version": RUBRIC, "features": features}


def design_features(record):
    raw = record["features"]
    if not isinstance(raw, dict):
        raise ValueError("features must be a JSON object")
    result = []
    for key, (_, choices) in VISUAL.items():
        if key in raw:
            if raw[key] not in choices:
                raise ValueError(f"invalid {key} feature: {raw[key]!r}")
            result.append(raw[key])
    return tuple(result)


def asset_id(record):
    value = record["asset_version"]
    if not isinstance(value, str) or not value.strip():
        raise ValueError("asset_version must identify a specific artwork version")
    return value


def read_reviews(path, reviewer):
    """Read a current annotation snapshot, never a stream of undo/revision events."""
    unique = {}
    with path.open(encoding="utf-8") as source:
        for number, line in enumerate(source, 1):
            if not line.strip():
                continue
            try:
                row = json.loads(line)
                if row["reviewer"] != reviewer or row.get("training_eligible") is not True:
                    continue
                if row.get("rubric_version") != RUBRIC:
                    continue
                if row.get("independent") is not True or row.get("rating") in (None, "Skip"):
                    continue
                version = asset_id(row)
                rating = row["rating"]
                if type(rating) is int and 0 <= rating <= 2:
                    rating = RATINGS[rating]
                if rating not in RATINGS:
                    raise ValueError("rating must be Bad, Average, Good, or 0, 1, 2")
                features = design_features(row)
                family = row.get("design_family", version)
                if not isinstance(family, str) or not family.strip():
                    raise ValueError("design_family must be a nonempty string")
                item = (family, features, rating)
                if version in unique and unique[version] != item:
                    raise ValueError("conflicting current rows for the same asset version")
                unique[version] = item
            except (KeyError, TypeError, ValueError) as exc:
                raise ValueError(f"{path.name}, line {number}: {exc}") from exc
    return unique


def partition(family):
    bucket = int.from_bytes(hashlib.sha256(family.encode()).digest()[:4], "big") % 100
    if bucket < 65:
        return "fit"
    return "calibrate" if bucket < 80 else "test"


def training_rows(items):
    return [{"state": ", ".join(features), "gold": {"rating": label}} for features, label in items]


def hint(agent, features, history):
    if not features:
        return None
    answer = agent.predict(", ".join(features), RATING)["answers"]["rating"]
    label = answer.get("choice")
    if (label not in RATINGS or answer.get("route") != "auto" or answer.get("readout") != "ttt"
            or answer.get("abstain") or answer.get("outbound")):
        return None
    evidence = []
    for feature in features:
        counts = history.get(feature, {})
        total = sum(counts.values())
        hits = counts.get(label, 0)
        if hits >= 3 and hits * 3 >= total * 2:
            evidence.append((hits / total, total, hits, feature))
    if not evidence:
        return None
    _, total, hits, feature = max(evidence)
    return {"rating": label, "reason": f"You rated {hits} of {total} earlier designs with {feature} {label}."}


def fit_profile(reviews, reviewer, output, agent_factory=new_agent):
    splits = {"fit": [], "calibrate": [], "test": []}
    for family, features, rating in reviews.values():
        if features:
            splits[partition(family)].append((features, rating))
    fit = splits["fit"]
    labels = Counter(label for _, label in fit)
    history = defaultdict(Counter)
    for features, label in fit:
        for feature in features:
            history[feature][label] += 1
    report = {"enabled": False, "split_counts": {name: len(items) for name, items in splits.items()}}
    output.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        directory = Path(tmp)
        if (min(labels[label] for label in RATINGS) < 5 or len(splits["calibrate"]) < 10
                or len(splits["test"]) < 10):
            report["status"] = "collecting independent ratings"
        else:
            agent = agent_factory()
            fitted = agent.fit(training_rows(fit), questions=RATING, calibration_rows=training_rows(splits["calibrate"]))
            report["status"] = "personal head did not qualify"
            if "rating" in fitted["serving"]:
                majority = labels.most_common(1)[0][0]
                shown = correct = baseline = 0
                by_design = {}
                for features, actual in splits["test"]:
                    if features not in by_design:
                        by_design[features] = hint(agent, features, history)
                    result = by_design[features]
                    if result:
                        shown += 1
                        correct += result["rating"] == actual
                        baseline += majority == actual
                report.update(shown=shown, correct=correct, majority_correct=baseline)
                report["enabled"] = shown >= 10 and correct >= 0.8 * shown and correct > baseline
                report["status"] = "ready" if report["enabled"] else "held-out hints did not qualify"
                if report["enabled"]:
                    agent.save_calibration(str(directory))
        metadata = {"reviewer": reviewer, "rubric_version": RUBRIC, "report": report,
                    "history": history, "seen": sorted(reviews)}
        archive = directory / "profile.zip"
        with ZipFile(archive, "w") as bundle:
            bundle.writestr("profile.json", json.dumps(metadata))
            for name in ("heads.npz", "calibration.json", "manifest.json"):
                if (directory / name).is_file():
                    bundle.write(directory / name, name)
        archive.chmod(0o600)
        os.replace(archive, output)
    return report


class ReviewerHints:
    """Load once for an authenticated reviewer's session on the inference host."""

    def __init__(self, profile, reviewer, agent_factory=new_agent):
        self.agent = None
        if not profile.is_file():
            return
        with profile.open("rb") as snapshot:
            with ZipFile(snapshot) as bundle:
                metadata = json.loads(bundle.read("profile.json"))
            if (metadata["reviewer"] != reviewer or metadata.get("rubric_version") != RUBRIC
                    or not metadata["report"]["enabled"]):
                return
            self.seen = set(metadata["seen"])
            self.history = metadata["history"]
            self.by_design = {}
            # Laya accepts a path. Pin these exact bytes while a concurrent refit can replace the file.
            with tempfile.TemporaryDirectory() as tmp:
                policy = Path(tmp) / "policy.zip"
                snapshot.seek(0)
                with policy.open("wb") as copy:
                    shutil.copyfileobj(snapshot, copy)
                self.agent = agent_factory()
                self.agent.load_calibration(str(policy))

    def suggest(self, design, *, blind=False):
        if blind or self.agent is None or design.get("rubric_version") != RUBRIC or asset_id(design) in self.seen:
            return None
        features = design_features(design)
        if features not in self.by_design:
            self.by_design[features] = hint(self.agent, features, self.history)
        return self.by_design[features]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    describe_cmd = commands.add_parser("describe", help="read visual traits from an authorized local image")
    describe_cmd.add_argument("image", type=Path)
    fit_cmd = commands.add_parser("fit", help="fit and evaluate one reviewer's decision head")
    fit_cmd.add_argument("reviews", type=Path, help="current reviews as JSON Lines")
    suggest_cmd = commands.add_parser("suggest", help="print a hint or null")
    suggest_cmd.add_argument("design", type=Path, help="cached JSON from describe")
    suggest_cmd.add_argument("--blind", action="store_true")
    for command in (fit_cmd, suggest_cmd):
        command.add_argument("--reviewer", required=True, help="stable private reviewer ID")
    args = parser.parse_args()
    try:
        if args.command == "describe":
            result = describe(args.image, new_agent())
        else:
            profile = PRIVATE / (hashlib.sha256(args.reviewer.encode()).hexdigest() + ".zip")
            if args.command == "fit":
                result = fit_profile(read_reviews(args.reviews, args.reviewer), args.reviewer, profile)
            elif args.blind:
                result = None
            else:
                session = ReviewerHints(profile, args.reviewer)
                result = (session.suggest(json.loads(args.design.read_text(encoding="utf-8")))
                          if session.agent is not None else None)
    except (ImportError, KeyError, ValueError, OSError) as exc:
        parser.exit(1, f"{exc}\n")
    print(json.dumps(result))


if __name__ == "__main__":
    main()
