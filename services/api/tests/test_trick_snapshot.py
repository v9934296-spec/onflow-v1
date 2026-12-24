import json

from scripts.trick_snapshot import TARGET, snapshot


def test_bundled_registry_matches_api():
    assert json.loads(TARGET.read_text(encoding="utf8")) == snapshot(), "Run python -m scripts.trick_snapshot"
