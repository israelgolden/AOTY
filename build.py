#!/usr/bin/env python3
"""Joins albums.json (yours to edit) with fetched.json into data.js. Anything set in albums.json wins."""
import json
from pathlib import Path
R = Path(__file__).parent
d = json.loads((R/"albums.json").read_text()); got = json.loads((R/"fetched.json").read_text())
for p in d["places"]:
    for k, v in got.get(p["id"], {}).items():
        if k not in ("ytGuess", "ytTitle", "ytBy", "songOk"): p.setdefault(k, v)
    gaps = [k for k in ("apple", "mins", "sw", "yt") if not p.get(k)]
    if gaps: print(p["id"], "is missing", gaps)
(R/"data.js").write_text("const DATA = " + json.dumps(d, ensure_ascii=False) + ";\n")
print(len(d["places"]), "places written")
