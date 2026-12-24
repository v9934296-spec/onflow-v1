"""One observed event, never provider-authored components or measurements."""
import json
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

EVENTS = {
    "catch_air": "timing", "catch_ground": "timing",
    "feet_bolts": "board_control", "feet_center": "board_control",
    "shoulders_parallel": "body_alignment", "shoulders_open": "body_alignment",
    "both_on": "landing_control", "front_off": "landing_control", "back_off": "landing_control",
}


# A closed, phase-specific vocabulary shared with the native client. The
# provider must report the same fact in two fields. Never infer it from prose.
FACTS: dict[str, str] = json.loads(Path(__file__).with_name("event_facts.json").read_text())


def supports_event(event: str, evidence: object) -> bool:
    return isinstance(evidence, str) and evidence.strip() == FACTS[event]


class Observation(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    event: Literal["catch_air", "catch_ground", "feet_bolts", "feet_center",
                   "shoulders_parallel", "shoulders_open", "both_on", "front_off", "back_off"]
    view: Literal["side_left", "side_right", "front", "rear"]
    at_ms: int = Field(ge=0, lt=30000)


class FrameObservation(Observation):
    # Populated only by the worker after checking the uploaded file.
    width: int = Field(gt=0)
    height: int = Field(gt=0)
    source: str = Field(pattern=r"^[a-f0-9]{64}$")
