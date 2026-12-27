#!/usr/bin/env python3
"""Find the meme, sound effect or background music that fits a moment in a clip.

A thin layer over free public catalogues. It stores pointers, never media: a
file is downloaded only when an editor picks it (``get``).

==========  ==================================  =====================================
Ref         Source                              Holds
==========  ==================================  =====================================
``dank:``   DankMachine                         meme sounds, with plays and language
``green:``  soupup green screen                 meme clips and overlays to key out
``pack:``   soupup sound effects                plain effects, many of them CC0
``mint:``   SFXMint                             plain CC0 effects
``inco:``   Incompetech (Kevin MacLeod)         background music, CC BY 4.0
==========  ==================================  =====================================

Every source publishes its whole catalogue as one file. ``refresh`` reads those
files into a local SQLite index, so a search is fast, works offline and spends
no rate limit.

Two files are the user's own, and the studio ships neither. They live in
``sounds/`` of the studio home, or where ``--shelf`` and ``--uses`` point:

- ``shelf.json``: the user's own picks, with when to use each and when not to.
  They rank first. Without the file, the catalogues alone answer.
- ``uses.jsonl``: which finished clip used what, so a sound in 2 of the last 10
  clips drops down the list.

Region: DankMachine gives the language of each sound but no plays per country.
A region therefore keeps the sounds its viewers understand (their languages, or
no speech) and ranks those by plays worldwide. The output says so.

``mycs run source.search`` and ``source.get`` call this script. It also runs on
its own, with no studio project. Standard library only, Python 3.9 or later;
``get`` and ``measure`` also need ffmpeg.
"""

from __future__ import annotations

import argparse
import array
import contextlib
import csv
import datetime as dt
import gzip
import hashlib
import http.client
import io
import json
import math
import os
import re
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path



def studio_home() -> Path:
    """The studio home folder, by the same rule as ``src/core/settings/home.ts``."""
    if os.environ.get("MY_CREATIVE_STUDIO_HOME"):
        return Path(os.environ["MY_CREATIVE_STUDIO_HOME"])
    if sys.platform == "win32":
        return Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming") / "my-creative-studio"
    return Path.home() / ".config" / "my-creative-studio"


USER_AGENT = "my-creative-studio (open-source creative studio CLI)"
SHELF_FILE = studio_home() / "sounds" / "shelf.json"
USES_FILE = studio_home() / "sounds" / "uses.jsonl"
CACHE_DIR = studio_home() / "cache" / "sounds"
INDEX_VERSION = 5
MAX_AGE_DAYS = 7
RETRY_AFTER_S = 3600

DANK = "https://dankmachine.com"
GREEN = "https://greenscreen.soupup.ai"
PACK = "https://sfx.soupup.ai"
MINT = "https://huggingface.co/datasets/flreey/sfxmint-cc0-sound-effects/resolve/main"
MINT_FILES = "https://huggingface.co/api/datasets/flreey/sfxmint-cc0-sound-effects/tree/main/sample?limit=1000"
INCO = "https://incompetech.com/music/royalty-free"
APPLE = "https://rss.marketingtools.apple.com/api/v2/{country}/music/most-played/{limit}/songs.json"

KINDS = ("sfx", "meme", "music")
PER_KIND = {"sfx": 3, "meme": 2, "music": 1}
# Under this many plays a DankMachine sound is a stranger to viewers, so only the shelf may bring it.
KNOWN_PLAYS = {"sfx": 1000, "meme": 0, "music": 10000}

# Languages a region's viewers follow. A sound with no speech fits every region.
REGIONS = {
    "US": ("en",), "GB": ("en",), "CA": ("en",), "AU": ("en",), "NZ": ("en",), "IE": ("en",),
    "PH": ("en", "tl"), "IN": ("en", "hi"), "SG": ("en",), "ZA": ("en",), "NG": ("en",),
    "BR": ("pt",), "PT": ("pt",), "MX": ("es",), "ES": ("es",), "AR": ("es",), "CO": ("es",),
    "DE": ("de",), "AT": ("de",), "FR": ("fr",), "IT": ("it",), "NL": ("nl",), "PL": ("pl",),
    "TR": ("tr",), "RU": ("ru",), "JP": ("ja",), "KR": ("ko",), "ID": ("id",),
}
# DankMachine marks many titles in other languages as "no speech"; these words give them away to English viewers.
FOREIGN_WORDS = re.compile(
    r"\b(musica|música|triste|miau|gato|perro|risa|risada|grito|sonido|som|fondo|para|con|una|uma|del|dos|das|mi|meu|minha|"
    r"que|não|nao|por|muito|feliz|amor|corazon|fiesta|cancion|voz|efeito|efecto|suspenso|terror de|"
    r"müzik|gülme|sesi|korku|ses|geräusch|lachen|und|der|das|musik|bruit|rire|musique|avec|les|suara|ketawa)\b", re.I)
LATIN_ONLY = {"en", "tl", "pt", "es", "de", "fr", "it", "nl", "pl", "tr", "id"}

