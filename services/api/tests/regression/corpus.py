"""Offline preflight for the real-clip release check. Never contacts a provider."""
import hashlib
import json
import math
from pathlib import Path
from typing import Literal

import cv2
from pydantic import BaseModel, ConfigDict, Field

from app.schemas.canvas import Observation

ROOT = Path(__file__).parent / "fixtures"
REGISTRY_PATH = ROOT / "registry.json"
CHALLENGES = {"poor_light", "camera_motion", "occlusion"}


class Labels(BaseModel):
    model_config = ConfigDict(strict=True)
    landed_must_be: Literal["yes", "no", "unclear"]
    # Explicit null means an event would be an unsupported diagnosis.
    expected_frame: Observation | None


class Metadata(BaseModel):
    model_config = ConfigDict(strict=True)
    stance: Literal["regular", "switch", "nollie", "fakie"]
    tricks: list[str] = Field(min_length=1)


class Fixture(BaseModel):
    model_config = ConfigDict(strict=True)
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]+$")
    clip: str = Field(pattern=r"^[a-zA-Z0-9_-]+\.mp4$")
    reviewer: str = Field(pattern=r"\S")
    approved_for_evaluation: Literal[True]
    conditions: list[Literal["clear", "poor_light", "camera_motion", "occlusion"]] = Field(min_length=1)
    metadata: Metadata
    contract: Labels


def inspect_clip(path: Path, label: Observation | None) -> str:
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"Missing or linked video: {path.name}")
    cap = cv2.VideoCapture(str(path))
    try:
        fps = cap.get(cv2.CAP_PROP_FPS)
        count = cap.get(cv2.CAP_PROP_FRAME_COUNT)
        if not math.isfinite(fps) or fps <= 0 or not math.isfinite(count) or not 0 < count / fps <= 30:
            raise ValueError(f"Invalid video duration: {path.name}")
        if label and (label.at_ms >= count / fps * 1000 or
                      not cap.set(cv2.CAP_PROP_POS_MSEC, label.at_ms)):
            raise ValueError(f"Invalid event time: {path.name}")
        ok, frame = cap.read()
        if not ok or frame is None:
            raise ValueError(f"Undecodable frame: {path.name}")
    finally:
        cap.release()
    with path.open("rb") as fp:
        return hashlib.file_digest(fp, "sha256").hexdigest()


def validate_corpus(path: Path = REGISTRY_PATH) -> int:
    raw = json.loads(path.read_text(encoding="utf8"))["fixtures"]
    if not isinstance(raw, list) or len(raw) < 100:
        raise ValueError("Need at least 100 independently labeled skate attempts")
    ids, hashes, stances, outcomes, conditions, events = set(), set(), set(), set(), set(), set()
    for entry in raw:
        item = Fixture.model_validate(entry)
        if item.id in ids:
            raise ValueError(f"Duplicate attempt ID: {item.id}")
        label = item.contract.expected_frame
        digest = inspect_clip(path.parent / "clips" / item.clip, label)
        if digest in hashes:
            raise ValueError(f"Duplicate footage: {item.id}")
        ids.add(item.id)
        hashes.add(digest)
        stances.add(item.metadata.stance)
        outcomes.add(item.contract.landed_must_be)
        conditions.update(item.conditions)
        events.add(label.event if label else None)
    if not {"yes", "no"} <= outcomes or len(stances) < 2 or not CHALLENGES <= conditions:
        raise ValueError("Include makes, bails, multiple stances, poor light, camera motion and occlusion")
    if None not in events or len(events) < 2:
        raise ValueError("Include both visible events and cases requiring abstention")
    return len(hashes)


if __name__ == "__main__":
    try:
        print(f"Ready for evaluation: {validate_corpus()} distinct videos")
    except (ValueError, OSError, KeyError) as exc:
        raise SystemExit(f"Evaluation blocked: {exc}") from exc
