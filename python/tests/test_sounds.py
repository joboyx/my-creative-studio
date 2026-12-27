"""Tests for sounds.py. No network: every source answers from the small catalogues below."""

import contextlib
import http.client
import io
import json
import math
import struct
import sys
import tempfile
import unittest
import wave
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import sounds  # noqa: E402


FETCH = sounds.fetch


def dank(slug, title, about, plays, lang="none", category="memes", **more):
    return {"slug": slug, "title": title, "about": about, "views": plays, "lang": lang, "category": category,
            "aliases": [], "tags": [], "moods": [], "use_cases": [], "page": f"https://dank.test/{slug}", **more}


SOUNDS = [
    dank("crickets", "Awkward Crickets", "Crickets in dead silence after a joke falls flat", 300000),
    dank("crickets-2", "Awkward Crickets Sound Effect 2", "Crickets in silence", 900),
    dank("grillen", "Awkward Grillen", "Awkward silence crickets", 900000, lang="de"),
    dank("ru-crickets", "Сверчки", "Awkward silence crickets", 900000),
    dank("applause", "Crowd Applause", "Crowd clapping to celebrate a win", 500),
    dank("rare-silence", "Awkward Pause", "An awkward silence", 3),
    dank("phonk", "Hype Phonk", "Phonk track for hype edits", 5000, category="music"),
    dank("speech", "Awkward President", "Awkward silence", 800000, category="politics"),
    dank("bad", "Awkward Moan", "Awkward silence", 800000),
]
CATALOGUES = {
    f"{sounds.DANK}/api/v1/sounds.json": {"sounds": SOUNDS},
    f"{sounds.GREEN}/greenscreen-manifest.json": [
        {"id": "gs/crying cat.mp4", "type": "video", "category": "gs-global-memes", "name": "awkward cat",
         "url": "/gs/videos/awkward cat.mp4", "dur": 4, "license": "Green Screen Template", "chroma": "0x00be05",
         "tags": ["awkward", "cat"]},
        {"id": "gs/uncle.mp4", "type": "video", "category": "gs-indian-memes", "name": "awkward uncle",
         "url": "/gs/videos/uncle.mp4", "dur": 4, "license": "Green Screen Template", "chroma": "0x00be05",
         "tags": ["awkward"]},
        {"id": "gs/confetti.mp4", "type": "video", "category": "gs-global-memes", "name": "confetti burst",
         "url": "/gs/videos/confetti.mp4", "dur": 4, "license": "Pixabay Free License", "cc0": True,
         "chroma": "0x00be05:0.1:0,metadata=print:file=x,null", "tags": ["confetti"]}],
    f"{sounds.PACK}/manifest.json": [
        {"id": "kit/whoosh.wav", "type": "audio", "packId": "kit", "category": "whooshes", "name": "whoosh fast",
         "url": "/audio/whoosh.wav", "dur": 0.25, "license": "CC0 Public Domain", "tags": ["whoosh"]}],
    sounds.MINT_FILES: [{"path": "sample/air-whoosh-01.mp3"}],
    f"{sounds.INCO}/pieces.json": [
        {"title": "Sneaky Snitch", "filename": "Sneaky Snitch.mp3", "length": "00:02:17", "instruments": "Bass",
         "bpm": "87", "description": "Sneaking about.", "feel": "Bouncy, Humorous", "isrc": "US1"}],
}
MINT_CSV = ("id,title,description,category,tags,duration_s,page_url\n"
            "air-whoosh-01,Air Whoosh,A slow whoosh,Transitions,air|whoosh,1.50,https://mint.test/1\n"
            "locked-whoosh,Locked Whoosh,Needs a key,Transitions,whoosh,1.00,https://mint.test/2\n")
SHELF = [
    {"ref": "dank:rare-silence", "kind": "sfx", "name": "Awkward pause", "sounds_like": "silence", "jobs": ["awkward"],
     "use_when": "a trick fails and nobody reacts", "avoid_when": "the crowd reacts", "fresh": "evergreen",
     "regions": ["*"], "evidence": "catalogue plays"},
]


