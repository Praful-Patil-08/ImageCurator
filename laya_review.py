"""Run the existing Laya preference fit with reviewer-authored traits."""

import json
import sys
import tempfile
from contextlib import redirect_stdout
from copy import deepcopy
from pathlib import Path

from curator_laya import RATINGS, RUBRIC, VISUAL, ReviewerHints, fit_profile, new_agent


def remember_read(reader):
    """Reuse frozen reads. Each review still contributes its own label to the fit."""
    cache = {}

    def read(*args, **kwargs):
        key = json.dumps([args, kwargs], sort_keys=True)
        if key not in cache:
            cache[key] = reader(*args, **kwargs)
        return deepcopy(cache[key])

    return read


def decide(payload):
    allowed = {option for _, options in VISUAL.values() for option in options}
    trait = payload["trait"]
    rows = payload["rows"]
    if trait not in allowed or not isinstance(rows, list) or len(rows) > 240:
        raise ValueError("Invalid review traits.")
    group = next(key for key, (_, options) in VISUAL.items() if trait in options)
    group_options = VISUAL[group][1]
    reviews = {}
    for index, row in enumerate(rows):
        features = row["features"]
        rating = row["rating"]
        if (rating not in RATINGS or not isinstance(features, list) or not 1 <= len(features) <= 5
                or any(feature not in allowed for feature in features)):
            raise ValueError("Invalid review evidence.")
        key = str(index)
        match = next((feature for feature in features if feature in group_options), None)
        if match:
            reviews[key] = (key, (match,), rating)
    agent = None

    def get_agent():
        nonlocal agent
        if agent is None:
            import torch

            # These inputs are single short traits. Keep the local worker to one CPU thread.
            torch.set_num_threads(1)
            agent = new_agent()
            agent.vega.features = remember_read(agent.vega.features)
            agent.vega.engine.decide = remember_read(agent.vega.engine.decide)
        return agent

    with tempfile.TemporaryDirectory() as temporary:
        profile = Path(temporary) / "profile.zip"
        fit_profile(reviews, "local-reviewer", profile, get_agent)
        session = ReviewerHints(profile, "local-reviewer", get_agent)
        return session.suggest({"asset_version": "candidate", "rubric_version": RUBRIC, "features": {group: trait}})


if __name__ == "__main__":
    with redirect_stdout(sys.stderr):
        result = decide(json.load(sys.stdin))
    print(json.dumps({"suggestion": result}))
