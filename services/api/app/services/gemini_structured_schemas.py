"""
JSON Schema for Gemini enrichment only (`GenerateContentConfig.response_schema`).

Main clip analysis schema lives inline in `gemini_clip_analyzer.py`.
Use the SDK Schema nullable flag (google-genai 1.42 rejects union type arrays).
"""

from __future__ import annotations

from typing import Any

ENRICHMENT_RESPONSE_JSON_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "review_addendum": {"type": "string"},
        "observation_bullets": {
            "type": "array",
            "items": {"type": "string"},
        },
        "coaching": {
            "type": "object",
            "properties": {
                "body_position": {"type": "string", "nullable": True},
                "foot_placement": {"type": "string", "nullable": True},
                "timing": {"type": "string", "nullable": True},
                "board_control": {"type": "string", "nullable": True},
                "commitment": {"type": "string", "nullable": True},
                "balance": {"type": "string", "nullable": True},
                "style_notes": {"type": "string", "nullable": True},
                "improvement_drill": {"type": "string", "nullable": True},
            },
            "required": [
                "body_position",
                "foot_placement",
                "timing",
                "board_control",
                "commitment",
                "balance",
                "style_notes",
                "improvement_drill",
            ],
        },
        "landed": {
            "type": "string",
            "enum": ["yes", "no", "unclear"],
        },
    },
    "required": ["review_addendum", "landed"],
}
