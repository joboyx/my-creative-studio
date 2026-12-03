"""Face presence and mouth motion per frame of a video, for the talking-head checks.

Run it through uv, so nothing is installed globally:

    uv run --no-project --python 3.12 --with opencv-python-headless==<pinned> --with numpy==<pinned> \
        python python/face_track.py <video> --out <faces.json> [--max-seconds 60]

It reads every frame of the video (up to --max-seconds), finds the largest frontal face with the
Haar cascade that ships with OpenCV, and measures how much the lower third of the face box (the
mouth) changes from the frame before. It writes one JSON object to --out:

    {"fps": 25.0, "frames": [{"face": true, "mouth": 3.1}, {"face": false, "mouth": null}, ...]}

`mouth` is the mean absolute difference of the mouth area (grey, scaled to 48x24) between this
frame and the one before, or null when either frame has no face. The caller lines it up with
the loudness of the sound track to measure the offset between picture and sound. Messages go to
stderr; stdout stays empty.
"""

from __future__ import annotations

import argparse
import json
import sys

# The width frames are scaled to before face detection: small enough to be fast, large enough
# for a face that fills a tenth of a 1080p frame.
DETECT_WIDTH = 360

# The number of frames the face box is averaged over, so the box jitter of the detector does not
# read as mouth motion.
SMOOTH_FRAMES = 5


def main() -> None:
    parser = argparse.ArgumentParser(description="Face presence and mouth motion per frame.")
    parser.add_argument("video", help="the video file")
    parser.add_argument("--out", required=True, help="the JSON file to write")
    parser.add_argument("--max-seconds", type=float, default=60.0, help="read at most this much")
    args = parser.parse_args()

    import cv2
    import numpy as np

    cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    if cascade.empty():
        sys.exit("face_track: the OpenCV face cascade did not load")
    capture = cv2.VideoCapture(args.video)
    if not capture.isOpened():
        sys.exit(f"face_track: cannot open {args.video}")
    fps = capture.get(cv2.CAP_PROP_FPS) or 25.0
    limit = int(args.max_seconds * fps)

    boxes: list[tuple[float, float, float, float] | None] = []
    greys = []
    while len(greys) < limit:
        ok, frame = capture.read()
        if not ok:
            break
        scale = DETECT_WIDTH / frame.shape[1]
        small = cv2.resize(frame, (DETECT_WIDTH, max(1, round(frame.shape[0] * scale))))
        grey = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
        found = cascade.detectMultiScale(grey, scaleFactor=1.1, minNeighbors=5, minSize=(24, 24))
        if len(found) == 0:
            boxes.append(None)
        else:
            x, y, w, h = max(found, key=lambda box: box[2] * box[3])
            boxes.append((float(x), float(y), float(w), float(h)))
        greys.append(grey)
    capture.release()

    frames = []
    previous = None
    for index, grey in enumerate(greys):
        box = smoothed(boxes, index)
        if box is None:
            frames.append({"face": False, "mouth": None})
            previous = None
            continue
        x, y, w, h = box
        top = int(y + h * 2 / 3)
        mouth = grey[top : int(y + h), int(x) : int(x + w)]
        if mouth.size == 0:
            frames.append({"face": True, "mouth": None})
            previous = None
            continue
        mouth = cv2.resize(mouth, (48, 24)).astype(np.float32)
        motion = None if previous is None else float(np.mean(np.abs(mouth - previous)))
        frames.append({"face": True, "mouth": motion})
        previous = mouth

    with open(args.out, "w", encoding="utf-8") as handle:
        json.dump({"fps": fps, "frames": frames}, handle)


def smoothed(boxes, index):
    """The mean face box of the frames around `index` that have one, or None for no face here."""
    if boxes[index] is None:
        return None
    near = [
        box
        for box in boxes[max(0, index - SMOOTH_FRAMES // 2) : index + SMOOTH_FRAMES // 2 + 1]
        if box is not None
    ]
    return tuple(sum(box[i] for box in near) / len(near) for i in range(4))


if __name__ == "__main__":
    main()
