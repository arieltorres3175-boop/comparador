#!/usr/bin/env python3
"""Probe the live API used by the official Precios Claros website without logging its public key."""
import json
import re
import urllib.parse
import urllib.request
from html.parser import HTMLParser

HOME = "https://www.preciosclaros.gob.ar/index.html"
ORIGIN = "https://www.preciosclaros.gob.ar"

class PageAssets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.scripts = []
        self.inline = []
        self.in_script = False
    def handle_starttag(self, tag, attrs):
        if tag.lower() == "script":
            self.in_script = True
            src = dict(attrs).get("src")
            if src:
                self.scripts.append(urllib.parse.urljoin(HOME, src))
    def handle_endtag(self, tag):
        if tag.lower() == "script":
            self.in_script = False
    def handle_data(self, data):
        if self.in_script and data.strip():
            self.inline.append(data)

def get_text(url, headers=None):
    req = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
        "Accept-Language": "es-AR,es;q=0.9,en-US;q=0.8,en;q=0.7",
        "Accept-Encoding": "identity",
        "Sec-Ch-Ua": '"Chromium";v="130", "Google Chrome";v="130", "Not?A_Brand";v="99"',
        "Sec-Ch-Ua-Mobile": "?0",
        "Sec-Ch-Ua-Platform": '"Windows"',
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "cross-site",
        **(headers or {}),
    })
    with urllib.request.urlopen(req, timeout=30) as response:
        return response.read(8 * 1024 * 1024).decode("utf-8", "replace")

html = get_text(HOME)
page = PageAssets()
page.feed(html)
sources = list(page.inline)
for script_url in page.scripts:
    try:
        sources.append(get_text(script_url))
    except Exception:
        continue
source = "\n".join(sources).replace(r"\/", "/")
key_match = re.search(r"(?i)(?:var|let|const)\s+API_KEY\s*=\s*['\"]([^'\"]+)['\"]", source)
base_match = re.search(r"(?i)(?:var|let|const|window\.)\s*NEW_API_URL\s*=\s*['\"]([^'\"]+)['\"]", source)
dev_match = re.search(r"(?i)(?:var|let|const|window\.)\s*NEW_API_URL_DEV\s*=\s*['\"]([^'\"]+)['\"]", source)
api_key = key_match.group(1) if key_match else None
api_base = base_match.group(1).rstrip("/") if base_match else None
if not api_base and dev_match:
    api_base = dev_match.group(1).rstrip("/")
if not api_key or not api_base:
    print(json.dumps({
        "api_key_found": bool(api_key),
        "api_base_found": bool(api_base),
        "source_scripts": len(page.scripts),
        "api_key_header_found": "x-api-key" in source.lower(),
        "api_base_assignments": re.findall(r"(?i)NEW_API_URL(?:_DEV)?\s*=\s*([^;]{1,180})", source)[:10],
    }, ensure_ascii=False, indent=2))
    raise SystemExit("No se pudo determinar de forma automática la configuración pública del API oficial.")

headers = {
    "x-api-key": api_key,
    "Origin": ORIGIN,
    "Referer": HOME,
    "Accept": "application/json, text/plain, */*",
}
lat, lng = "-34.603722", "-58.381592"

def probe(name, path, params):
    url = api_base + path + "?" + urllib.parse.urlencode(params)
    try:
        body = get_text(url, headers)
        data = json.loads(body)
        if isinstance(data, dict):
            summary = {
                "status": "ok",
                "top_level_keys": list(data.keys())[:20],
                "total": data.get("total", data.get("totalPagina")),
            }
            if isinstance(data.get("sucursales"), list):
                summary["sample_branches"] = [
                    {k: item.get(k) for k in ("id", "banderaDescripcion", "direccion", "localidad", "lat", "lng")}
                    for item in data["sucursales"][:3]
                ]
            if isinstance(data.get("productos"), list):
                summary["sample_products"] = [
                    {k: item.get(k) for k in ("id", "nombre", "marca", "presentacion", "precioMin", "precioMax")}
                    for item in data["productos"][:3]
                ]
            if isinstance(data.get("producto"), dict):
                summary["product"] = {k: data["producto"].get(k) for k in ("id", "nombre", "marca", "presentacion")}
                summary["sample_branches"] = [
                    {k: item.get(k) for k in ("id", "banderaDescripcion", "direccion", "localidad", "preciosProducto")}
                    for item in data.get("sucursales", [])[:3]
                ]
            return {"probe": name, "url": api_base + path, **summary}
        return {"probe": name, "status": "unexpected_json_type"}
    except Exception as exc:
        return {"probe": name, "status": "error", "error": type(exc).__name__, "detail": str(exc)[:300]}

results = [
    probe("branches", "/sucursales", {"lat": lat, "lng": lng, "limit": 5}),
    probe("search_leche", "/productos", {"string": "leche", "lat": lat, "lng": lng, "offset": 0, "limit": 5}),
    probe("exact_ean_milk", "/producto", {"limit": 5, "id_producto": "7790742335609", "lat": lat, "lng": lng}),
]
print(json.dumps({
    "api_base": api_base,
    "api_key_found": True,
    "api_key_length": len(api_key),
    "results": results,
}, ensure_ascii=False, indent=2))
