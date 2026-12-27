"""Retired database routes. Older clients get export instructions before any body is read."""

from fastapi import APIRouter, HTTPException

router = APIRouter()
RETIRED_PATHS = ("/import/tracker", "/import/tracker/databases")


def tracker_import_unavailable():
    raise HTTPException(
        status_code=410,
        detail="Direct database import from PokerTracker 4 and Holdem Manager 3 is unavailable. "
               "Export your hand histories as .txt files and select them in Import → Files.",
    )


for path in RETIRED_PATHS:
    router.add_api_route(path, tracker_import_unavailable, methods=["POST"], include_in_schema=False)
