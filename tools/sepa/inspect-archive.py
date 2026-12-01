#!/usr/bin/env python3
"""Download and inspect the latest official SEPA weekday ZIP without loading it into RAM."""
import csv
import io
import json
import os
import sys
import tempfile
import urllib.request
import zipfile
from datetime import datetime, timezone

if len(sys.argv) != 2:
    raise SystemExit("Uso: inspect-archive.py URL_ZIP")

url = sys.argv[1]
request = urllib.request.Request(
    url,
    headers={"User-Agent": "ComparadorArgentina/1.0 SEPA validation", "Accept": "application/zip"},
)
max_bytes = 1024 * 1024 * 1024
fd, path = tempfile.mkstemp(prefix="sepa-", suffix=".zip")
os.close(fd)
downloaded = 0
try:
    with urllib.request.urlopen(request, timeout=90) as response, open(path, "wb") as output:
        status = response.status
        content_length = response.headers.get("Content-Length")
        last_modified = response.headers.get("Last-Modified")
        etag = response.headers.get("ETag")
        while True:
            chunk = response.read(1024 * 1024)
            if not chunk:
                break
            downloaded += len(chunk)
            if downloaded > max_bytes:
                raise RuntimeError("El ZIP supera el límite de seguridad de 1 GiB.")
            output.write(chunk)

    report = {
        "http_status": status,
        "downloaded_bytes": downloaded,
        "content_length": content_length,
        "http_last_modified": last_modified,
        "etag": etag,
        "retrieved_at_utc": datetime.now(timezone.utc).isoformat(),
        "archive_members": [],
    }
    with zipfile.ZipFile(path) as archive:
        members = [item for item in archive.infolist() if not item.is_dir()]
        for item in members:
            entry = {"name": item.filename, "size": item.file_size}
            if item.filename.lower().endswith(".csv"):
                with archive.open(item) as raw:
                    text = io.TextIOWrapper(raw, encoding="utf-8-sig", newline="")
                    reader = csv.reader(text, delimiter="|", quotechar='"')
                    entry["headers"] = next(reader, [])
                    entry["sample_rows"] = []
                    for row in reader:
                        if row:
                            entry["sample_rows"].append(row[:min(len(row), 12)])
                        if len(entry["sample_rows"]) >= 2:
                            break
            report["archive_members"].append(entry)
    if not report["archive_members"]:
        raise RuntimeError("El ZIP no contiene archivos de datos.")
    print(json.dumps(report, ensure_ascii=False, indent=2))
finally:
    try:
        os.unlink(path)
    except FileNotFoundError:
        pass