# Each job, with the words and phrases that find it in the catalogues.
JOBS = {
    "build": "riser|build up|suspense build", "tension": "suspense|tense|heartbeat", "reveal": "dramatic reveal|ta da|drum roll",
    "punchline": "vine boom|punchline|rimshot", "interrupt": "record scratch|needle scratch", "fail": "fail sound|fail trombone|sad trombone|womp womp",
    "awkward": "awkward|crickets", "suspicious": "sus|suspicious", "shock": "gasp|shocked|dramatic shock",
    "laugh": "laughing|laugh track", "win": "victory|winner|win sound", "money": "cash register|cha ching|money", "warning": "warning|alarm",
    "freeze": "record scratch|camera shutter|freeze frame", "transition": "whoosh|swoosh", "time-skip": "moments later|tape rewind|time card", "text": "pop sound|mouse click|typing",
    "sneak": "sneaky|sneaking", "chase": "chase|police siren", "fight": "punch|fight bell", "hype": "air horn|airhorn|hype", "dance": "dance|dancing", "entrance": "entrance|swagger|thug life", "celebrate": "celebration|cheer|confetti|party horn",
    "sad": "somber|sad piano", "mock-sad": "sad violin|tiny violin", "sweet": "aww|heartwarming|touching", "angry": "angry|rage",
    "explain": "ding|idea", "bed-calm": "calming|relaxed", "bed-tense": "suspenseful|unnerving", "bed-hype": "driving|driving intense",
    "bed-funny": "bouncy humorous|humorous",
}
# A fallback when the caller names no job: the start of a word hints at one.
# A cue that ends in a dot, or has fewer than 4 letters, is a whole word with its endings ("miss." is not "mission").
CUES = {
    "fail": "fail fall fell trip slip crash lose losing lost wrong miss. broke disappoint mess worse", "win": "win won victor champion succeed",
    "tension": "nervous tens suspens wait countdown scare afraid danger pressure", "build": "countdown prepar approach",
    "awkward": "awkward silen nobody cringe embarrass ignor", "suspicious": "suspicio stare cheat secret doubt sus",
    "shock": "shock gasp unbeliev surpris suddenly speechless", "reveal": "reveal turns unveil discover",
    "laugh": "laugh giggl joke hilarious", "money": "money prize cash dollar pay paid rich expens", "sweet": "hug letter gift help thank wholesome tender proud reunite reunion emotion touching love",
    "sad": "cry cries cried tears sad lonely grief goodbye die dies died dying death funeral cancer mourn", "angry": "angr rage furious scream yell mad", "chase": "chase run escape police",
    "fight": "fight punch hit box wrestl", "hype": "hype insane crowd dunk goal legendary", "dance": "dance dancing dances", "entrance": "struts strut entrance bodyguard swagger", "celebrate": "celebrat party cheer joy joyful", "sneak": "sneak hide creep tiptoe",
    "explain": "explain plan. idea learn", "interrupt": "interrupt stops cut wrong", "punchline": "brag punchline comeback roast says claim",
    "transition": "transition whoosh", "time-skip": "later meanwhile rewind", "freeze": "freeze frozen pause",
}
# The background music that suits each job.
BEDS = {
    "bed-funny": ("fail", "awkward", "laugh", "punchline", "sneak", "mock-sad", "bed-funny"),
    "bed-tense": ("tension", "build", "suspicious", "chase", "warning", "bed-tense"),
    "bed-hype": ("win", "hype", "dance", "entrance", "celebrate", "fight", "money", "bed-hype"),
    "bed-calm": ("explain", "bed-calm"),
}
# A joke sound ruins these, so they get music or nothing, unless the caller names a kind or a job.
TENDER = {"sweet", "sad"}
REAL_MEMES = ("gs-global-memes", "gs-gaming-anime", "gs-indian-memes")
STOPWORDS = set(
    "a an the and or but so to of in on at for with by from as is are was were be been being it its this that these "
    "those he she they him her them his their i we you my your our me us do does did done has have had will would can "
    "could just then than after before when while right away very really some someone something starts start gets get "
    "goes go one two out up down over into about what who how all not no says say said makes make sound effect meme "
    "moment clip video".split()
)
UNSAFE = re.compile(
    r"\b(porn\w*|sex\w*|nsfw|moan\w*|orgasm\w*|hentai|onlyfans|rape\w*|nigg\w*|fagg\w*|retard\w*|hitler|nazi\w*|"
    r"hub intro|ph intro|step ?bro|isis|allahu|allah|terroris\w*|suicid\w*|gore)\b",
    re.I,
)
LICENCES = {
    "CC0 Public Domain": "cleared", "CC0 1.0": "cleared", "Pixabay Free License": "free licence", "Pexels Free License": "free licence",
    "Mixkit Free License": "free licence",
}


class SourceDown(Exception):
    """A source did not answer, refused, or answered with something else than its catalogue."""


class UsageError(Exception):
    """The call cannot work as typed; the message names the fix."""


def fetch(url: str, timeout: float = 20) -> bytes:
    """Get a URL with the honest client name. Any failure is a ``SourceDown`` with its reason."""
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = response.read()
            return gzip.decompress(body) if response.headers.get("Content-Encoding") == "gzip" else body
    except urllib.error.HTTPError as error:
        raise SourceDown(f"HTTP {error.code}") from error
    except (OSError, http.client.HTTPException, EOFError) as error:  # URLError and a timeout are OSErrors
        raise SourceDown(str(getattr(error, "reason", error))) from error


def fetch_json(url: str, timeout: float = 20):
    body = fetch(url, timeout)
    try:
        return json.loads(body)
    except ValueError as error:
        raise SourceDown("the answer is not JSON") from error


# --- Catalogue readers: each returns rows in one shape -----------------------------------------


def row(ref, kind, title, **more) -> dict:
    """One index row. A fact the source does not give stays ``None``."""
    item = dict(ref=ref, kind=kind, title=title, about=None, tags="", lang="none", plays=None, seconds=None,
                rights="unverified", licence=None, credit=None, page=None, file=None, chroma=None)
    item.update(more)
    return item


def read_dank() -> list[dict]:
    rows = []
    for sound in fetch_json(f"{DANK}/api/v1/sounds.json")["sounds"]:
        words = [*(sound.get("aliases") or []), *(sound.get("tags") or []), *(sound.get("moods") or []),
                 *(sound.get("use_cases") or [])]
        rows.append(row(
            f"dank:{sound['slug']}", "music" if sound.get("category") == "music" else "sfx", sound["title"],
            about=sound.get("about"), tags=" ".join(words), lang=sound.get("lang") or "unknown",
            plays=sound.get("views"), page=sound.get("page"), category=sound.get("category"),
            file=f"{DANK}/api/v1/sounds/{sound['slug']}/download"))
    return rows


