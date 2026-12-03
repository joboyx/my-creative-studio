"""Reads the files that `mycs export` wrote with OpenTimelineIO, as an editor would.

Run it through uv, so nothing is installed globally:

    uv run --no-project --python 3.12 --with opentimelineio==<pinned> \
        [--with otio-fcpx-xml-adapter==<pinned>] \
        python python/otio_check.py --out <summary.json> [--otio <file.otio>] [--fcpxml <file.fcpxml>]

`--otio`: reads the file, writes it to a string and reads that again (a round trip), and
summarises both reads. `--fcpxml`: reads the file with the FCP X XML adapter of OpenTimelineIO,
an independent reader of the format, and summarises what it found.

It writes one JSON object to --out:
{version, otio?: {summary, same}, fcpxml?: {summary} | {error}}
where a summary is {name, duration_s, markers, tracks: [{name, kind, clips, transitions,
duration_s}], media: [target urls]}. Nothing goes to stdout.
"""

from __future__ import annotations

import argparse
import json

import opentimelineio as otio


def summary(timeline: otio.schema.Timeline) -> dict:
    tracks = []
    markers = len(timeline.tracks.markers)
    for track in timeline.tracks:
        clips = [item for item in track if isinstance(item, otio.schema.Clip)]
        markers += sum(len(item.markers) for item in clips)
        tracks.append(
            {
                "name": track.name,
                "kind": track.kind,
                "clips": len(clips),
                "transitions": sum(1 for item in track if isinstance(item, otio.schema.Transition)),
                "duration_s": round(track.duration().to_seconds(), 3),
            }
        )
    media = sorted(
        {
            clip.media_reference.target_url
            for clip in timeline.find_clips()
            if isinstance(clip.media_reference, otio.schema.ExternalReference)
        }
    )
    return {
        "name": timeline.name,
        "duration_s": round(timeline.duration().to_seconds(), 3),
        "markers": markers,
        "tracks": tracks,
        "media": media,
    }


def check_otio(path: str) -> dict:
    first = otio.adapters.read_from_file(path, adapter_name="otio_json")
    text = otio.adapters.write_to_string(first, adapter_name="otio_json")
    second = otio.adapters.read_from_string(text, adapter_name="otio_json")
    one = summary(first)
    two = summary(second)
    return {"summary": one, "same": one == two and first.is_equivalent_to(second)}


def check_fcpxml(path: str) -> dict:
    try:
        read = otio.adapters.read_from_file(path, adapter_name="fcpx_xml")
    except Exception as error:  # the adapter's own errors name the element it could not read
        return {"error": f"{type(error).__name__}: {error}"}
    if isinstance(read, otio.schema.SerializableCollection):
        timelines = list(read.find_children(descended_from_type=otio.schema.Timeline))
        if not timelines:
            timelines = [item for item in read if isinstance(item, otio.schema.Timeline)]
        if not timelines:
            return {"error": "the FCP X XML adapter found no timeline"}
        read = timelines[0]
    return {"summary": summary(read)}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True)
    parser.add_argument("--otio")
    parser.add_argument("--fcpxml")
    args = parser.parse_args()
    result: dict = {"version": otio.__version__}
    if args.otio:
        result["otio"] = check_otio(args.otio)
    if args.fcpxml:
        result["fcpxml"] = check_fcpxml(args.fcpxml)
    with open(args.out, "w", encoding="utf-8") as out:
        json.dump(result, out)


if __name__ == "__main__":
    main()
