# Adapted from OpenMontage tools/analysis/face_tracker.py (AGPL-3.0); modified: OpenCV only (Haar
# faces, HOG people, spectral-residual saliency as the fallback subject), sampled at a fixed rate,
# and the my-creative-studio subjects JSON written to a file.
"""Find the subjects of a video, for `mycs run video.reframe`.

Run it through uv, so nothing is installed globally:

    uv run --no-project --python 3.12 --with opencv-contrib-python-headless==<pinned> \
        python python/subjects.py <video> --out <subjects.json> [--fps 4]

It writes one JSON object to --out:
{width, height, fps, duration_s, samples: [{t, subjects: [{kind, x, y, w, h, score}]}]}
with boxes in source pixels; kind is face, person or salient (the most eye-catching area, found
on every frame, so a frame with no face or person still has a subject). Stdout stays empty.
"""

from __future__ import annotations

import argparse
import json

# Frames are analysed at this width (keeping the aspect); boxes are scaled back to the source.
ANALYSIS_WIDTH = 640


def main() -> None:
    parser = argparse.ArgumentParser(description="Find faces, people and the salient area per frame.")
    parser.add_argument("video", help="the video file")
    parser.add_argument("--out", required=True, help="the subjects JSON file to write")
    parser.add_argument("--fps", type=float, default=4.0, help="frames analysed per second (default: 4)")
    args = parser.parse_args()

    import cv2

    capture = cv2.VideoCapture(args.video)
    if not capture.isOpened():
        raise SystemExit(f"cannot open {args.video}")
    width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
    rate = capture.get(cv2.CAP_PROP_FPS) or 30.0
    count = int(capture.get(cv2.CAP_PROP_FRAME_COUNT))
    scale = ANALYSIS_WIDTH / width if width > ANALYSIS_WIDTH else 1.0

    faces = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    people = cv2.HOGDescriptor()
    people.setSVMDetector(cv2.HOGDescriptor_getDefaultPeopleDetector())
    saliency = cv2.saliency.StaticSaliencySpectralResidual_create()

    step = max(1, round(rate / args.fps))
    samples = []
    index = 0
    while True:
        ok = capture.grab()
        if not ok:
            break
        if index % step == 0:
            ok, frame = capture.retrieve()
            if ok:
                small = cv2.resize(frame, None, fx=scale, fy=scale) if scale != 1.0 else frame
                found = detect(cv2, small, faces, people, saliency)
                samples.append(
                    {
                        "t": round(index / rate, 3),
                        "subjects": [
                            {
                                "kind": kind,
                                "x": round(x / scale),
                                "y": round(y / scale),
                                "w": round(w / scale),
                                "h": round(h / scale),
                                "score": round(score, 3),
                            }
                            for kind, (x, y, w, h), score in found
                        ],
                    }
                )
        index += 1
    capture.release()
    with open(args.out, "w", encoding="utf-8") as out:
        json.dump(
            {
                "width": width,
                "height": height,
                "fps": round(rate, 3),
                "duration_s": round((count or index) / rate, 3),
                "samples": samples,
            },
            out,
        )


def detect(cv2, frame, faces, people, saliency):
    """The faces, people and the salient area of one frame, as (kind, box, score)."""
    found = []
    grey = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    min_face = max(24, frame.shape[0] // 12)
    for box in faces.detectMultiScale(grey, scaleFactor=1.1, minNeighbors=6, minSize=(min_face, min_face)):
        found.append(("face", tuple(int(v) for v in box), 1.0))
    boxes, weights = people.detectMultiScale(frame, winStride=(8, 8), padding=(8, 8), scale=1.05)
    for box, weight in zip(boxes, weights):
        if float(weight) > 0.5:
            found.append(("person", tuple(int(v) for v in box), float(weight)))
    ok, heat = saliency.computeSaliency(frame)
    if ok:
        heat = cv2.GaussianBlur((heat * 255).astype("uint8"), (0, 0), 9)
        _, mask = cv2.threshold(heat, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        weighted = cv2.bitwise_and(heat, heat, mask=mask)
        moments = cv2.moments(weighted)
        if moments["m00"] > 0:
            # The heat-weighted centre of the salient pixels: spectral residual lights the edges
            # of a subject, and their centre is the subject's centre.
            cx = moments["m10"] / moments["m00"]
            cy = moments["m01"] / moments["m00"]
            points = cv2.findNonZero(mask)
            _, _, w, h = cv2.boundingRect(points)
            w = min(w, frame.shape[1] // 2)
            h = min(h, frame.shape[0] // 2)
            share = float(cv2.countNonZero(mask)) / (frame.shape[0] * frame.shape[1])
            found.append(("salient", (int(cx - w / 2), int(cy - h / 2), w, h), share))
    return found


if __name__ == "__main__":
    main()
