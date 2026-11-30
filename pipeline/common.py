"""Shared helpers for the UniCiv pipeline: cached HTTP, paths, JSON IO."""
from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
INTERIM = ROOT / "data" / "interim"
WEB_DATA = ROOT / "web" / "data"
CURATED = Path(__file__).resolve().parent / "curated"
for _d in (RAW, INTERIM, WEB_DATA):
    _d.mkdir(parents=True, exist_ok=True)

UA = "UniCiv/0.1 (open-data research map)"
_session = requests.Session()
_session.headers["User-Agent"] = UA

# Counts real network requests per source so scripts can enforce budgets.
REQUEST_COUNT: dict[str, int] = {}


def _cache_path(source: str, url: str, params: dict | None, ext: str) -> Path:
    key = url + "?" + json.dumps(params or {}, sort_keys=True)
    h = hashlib.sha1(key.encode("utf-8")).hexdigest()[:20]
    d = RAW / source
    d.mkdir(parents=True, exist_ok=True)
    return d / f"{h}.{ext}"


def get_cached(source: str, url: str, params: dict | None = None, *, as_json: bool = True,
               budget: int | None = None, min_interval: float = 0.15, retries: int = 4,
               headers: dict | None = None, timeout: int = 120):
    """GET with a permanent on-disk cache under data/raw/<source>/.

    Re-running never repeats a request that already succeeded. `budget` caps the number of
    real requests made for `source` in this process (raises RuntimeError when exceeded).
    """
    path = _cache_path(source, url, params, "json" if as_json else "bin")
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8")) if as_json else path.read_bytes()
    last_err = None
    for attempt in range(retries):
        # the budget is checked before every real request, retries included
        if budget is not None and REQUEST_COUNT.get(source, 0) >= budget:
            raise RuntimeError(f"request budget for {source} exhausted ({budget})")
        try:
            time.sleep(min_interval)
            r = _session.get(url, params=params, timeout=timeout, headers=headers)
        except requests.RequestException as e:  # network error: retry
            REQUEST_COUNT[source] = REQUEST_COUNT.get(source, 0) + 1
            last_err = e
            time.sleep(2 ** attempt * 2)
            continue
        REQUEST_COUNT[source] = REQUEST_COUNT.get(source, 0) + 1
        if r.status_code in (429, 500, 502, 503, 504):
            last_err = RuntimeError(f"HTTP {r.status_code} for {r.url}")
            time.sleep(2 ** attempt * 2)
            continue
        if 400 <= r.status_code < 500:  # other client errors will not change on retry
            raise RuntimeError(f"HTTP {r.status_code} for {r.url}: {r.text[:200]}")
        try:
            r.raise_for_status()
            if as_json:
                data = r.json()
                path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
                return data
            path.write_bytes(r.content)
            return r.content
        except (requests.RequestException, ValueError) as e:  # ValueError: bad JSON
            last_err = e
            time.sleep(2 ** attempt * 2)
    raise RuntimeError(f"GET failed after {retries} tries: {url} ({last_err})")


def read_json(path: Path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def write_json(path: Path, data, *, compact: bool = True):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if compact:
        text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    else:
        text = json.dumps(data, ensure_ascii=False, indent=2)
    path.write_text(text, encoding="utf-8")
    return path


def short_id(url_or_id: str | None) -> str | None:
    """'https://openalex.org/I123' -> 'I123'; 'https://ror.org/00x' -> '00x'; Wikidata URL -> 'Q..'."""
    if not url_or_id:
        return None
    return str(url_or_id).rstrip("/").rsplit("/", 1)[-1]


def cache_date(source: str) -> str | None:
    """ISO date of the oldest cached response for `source` (when that data was retrieved)."""
    files = [p for p in (RAW / source).glob("*") if p.is_file()] if (RAW / source).exists() else []
    if not files:
        return None
    import datetime as _dt
    return _dt.date.fromtimestamp(min(p.stat().st_mtime for p in files)).isoformat()
