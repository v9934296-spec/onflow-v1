from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import HTTPException

from app.services.clip_v1_pipeline import _verify_upload_object
from app.services.object_storage import S3Storage


@pytest.mark.asyncio
@pytest.mark.parametrize("failure", ["metadata", "download", "truncated", None])
async def test_verify_keeps_video_on_storage_errors(failure: str | None) -> None:
    storage = object.__new__(S3Storage)
    storage._bucket = "test"
    storage._s3 = Mock()
    storage._s3.head_object.return_value = {"ContentLength": 2048}
    storage.delete = AsyncMock()
    body = storage._s3.get_object.return_value = {"Body": Mock()}
    body["Body"].read.return_value = b"ftyp" if failure == "truncated" else b"0000ftyp" + bytes(24)
    if failure == "metadata":
        storage._s3.head_object.side_effect = TimeoutError()
    if failure == "download":
        storage._s3.get_object.side_effect = TimeoutError()
    clip = SimpleNamespace(storage_key="test.mp4")
    if failure:
        with pytest.raises(HTTPException) as exc:
            await _verify_upload_object(storage, clip)
        assert exc.value.status_code == 503
    else:
        assert await _verify_upload_object(storage, clip) == 2048
        assert storage._s3.get_object.call_args.kwargs["Range"] == "bytes=0-31"
        body["Body"].close.assert_called_once()
    storage.delete.assert_not_awaited()
