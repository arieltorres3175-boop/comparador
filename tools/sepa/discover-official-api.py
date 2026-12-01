#!/usr/bin/env python3
"""Discover public script assets and API routes used by official Precios Claros."""
import json
import re
import urllib.parse
import urllib.request
from html.parser import HTMLParser

BASE = "https://www.preciosclaros.gob.ar/index.html"

class Assets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.scripts = []
        self.frames = []
    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag.lower() == "script" and values.get("src"):
            self.scripts.append(urllib.parse.urljoin(BASE, values["src"]))
        if tag.lower() == "iframe" and values.get("src"):
            self.frames.append(urllib.parse.urljoin(BASE, values["src"]))

def fetch(url):
    req = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (compatible; ComparadorArgentina/1.0)",
        "Accept": "text/html,application/javascript,*/*",
    })
    with urllib.request.urlopen(req, timeout=30) as response:
        return response.read(8 * 1024 * 1024).decode("utf-8", "replace")

html = fetch(BASE)
parser = Assets()
parser.feed(html)
script_urls = list(parser.scripts)
for frame in parser.frames:
    try:
        frame_html = fetch(frame)
        nested = Assets()
        nested.feed(frame_html)
        script_urls.extend(nested.scripts)
    except Exception:
        pass

hosts = set()
paths = set()
script_results = []
for url in dict.fromkeys(script_urls):
    try:
        source = fetch(url)
    except Exception as exc:
        script_results.append({"script": urllib.parse.urlparse(url).path, "error": type(exc).__name__})
        continue
    normalized = source.replace(r"\\/", "/").replace(r"\/", "/")
    for raw in re.findall(r"https?://[^\s\"'<>]+", normalized):
        parsed = urllib.parse.urlparse(raw.rstrip(");,"))
        if parsed.hostname:
            hosts.add(parsed.hostname)
            if any(word in parsed.path.lower() for word in ("prod/", "api", "sucursal", "producto")):
                paths.add(parsed.hostname + parsed.path)
    for raw in re.findall(r"/(?:prod/)?(?:sucursales|productos|producto)[^\s\"'<>]*", normalized, re.I):
        paths.add(raw.split("?")[0])
    key_header = re.search(r"x-api-key", normalized, re.I)
    key_context = None
    if key_header:
        left = max(0, key_header.start() - 180)
        right = min(len(normalized), key_header.end() + 220)
        key_context = normalized[left:right]
        key_context = re.sub(r"(?i)(x-api-key.{0,80}?[:=]\s*[\"']?)[A-Za-z0-9_-]{20,}", r"\1[REDACTED]", key_context)
    script_results.append({
        "script": urllib.parse.urlparse(url).path,
        "bytes_read": len(source.encode("utf-8")),
        "mentions_api_key_header": bool(key_header),
        "api_key_context_redacted": key_context,
        "mentions_sucursal_search": bool(re.search(r"sucursales", normalized, re.I)),
        "mentions_product_search": bool(re.search(r"productos", normalized, re.I)),
        "candidate_urls": sorted(set(re.findall(r"https?://[^\s\"'<>]+", normalized)))[:30],
    })
print(json.dumps({
    "page": BASE,
    "iframe_count": len(parser.frames),
    "script_count": len(set(script_urls)),
    "script_results": script_results,
    "api_hosts": sorted(hosts),
    "candidate_api_paths": sorted(paths),
}, ensure_ascii=False, indent=2))
