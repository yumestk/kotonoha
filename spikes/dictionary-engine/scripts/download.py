#!/usr/bin/env python3
"""Download pinned inputs, or verify copies from an archive, using SHA-256."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess


def verify(file, snapshot):
    if file.stat().st_size != snapshot["bytes"]:
        raise ValueError(f"{file}: expected {snapshot['bytes']} bytes, got {file.stat().st_size}")
    with file.open("rb") as stream:
        if stream.read(2) != b"\x1f\x8b":
            raise ValueError(f"{file}: expected gzip bytes")
        stream.seek(0)
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    if digest != snapshot["sha256"]:
        raise ValueError(f"{file}: SHA-256 {digest} differs from the locked snapshot")
    print(f"{file.name}: {digest} verified", flush=True)


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("data", type=Path)
parser.add_argument("sources", nargs="*")
parser.add_argument("--mirror", help="HTTPS directory containing the filenames from snapshots.json")
parser.add_argument("--verify-only", action="store_true")
args = parser.parse_args()
snapshots = json.loads(Path(__file__).with_name("snapshots.json").read_text())
selected = args.sources or list(snapshots)
if unknown := set(selected) - snapshots.keys():
    parser.error(f"unknown sources: {sorted(unknown)}")
raw = args.data / "raw"
raw.mkdir(parents=True, exist_ok=True)
need = sum(snapshots[s]["bytes"] for s in selected if not (raw / snapshots[s]["file"]).exists())
if not args.verify_only and need and shutil.disk_usage(raw).free < need + 1024**3:
    parser.error("insufficient disk space for the missing downloads plus 1 GiB build headroom")
for source in selected:
    snapshot = snapshots[source]
    file = raw / snapshot["file"]
    if args.verify_only or file.exists():
        verify(file, snapshot)
        continue
    url = args.mirror.rstrip("/") + "/" + file.name if args.mirror else snapshot["url"]
    temp = file.with_suffix(file.suffix + ".part")
    try:
        subprocess.run(["curl", "--fail", "--location", "--retry", "2", "--connect-timeout", "20",
                        "--max-time", "2400", "--max-filesize", str(snapshot["bytes"]),
                        "--output", str(temp), url], check=True)
        verify(temp, snapshot)
        temp.replace(file)
    finally:
        temp.unlink(missing_ok=True)
