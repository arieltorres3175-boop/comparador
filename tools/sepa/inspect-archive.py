#!/usr/bin/env python3
"""Download and inspect a current SEPA weekday ZIP using browser-like headers."""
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
request = urllib.request.Request(url, headers={
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
    "Accept-Language": "es-AR,es;q=0.9,en-US;q=0.8,en;q=0.7",
    "Accept-Encoding": "identity",
    "Sec-Ch-Ua": '"Chromium";v="130", "Google Chrome";v="130", "Not?A_Brand";v="99"',
    "Sec-Ch-Ua-Mobile": "?0",
    "Sec-Ch-Ua-Platform": '"Windows"',
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "none",
    "Sec-Fetch-User": "?1",
    "Upgrade-Insecure-Requests": "1",
})
max_bytes = 1024 * 1024 * 1024
fd, path = tempfile.mkstemp(prefix="sepa-", suffix=".zip")
os.close(fd)
downloaded = 0
try:
    with urllib.request.urlopen(request, timeout=120) as response, open(path, "wb") as output:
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
        "outer_members": [],
        "inner_archives_inspected": [],
    }
    with zipfile.ZipFile(path) as outer:
        members = [item for item in outer.infolist() if not item.is_dir()]
        report["outer_members"] = [
            {"name": item.filename, "size": item.file_size}
            for item in members[:100]
        ]
        inner = [item for item in members if item.filename.lower().endswith(".zip")]
        report["inner_archive_count"] = len(inner)
        for item in inner[:3]:
            entry = {"name": item.filename, "size": item.file_size, "csv_files": []}
            try:
                nested_bytes = outer.read(item)
                with zipfile.ZipFile(io.BytesIO(nested_bytes)) as nested:
                    for csv_item in nested.infolist():
                        if csv_item.is_dir() or not csv_item.filename.lower().endswith(".csv"):
                            continue
                        csv_report = {"name": csv_item.filename, "size": csv_item.file_size}
                        with nested.open(csv_item) as raw:
                            text = io.TextIOWrapper(raw, encoding="utf-8-sig", newline="")
                            reader = csv.reader(text, delimiter="|", quotechar='"')
                            csv_report["headers"] = next(reader, [])
                            csv_report["sample_rows"] = []
                            for row in reader:
                                if row:
                                    csv_report["sample_rows"].append(row[:min(len(row), 18)])
                                if len(csv_report["sample_rows"]) >= 2:
                                    break
                        entry["csv_files"].append(csv_report)
                report["inner_archives_inspected"].append(entry)
            except Exception as exc:
                entry["error"] = f"{type(exc).__name__}: {str(exc)[:250]}"
                report["inner_archives_inspected"].append(entry)
    if not report["outer_members"]:
        raise RuntimeError("El ZIP no contiene archivos.")
    print(json.dumps(report, ensure_ascii=False, indent=2))
finally:
    try:
        os.unlink(path)
    except FileNotFoundError:
        pass
