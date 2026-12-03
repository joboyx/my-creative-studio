"""Score video frames against a text query with CLIP, for `mycs run video.search`.

Run it through uv, so nothing is installed globally:

    uv run --no-project --python 3.12 --with onnxruntime==<pinned> --with tokenizers==<pinned> \
        --with numpy --with pillow --with huggingface_hub==<pinned> \
        python python/frame_search.py --frames <frames.json> --query "<text>" --out <scores.json>

frames.json is a JSON array of {t, file}: the time in seconds and a PNG of the frame. It writes
{model, revision, query, scores: [{t, score}]} to --out, score being the cosine similarity of the
frame and the query in CLIP ViT-B/32 space (about 0.15 for no match, 0.25 to 0.35 for a match).
The first run downloads the quantized ONNX model (about 150 MB) once to the Hugging Face cache,
after a notice on stderr; stdout stays empty.
"""

from __future__ import annotations

import argparse
import json
import sys

MODEL = "Xenova/clip-vit-base-patch32"
REVISION = "6b7c523703ae26e39be4b03774966f8571c7f523"
FILES = ["onnx/vision_model_quantized.onnx", "onnx/text_model_quantized.onnx", "tokenizer.json"]
# CLIP's image preprocessing: 224 pixels, these channel means and deviations.
SIZE = 224
MEAN = (0.48145466, 0.4578275, 0.40821073)
STD = (0.26862954, 0.26130258, 0.27577711)


def main() -> None:
    parser = argparse.ArgumentParser(description="Score frames against a text query with CLIP.")
    parser.add_argument("--frames", required=True, help="JSON array of {t, file}")
    parser.add_argument("--query", required=True, help="what to look for")
    parser.add_argument("--out", required=True, help="the scores JSON file to write")
    args = parser.parse_args()

    import numpy as np
    import onnxruntime as ort
    from PIL import Image
    from tokenizers import Tokenizer

    paths = fetch()
    vision = ort.InferenceSession(paths[0], providers=["CPUExecutionProvider"])
    text = ort.InferenceSession(paths[1], providers=["CPUExecutionProvider"])
    tokenizer = Tokenizer.from_file(paths[2])
    tokenizer.enable_padding(length=77, pad_id=49407)
    tokenizer.enable_truncation(max_length=77)

    ids = np.array([tokenizer.encode(args.query).ids], dtype=np.int64)
    text_inputs = {"input_ids": ids}
    if any(item.name == "attention_mask" for item in text.get_inputs()):
        text_inputs["attention_mask"] = (ids != 49407).astype(np.int64)
    query = output(text.run(None, text_inputs), text, "text_embeds")[0]
    query = query / np.linalg.norm(query)

    frames = json.load(open(args.frames, encoding="utf-8"))
    scores = []
    for frame in frames:
        pixels = preprocess(Image.open(frame["file"]).convert("RGB"), np)
        embed = output(vision.run(None, {"pixel_values": pixels}), vision, "image_embeds")[0]
        embed = embed / np.linalg.norm(embed)
        scores.append({"t": frame["t"], "score": round(float(np.dot(embed, query)), 4)})
    with open(args.out, "w", encoding="utf-8") as out:
        json.dump({"model": MODEL, "revision": REVISION, "query": args.query, "scores": scores}, out)


def output(results, session, name):
    """The output called `name`, else the first one."""
    names = [item.name for item in session.get_outputs()]
    return results[names.index(name)] if name in names else results[0]


def preprocess(image, np):
    """Resize the short side to 224, crop the centre, normalise; returns a 1x3x224x224 array."""
    width, height = image.size
    scale = SIZE / min(width, height)
    image = image.resize((max(SIZE, round(width * scale)), max(SIZE, round(height * scale))))
    left = (image.size[0] - SIZE) // 2
    top = (image.size[1] - SIZE) // 2
    image = image.crop((left, top, left + SIZE, top + SIZE))
    array = (np.asarray(image, dtype=np.float32) / 255.0 - np.array(MEAN, dtype=np.float32)) / np.array(
        STD, dtype=np.float32
    )
    return array.transpose(2, 0, 1)[None, ...].astype(np.float32)


def fetch():
    """The local paths of the model files, downloaded once (with a notice) when not cached."""
    from huggingface_hub import hf_hub_download

    try:
        return [hf_hub_download(MODEL, name, revision=REVISION, local_files_only=True) for name in FILES]
    except Exception:
        # Not in the Hugging Face cache yet (huggingface_hub raises its own error types).
        pass
    print(
        f"video.search: downloading the CLIP model {MODEL} (about 150 MB) once; later runs use the Hugging Face cache",
        file=sys.stderr,
        flush=True,
    )
    return [hf_hub_download(MODEL, name, revision=REVISION) for name in FILES]


if __name__ == "__main__":
    main()
