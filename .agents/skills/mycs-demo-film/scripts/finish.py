# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy==2.3.5", "pillow==12.0.0"]
# ///
"""Finishing: scene frames to film frames, with the footage scenes, glow, grain, hits and moving titles.

uv run finish.py <draft|final> [first last step]
"""

import json
import math
import os
import sys
from multiprocessing import Pool

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from settings import FONT, HERE, film, out

MODE = sys.argv[1]
SRC = out('render' if MODE == 'final' else 'draft')
OUT = out('film-' + MODE)
W, H = (1920, 1080) if MODE == 'final' else (960, 540)
K = W / 1920
END = film['frames']
COLOURS = {'white': '#f4f3ff', 'grey': '#9a9cb8', 'violet': '#bb9af7', 'blue': '#7aa2f7'}
# first film frame of each scene, and the number in the names of its rendered frames
SEG = [
    (0, 1),
    (96, 2),
    (192, 11),
    (240, 3),
    (288, 4),
    (384, 5),
    (480, 6),
    (672, 7),
    (864, 8),
    (960, 9),
    (1008, 10),
    (END, None),
]
TITLES = film['titles']
HIT = {int(f): v for f, v in film['hits'].items()}
with open(os.path.join(HERE, '../circles.json')) as f_:
    C = json.load(f_)
eo = lambda t, p=3: 1 - (1 - min(1, max(0, t))) ** p
BEAT = [
    (288, 300, 'earth'),
    (300, 312, 'flame'),
    (312, 324, 'ball'),
    (324, 336, 'blue'),
    (336, 342, 'spark'),
    (342, 348, 'glass'),
    (348, 354, 'foam'),
    (354, 360, 'flame'),
]


def crop(im, x, y, s):
    w, h = 1920 / s, 1080 / s
    return Image.fromarray(im).transform(
        (W, H), Image.AFFINE, (w / W, 0, x - w / 2, 0, h / H, y - h / 2), Image.BICUBIC
    )


_np = {}


def foot(n):
    if n not in _np:
        _np[n] = np.load(out(f'foot/{n}.npy'), mmap_mode='r')
    return _np[n]


def circle(f):
    a, b, n = [x for x in BEAT if x[0] <= f < x[1]][0]
    i = f - a + (2 if n == 'flame' and a > 340 else 0)
    x, y, r = C[n][i]
    x += {'flame': 14, 'spark': 8}.get(n, 0)
    T = 300 * (1.16 - 0.16 * eo((f - a) / (b - a), 2.5))
    im = (
        np.asarray(
            crop(
                np.array(foot(n)[i]),
                x,
                y,
                max(
                    T / r,
                    1.0,
                    960 / x + 0.01,
                    960 / (1920 - x) + 0.01,
                    540 / y + 0.01,
                    540 / (1080 - y) + 0.01,
                ),
            )
        ).astype(np.float32)
        / 255
    )
    im = im * ({'earth': 1.25, 'flame': 1.5, 'spark': 1.15}.get(n, 0.94))
    yy, xx = np.mgrid[0:H, 0:W]
    d = np.hypot(xx - W / 2, yy - H / 2) / K
    th = np.degrees(np.arctan2(yy - H / 2, xx - W / 2)) % 360
    im *= np.clip(1.12 - 0.62 * np.clip((d - 330) / 560, 0, 1), 0, 1)[..., None]
    q = (f - 288) * 7
    ln = np.clip(1.6 - abs(d - 352) / 1.7, 0, 1) * (((th - q) % 360) < 250) + np.clip(
        1.4 - abs(d - 374) / 1.3, 0, 1
    ) * (((th + q * 1.4) % 360) < 90)
    return im + ln[..., None] * np.array([0.85, 0.9, 1.0], np.float32)


def water(f):
    t = (f - 960) * 0.55
    i = int(t)
    u = t - i
    D = C['still']
    fx = np.polyfit(range(28), [D[k][0] - (12 * k / 14 if k < 14 else 12) for k in range(28)], 1)
    fy = np.polyfit(range(28), [D[k][1] for k in range(28)], 2)
    g = 0
    for k, w in ((i, 1 - u), (i + 1, u)):
        g = (
            g
            + w
            * np.asarray(
                crop(
                    np.array(foot('still')[k]),
                    np.polyval(fx, k),
                    np.polyval(fy, k),
                    262 / 247 * (1 + 0.0011 * (f - 960)),
                )
            )
            .astype(np.float32)
            .mean(2)
            / 255
        )
    yy, xx = np.mgrid[0:H, 0:W]
    cx, cy = W / 2, H / 2
    d = np.hypot(xx - cx, yy - cy) / K / 262
    m = np.clip((0.985 - d) / 0.045, 0, 1)
    lit = np.clip((g - 0.42) * 1.75, 0, 1) ** 1.25 * (0.45 + 0.8 * np.clip(d, 0, 1) ** 2)
    s = np.clip((xx / K - 700) / 520, 0, 1)[..., None]
    c = np.array([0.48, 0.64, 0.97]) * (1 - s) + np.array([0.97, 0.46, 0.56]) * s
    im = (lit * m)[..., None] * (c * 0.8 + 0.38)
    a = eo((f - 960) / 9, 2) * (1 - min(1, max(0, (f - 1003) / 5)))
    return (im * a).astype(np.float32)


