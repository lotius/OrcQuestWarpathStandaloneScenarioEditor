#!/usr/bin/env python3
"""Apply the 'renames' map in scripts/asset_expansion_overrides.json to the files
in images/, renaming placeholder art to canonical basenames.

Safe + reversible:
  * preserves each file's extension (only the basename changes);
  * refuses to clobber an existing target;
  * is idempotent -- a rename whose source is already gone and target exists is
    treated as done and skipped;
  * writes data/asset_rename_log.json recording every applied old->new path.

Usage:
    python scripts/rename_assets.py            # apply renames
    python scripts/rename_assets.py --revert   # undo using the log
    python scripts/rename_assets.py --dry-run  # show what would happen

After renaming, regenerate the manifest:
    powershell -NoProfile -ExecutionPolicy Bypass -File .\\scripts\\generate_asset_manifest.ps1
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
IMAGES = ROOT / "images"
OVERRIDES = ROOT / "scripts" / "asset_expansion_overrides.json"
LOG = ROOT / "data" / "asset_rename_log.json"


def find_file(category, basename):
    """Return the single image file for category/basename regardless of extension."""
    folder = IMAGES / category
    if not folder.is_dir():
        return None
    matches = [p for p in folder.iterdir() if p.is_file() and p.stem == basename]
    return matches[0] if matches else None


def apply(renames, dry_run=False):
    applied = []
    for old_id, new_base in renames.items():
        category, old_base = old_id.split("/", 1)
        src = find_file(category, old_base)
        dst_existing = find_file(category, new_base)

        if src is None:
            if dst_existing is not None:
                print(f"  skip (already renamed): {old_id} -> {category}/{new_base}")
            else:
                print(f"  MISSING (no source, no target): {old_id}")
            continue

        dst = src.with_name(new_base + src.suffix)
        if dst.exists():
            print(f"  CONFLICT (target exists, not overwriting): {dst.relative_to(ROOT)}")
            continue

        rel_old = src.relative_to(ROOT).as_posix()
        rel_new = dst.relative_to(ROOT).as_posix()
        print(f"  {'(dry) ' if dry_run else ''}{rel_old} -> {rel_new}")
        if not dry_run:
            src.rename(dst)
            applied.append({"old": rel_old, "new": rel_new})
    return applied


def revert():
    if not LOG.exists():
        print("No rename log found; nothing to revert.")
        return
    entries = json.loads(LOG.read_text(encoding="utf-8")).get("applied", [])
    for e in reversed(entries):
        old, new = ROOT / e["old"], ROOT / e["new"]
        if new.exists() and not old.exists():
            new.rename(old)
            print(f"  reverted {e['new']} -> {e['old']}")
        else:
            print(f"  skip (state changed): {e['new']}")
    LOG.unlink()
    print("Reverted; log removed.")


def main():
    args = set(sys.argv[1:])
    if "--revert" in args:
        revert()
        return

    dry = "--dry-run" in args
    data = json.loads(OVERRIDES.read_text(encoding="utf-8"))
    renames = data.get("renames", {})
    print(f"{'DRY RUN: ' if dry else ''}applying {len(renames)} renames...")
    applied = apply(renames, dry_run=dry)
    if not dry:
        LOG.parent.mkdir(parents=True, exist_ok=True)
        # Accumulate across runs so --revert can undo every applied rename, not
        # just the most recent batch. Dedup by (old, new).
        existing = []
        if LOG.exists():
            existing = json.loads(LOG.read_text(encoding="utf-8")).get("applied", [])
        seen = {(e["old"], e["new"]) for e in existing}
        merged = existing + [e for e in applied if (e["old"], e["new"]) not in seen]
        LOG.write_text(json.dumps({"applied": merged}, indent=2), encoding="utf-8")
        print(f"Renamed {len(applied)} files this run ({len(merged)} total logged). Log: {LOG.relative_to(ROOT)}")
        print("Now regenerate the manifest (generate_asset_manifest.ps1).")


if __name__ == "__main__":
    main()