class Offline(unittest.TestCase):
    """A fresh index in a temporary folder, filled from the catalogues above."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.down = {}
        self.live = []
        shelf = self.root / "shelf.json"
        shelf.write_text(json.dumps({"checked": "2026-12-24", "items": SHELF}))
        for name, value in {"CACHE_DIR": self.root / "cache", "USES_FILE": self.root / "home" / "uses.jsonl", "SHELF_FILE": shelf,
                            "fetch": self.answer}.items():
            patch = mock.patch.object(sounds, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def answer(self, url, timeout=60):
        for part, reason in self.down.items():
            if part in url:
                raise sounds.SourceDown(reason)
        if url in CATALOGUES:
            return json.dumps(CATALOGUES[url]).encode()
        if url.endswith("catalog.csv"):
            return MINT_CSV.encode()
        if "/api/v1/reaction" in url or "/api/v1/trending" in url:
            return json.dumps({"sounds": [{"slug": slug} for slug in self.live]}).encode()
        if url.endswith("/download"):
            return self.media
        raise AssertionError(f"unexpected call: {url}")

    def cli(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = sounds.main([str(arg) for arg in args])
        return code, out.getvalue(), err.getvalue()

    def refs(self, *args):
        code, out, _ = self.cli(*args, "--json")
        return [pick["ref"] for pick in json.loads(out)["picks"]] if code in (0, 1) else code


class Region(Offline):
    def test_us_viewers_get_no_other_language_also_when_the_catalogue_calls_it_no_speech(self):
        refs = self.refs("find", "awkward silence crickets", "--kind", "sfx")
        self.assertIn("dank:crickets", refs)
        self.assertNotIn("dank:grillen", refs)
        self.assertNotIn("dank:ru-crickets", refs)

    def test_german_viewers_get_german_sounds(self):
        self.assertIn("dank:grillen", self.refs("find", "awkward silence crickets", "--kind", "sfx", "--region", "DE"))

    def test_hindi_memes_stay_out_for_the_us_and_come_in_for_india(self):
        self.assertEqual(self.refs("find", "awkward", "--kind", "meme"), ["green:gs/crying cat.mp4"])
        self.assertIn("green:gs/uncle.mp4", self.refs("find", "awkward", "--kind", "meme", "--region", "IN"))

    def test_popular_ranks_by_plays_among_what_the_region_understands(self):
        self.assertEqual(self.refs("popular", "--limit", 2), ["dank:crickets", "dank:crickets-2"])
        self.assertEqual(self.refs("popular", "--limit", 1, "--region", "DE"), ["dank:grillen"])

    def test_a_foreign_title_marked_as_no_speech_stays_out_for_the_us(self):
        self.assertFalse(sounds.fits_region("Musica Triste Meme", "none", ("en",)))
        self.assertTrue(sounds.fits_region("Musica Triste Meme", "none", ("es",)))
        self.assertTrue(sounds.fits_region("Sad Violin Meme", "none", ("en",)))

    def test_unknown_region_names_the_choices(self):
        code, _, err = self.cli("find", "awkward", "--region", "XX")
        self.assertEqual(code, 2)
        self.assertIn("US", err)


class Ranking(Offline):
    def test_a_shelf_pointer_beats_a_stranger_and_carries_its_advice(self):
        code, out, _ = self.cli("find", "the trick fails, awkward pause, nobody reacts", "--kind", "sfx", "--json")
        first = json.loads(out)["picks"][0]
        self.assertEqual(first["ref"], "dank:rare-silence")
        self.assertEqual(first["avoid_when"], "the crowd reacts")

    def test_the_live_search_adds_what_shared_words_miss(self):
        self.live = ["phonk", "crickets"]
        self.assertEqual(self.refs("find", "the crowd does not react", "--job", "suspicious", "--kind", "sfx"), ["dank:crickets"])

    def test_a_tender_moment_gets_music_only_unless_a_kind_is_named(self):
        self.live = ["crickets"]
        code, out, err = self.cli("find", "a boy reads a letter", "--json")
        self.assertTrue(all(pick["kind"] == "music" for pick in json.loads(out)["picks"]))
        self.assertIn("music or silence", err)
        for job in ("sad", "sweet"):
            picks = json.loads(self.cli("find", "his dog is gone", "--job", job, "--json")[1])["picks"]
            self.assertTrue(all(pick["kind"] == "music" for pick in picks))
        self.assertNotIn("dank:crickets", self.refs("find", "a boy reads a letter", "--kind", "sfx"))

    def test_a_cue_does_not_match_inside_an_unrelated_word(self):
        self.assertEqual(sounds.jobs_in("he starts the GTA mission on a plane"), [])
        self.assertEqual(sounds.jobs_in("he missed the ball"), ["fail"])

    def test_a_named_job_wins_over_the_words(self):
        self.assertEqual(self.refs("find", "he lies on his back", "--job", "fail,awkward", "--kind", "sfx")[0], "dank:rare-silence")
        code, _, err = self.cli("find", "he lies on his back", "--job", "awkward,nope")
        self.assertEqual(code, 2)
        self.assertIn("nope", err)

    def test_a_moment_with_no_clear_job_says_that_it_guesses(self):
        self.live = ["crickets"]
        self.assertIn("name a --job", self.cli("find", "a man sits near the table")[2])

    def test_one_shared_noun_does_not_make_a_match(self):
        self.assertEqual(self.refs("find", "a cat walks past the parked bus", "--kind", "meme"), [])

    def test_copies_of_one_sound_show_once(self):
        refs = self.refs("find", "awkward crickets", "--kind", "sfx")
        self.assertIn("dank:crickets", refs)
        self.assertNotIn("dank:crickets-2", refs)

    def test_politics_and_sexual_sounds_never_show(self):
        refs = self.refs("find", "awkward silence", "--kind", "sfx", "--region", "WORLD", "--limit", 50)
        self.assertFalse({"dank:speech", "dank:bad"} & set(refs))

    def test_a_sound_used_in_two_recent_clips_drops_behind_the_others(self):
        before = self.refs("find", "awkward crickets silence", "--kind", "sfx")
        for clip in ("a/1", "a/2"):
            self.assertEqual(self.cli("used", before[0], "--clip", clip)[0], 0)
        after = self.refs("find", "awkward crickets silence", "--kind", "sfx")
        self.assertEqual(set(after), set(before))
        self.assertNotEqual(after[0], before[0])

    def test_cleared_keeps_only_known_rights(self):
        self.assertEqual(self.refs("find", "awkward silence", "--kind", "sfx", "--cleared"), [])
        self.assertEqual(set(self.refs("find", "whoosh", "--kind", "sfx", "--cleared")),
                         {"pack:kit/whoosh.wav", "mint:air-whoosh-01"})

    def test_files_that_need_a_key_are_not_offered(self):
        self.assertNotIn("mint:locked-whoosh", self.refs("find", "locked whoosh", "--kind", "sfx"))

    def test_a_beats_file_that_does_not_exist_is_a_wrong_call(self):
        self.assertEqual(self.cli("plan", self.root / "nope.json")[0], 2)

    def test_two_beats_do_not_lead_with_the_same_item(self):
        beats = self.root / "beats.json"
        beats.write_text(json.dumps([{"at": at, "moment": "awkward silence", "kind": "sfx"} for at in (1, 9)]))
        _, out, _ = self.cli("plan", beats, "--json")
        first, second = (beat["picks"][0]["ref"] for beat in json.loads(out)["beats"])
        self.assertNotEqual(first, second)


class Sources(Offline):
    def test_one_source_down_is_named_and_the_others_answer(self):
        self.down = {"soupup": "HTTP 503"}
        code, out, err = self.cli("find", "awkward silence", "--kind", "sfx")
        self.assertEqual(code, 0)
        self.assertIn("Awkward", out)
        self.assertIn("soupup green screen is not available: HTTP 503", err)

    def test_a_source_that_fails_later_keeps_its_older_list(self):
        self.cli("doctor")
        self.down = {"sounds.json": "HTTP 500"}
        code, out, err = self.cli("refresh")
        self.assertEqual(code, 3)
        self.assertIn("using its older list", err)
        self.assertIn("dank:crickets", self.refs("find", "awkward crickets", "--kind", "sfx"))

    def test_a_source_that_failed_rests_and_is_still_named(self):
        self.down = {"soupup": "HTTP 503"}
        self.cli("find", "awkward silence", "--kind", "sfx")
        self.down = {"soupup": "asked again"}
        self.assertIn("HTTP 503", self.cli("find", "awkward silence", "--kind", "sfx")[2])

    def test_offline_never_calls_a_source(self):
        self.cli("doctor")
        with mock.patch.object(sounds, "MAX_AGE_DAYS", -1), mock.patch.object(sounds, "fetch", side_effect=AssertionError):
            self.assertEqual(self.cli("find", "awkward crickets", "--offline")[0], 0)

    def test_live_search_down_still_answers_from_the_saved_lists(self):
        self.down = {"/reaction": "timed out"}
        code, out, err = self.cli("find", "awkward crickets", "--kind", "sfx")
        self.assertEqual(code, 0)
        self.assertIn("timed out", err)
        self.down = {"/reaction": "asked again"}
        self.assertIn("timed out", self.cli("find", "awkward crickets", "--kind", "sfx")[2])

    def test_everything_down_says_so(self):
        self.down = {"http": "no network"}
        code, _, err = self.cli("find", "awkward")
        self.assertEqual(code, 3)
        self.assertIn("no source answered", err)


class Download(Offline):
    def setUp(self):
        super().setUp()
        # 1 s of silence, then a loud tone from 0.6 s to 0.7 s.
        rate = 16000
        body = io.BytesIO()
        with wave.open(body, "wb") as sound:
            sound.setparams((1, 2, rate, 0, "NONE", ""))
            sound.writeframes(b"".join(
                struct.pack("<h", int(20000 * math.sin(at / 5)) if 0.6 <= at / rate < 0.7 else 0) for at in range(rate)))
        self.media = body.getvalue()

    def test_get_measures_the_hit_and_places_it_on_the_asked_second(self):
        out = self.root / "sounds"
        code, text, err = self.cli("get", "dank:crickets", "--out", out, "--hit-at", 12.0, "--json")
        self.assertEqual((code, err), (0, ""))
        entry = json.loads(text)[0]
        self.assertAlmostEqual(entry["hit_s"], 0.6, delta=0.1)
        self.assertAlmostEqual(entry["mix"]["at"] + entry["hit_s"], 12.0, delta=0.011)
        self.assertEqual(json.loads((out / "memes.json").read_text())[0]["rights"], "unverified")

    def test_text_instead_of_media_leaves_no_file_and_keeps_the_record_of_the_file_before(self):
        out, good = self.root / "sounds", self.media
        self.assertEqual(self.cli("get", "dank:crickets", "--out", out)[0], 0)
        self.media = b"Too many requests"
        self.assertEqual(self.cli("get", "dank:phonk", "--out", out)[0], 3)
        self.assertEqual(sorted(path.name for path in out.iterdir()), ["dank-crickets.mp3", "memes.json"])
        bodies = iter([good, b"Too many requests"])
        with mock.patch.object(sounds, "fetch", lambda url, timeout=20: next(bodies)):
            self.assertEqual(self.cli("get", "dank:applause", "dank:phonk", "--out", out)[0], 3)
        self.assertEqual([entry["ref"] for entry in json.loads((out / "memes.json").read_text("utf-8"))],
                         ["dank:crickets", "dank:applause"])

    def test_the_shelf_decides_that_a_sound_is_music(self):
        sounds.SHELF_FILE.write_text(json.dumps({"items": [{**SHELF[0], "ref": "dank:crickets", "kind": "music"}]}))
        text = self.cli("get", "dank:crickets", "--out", self.root / "sounds", "--hit-at", 12.0, "--json")[1]
        self.assertEqual(json.loads(text)[0]["mix"], {"role": "music", "at": 12.0})

    def test_an_effect_too_short_for_loudness_has_its_peak(self):
        with wave.open(str(self.root / "tick.wav"), "wb") as sound:
            sound.setparams((1, 2, 16000, 0, "NONE", ""))
            sound.writeframes(b"".join(struct.pack("<h", int(16384 * math.sin(at / 5))) for at in range(3200)))
        facts = sounds.measure(self.root / "tick.wav")
        self.assertIsNone(facts["lufs"])
        self.assertAlmostEqual(facts["peak_db"], -6.0, delta=0.2)

    def test_a_hit_too_early_for_the_run_up_trims_the_start(self):
        cue = sounds.mix_cue("sfx", {"hit_s": 0.6}, 0.2)
        self.assertEqual(cue, {"role": "sfx", "at": 0, "from": 0.4})

    def test_a_web_page_instead_of_media_is_an_error_and_leaves_no_file(self):
        self.media = b"<html>sorry</html>"
        out = self.root / "sounds"
        code, _, err = self.cli("get", "dank:crickets", "--out", out)
        self.assertEqual(code, 3)
        self.assertIn("not a media file", err)
        self.assertEqual(list(out.iterdir()), [])

    def test_a_ref_that_does_not_exist_stops_before_any_download(self):
        code, _, err = self.cli("get", "dank:crickets", "dank:nope", "--out", self.root / "sounds")
        self.assertEqual(code, 2)
        self.assertIn("dank:nope", err)
        self.assertFalse((self.root / "sounds").exists())


class Rights(Offline):
    def test_the_licence_name_decides_and_not_the_cc0_flag(self):
        _, out, _ = self.cli("find", "confetti", "--kind", "meme", "--cleared", "--json")
        pick = json.loads(out)["picks"][0]
        self.assertEqual((pick["rights"], pick["licence"]), ("free licence", "Pixabay Free License"))

    def test_a_key_colour_with_filter_text_in_it_is_dropped(self):
        _, out, _ = self.cli("find", "confetti", "--kind", "meme", "--json")
        self.assertIsNone(json.loads(out)["picks"][0]["chroma"])

    def test_a_search_for_cleared_items_never_asks_the_live_search(self):
        self.down = {"/api/v1/reaction": "asked"}
        _, _, err = self.cli("find", "nobody reacts", "--job", "awkward", "--kind", "sfx", "--cleared")
        self.assertNotIn("live search", err)


class BrokenDownload(Offline):
    def test_a_connection_that_drops_is_a_source_that_is_down(self):
        with mock.patch.object(sounds, "fetch", FETCH), \
             mock.patch("urllib.request.urlopen", side_effect=http.client.IncompleteRead(b"")):
            with self.assertRaises(sounds.SourceDown):
                sounds.fetch("https://dank.test/x")


class OwnFiles(Offline):
    """The shelf and the log are the user's own files: the finder works without them and reads them where it is told."""

    def test_no_shelf_file_leaves_the_catalogues_to_answer(self):
        sounds.SHELF_FILE.unlink()
        refs = self.refs("find", "awkward crickets, nobody reacts", "--kind", "sfx")
        self.assertIn("dank:crickets", refs)
        self.assertNotIn("dank:rare-silence", refs)

    def test_the_shelf_option_names_another_file(self):
        other = self.root / "other.json"
        other.write_text(json.dumps({"items": [{**SHELF[0], "ref": "dank:crickets", "avoid_when": "from the other shelf"}]}))
        _, out, _ = self.cli("--shelf", other, "find", "nobody reacts", "--job", "awkward", "--kind", "sfx", "--json")
        self.assertEqual(json.loads(out)["picks"][0]["avoid_when"], "from the other shelf")

    def test_a_shelf_item_with_a_missing_field_is_named(self):
        sounds.SHELF_FILE.write_text(json.dumps({"items": [{**SHELF[0], "use_when": ""}]}))
        code, _, err = self.cli("find", "awkward")
        self.assertEqual(code, 2)
        self.assertIn("dank:rare-silence has no use_when", err)

    def test_with_no_own_pick_the_named_job_beats_a_live_hit_that_means_the_opposite(self):
        sounds.SHELF_FILE.unlink()
        self.live = ["applause", "crickets"]
        self.assertEqual(self.refs("find", "he waits for applause and nobody claps", "--job", "awkward", "--kind", "sfx")[0],
                         "dank:crickets")

    def test_an_own_pick_that_the_rights_leave_out_does_not_change_the_ranking(self):
        call = ("find", "a fast whoosh in the awkward pause", "--job", "transition", "--kind", "sfx", "--cleared")
        sounds.SHELF_FILE.write_text(json.dumps({"items": [{**SHELF[0], "ref": "dank:phonk", "jobs": ["transition"]}]}))
        with_shelf = self.refs(*call)
        sounds.SHELF_FILE.unlink()
        self.assertEqual(with_shelf, self.refs(*call))

    def test_find_writes_its_answer_to_a_file_also_when_nothing_fits(self):
        out = self.root / "picks.json"
        self.assertEqual(self.cli("find", "awkward silence", "--kind", "sfx", "--cleared", "--out", out)[0], 0)
        self.assertEqual(json.loads(out.read_text("utf-8")), {"region": "US", "notes": [], "picks": []})


if __name__ == "__main__":
    unittest.main()