def _soupup(base: str, manifest: str, prefix: str, kind: str) -> list[dict]:
    rows = []
    for item in fetch_json(f"{base}/{manifest}"):
        if item["type"] != ("video" if kind == "meme" else "audio"):
            continue
        indian = "indian" in item.get("category", "") or "indian" in item.get("packId", "")
        rows.append(row(
            f"{prefix}:{item['id']}", kind, item["name"], tags=" ".join(item.get("tags") or []),
            lang="hi" if indian else "none", seconds=item.get("dur"), licence=item.get("license"),
            # The licence name decides: the `cc0` flag is also on Pixabay, Pexels and Mixkit files.
            rights=LICENCES.get(item.get("license"), "unverified"), category=item.get("category"),
            page=base, file=base + urllib.parse.quote(item["url"]),
            # The colour goes into an ffmpeg filter, so only a plain one may pass.
            chroma=item.get("chroma") if re.fullmatch(r"0x[0-9a-fA-F]{6}", item.get("chroma") or "") else None))
    return rows


def read_green() -> list[dict]:
    return _soupup(GREEN, "greenscreen-manifest.json", "green", "meme")


def read_pack() -> list[dict]:
    return _soupup(PACK, "manifest.json", "pack", "sfx")


def read_mint() -> list[dict]:
    """Only the files a script can get without a key: the sample folder of the public dataset."""
    free = {Path(entry["path"]).stem for entry in fetch_json(MINT_FILES)}
    text = fetch(f"{MINT}/catalog.csv").decode("utf-8")
    return [
        row(f"mint:{line['id']}", "sfx", line["title"], about=line["description"],
            tags=f"{line['category']} {line['tags'].replace('|', ' ')}", seconds=float(line["duration_s"]),
            rights="cleared", licence="CC0", page=line["page_url"], category=line["category"],
            file=f"{MINT}/sample/{line['id']}.mp3")
        for line in csv.DictReader(io.StringIO(text)) if line["id"] in free
    ]


def read_inco() -> list[dict]:
    rows = []
    for track in fetch_json(f"{INCO}/pieces.json"):
        hours, minutes, seconds = (int(part) for part in track["length"].split(":"))
        credit = (f'"{track["title"]}" Kevin MacLeod (incompetech.com). Licensed under Creative Commons: '
                  "By Attribution 4.0. https://creativecommons.org/licenses/by/4.0/")
        rows.append(row(
            f"inco:{track['isrc']}", "music", track["title"],
            about=" ".join(filter(None, (track["description"], track["feel"] and f"Feel: {track['feel']}.",
                                         track["bpm"] and f"{track['bpm']} BPM.", track["instruments"]))),
            tags=track["feel"] or "", seconds=hours * 3600 + minutes * 60 + seconds, rights="credit needed",
            licence="CC BY 4.0", credit=credit, page=f"{INCO}/index.html?isrc={track['isrc']}", category="music",
            file=f"{INCO}/mp3-royaltyfree/{urllib.parse.quote(track['filename'])}"))
    return rows


SOURCES = {
    "dank": ("DankMachine", read_dank), "green": ("soupup green screen", read_green),
    "pack": ("soupup sound effects", read_pack), "mint": ("SFXMint", read_mint), "inco": ("Incompetech", read_inco),
}

# --- Index -------------------------------------------------------------------------------------

COLUMNS = ("ref", "source", "kind", "title", "about", "tags", "lang", "plays", "seconds", "rights", "licence",
           "credit", "page", "file", "chroma", "category")


# What this call told the user besides its result, for the file of ``find --out``.
NOTES: list[str] = []


def note(text: str) -> None:
    NOTES.append(text)
    print(f"note: {text}", file=sys.stderr)


def open_index() -> sqlite3.Connection:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(CACHE_DIR / f"index-v{INDEX_VERSION}.sqlite", timeout=60)
    db.row_factory = sqlite3.Row
    db.execute(f"CREATE TABLE IF NOT EXISTS item ({', '.join(COLUMNS)}, PRIMARY KEY (ref))")
    db.execute("CREATE INDEX IF NOT EXISTS item_plays ON item (kind, plays)")
    db.execute("CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(ref UNINDEXED, title, tags, about, "
               "tokenize='porter unicode61')")
    db.execute("CREATE TABLE IF NOT EXISTS source (name PRIMARY KEY, fetched_at REAL, items INTEGER)")
    db.execute("CREATE TABLE IF NOT EXISTS failure (name PRIMARY KEY, at REAL, reason)")
    return db


def usable(item: dict) -> bool:
    """Drop what never belongs in these clips: sexual sounds, slurs, politics and terror jokes."""
    text = " ".join(str(item.get(field) or "") for field in ("title", "tags", "about"))
    return item.get("category") != "politics" and not UNSAFE.search(text)


def refresh(db: sqlite3.Connection, force: bool = False) -> dict[str, str]:
    """Bring each source up to date, all at once. A source that fails keeps its old rows, is named, and rests an hour."""
    ages = {name: fetched for name, fetched in db.execute("SELECT name, fetched_at FROM source")}
    resting = {name: reason for name, at, reason in db.execute("SELECT name, at, reason FROM failure")
               if name in SOURCES and not force and time.time() - at < RETRY_AFTER_S}
    due = [name for name in SOURCES if name not in resting
           and (force or time.time() - ages.get(name, 0) >= MAX_AGE_DAYS * 86400)]

    def read(name: str):
        try:
            return [item for item in SOURCES[name][1]() if usable(item)]
        except SourceDown as error:
            return str(error)
        except (KeyError, TypeError, ValueError, AttributeError) as error:
            return f"its catalogue changed shape ({error!r})"

    with ThreadPoolExecutor(len(SOURCES)) as pool:
        answers = dict(zip(due, pool.map(read, due)))
    failed = {**resting, **{name: answer for name, answer in answers.items() if isinstance(answer, str)}}
    for name, reason in failed.items():
        note(f"{SOURCES[name][0]} is not available: {reason}; " + ("using its older list" if name in ages else "left out"))
        if name in answers:
            with db:
                db.execute("REPLACE INTO failure VALUES (?, ?, ?)", (name, time.time(), reason))
    for name, rows in answers.items():
        if name in failed:
            continue
        with db:
            db.execute("DELETE FROM words WHERE rowid IN (SELECT rowid FROM item WHERE source = ?)", (name,))
            db.execute("DELETE FROM item WHERE source = ?", (name,))
            for item in {entry["ref"]: entry for entry in rows}.values():
                item["source"] = name
                cursor = db.execute(f"INSERT INTO item VALUES ({', '.join('?' * len(COLUMNS))})",
                                    [item.get(column) for column in COLUMNS])
                db.execute("INSERT INTO words (rowid, ref, title, tags, about) VALUES (?, ?, ?, ?, ?)",
                           (cursor.lastrowid, item["ref"], item["title"], item["tags"], item["about"]))
            db.execute("REPLACE INTO source VALUES (?, ?, ?)", (name, time.time(), len(rows)))
            db.execute("DELETE FROM failure WHERE name = ?", (name,))
    if not db.execute("SELECT 1 FROM item LIMIT 1").fetchone():
        raise SourceDown("no source answered and there is no saved list: check the network, then run `refresh`")
    return failed


