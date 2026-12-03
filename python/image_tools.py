# Adapted from OpenMontage tools/enhancement/bg_remove.py and tools/enhancement/upscale.py
# (AGPL-3.0); modified: one helper with two commands, models in one shared cache folder, Core ML
# on Apple silicon with the CPU as the fallback, and the upscale runs the Real-ESRGAN General
# x4v3 ONNX export in tiles instead of PyTorch.
"""Local image edits for `mycs run image.cutout` and `mycs run image.upscale`.

Run it through uv, so nothing is installed globally:

    uv run --no-project --python 3.12 --with rembg==<pinned> ... \
        python python/image_tools.py cutout <image> --out <png> --models-dir <dir> \
        --engine-out <json> [--device cpu|mps] [--model isnet-general-use]
    uv run ... python python/image_tools.py upscale <image> --out <png> --models-dir <dir> \
        --engine-out <json> [--device cpu|mps] [--scale 4]

`cutout` writes an RGBA PNG: the subject kept, the background transparent (rembg).
`upscale` writes a PNG `scale` times as large (Real-ESRGAN General x4v3, BSD-3-Clause, run with
ONNX Runtime in 128-pixel tiles; scale 2 is the x4 result scaled down). An alpha channel is
scaled with Lanczos.

With `--device mps` both run on the ONNX Runtime Core ML provider (the Apple GPU and Neural
Engine, in float16); Core ML compiles a model once into --models-dir/coreml/. A model Core ML
cannot build falls back to the CPU. --engine-out gets {backend, device, model, reason?}.

Both keep their models in --models-dir, so every project on the machine shares one download.
Messages for the user (a model download) go to stderr; stdout stays empty.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import urllib.request
import zipfile
from pathlib import Path

CPU = ["CPUExecutionProvider"]

# The Real-ESRGAN General x4v3 export of Qualcomm AI Hub (BSD-3-Clause), pinned by its hash.
UPSCALER_URL = (
    "https://qaihub-public-assets.s3.us-west-2.amazonaws.com/qai-hub-models/models/"
    "real_esrgan_general_x4v3/releases/v0.68.0/real_esrgan_general_x4v3-onnx-float.zip"
)
UPSCALER_SHA256 = "b9201fd659b77335fcd746bde63d30a989c86a6f479744127a7678df806682c5"
UPSCALER_ONNX = "real_esrgan_general_x4v3-onnx-float/real_esrgan_general_x4v3_onnx/real_esrgan_general_x4v3.onnx"
TILE = 128
# Pixels of context around each tile, cut off after the model ran, so tile edges do not show.
PAD = 12


def main() -> None:
    parser = argparse.ArgumentParser(description="Local image edits for mycs.")
    commands = parser.add_subparsers(dest="command", required=True)
    cut = commands.add_parser("cutout", help="remove the background")
    cut.add_argument("image")
    cut.add_argument("--out", required=True)
    cut.add_argument("--models-dir", required=True)
    cut.add_argument("--model", default="isnet-general-use")
    up = commands.add_parser("upscale", help="make the image larger")
    up.add_argument("image")
    up.add_argument("--out", required=True)
    up.add_argument("--models-dir", required=True)
    up.add_argument("--scale", type=int, choices=[2, 4], default=4)
    for command in (cut, up):
        command.add_argument("--engine-out", required=True)
        command.add_argument("--device", choices=["cpu", "mps"], default="cpu")
    args = parser.parse_args()
    Path(args.models_dir).mkdir(parents=True, exist_ok=True)
    if args.command == "cutout":
        engine = cutout(args.image, args.out, args.models_dir, args.model, args.device)
    else:
        engine = upscale(args.image, args.out, args.models_dir, args.scale, args.device)
    with open(args.engine_out, "w", encoding="utf-8") as out:
        json.dump(engine, out)


def coreml_providers(models_dir: str, model: str) -> list:
    """The Core ML provider, then the CPU for the operators Core ML does not take. The
    NeuralNetwork format on all compute units: the MLProgram format cannot build isnet-general-use,
    and both models ran fastest this way on an M5 Pro. The compiled model is cached, so only the
    first run of a model compiles it (a few seconds)."""
    cache = Path(models_dir) / "coreml" / model
    cache.mkdir(parents=True, exist_ok=True)
    options = {"ModelFormat": "NeuralNetwork", "MLComputeUnits": "ALL", "ModelCacheDirectory": str(cache)}
    return [("CoreMLExecutionProvider", options), "CPUExecutionProvider"]


def open_session(make, device: str, models_dir: str, model: str):
    """Opens an ONNX Runtime session with `make(providers)`: on Core ML for `mps`, else (or when
    Core ML cannot build the model) on the CPU. Returns the session and the engine record."""
    if device == "mps":
        import onnxruntime

        if "CoreMLExecutionProvider" not in onnxruntime.get_available_providers():
            reason = "ONNX Runtime has no Core ML provider here"
        else:
            try:
                return make(coreml_providers(models_dir, model)), {
                    "backend": "onnxruntime-coreml",
                    "device": "mps",
                    "model": model,
                }
            except Exception as error:
                # ONNX Runtime raises its own Fail type when Core ML cannot build the model; the
                # CPU runs every model.
                reason = f"Core ML cannot build {model}: {str(error).strip().splitlines()[-1]}"
        print(f"{reason}; running on the CPU.", file=sys.stderr, flush=True)
        return make(CPU), {"backend": "onnxruntime-cpu", "device": "cpu", "model": model, "reason": reason}
    return make(CPU), {"backend": "onnxruntime-cpu", "device": "cpu", "model": model}


def cutout(image: str, out: str, models_dir: str, model: str, device: str) -> dict:
    # rembg reads its model folder from U2NET_HOME when it starts a session.
    os.environ["U2NET_HOME"] = models_dir
    if not any(Path(models_dir).rglob(f"{model}.onnx")):
        print(f"Downloading the {model} background removal model to {models_dir} (once).", file=sys.stderr)
    from PIL import Image
    from rembg import new_session, remove

    session, engine = open_session(
        lambda providers: new_session(model, providers=providers), device, models_dir, model
    )
    source = Image.open(image)
    result = remove(source, session=session)
    result.convert("RGBA").save(out, format="PNG")
    return engine


def upscaler(models_dir: str) -> Path:
    folder = Path(models_dir) / "real-esrgan-general-x4v3"
    onnx = folder / UPSCALER_ONNX
    if onnx.exists():
        return onnx
    print(f"Downloading the Real-ESRGAN General x4v3 model (4.5 MB) to {folder} (once).", file=sys.stderr)
    folder.mkdir(parents=True, exist_ok=True)
    archive = folder / "model.zip"
    urllib.request.urlretrieve(UPSCALER_URL, archive)
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    if digest != UPSCALER_SHA256:
        archive.unlink()
        raise SystemExit(f"the upscale model download has sha256 {digest}, expected {UPSCALER_SHA256}")
    with zipfile.ZipFile(archive) as zipped:
        zipped.extractall(folder)
    archive.unlink()
    return onnx


def upscale(image: str, out: str, models_dir: str, scale: int, device: str) -> dict:
    import numpy as np
    import onnxruntime
    from PIL import Image

    onnx = str(upscaler(models_dir))
    session, engine = open_session(
        lambda providers: onnxruntime.InferenceSession(onnx, providers=providers),
        device,
        models_dir,
        "real-esrgan-general-x4v3",
    )
    source = Image.open(image)
    alpha = source.getchannel("A") if source.mode in ("RGBA", "LA") else None
    rgb = np.asarray(source.convert("RGB"), dtype=np.float32) / 255.0
    height, width = rgb.shape[:2]
    step = TILE - 2 * PAD
    # Reflect the edges, so every tile has its context and a full 128-pixel input.
    rows = -(-height // step)
    cols = -(-width // step)
    padded = np.pad(
        rgb,
        ((PAD, rows * step - height + PAD), (PAD, cols * step - width + PAD), (0, 0)),
        mode="reflect",
    )
    result = np.zeros((rows * step * 4, cols * step * 4, 3), dtype=np.float32)
    for row in range(rows):
        for col in range(cols):
            y, x = row * step, col * step
            tile = padded[y : y + TILE, x : x + TILE].transpose(2, 0, 1)[None]
            made = session.run(None, {"image": np.ascontiguousarray(tile)})[0][0].transpose(1, 2, 0)
            core = made[PAD * 4 : (PAD + step) * 4, PAD * 4 : (PAD + step) * 4]
            result[y * 4 : (y + step) * 4, x * 4 : (x + step) * 4] = core
    result = result[: height * 4, : width * 4]
    big = Image.fromarray((np.clip(result, 0, 1) * 255 + 0.5).astype(np.uint8), "RGB")
    size = (width * scale, height * scale)
    if scale != 4:
        big = big.resize(size, Image.Resampling.LANCZOS)
    if alpha is not None:
        big.putalpha(alpha.resize(size, Image.Resampling.LANCZOS))
    big.save(out, format="PNG")
    return engine


if __name__ == "__main__":
    main()