def blur(a, r):  # a: float image; blurred at quarter size
    s = Image.fromarray((np.clip(a, 0, 1) * 255).astype('uint8')).resize((W // 4, H // 4), Image.BOX)
    return (
        np.asarray(s.filter(ImageFilter.GaussianBlur(r * K / 4)).resize((W, H), Image.BICUBIC)).astype(
            np.float32
        )
        / 255
    )


def typ(im, f):
    for title in TITLES:
        s, z, x, y = title['text'], title['size'], title['x'], title['y']
        a, b, dl = title['first'], title['last'], title['delay']
        c = COLOURS[title['colour']]
        if not a <= f < title.get('until', b):
            continue
        ft = ImageFont.truetype(FONT, int(z * K * 2))
        w = ft.getlength(s) / 2
        X = (W - w) / 2 if x == 'centre' else x * W
        Y = y * H
        hh = int(z * K * 1.36)
        lay = Image.new('L', (int(w) * 2 + 40, hh * 2), 0)
        d = ImageDraw.Draw(lay)
        for i, ch in enumerate(s):
            if ch == ' ':
                continue
            px = ft.getlength(s[:i])
            acc = 0
            for sub in (0, 0.33, 0.66) if f - a < 16 or b - f < 8 else (0,):
                acc = eo((f + sub * 0.5 - a - i * dl * 0.6 + 1) / 8, 3.6)
                out = max(0, (f + sub * 0.5 - (b - 7) - i * 0.12) / 6) ** 2.2
            oy = (1 - acc) * hh * 2.1 - out * hh * 2.3
            d.text((px, oy), ch, font=ft, fill=255)
        lay = lay.resize((lay.width // 2, lay.height // 2), Image.LANCZOS)
        col = Image.new('RGB', lay.size, c)
        sh = Image.new('L', im.size, 0)
        sh.paste(lay, (int(X), int(Y)))
        sb = sh.filter(ImageFilter.GaussianBlur(z * K * 0.12))
        im = Image.composite(Image.new('RGB', im.size, '#04040a'), im, sb.point(lambda v: int(v * 0.5)))
        im.paste(col, (int(X), int(Y)), lay)
    return im


def one(f):
    st, n = [s for s in SEG if s[0] <= f][-1]
    if 288 <= f < 360:
        a = circle(f)
    elif n == 9:
        a = water(f)
    else:
        a = (
            np.asarray(
                Image.open(f'{SRC}/{n:02d}-{f - st - {4: 72, 3: -48}.get(n, 0):04d}.png')
                .convert('RGB')
                .resize((W, H))
            ).astype(np.float32)
            / 255
        )
    h = sum(v * math.exp(-(f - k) / 2.4) for k, v in HIT.items() if 0 <= f - k < 14)
    if h > 0.05:  # colour split on hits
        z = 1 + 0.0075 * h
        for c, q in ((0, z), (2, 1 / z)):
            a = a.copy()
            a[..., c] = (
                np.asarray(
                    Image.fromarray(np.clip(a[..., c] * 255, 0, 255).astype('uint8')).transform(
                        (W, H),
                        Image.AFFINE,
                        (1 / q, 0, W / 2 * (1 - 1 / q), 0, 1 / q, H / 2 * (1 - 1 / q)),
                        Image.BILINEAR,
                    )
                ).astype(np.float32)
                / 255
            )
    hi = np.clip(a - 0.62, 0, 1) / 0.38
    g = 0.16 + 0.16 * min(1, h)
    a = 1 - (1 - np.clip(a, 0, 1)) * (1 - g * 1.5 * blur(hi, 10)) * (1 - g * 1.3 * blur(hi, 38)) * (
        1 - g * 1.5 * blur(hi, 120)
    )
    st_ = blur(hi * hi, 6)
    s = (
        Image.fromarray((np.clip(st_, 0, 1) * 255).astype('uint8'))
        .resize((W // 16, H // 4))
        .filter(ImageFilter.BoxBlur(0))
    )
    s = np.asarray(s).astype(np.float32)
    k = np.exp(-abs(np.arange(-14, 15)) / 5)
    k /= k.sum()
    s = np.apply_along_axis(lambda v: np.convolve(v, k, 'same'), 1, s)
    s = (
        np.asarray(Image.fromarray(np.clip(s, 0, 255).astype('uint8')).resize((W, H), Image.BICUBIC)).astype(
            np.float32
        )
        / 255
    )
    a = 1 - (1 - a) * (
        1 - s * np.array([0.10, 0.13, 0.22], np.float32) * (1 + h)
    )  # a soft blue streak, as on a film lens
    a = a + 0.16 * h * h * np.array([1, 0.98, 1.0], np.float32) * (h > 0.3)
    yy, xx = np.mgrid[0:H, 0:W]
    d = ((xx / W - 0.5) ** 2 * 1.1 + (yy / H - 0.5) ** 2) * 2
    a = a * (1 - 0.40 * np.clip(d - 0.12, 0, 1))[..., None]
    a = np.clip(a, 0, 1) ** 0.94
    im = typ(Image.fromarray((np.clip(a, 0, 1) * 255).astype('uint8')), f)
    a = np.asarray(im).astype(np.float32) / 255
    a = a + np.random.default_rng(f).normal(0, 0.0105, (H, W, 1)).astype(np.float32) * (1 - a * 0.6)
    a *= min(1, (f + 1) / 5) * min(1, (END - f) / 16)
    Image.fromarray((np.clip(a, 0, 1) * 255).astype('uint8')).save(
        f'{OUT}/{f:04d}.jpg', quality=96, subsampling=0
    )


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    q = [int(v) for v in sys.argv[2:]] or [0, END, 1]
    with Pool(8) as p:
        list(p.imap_unordered(one, range(*q), chunksize=4))