SHELF_FIELDS = ("ref", "kind", "name", "jobs", "use_when", "avoid_when", "fresh", "regions")


def load_shelf() -> dict[str, dict]:
    """The user's own picks by ref; none when there is no shelf file."""
    if not SHELF_FILE.exists():
        return {}
    try:
        items = json.loads(SHELF_FILE.read_text("utf-8"))["items"]
        missing = [(item.get("ref"), field) for item in items for field in SHELF_FIELDS if not item.get(field)]
    except (ValueError, KeyError, TypeError, AttributeError) as error:
        raise UsageError(f'{SHELF_FILE} is not a shelf: it must hold {{"items": [...]}} ({error!r})') from error
    if missing:
        raise UsageError(f"{SHELF_FILE}: the item {missing[0][0]} has no {missing[0][1]}")
    return {item["ref"]: item for item in items}


def item_of(db: sqlite3.Connection, ref: str, shelf: dict[str, dict]) -> dict | None:
    """One item. The shelf decides its kind: the catalogue files some background music under memes."""
    item = db.execute("SELECT * FROM item WHERE ref = ?", (ref,)).fetchone()
    return {**dict(item), **({"kind": shelf[ref]["kind"]} if ref in shelf else {})} if item else None


# --- Region ------------------------------------------------------------------------------------


def languages(region: str) -> tuple[str, ...] | None:
    """The languages of a region; ``None`` means every language (``WORLD``)."""
    region = region.upper()
    if region == "WORLD":
        return None
    if region not in REGIONS:
        raise UsageError(f"unknown region {region}: use WORLD or one of {', '.join(sorted(REGIONS))}")
    return REGIONS[region]


def fits_region(title: str, lang: str, langs: tuple[str, ...] | None) -> bool:
    if langs is None:
        return True
    if lang != "none" and lang not in langs:
        return False
    # The catalogue marks some titles in another alphabet as "no speech": the title gives them away.
    if set(langs) <= LATIN_ONLY and any(char.isalpha() and ord(char) > 0x24F for char in title):
        return False
    return not (langs == ("en",) and lang == "none" and FOREIGN_WORDS.search(title))


# --- Search ------------------------------------------------------------------------------------


def keywords(text: str) -> list[str]:
    words = re.findall(r"[a-z0-9]+", text.lower())
    return [word for word in dict.fromkeys(words) if word not in STOPWORDS and len(word) > 1]


def jobs_in(moment: str) -> list[str]:
    """The jobs a moment asks for, the one that ends it first: an effect lands on how a moment ends."""
    words = re.findall(r"[a-z]+", moment.lower())
    found = {}
    for job, cues in CUES.items():
        places = [at for at, word in enumerate(words) for cue in cues.split()
                  if (re.fullmatch(cue.rstrip(".") + r"(s|es|ed|\w?ing)?", word) if len(cue) < 4 or cue[-1] == "."
                      else word.startswith(cue))]
        if places:
            found[job] = max(places)
    return sorted(found, key=lambda job: -found[job])[:3]


def local_hits(db, words: list[str], kind: str, limit: int = 60, share: int = 1) -> list[str]:
    """Items that share at least ``share`` words or phrases with the text: one shared noun is chance."""
    if not words:
        return []
    query = " OR ".join(f'"{word}"' for word in words)
    rows = db.execute(
        "SELECT words.ref, item.title || ' ' || item.tags || ' ' || coalesce(item.about, '') AS text FROM words "
        "JOIN item ON item.rowid = words.rowid WHERE words MATCH ? AND item.kind = ? "
        "ORDER BY bm25(words, 0, 4.0, 2.5, 1.0) LIMIT ?", (query, kind, limit * 4))
    share = min(share, len(words))
    return [found["ref"] for found in rows
            if sum(word.split()[0][:5] in found["text"].lower() for word in words) >= share][:limit]


def live_hits(moment: str) -> list[str]:
    """DankMachine's own search by moment, which understands meaning better than shared words do."""
    query = urllib.parse.urlencode({"situation": moment, "limit": 25})
    return [f"dank:{sound['slug']}" for sound in fetch_json(f"{DANK}/api/v1/reaction?{query}", 3)["sounds"]]


def job_hits(db, job: str, kind: str) -> list[str]:
    """Items that name a job, one phrase after the other, best phrase first."""
    return list(dict.fromkeys(ref for phrase in JOBS[job].split("|") for ref in local_hits(db, [phrase], kind, 15)))


def shelf_hits(db, shelf: dict[str, dict], words: list[str], jobs: list[str], kind: str) -> list[str]:
    """The user's own picks, best first: the jobs of the moment, then shared words, then plays."""
    marks = ", ".join("?" * len(shelf))
    plays = dict(db.execute(f"SELECT ref, plays FROM item WHERE ref IN ({marks})", list(shelf)))
    stems = {word[:5] for word in words}
    scored = []
    for ref, item in shelf.items():
        if item["kind"] != kind:
            continue
        text = {word[:5] for word in keywords(f"{item['name']} {item['use_when']} {' '.join(item['jobs'])}")}
        # The first job of a pointer is its main one.
        score = max([3 - at * 1.2 + (job == item["jobs"][0]) for at, job in enumerate(jobs) if job in item["jobs"]],
                    default=0) + len(stems & text)
        if jobs and jobs[0] in TENDER and jobs[0] not in item["jobs"]:
            continue  # shared words alone must not bring a tense or funny track into a tender moment
        if score >= (1.5 if jobs else 2):
            scored.append((-score, -(plays.get(ref) or 0), ref))
    return [ref for *_, ref in sorted(scored)]


