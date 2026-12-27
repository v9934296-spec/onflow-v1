"""Synthetic contract checks for the evaluator. These do not count as skate footage."""
import json
from types import SimpleNamespace

import pytest

from app.schemas.canvas import FACTS, EVENTS, Observation
from tests.regression import corpus
from tests.regression.test_gemini_hallucination import RegressionGeminiResult, _assert_contract


def test_real_clip_preflight_rejects_empty_duplicate_and_missing_coverage(tmp_path, monkeypatch):
    target = tmp_path / "registry.json"
    target.write_text('{"fixtures":[]}')
    with pytest.raises(ValueError, match="100"):
        corpus.validate_corpus(target)
    entries = [{
        "id": str(i), "clip": f"{i}.mp4", "reviewer": "human", "approved_for_evaluation": True,
        "metadata": {"stance": "switch" if i % 2 else "regular", "tricks": ["ollie"]},
        "conditions": ["clear"] if i else ["poor_light", "camera_motion", "occlusion"],
        "contract": {"landed_must_be": "yes" if i % 2 else "no", "expected_frame": None if not i else
                     {"event": "both_on", "view": "rear", "at_ms": 200}},
    } for i in range(100)]
    target.write_text(json.dumps({"fixtures": entries}))
    with pytest.raises(ValueError, match="Missing"):
        corpus.validate_corpus(target)
    monkeypatch.setattr(corpus, "inspect_clip", lambda path, label: "same")
    with pytest.raises(ValueError, match="Duplicate footage"):
        corpus.validate_corpus(target)
    monkeypatch.setattr(corpus, "inspect_clip", lambda path, label: path.name)
    assert corpus.validate_corpus(target) == 100
    entries[0]["conditions"] = ["clear"]
    target.write_text(json.dumps({"fixtures": entries}))
    with pytest.raises(ValueError, match="poor light"):
        corpus.validate_corpus(target)


def test_checks_frame_labels_and_abstention():
    assert FACTS.keys() == EVENTS.keys()
    label = Observation(event="both_on", at_ms=400, view="front")
    primary = SimpleNamespace(frame_observation=label, model_dump=lambda **kwargs: {},
                              quality_signals=[SimpleNamespace(name="landing_control", evidence=FACTS["both_on"])])
    review = RegressionGeminiResult(primary, {"landed": "yes"})
    contract = {"landed_must_be": "yes", "expected_frame": label.model_dump()}
    _assert_contract(review, contract, "valid", 0)
    for expected in [None, {**label.model_dump(), "at_ms": 500}, {**label.model_dump(), "event": "front_off"}]:
        with pytest.raises(AssertionError):
            _assert_contract(review, dict(contract, expected_frame=expected), "invalid", 0)
