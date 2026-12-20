"""Keep the generated client grounded in the actual FastAPI routes."""
import json
from pathlib import Path

from app.main import app


def test_openapi_snapshot_matches_api() -> None:
    snapshot = Path(__file__).resolve().parents[3] / "openapi" / "openapi.json"
    assert app.openapi() == json.loads(snapshot.read_text(encoding="utf-8"))