def recent_uses() -> dict[str, int]:
    """How often each item went into the last 10 clips."""
    if not USES_FILE.exists():
        return {}
    entries = [json.loads(line) for line in USES_FILE.read_text("utf-8").splitlines() if line.strip()]
    clips = list(dict.fromkeys(entry["clip"] for entry in reversed(entries)))[:10]
    counts: dict[str, int] = {}
    for ref, _ in {(entry["ref"], entry["clip"]) for entry in entries if entry["clip"] in clips}:
        counts[ref] = counts.get(ref, 0) + 1
    return counts


def same_sound(title: str) -> str:
    """One key for re-uploads of a sound ("Sad Trombone", "Sad Trombone Sound Effect 2")."""
    words = re.findall(r"[a-z]+", title.lower())
    return " ".join(word for word in words if word not in {"meme", "sound", "effect", "sfx", "the", "a"})


def find(db, moment: str, *, kinds=KINDS, job=None, region="US", limit=None, max_seconds=None, cleared=False,
         offline=False, skip=()) -> list[dict]:
    """Rank the picks for one moment: shared words, DankMachine's search and the shelf, merged by rank."""
    langs = languages(region)
    named = [name.strip() for name in job.split(",") if name.strip()] if isinstance(job, str) else list(job or [])
    for name in named:
        if name not in JOBS:
            raise UsageError(f"unknown job {name}: use one or more of {', '.join(JOBS)}")
    words = keywords(moment)
    if not words and not named:
        raise UsageError("describe the moment in a few plain words, for example \"awkward silence after a failed trick\"")
    shelf, used, live = load_shelf(), recent_uses(), []
    jobs = named or jobs_in(moment)
    tender = bool(jobs) and jobs[0] in TENDER
    # Its search answers a sad scene with jokes about sad scenes, and a scene with no clear job with chance hits.
    # All its sounds are unverified, so a search for cleared items has no use for it.
    if not offline and not cleared and words and jobs and not tender and "sfx" in kinds:
        rest = db.execute("SELECT reason FROM failure WHERE name = 'live' AND at > ?", (time.time() - RETRY_AFTER_S,)).fetchone()
        try:
            live = [] if rest else live_hits(moment)
        except SourceDown as error:
            rest = (str(error),)
            with db:
                db.execute("REPLACE INTO failure VALUES ('live', ?, ?)", (time.time(), rest[0]))
        if rest:
            note(f"DankMachine's live search is not available ({rest[0]}); using the saved lists only")
    if not jobs:
        note("no job found in these words, so only items that share the words show: name a --job for picks that fit the scene")
    if len(kinds) > 1 and tender and "music" in kinds:
        note("a tender moment: music or silence only (name a --kind to see the rest)")
        kinds = ("music",)

    def allowed(ref: str, item: dict) -> bool:
        """Whether the caller's limits let this item show: already taken, the region, the rights."""
        regions = shelf[ref]["regions"] if ref in shelf else ["*"]
        return (ref not in skip and fits_region(item["title"], item["lang"], langs)
                and (regions == ["*"] or not langs or region.upper() in regions)
                and not (cleared and item["rights"] == "unverified"))

    picks = []
    for kind in kinds:
        wanted = jobs
        if kind == "music":
            beds = [bed for at in jobs for bed, group in BEDS.items() if at in group]
            wanted = list(dict.fromkeys([*(at for at in jobs if at in TENDER), *beds]))
            if jobs and not wanted:
                continue  # a cut or a pop needs no music
        own = [ref for ref in shelf_hits(db, shelf, words, wanted, kind) if allowed(ref, item_of(db, ref, shelf))]
        # The live search matches the nouns of a scene, also when they mean the opposite ("nobody claps" finds
        # applause). With no own pick to lead, the words of the job that the caller named do.
        live_weight, job_weight = (1.0, 0.6) if own or not named else (0.4, 1.6)
        lanes = [(1.3, own), (live_weight, live if kind == "sfx" else []),
                 # A mood finds music; the nouns of a long description only find odd titles.
                 (0.2 if (tender or kind == "music") and wanted and len(words) > 3 else 0.7, local_hits(db, words, kind, share=2 if jobs else 3))]
        lanes += [(job_weight / (1 + 2 * at), job_hits(db, name, kind))
                  for at, name in enumerate(wanted)]
        scores: dict[str, float] = {}
        for weight, refs in lanes:
            for rank, ref in enumerate(refs):
                scores[ref] = scores.get(ref, 0) + weight / (12 + rank)
        found = {}
        for ref in scores:
            item = item_of(db, ref, shelf)
            if item and item["kind"] == kind:
                found[ref] = item
        ranked = []
        for ref, item in found.items():
            pointer = shelf.get(ref)
            if not allowed(ref, item):
                continue
            if tender and not pointer and item["source"] in ("dank", "green"):
                continue  # a "sad" meme sound is a joke about sadness
            if kind == "meme" and not pointer and jobs and item["category"] not in REAL_MEMES:
                continue  # stock footage of an object is a prop, not a meme
            if max_seconds and item["seconds"] and item["seconds"] > max_seconds and kind != "music":
                continue
            if item["source"] == "dank" and not pointer and (item["plays"] or 0) < KNOWN_PLAYS[kind]:
                continue
            # A sound people know works at once. Plays span 0 to 7.5 million, so the log keeps it a nudge.
            known = math.log10(1 + (item["plays"] or 0)) / 7 if item["source"] == "dank" else 0.7
            score = scores[ref] * (0.2 + (max(known, 0.85) if pointer else known) ** 2)
            if pointer and pointer["fresh"] == "dated":
                score *= 0.4
            if used.get(ref, 0) >= 2:
                score *= 0.3
            ranked.append((score, ref, item, pointer))
        ranked.sort(key=lambda entry: (-entry[0], entry[1]))
        seen: set[str] = set()
        chosen = []
        for score, ref, item, pointer in ranked:
            key = same_sound(item["title"])
            # Fewer good picks beat a full list: a weak runner-up tempts an editor into a wrong effect.
            if key in seen or (score < ranked[0][0] * 0.4 and used.get(ref, 0) < 2):
                continue
            seen.add(key)
            chosen.append(describe(item, pointer, used.get(ref, 0)))
        picks += chosen[: limit or (PER_KIND[kind] if len(kinds) > 1 else 6)]
    return picks


