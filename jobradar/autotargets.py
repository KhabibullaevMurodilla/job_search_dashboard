"""Boards for a plain list of employer names, found and checked automatically.

`sources.targets_file` names a text file with one employer per line. On every
scan each name is turned into a job board the same way `job-radar discover`
does it, and the answer is remembered in a cache file next to the list so the
next scan does not ask again.

What is checked, and when:

  * A name with no cache entry is discovered now.
  * A cached board is trusted for `sources.targets_recheck_days` days, then
    read again. Live: kept. Dead (answered, nothing posted): dropped and the
    name is discovered again. Unreachable (a network problem, not a verdict
    on the board): kept, because calling that dead is how a live employer
    gets lost.
  * A name that found nothing is tried again after the same interval.

Only a board whose identity came back "ok" is used. `discover` can also
return "unchecked" and "mismatch", and a guessed board for the wrong company
is worse than none, so neither is used.
"""
from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path

from . import adapters
from .models import Source
from .state import atomic_write_text

DEFAULT_RECHECK_DAYS = 14
WORKERS = 8


def read_names(path) -> list[str]:
    """One employer per line. Blank lines and `#` comments are ignored."""
    out, seen = [], set()
    for line in Path(path).read_text(encoding="utf-8-sig").splitlines():
        name = line.split("#", 1)[0].strip()
        if name and name.lower() not in seen:
            seen.add(name.lower())
            out.append(name)
    return out


def cache_path(targets_file) -> Path:
    p = Path(targets_file)
    return p.with_name(p.name + ".cache.json")


def _load_cache(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _discover_name(name: str) -> tuple[list[dict], str]:
    """(boards, why_none). Raises on a network failure so it is not cached."""
    from .discover import discover
    found = discover(name)
    boards = [{"company": f.company, "url": f.url, "platform": f.platform,
               "domain": f.domain, "live_jobs": f.live_jobs}
              for f in found if f.identity == "ok" and f.live_jobs > 0]
    if boards:
        return boards, ""
    if not found:
        return [], "no readable job board found"
    kinds = sorted({f.identity or "?" for f in found})
    return [], "found, but not usable (" + ", ".join(kinds) + ")"


def _recheck_board(board: dict) -> bool | None:
    """True live, False dead, None cannot tell (keep it)."""
    from .discover import validate_source
    try:
        row = validate_source(adapters.prepare(Source.from_dict(board)))
    except Exception:
        return None
    if row.get("verdict") == "dead" and row.get("prunable"):
        return False
    if row.get("verdict") in ("live", "ok", "unchecked", "mismatch"):
        return True if row.get("live_jobs", 0) else None
    return None


def _refresh(name: str, entry: dict | None) -> dict | None:
    """The cache entry for `name`, or None when the network failed."""
    now = datetime.now().isoformat(timespec="seconds")
    try:
        if entry and entry.get("boards"):
            kept = []
            for b in entry["boards"]:
                verdict = _recheck_board(b)
                if verdict is not False:
                    kept.append(b)
            if kept:
                return {"checked": now, "boards": kept, "why": ""}
        boards, why = _discover_name(name)
        return {"checked": now, "boards": boards, "why": why}
    except Exception:
        return None


def boards(cfg, problems: list | None = None, stats: dict | None = None,
           now: datetime | None = None) -> list[Source]:
    """The boards for every name in `cfg.targets_file`, ready to scan."""
    if not cfg.targets_file:
        return []
    tf = Path(cfg.targets_file).expanduser()
    if not tf.is_absolute() and getattr(cfg, "path", None):
        tf = Path(cfg.path).parent / tf
    if not tf.is_file():
        if problems is not None:
            problems.append(("sources.targets_file", f"{tf} does not exist"))
        return []
    names = read_names(tf)
    cpath = cache_path(tf)
    cache = _load_cache(cpath)
    now = now or datetime.now()
    limit = timedelta(days=cfg.targets_recheck_days)

    def fresh(entry) -> bool:
        try:
            return now - datetime.fromisoformat(entry["checked"]) < limit
        except (KeyError, TypeError, ValueError):
            return False

    todo = [n for n in names if not (n.lower() in cache and fresh(cache[n.lower()]))]
    changed = False
    if todo:
        with ThreadPoolExecutor(max_workers=WORKERS) as pool:
            results = list(pool.map(lambda n: _refresh(n, cache.get(n.lower())), todo))
        for n, entry in zip(todo, results):
            if entry is not None:
                cache[n.lower()] = entry
                changed = True
    if changed:
        try:
            atomic_write_text(cpath, json.dumps(cache, indent=1, ensure_ascii=False))
        except OSError:
            pass     # a cache that cannot be written costs time next run, not roles

    out, seen, missing = [], set(), []
    excl = {p.lower() for p in cfg.exclude_platforms}
    for n in names:
        entry = cache.get(n.lower())
        bs = (entry or {}).get("boards") or []
        if not bs:
            missing.append(n)
            continue
        for b in bs:
            if b["url"] in seen:
                continue
            if (b.get("platform") or "").lower() in excl:
                continue
            seen.add(b["url"])
            s = adapters.prepare(Source.from_dict(b))
            out.append(s)
    if stats is not None:
        stats["targets_names"] = len(names)
        stats["targets_boards"] = len(out)
        stats["targets_checked_now"] = len(todo)
    if problems is not None and missing:
        shown = ", ".join(missing[:8]) + (" ..." if len(missing) > 8 else "")
        problems.append((
            "sources.targets_file",
            f"no readable board yet for {len(missing)} of {len(names)} names "
            f"({shown}). They are tried again every "
            f"{cfg.targets_recheck_days} days"))
    return out
