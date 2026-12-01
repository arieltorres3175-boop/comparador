#!/usr/bin/env python3
"""Discover public script assets and API hosts used by the official Precios Claros page."""
import json
import re
import urllib.parse
import urllib.request
from html.parser import HTMLParser

BASE = "https://www.preciosclaros.gob.ar/index.html"

class Scripts(HTMLParser):
    def __init__(self):
        super().__init__()
        self.srcs = []
    def handle_starttag(self, tag, attrs):
        if tag.lower() == "script":
            src = dict(attrs).get("src")
            if src:
                self.srcs.append(urllib.parse.urljoin(BASE, src))

def fetch(url):
    req = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (compatible; ComparadorArgentina/1.0)",
        "Accept": "text/html,application/javascript,*/*",
    })
    with urllib.request.urlopen(req, timeout=30) as response:
        return response.read(8 * 1024 * 1024).decode("utf-8", "replace")

html = fetch(BASE)
parser = Scripts()
parser.feed(html)
hosts = set()
paths = set()
script_results = []
for url in parser.srcs:
    try:
        source = fetch(url)
    except Exception as exc:
        script_results.append({"script": urllib.parse.urlparse(url).path, "error": type(exc).__name__})
        continue
    for raw in re.findall(r"https?://[^\s\"'<>]+", source):
        parsed = urllib.parse.urlparse(raw.rstrip(");,"))
        if parsed.hostname:
            hosts.add(parsed.hostname)
            if any(word in parsed.path.lower() for word in ("prod/", "api", "sucursal", "producto")):
                paths.add(parsed.hostname + parsed.path)
    for raw in re.findall(r"/(?:prod/)?(?:sucursales|productos|producto)[^\s\"'<>]*", source, re.I):
        paths.add(raw.split("?")[0])
    script_results.append({
        "script": urllib.parse.urlparse(url).path,
        "bytes_read": len(source.encode("utf-8")),
        "mentions_api_key_header": bool(re.search(r"x-api-key", source, re.I)),
        "mentions_sucursal_search": bool(re.search(r"sucursales", source, re.I)),
        "mentions_product_search": bool(re.search(r"productos", source, re.I)),
    })
print(json.dumps({
    "page": BASE,
    "script_count": len(parser.srcs),
    "script_results": script_results,
    "api_hosts": sorted(hosts),
    "candidate_api_paths": sorted(paths),
}, ensure_ascii=False, indent=2))