def describe(item: dict, pointer: dict | None, uses: int = 0) -> dict:
    """The public shape of one pick."""
    pick = {field: item[field] for field in ("ref", "kind", "title", "about", "plays", "seconds", "rights", "licence",
                                             "credit", "chroma", "page", "file")}
    pick["about"] = item["about"] or (item["tags"] or None)
    pick["on_shelf"] = bool(pointer)
    for field in ("use_when", "avoid_when", "fresh"):
        pick[field] = pointer[field] if pointer else None
    pick["used_in_last_10_clips"] = uses
    return pick


def popular(db, *, kind="sfx", region="US", limit=20, window=None) -> list[dict]:
    """The most played items that a region's viewers understand; ``window`` asks what is hot now."""
    langs, shelf, used = languages(region), load_shelf(), recent_uses()
    if window:
        url = f"{DANK}/api/v1/trending?{urllib.parse.urlencode({'window': window, 'limit': 25})}"
        refs = [f"dank:{sound['slug']}" for sound in fetch_json(url, 15)["sounds"]]
    else:
        refs = [ref for ref, in db.execute("SELECT ref FROM item WHERE plays IS NOT NULL ORDER BY plays DESC")]
    result = []
    for ref in refs:
        entry = item_of(db, ref, shelf)
        if entry and entry["kind"] == kind and fits_region(entry["title"], entry["lang"], langs):
            result.append(describe(entry, shelf.get(entry["ref"]), used.get(entry["ref"], 0)))
        if len(result) == limit:
            break
    return result


def songs(region: str, limit: int) -> dict:
    """Apple Music's most played songs in a country: what viewers there know, not what we may bake in."""
    if region.upper() == "WORLD":
        raise UsageError("songs needs a country, for example --region US")
    feed = fetch_json(APPLE.format(country=region.lower(), limit=limit), 20)["feed"]
    return {"region": region.upper(), "updated": feed["updated"], "source": "Apple Music most played",
            "use": "add in the phone app only: these songs are owned, and a baked-in song can block the clip",
            "songs": [{"title": song["name"], "artist": song["artistName"], "url": song["url"]}
                      for song in feed["results"]]}


# --- Download and measure ----------------------------------------------------------------------


def run(command: list[str]) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(command, capture_output=True, check=True)
    except FileNotFoundError as error:
        raise UsageError(f"{command[0]} is not installed; `get` needs ffmpeg") from error


def measure(path: Path) -> dict:
    """Length, loudness and the time of the loudest hit, from the file itself."""
    rate, step = 16000, 160
    probe = json.loads(run(["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type",
                            "-of", "json", str(path)]).stdout)
    facts = {"seconds": round(float(probe["format"]["duration"]), 3), "hit_s": None, "sound_from_s": None,
             "lufs": None, "peak_db": None}
    if not any(stream["codec_type"] == "audio" for stream in probe["streams"]):
        return facts
    samples = array.array("f", run(["ffmpeg", "-v", "error", "-i", str(path), "-vn", "-ac", "1", "-ar", str(rate),
                                    "-f", "f32le", "-"]).stdout)
    levels = [math.sqrt(sum(value * value for value in samples[at:at + step]) / step)
              for at in range(0, max(len(samples) - step, 1), step)]
    peak = max(levels, default=0)
    if peak > 1e-4:
        facts["hit_s"] = round(levels.index(peak) * step / rate, 2)
        facts["peak_db"] = round(20 * math.log10(max(abs(value) for value in samples)), 1)
        facts["sound_from_s"] = round(next(i for i, level in enumerate(levels) if level > peak * 0.05) * step / rate, 2)
        log = run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-vn", "-af", "ebur128", "-f", "null", "-"])
        found = re.findall(r"I:\s+(-?[\d.]+) LUFS", log.stderr.decode("utf-8", "replace"))
        # Loudness needs 0.4 s of sound; a shorter effect has only its peak, and ebur128 then prints -70.
        facts["lufs"] = float(found[-1]) if found and float(found[-1]) > -69 else None
    return facts


def mix_cue(kind: str, facts: dict, hit_at: float) -> dict:
    """The track entry for ``mycs audio.mix`` that puts the loudest hit on ``hit_at``."""
    if kind == "music":
        return {"role": "music", "at": hit_at}
    start = hit_at - (facts["hit_s"] or 0)
    cue = {"role": "sfx", "at": round(max(start, 0), 2)}
    if start < 0:
        cue["from"] = round(-start, 2)
    return cue


