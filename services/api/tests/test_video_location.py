from __future__ import annotations

from app.services.video_location import strip_location_metadata


def _box(box_type: bytes, payload: bytes) -> bytes:
    return (8 + len(payload)).to_bytes(4, "big") + box_type + payload


def test_strip_removes_quicktime_xyz_box() -> None:
    xyz = _box(b"\xa9xyz", b"+37.7749-122.4194/")
    udta = _box(b"udta", xyz + _box(b"name", b"keep-me"))
    moov = _box(b"moov", udta)
    ftyp = _box(b"ftyp", b"isom")
    original = ftyp + moov
    stripped = strip_location_metadata(original)
    assert b"+37.7749-122.4194/" not in stripped
    assert b"keep-me" in stripped
    assert b"ftyp" in stripped
    assert b"moov" in stripped


def test_strip_redacts_iso6709_marker_in_place() -> None:
    payload = b"com.apple.quicktime.location.ISO6709+37.3318-122.0312/"
    original = _box(b"ftyp", b"isom") + _box(b"free", payload)
    stripped = strip_location_metadata(original)
    assert b"+37.3318-122.0312/" not in stripped
    assert b"com.apple.quicktime.location.ISO6709" in stripped


def test_unrecognized_bytes_are_unchanged() -> None:
    junk = b"not-a-video"
    assert strip_location_metadata(junk) == junk
