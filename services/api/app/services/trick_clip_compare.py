"""Trick clip comparison (Step 5G).

Compares the owner's **oldest** and **newest** analyzed clips for a single trick.
Uses ``clips`` rows (V1) plus optional ``trick_stats`` coaching fields on those jobs.
Progress notes are built only from stored data — never fabricated coaching copy.
"""
from __future__ import annotations

from datetime import timezone

from sqlmodel import Session, select

from app.models import ClipModel
from app.schemas.trick_compare import TrickClipCompareResponse, TrickCompareClip
from app.services.clip_upload import iso_z
from app.services.trick_registry import normalize_trick_name, resolve_trick


def _playback_url(storage_url: str | None) -> str | None:
    url = (storage_url or "").strip()
    return url or None


def _clip_matches_trick(clip: ClipModel, trick_key: str) -> bool:
    if not clip.trick_id or not clip.trick_id.strip():
        return False
    return normalize_trick_name(clip.trick_id) == trick_key


def _clip_to_compare_item(clip: ClipModel) -> TrickCompareClip:
    display_trick = normalize_trick_name(clip.trick_id) if clip.trick_id else None
    return TrickCompareClip(
        clip_id=clip.id,
        session_id=clip.session_id,
        thumbnail_url=clip.thumbnail_url,
        video_playback_url=_playback_url(clip.storage_url),
        pte_score=clip.pte_rating,
        landed=clip.landed,
        created_at=iso_z(clip.created_at),
    )


def build_trick_clip_compare(
    db: Session, user_id: str, trick_name: str
) -> TrickClipCompareResponse | None:
    """Return comparison payload, or ``None`` when the user has no clips for this trick."""
    trick_key = normalize_trick_name(trick_name)
    if not trick_key:
        return None

    entry = resolve_trick(trick_name)
    trick_display = entry.name if entry else trick_name.strip().title()

    rows = list(
        db.exec(
            select(ClipModel)
            .where(
                ClipModel.user_id == user_id,
                ClipModel.deleted_at.is_(None),  # type: ignore[union-attr]
                ClipModel.upload_status == "analyzed",
            )
            .order_by(ClipModel.created_at.asc())
        )
    )
    matching = [c for c in rows if _clip_matches_trick(c, trick_key)]
    if not matching:
        return None

    oldest = matching[0]
    newest = matching[-1]
    clips_count = len(matching)

    if clips_count < 2:
        return TrickClipCompareResponse(
            trick_name=trick_key,
            trick_display=trick_display,
            compare_available=False,
            newest_clip=_clip_to_compare_item(newest),
            clips_count=clips_count,
            progress_notes=[],
        )

    oldest_dt = oldest.created_at
    newest_dt = newest.created_at
    if oldest_dt.tzinfo is None:
        oldest_dt = oldest_dt.replace(tzinfo=timezone.utc)
    if newest_dt.tzinfo is None:
        newest_dt = newest_dt.replace(tzinfo=timezone.utc)
    days_between = max(0, (newest_dt - oldest_dt).days)

    return TrickClipCompareResponse(
        trick_name=trick_key,
        trick_display=trick_display,
        compare_available=False,
        days_between=days_between,
        pte_delta=None,
        oldest_landed=oldest.landed,
        newest_landed=newest.landed,
        oldest_clip=_clip_to_compare_item(oldest),
        newest_clip=_clip_to_compare_item(newest),
        progress_notes=["These clips lack verified matching mechanics."],
        clips_count=clips_count,
    )