def get(db, refs: list[str], out: Path, hit_at: float | None = None) -> list[dict]:
    """Download picks into ``out`` and record where each one came from in ``out/memes.json``."""
    items, shelf = [], load_shelf()
    for ref in refs:
        item = item_of(db, ref, shelf)
        if not item:
            raise UsageError(f"no item {ref}: copy the ref exactly as `find` prints it")
        items.append(item)
    out.mkdir(parents=True, exist_ok=True)
    ledger_file = out / "memes.json"
    ledger = {entry["ref"]: entry for entry in json.loads(ledger_file.read_text("utf-8"))} if ledger_file.exists() else {}
    results = []
    for item in items:
        name = re.sub(r"[^a-z0-9]+", "-", item["ref"].split(":", 1)[1].rsplit("/", 1)[-1].rsplit(".", 1)[0].lower()).strip("-")
        suffix = Path(urllib.parse.urlparse(item["file"]).path).suffix or ".mp3"
        path = out / f"{item['source']}-{name}{suffix}"
        body = fetch(item["file"])
        if body[:1] in (b"<", b"{"):
            raise SourceDown(f"{item['ref']}: the source sent a page, not a media file")
        path.write_bytes(body)
        try:
            facts = measure(path)
        except (subprocess.CalledProcessError, KeyError) as error:
            path.unlink()
            raise SourceDown(f"{item['ref']}: the source sent something that is not a media file") from error
        entry = {"ref": item["ref"], "kind": item["kind"], "title": item["title"], "file": path.name, **facts,
                 "rights": item["rights"], "licence": item["licence"], "credit": item["credit"], "page": item["page"],
                 "sha256": hashlib.sha256(body).hexdigest(), "fetched": dt.date.today().isoformat()}
        if item["chroma"]:
            entry["chroma"] = item["chroma"]
            entry["key_filter"] = f"chromakey={item['chroma']}:0.22:0.08"
        ledger[item["ref"]] = entry
        # After each file, so a later download that fails leaves no file without its record.
        ledger_file.write_text(json.dumps(list(ledger.values()), indent=2, ensure_ascii=False) + "\n", "utf-8")
        results.append({**entry, **({"mix": mix_cue(item["kind"], facts, hit_at)} if hit_at is not None else {})})
    return results


# --- Command line ------------------------------------------------------------------------------

HEADINGS = {"sfx": "SOUND EFFECTS", "meme": "MEME CLIPS", "music": "MUSIC"}


def show(picks: list[dict]) -> None:
    for kind in KINDS:
        group = [pick for pick in picks if pick["kind"] == kind]
        if group:
            print(f"\n{HEADINGS[kind]}")
        for number, pick in enumerate(group, 1):
            facts = [f"{pick['plays']:,} plays" if pick["plays"] is not None else None,
                     f"{pick['seconds']:g} s" if pick["seconds"] else None, f"rights: {pick['rights']}",
                     pick["fresh"], "on your shelf" if pick["on_shelf"] else None,
                     f"already in {pick['used_in_last_10_clips']} of the last 10 clips"
                     if pick["used_in_last_10_clips"] else None]
            print(f"  {number}. {pick['title']}  [{pick['ref']}]")
            print(f"     {' · '.join(fact for fact in facts if fact)}")
            if pick["use_when"]:
                print(f"     use: {pick['use_when']}\n     avoid: {pick['avoid_when']}")
            elif pick["about"]:
                print(f"     {pick['about'][:150]}")
            print(f"     {pick['page']}")


def region_line(region: str) -> str:
    langs = languages(region)
    if langs is None:
        return "region WORLD: every language, ranked by plays worldwide"
    return f"region {region.upper()}: {' or '.join(langs)} speech, or none; ranked by plays worldwide"


def parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(description="Memes, sound effects and music for a moment in a clip.")
    root.add_argument("--shelf", type=Path, help="your own picks (default: sounds/shelf.json of the studio home)")
    root.add_argument("--uses", type=Path, help="the log of `used` (default: sounds/uses.jsonl of the studio home)")
    commands = root.add_subparsers(dest="command", required=True)

    def add(name, text, region=True):
        command = commands.add_parser(name, help=text, description=text)
        command.add_argument("--json", action="store_true", help="machine output on stdout")
        if region:
            command.add_argument("--region", default="US", help="viewer country, or WORLD (default US)")
        return command

    command = add("find", "picks for one moment")
    command.add_argument("moment", nargs="?", default="", help='what happens, for example "he brags, then loses"')
    command.add_argument("--kind", choices=KINDS)
    command.add_argument("--job", help=f"what the item does, one or more with commas, the main one first: {', '.join(JOBS)}")
    command.add_argument("--limit", type=int)
    command.add_argument("--max-seconds", type=float)
    command.add_argument("--cleared", action="store_true", help="only items with known rights")
    command.add_argument("--offline", action="store_true", help="saved lists only")
    command.add_argument("--out", type=Path, help="also write the picks and the notes to this JSON file")
    command = add("plan", "picks for every beat of a clip")
    command.add_argument("beats", help='JSON file or "-": [{"at": 3.2, "moment": "...", "job": "fail", "kind": "sfx"}]')
    command.add_argument("--offline", action="store_true")
    command = add("popular", "the best known items in a region")
    command.add_argument("--kind", choices=("sfx", "music"), default="sfx")
    command.add_argument("--limit", type=int, default=20)
    command.add_argument("--window", choices=("rising", "1h", "24h", "7d"), help="what is hot now")
    command = add("songs", "songs people in a country play most (for the phone app only)")
    command.add_argument("--limit", type=int, default=10)
    command = add("get", "download picks, measure them and record their source", region=False)
    command.add_argument("refs", nargs="+", metavar="REF")
    command.add_argument("--out", type=Path, required=True, help="folder in the clip project")
    command.add_argument("--hit-at", type=float, help="clip second for the loudest hit; prints the mix cue")
    command = add("measure", "length, loudness and the second of the loudest hit of a file", region=False)
    command.add_argument("file", type=Path)
    command.add_argument("--out", type=Path, required=True, help="the JSON file to write")
    command = add("used", "record what a finished clip used", region=False)
    command.add_argument("refs", nargs="+", metavar="REF")
    command.add_argument("--clip", required=True, help="project/clip, for example cooking-show/clip-07")
    add("refresh", "read every catalogue again", region=False)
    add("doctor", "what each source holds and how old it is", region=False)
    return root


def read_beats(source: str) -> list[dict]:
    if source != "-" and not Path(source).is_file():
        raise UsageError(f"no file {source}")
    text = sys.stdin.read() if source == "-" else Path(source).read_text("utf-8")
    try:
        beats = json.loads(text)
        for beat in beats:
            float(beat["at"]), str(beat["moment"])
    except (ValueError, KeyError, TypeError) as error:
        raise UsageError('beats must be a JSON list of {"at": seconds, "moment": "what happens"}') from error
    return beats


