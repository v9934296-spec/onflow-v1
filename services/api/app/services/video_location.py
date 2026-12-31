"""Strip GPS / location atoms from MP4 and QuickTime clips.

Launch contract: location metadata is removed before analysis. The client
strips first; this module is the server backstop, run in the ARQ worker
(clip_worker) on the already-downloaded clip — never on the API request path.
"""
from __future__ import annotations

import re
from pathlib import Path

# ISO-6709 coordinate strings used by QuickTime location tags.
_ISO6709 = re.compile(rb"[+-]\d{2,3}\.\d+[+-]\d{2,3}\.\d+(?:[+-]\d+(?:\.\d+)?)?/")

_LOCATION_BOXES = {
    b"\xa9xyz",
    b"loci",
    b"gps ",
    b"GPS ",
}

_CONTAINER_BOXES = {
    b"moov",
    b"trak",
    b"mdia",
    b"minf",
    b"stbl",
    b"udta",
    b"edts",
    b"dinf",
    b"moof",
    b"traf",
    b"mvex",
    b"meco",
    b"mere",
}

_LOCATION_MARKERS = (
    b"com.apple.quicktime.location.ISO6709",
    b"location.ISO6709",
    b"\xa9xyz",
)


def strip_location_metadata(data: bytes) -> bytes:
    """Return a copy of ``data`` with location atoms removed or redacted.

    Unrecognized payloads are returned unchanged so a strip failure never
    corrupts a readable clip.
    """
    if len(data) < 8:
        return data
    try:
        rewritten = _rewrite_boxes(data)
    except (ValueError, IndexError):
        rewritten = data
    return _redact_iso6709(rewritten)


def strip_location_file(path: str | Path) -> bool:
    """Strip location metadata in place. Returns True when the file changed."""
    target = Path(path)
    original = target.read_bytes()
    stripped = strip_location_metadata(original)
    if stripped == original:
        return False
    target.write_bytes(stripped)
    return True


def _redact_iso6709(data: bytes) -> bytes:
    if not any(marker in data for marker in _LOCATION_MARKERS):
        return data
    return _ISO6709.sub(lambda match: b"+" + b"0" * (len(match.group(0)) - 2) + b"/", data)


def _rewrite_boxes(data: bytes) -> bytes:
    out = bytearray()
    offset = 0
    length = len(data)
    while offset + 8 <= length:
        size, header, box_type, payload_start, box_end = _read_box(data, offset, length)
        if box_end > length or size < header:
            raise ValueError("truncated box")
        payload = data[payload_start:box_end]
        if box_type in _LOCATION_BOXES:
            # Keep the original box size so stco/co64 media offsets stay valid.
            out.extend(_free_box(size, header))
            offset = box_end
            continue
        if box_type == b"meta":
            rebuilt = _rewrite_meta(payload)
            out.extend(_pack_box(box_type, rebuilt, header))
        elif box_type in _CONTAINER_BOXES:
            rebuilt = _rewrite_boxes(payload)
            out.extend(_pack_box(box_type, rebuilt, header))
        else:
            out.extend(data[offset:box_end])
        offset = box_end
    if offset != length:
        # Trailing bytes that are not a box: keep the original file.
        raise ValueError("trailing bytes")
    return bytes(out)


def _rewrite_meta(payload: bytes) -> bytes:
    if len(payload) < 4:
        return payload
    return payload[:4] + _rewrite_boxes(payload[4:])


def _read_box(data: bytes, offset: int, limit: int) -> tuple[int, int, bytes, int, int]:
    size = int.from_bytes(data[offset : offset + 4], "big")
    box_type = data[offset + 4 : offset + 8]
    header = 8
    if size == 1:
        if offset + 16 > limit:
            raise ValueError("truncated large box")
        size = int.from_bytes(data[offset + 8 : offset + 16], "big")
        header = 16
    elif size == 0:
        size = limit - offset
    if size < header:
        raise ValueError("invalid box size")
    return size, header, box_type, offset + header, offset + size


def _free_box(size: int, header: int) -> bytes:
    if header == 16:
        return (1).to_bytes(4, "big") + b"free" + size.to_bytes(8, "big") + b"\x00" * (size - 16)
    return size.to_bytes(4, "big") + b"free" + b"\x00" * (size - 8)


def _pack_box(box_type: bytes, payload: bytes, header: int) -> bytes:
    size = header + len(payload)
    if header == 16:
        return (1).to_bytes(4, "big") + box_type + size.to_bytes(8, "big") + payload
    if size > 0xFFFFFFFF:
        return (1).to_bytes(4, "big") + box_type + (16 + len(payload)).to_bytes(8, "big") + payload
    return size.to_bytes(4, "big") + box_type + payload
