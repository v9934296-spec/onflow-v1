"""Run python -m scripts.trick_snapshot from services/api after registry changes."""
import hashlib
import json
from pathlib import Path

from app.routers.tricks import list_tricks

TARGET = Path(__file__).resolve().parents[3] / "src/domain/trickCatalog.json"


def snapshot():
    tricks = list_tricks("snapshot").model_dump(mode="json")["tricks"]
    version = hashlib.sha256(json.dumps(tricks, sort_keys=True).encode()).hexdigest()[:16]
    return {"version": version, "tricks": tricks}


if __name__ == "__main__":
    TARGET.write_text(json.dumps(snapshot(), ensure_ascii=False, indent=2) + "\n", encoding="utf8")