def main(argv: list[str] | None = None) -> int:
    global SHELF_FILE, USES_FILE
    args = parser().parse_args(argv)
    SHELF_FILE, USES_FILE = args.shelf or SHELF_FILE, args.uses or USES_FILE
    NOTES.clear()
    try:
        return dispatch(args)
    except UsageError as error:
        print(f"error: {error}", file=sys.stderr)
        return 2
    except SourceDown as error:
        print(f"source down: {error}", file=sys.stderr)
        return 3


def dispatch(args) -> int:
    if args.command == "songs":
        result = songs(args.region, args.limit)
        if args.json:
            print(json.dumps(result, ensure_ascii=False))
        else:
            print(f"{result['source']}, {result['region']}, {result['updated']}\n{result['use']}")
            for number, song in enumerate(result["songs"], 1):
                print(f"  {number}. {song['title']} · {song['artist']}")
        return 0
    if args.command == "measure":
        args.out.write_text(json.dumps(measure(args.file)) + "\n", "utf-8")
        return 0
    if args.command == "used":
        USES_FILE.parent.mkdir(parents=True, exist_ok=True)
        with open(USES_FILE, "a", encoding="utf-8") as log:
            for ref in args.refs:
                log.write(json.dumps({"ref": ref, "clip": args.clip, "on": dt.date.today().isoformat()}) + "\n")
        print(f"recorded {len(args.refs)} for {args.clip}")
        return 0

    # Closed at the end: Windows cannot delete or replace a file that is open.
    with contextlib.closing(open_index()) as db:
        return answer(args, db)


def answer(args, db: sqlite3.Connection) -> int:
    """Run a command that reads the saved catalogues."""
    if hasattr(args, "region"):
        languages(args.region)
    saved = db.execute("SELECT 1 FROM item LIMIT 1").fetchone()
    failed = {} if saved and getattr(args, "offline", False) else refresh(db, force=args.command == "refresh")
    if args.command in ("refresh", "doctor"):
        rows = {name: (fetched, items) for name, fetched, items in db.execute("SELECT * FROM source")}
        report = [{"source": label, "items": rows.get(name, (0, 0))[1],
                   "read": dt.datetime.fromtimestamp(rows[name][0]).strftime("%Y-%m-%d %H:%M") if name in rows else None,
                   "problem": failed.get(name)} for name, (label, _) in SOURCES.items()]
        shelf = load_shelf()
        gone = [ref for ref in shelf if not db.execute("SELECT 1 FROM item WHERE ref = ?", (ref,)).fetchone()]
        if args.json:
            print(json.dumps({"sources": report, "shelf": len(shelf), "shelf_refs_gone": gone}))
        else:
            for line in report:
                print(f"{line['source']:<22}{line['items']:>7,} items  read {line['read']}  {line['problem'] or 'ok'}")
            print(f"{'Your shelf':<22}{len(shelf):>7,} pointers  " + (f"gone at the source: {', '.join(gone)}" if gone else "all found"))
        return 3 if failed else 0
    if args.command == "get":
        results = get(db, args.refs, args.out, args.hit_at)
        if args.json:
            print(json.dumps(results, ensure_ascii=False))
        else:
            for entry in results:
                hit = f"loudest hit at {entry['hit_s']} s" if entry["hit_s"] is not None else "no sound"
                loud = f"{entry['lufs']} LUFS" if entry["lufs"] is not None else f"peak {entry['peak_db']} dB"
                print(f"{args.out / entry['file']}\n  {entry['seconds']:g} s · {hit} · {loud} · rights: {entry['rights']}")
                for field in ("credit", "key_filter", "mix"):
                    if entry.get(field):
                        print(f"  {field}: {entry[field] if isinstance(entry[field], str) else json.dumps(entry[field])}")
        return 0
    if args.command == "plan":
        beats, skip = read_beats(args.beats), set()
        for beat in beats:
            kinds = (beat["kind"],) if beat.get("kind") else KINDS
            if not set(kinds) <= set(KINDS):
                raise UsageError(f"unknown kind {beat['kind']}: use one of {', '.join(KINDS)}")
            beat["picks"] = find(db, beat["moment"], kinds=kinds, job=beat.get("job"), region=args.region,
                                 limit=None if len(kinds) > 1 else 3, offline=args.offline, skip=skip)
            # The first pick of each kind is taken, so two beats never lead with the same item.
            skip |= {next(pick["ref"] for pick in beat["picks"] if pick["kind"] == kind)
                     for kind in {pick["kind"] for pick in beat["picks"]}}
        if args.json:
            print(json.dumps({"region": args.region.upper(), "beats": beats}, ensure_ascii=False))
        else:
            print(region_line(args.region))
            for beat in beats:
                print(f"\n=== {beat['at']:g} s · {beat['moment']}")
                show(beat["picks"])
        return 0 if any(beat["picks"] for beat in beats) else 1
    if args.command == "popular":
        picks = popular(db, kind=args.kind, region=args.region, limit=args.limit, window=args.window)
    else:
        picks = find(db, args.moment, kinds=(args.kind,) if args.kind else KINDS, job=args.job, region=args.region,
                     limit=args.limit, max_seconds=args.max_seconds, cleared=args.cleared, offline=args.offline)
        if args.out:
            args.out.write_text(json.dumps({"region": args.region.upper(), "notes": NOTES, "picks": picks},
                                           ensure_ascii=False) + "\n", "utf-8")
    if args.json:
        print(json.dumps({"region": args.region.upper(), "picks": picks}, ensure_ascii=False))
    else:
        print(region_line(args.region))
        show(picks)
        if not picks:
            print("nothing fits: use other words, name a --job, or widen with --region WORLD")
    # The file of --out is a whole answer, also when nothing fits.
    return 0 if picks or getattr(args, "out", None) else 1


if __name__ == "__main__":
    # A Windows console or pipe is not UTF-8 by itself, and titles come in every alphabet.
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    sys.exit(main())
