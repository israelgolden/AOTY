#!/usr/bin/env python3
"""Fills fetched.json, art/ and thumb/ from albums.json. Re-run after changing albums; existing entries are kept."""
import json, re, struct, subprocess, tempfile, time, unicodedata, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
R = Path(__file__).parent
data = json.loads((R/"albums.json").read_text())
F = R/"fetched.json"; got = json.loads(F.read_text()) if F.exists() else {}
UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130 Safari/537.36", "Accept-Language": "en-US,en"}
plain = lambda s: re.sub(r"[\W_]+", "", unicodedata.normalize("NFKD", s.casefold()).encode("ascii", "ignore").decode()) or s
def raw(u):
    for n in range(3):
        try: return urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=20).read()
        except urllib.error.HTTPError as e:
            if e.code in (401, 404) or n == 2: raise
            time.sleep(4)
def itunes(p, **q): return json.loads(raw(f"https://itunes.apple.com/{p}?" + urllib.parse.urlencode({**q, "country": "us"})))["results"]
def album(p):
    if p.get("lookup"): return itunes("lookup", id=p["lookup"])[0]
    want = plain(p["album"]); names = [p["artist"], re.split(r" & ", p["artist"])[0]]
    for a in names:
        for r in itunes("search", term=f"{a} {p['album']}", entity="album", limit=15):
            if plain(r["collectionName"]) == want and plain(names[1]) in plain(r["artistName"]): return r
    for a in names:
        for art in [x for x in itunes("search", term=a, entity="musicArtist", limit=8) if plain(x["artistName"]) == plain(a)][:2]:
            for r in itunes("lookup", id=art["artistId"], entity="album", limit=200):
                if r.get("wrapperType") == "collection" and plain(r["collectionName"]) == want: return r
def swatch(path, n=12):
    with tempfile.TemporaryDirectory() as t:
        b = Path(t)/"a.bmp"
        subprocess.run(["sips","-z",str(n),str(n),"-s","format","bmp",str(path),"--out",str(b)], capture_output=True, check=True); b = b.read_bytes()
    off, = struct.unpack_from("<I", b, 10); w, h = struct.unpack_from("<ii", b, 18); st = struct.unpack_from("<H", b, 28)[0]//8; line = (w*st+3)//4*4
    rows = [[b[off+y*line+x*st+2:off+y*line+x*st+3]+b[off+y*line+x*st+1:off+y*line+x*st+2]+b[off+y*line+x*st:off+y*line+x*st+1] for x in range(w)] for y in range(abs(h))]
    return b"".join(c for r in (rows[::-1] if h > 0 else rows) for c in r).hex()
def video(p):
    q = f"{p['artist'] if p['artist']!='@' else '@ band'} {p['song']}"
    page = raw("https://www.youtube.com/results?" + urllib.parse.urlencode({"search_query": q})).decode("utf8", "ignore")
    seen = []
    for v in re.findall(r'"videoRenderer":\{"videoId":"([\w-]{11})"', page):
        if v not in seen: seen.append(v)
    first = None
    for v in seen[:6]:
        try: o = json.loads(raw("https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v=" + v))
        except Exception: continue
        hit = {"yt": v, "ytTitle": o["title"], "ytBy": o["author_name"]}
        if plain(p["song"])[:14] in plain(o["title"]) and plain(re.split(r" & ", p["artist"])[0]) in plain(o["title"] + o["author_name"]): return hit
        first = first or hit
    return {"ytGuess": first}
def one(p):
    g = dict(got.get(p["id"], {})); msg = []
    try:
        if "apple" not in g:
            r = album(p)
            if r:
                songs = [s for s in itunes("lookup", id=r["collectionId"], entity="song", limit=60) if s.get("wrapperType") == "track"]
                g.update(apple=r["collectionViewUrl"].split("?")[0], date=r["releaseDate"][:10], mins=round(sum(s.get("trackTimeMillis", 0) for s in songs)/60000), songOk=any(plain(p["song"])[:12] in plain(s["trackName"]) for s in songs))
                for d, s in (("art", 800), ("thumb", 160)): (R/d/f"{p['id']}.jpg").write_bytes(raw(r["artworkUrl100"].replace("100x100bb", f"{s}x{s}bb")))
                g["sw"] = swatch(R/"thumb"/f"{p['id']}.jpg")
    except Exception as e: msg.append(f"apple: {e}")
    try:
        if "yt" not in g: g.pop("ytGuess", None); g.update(video(p))
    except Exception as e: msg.append(f"youtube: {e}")
    return p["id"], g, msg
with ThreadPoolExecutor(4) as ex:
    for i, g, msg in ex.map(one, data["places"]):
        got[i] = g; F.write_text(json.dumps(got, indent=1, ensure_ascii=False))
        print(i, "|", g.get("date"), g.get("mins"), "min songOk", g.get("songOk"), "|", g.get("ytTitle"), "/", g.get("ytBy"), "| guess" if g.get("ytGuess") else "", g.get("ytGuess") or "", *msg, flush=True)
