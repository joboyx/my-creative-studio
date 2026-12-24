# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy==2.3.5", "scipy==1.16.3"]
# ///
"""Make the sound effects of the kit from the CC0 recordings in sound/fx/raw, tuned to the key of the music."""

import os
import subprocess

import numpy as np
from scipy import signal as sg
from scipy.io import wavfile
from settings import kit

R = kit('sound/fx/raw')
O = kit('sound/fx')
SR = 48000
rng = np.random.default_rng(7)
PC, MIN = 5, True  # "Encryption" is in F minor
f = lambda st, octv: (
    440 * 2 ** ((PC + st - 9) / 12 + (octv - 4))
)  # st semitones above the key note, in that octave
T3 = 3 if MIN else 4
t = lambda d: np.arange(int(d * SR)) / SR


def raw(n):
    y = (
        np.frombuffer(
            subprocess.run(
                ['ffmpeg', '-v', 'error', '-i', f'{R}/{n}', '-ac', '2', '-ar', str(SR), '-f', 'f32le', '-'],
                capture_output=True,
            ).stdout,
            dtype=np.float32,
        )
        .reshape(-1, 2)
        .astype(float)
    )
    return y.copy()


lp = lambda y, c, n=2: sg.sosfilt(sg.butter(n, c, 'low', fs=SR, output='sos'), y, axis=0)
hp = lambda y, c, n=2: sg.sosfilt(sg.butter(n, c, 'high', fs=SR, output='sos'), y, axis=0)
st = lambda y: np.stack([y, y], 1) if y.ndim == 1 else y


def rev(y, d=1.6, wet=0.25, damp=5000, pre=0.012):
    y = st(y)
    n = int(d * SR)
    ir = rng.normal(size=(n, 2)) * np.exp(-6.9 * np.arange(n) / n)[:, None]
    ir = hp(lp(ir, damp), 180)
    ir = np.vstack([np.zeros((int(pre * SR), 2)), ir])
    ir /= np.sqrt((ir**2).sum(0))
    w = np.stack([sg.fftconvolve(y[:, c], ir[:, c]) for c in (0, 1)], 1)
    w[: len(y)] += 0
    out = w * wet
    out[: len(y)] += y
    return out


def add(*p):
    n = max(int(o * SR) + len(y) for y, o, g in p)
    z = np.zeros((n, 2))
    for y, o, g in p:
        y = st(y)
        i = int(o * SR)
        z[i : i + len(y)] += y * g
    return z


def bell(
    fr, d, bright=0.25, ratio=3.0, att=0.004
):  # soft two-operator tone: a rounded mallet, not a toy bell
    x = t(d)
    m = bright * np.exp(-x * 9) * np.sin(2 * np.pi * fr * ratio * x)
    y = np.sin(2 * np.pi * fr * x + m) * np.exp(-x * 4.2 / d) + 0.18 * np.sin(
        2 * np.pi * fr * 2.001 * x
    ) * np.exp(-x * 9 / d)
    return y * np.minimum(1, x / att)


def save(name, y, peak, fin=0.001, fout=0.02):
    y = st(y).astype(float)
    y = hp(y, 22)
    y -= y.mean(0)
    a = np.abs(y).max(1)
    idx = np.nonzero(a > a.max() * 10 ** (-66 / 20))[0]
    y = y[: min(len(y), idx[-1] + int(0.03 * SR))]
    i, o = max(2, int(fin * SR)), max(2, int(fout * SR))
    y[:i] *= np.linspace(0, 1, i)[:, None]
    y[-o:] *= (np.cos(np.linspace(0, np.pi, o)) / 2 + 0.5)[:, None]
    y -= y.mean(0) * np.hanning(len(y))[:, None] * 2
    y *= 10 ** (peak / 20) / np.abs(y).max()
    y[0] = y[-1] = 0
    wavfile.write(f'{O}/{name}.wav', SR, (y * (2**31 - 1)).astype(np.int32))


os.makedirs(O, exist_ok=True)
# riser, 3.5 s: air that opens up, plus a quiet fifth in key that climbs one octave; it stops dead on the drop
d = 3.5
x = t(d)
u = x / d
n = rng.normal(size=(len(x), 2))
blk = 512
air = np.zeros_like(n)
zi = None
for i in range(0, len(x), blk):
    c = 300 * (3000 / 300) ** (u[i] ** 1.3)
    s = sg.butter(2, [c * 0.6, c * 1.5], 'band', fs=SR, output='sos')
    zi = np.zeros((s.shape[0], 2, 2)) if zi is None else zi
    air[i : i + blk], zi = sg.sosfilt(s, n[i : i + blk], axis=0, zi=zi)
gl = 2 ** (u**2.2)
tone = np.zeros((len(x), 2))
for k, (s0, o0) in enumerate([(0, 3), (7, 3), (0, 4)]):
    for det, pan in ((-0.004, 0), (0.004, 1)):
        ph = 2 * np.pi * np.cumsum(f(s0, o0) * (1 + det) * gl) / SR
        tone[:, pan] += sum(np.sin(h * ph) / h**1.6 for h in range(1, 6)) / 3
pul = 0.75 + 0.25 * np.sin(2 * np.pi * np.cumsum(4 + 10 * u**2) / SR)
save(
    'riser',
    (air / np.abs(air).max() * 0.75 + tone / np.abs(tone).max() * 0.38 * pul[:, None]) * (u**2.1)[:, None],
    -6,
    fin=0.02,
    fout=0.012,
)


# impact: recorded-style boom (CC0) for the body, tuned sub under it
def sub(d, o=1, drop=2.2, dec=3.2):
    x = t(d)
    return (
        np.tanh(1.5 * np.sin(2 * np.pi * np.cumsum(f(0, o) * (1 + drop * np.exp(-x * 26))) / SR))
        * np.exp(-x * dec / d * 1.6)
        * np.minimum(1, x / 0.003)
    )


so = 1 if PC >= 4 else 2  # keep the sub between about 41 and 78 Hz
if f(0, 1) < 41:
    so = 2
boom = lp(raw('mint-cinematic-boom-01.mp3'), 5200)
drum = raw('pack-cinematic-drum-massive.wav')
o1 = np.argmax(np.abs(boom).max(1) > 0.25 * np.abs(boom).max()) / SR
boom = boom[max(0, int((o1 - 0.004) * SR)) :]
save('impact', add((hp(boom, 70), 0, 0.8), (hp(drum, 60), 0, 0.42), (sub(3.2, so), 0, 0.62)), -1.5, fout=0.25)
save(
    'impact-soft',
    add((hp(raw('pack-impact-deep-soft.wav'), 50), 0, 0.6), (sub(1.6, so), 0, 0.4)),
    -3,
    fout=0.15,
)
# whooshes
save('whoosh-short', hp(lp(raw('pack-whoosh-medium-medium.wav'), 6500), 120), -6)
d = 1.5
x = t(d)
pk = 0.62
env = np.where(x < d * pk, (x / (d * pk)) ** 2.4, np.exp(-(x - d * pk) * 7))
n = rng.normal(size=(len(x), 2))
y = np.zeros_like(n)
zi = None
for i in range(0, len(x), 256):
    c = 240 + 1250 * np.exp(-(((x[i] / d - pk) / 0.2) ** 2))
    s = sg.butter(2, [c * 0.55, c * 1.7], 'band', fs=SR, output='sos')
    zi = np.zeros((s.shape[0], 2, 2)) if zi is None else zi
    y[i : i + 256], zi = sg.sosfilt(s, n[i : i + 256], axis=0, zi=zi)
pan = np.clip(x / d, 0, 1)
y *= np.stack([np.cos(pan * np.pi / 2 * 0.7 + 0.15), np.sin(pan * np.pi / 2 * 0.7 + 0.15)], 1)
save('whoosh-long', y * env[:, None], -6, fin=0.02, fout=0.06)
save('whoosh-reverse', hp(lp(raw('pack-reverse-whoosh-long-soft.wav'), 6500), 120), -6, fin=0.01, fout=0.008)
# click and keys: CC0 kit, top end rounded off
save('click', lp(raw('pack-click-latch-soft.wav'), 6000)[int(0.013 * SR) :], -9, fout=0.006)
ks = [
    'letter-soft',
    'letter-medium',
    'letter-firm',
    'space-soft',
    'return-soft',
    'space-medium',
    'return-medium',
]
j = 0
for i, k in enumerate(ks):
    y = lp(raw(f'pack-keyboard-{k}.wav'), 5500)
    rate = [1, 0.97, 0.94, 1, 1, 1.03, 0.95][i]
    m = int(len(y) / rate)
    y = np.stack([np.interp(np.linspace(0, len(y) - 1, m), np.arange(len(y)), y[:, c]) for c in (0, 1)], 1)
    save(f'key-{i + 1}', y, [-10, -9, -9.5, -9, -8, -9.5, -9][i], fout=0.005)
# refused: muted, two notes down (third to key note, low); pass: two notes up; gate chime: open chord
mute = lambda y: lp(y, 1100)
save(
    'refused',
    rev(
        add((mute(bell(f(T3, 3), 0.34, 0.5, 2.0)), 0, 0.9), (mute(bell(f(0, 3), 0.62, 0.5, 2.0)), 0.17, 1)),
        0.5,
        0.14,
        1500,
    ),
    -7,
    fout=0.06,
)
save(
    'pass',
    rev(add((bell(f(7, 4), 0.5, 0.22), 0, 0.75), (bell(f(0, 5), 1.1, 0.22), 0.13, 0.9)), 1.2, 0.2, 5000),
    -7,
    fout=0.08,
)
save(
    'gate-chime',
    rev(
        add(
            *[
                (bell(f(s, o), 2.2, 0.18), 0.045 * i, g)
                for i, (s, o, g) in enumerate(
                    [(0, 3, 0.6), (7, 3, 0.55), (2, 4, 0.5), (7, 4, 0.5), (0, 5, 0.35)]
                )
            ]
        ),
        2.2,
        0.3,
        4500,
    ),
    -6,
    fout=0.2,
)
y = raw('mint-office-camera-08.mp3')
a = np.abs(y).max(1)
i0 = np.argmax(a > 0.05 * a.max())
y = y[max(0, i0 - 96) : i0 + int(0.42 * SR)]
save('shutter', lp(y, 7000), -8, fout=0.05)
x = t(0.9)
sp = np.clip(1 - x / 0.85, 0, 1) ** 1.4
ph = 2 * np.pi * np.cumsum(f(0, 3) * sp) / SR
p2 = 2 * np.pi * np.cumsum(f(7, 3) * sp) / SR
save(
    'tape-stop',
    lp(sum(np.sin(h * ph) / h for h in (1, 2, 3, 4)) + 0.6 * sum(np.sin(h * p2) / h for h in (1, 2, 3)), 2200)
    * (np.clip(1 - x / 0.88, 0, 1) ** 0.5),
    -8,
    fin=0.004,
    fout=0.05,
)


# logo sting: low key note, open chord blooming upwards, one clear top note; rings for about 5 s
def pad(fr, d):
    x = t(d)
    return (
        np.stack(
            [
                sum(np.sin(2 * np.pi * fr * h * (1 + q) * x + h) / h**2 for h in range(1, 6))
                for q in (-0.0015, 0.0015)
            ],
            1,
        )
        * (np.minimum(1, x / 0.05) * np.exp(-x * 1.05))[:, None]
    )


save(
    'logo-sting',
    rev(
        add(
            (sub(3.5, so, 0.6), 0, 0.55),
            *[
                (pad(f(s, o), 5), 0, g)
                for s, o, g in ((0, 3, 0.22), (7, 3, 0.2), (0, 4, 0.17), (T3 if not MIN else 2, 4, 0.12))
            ],
            *[
                (bell(f(s, o), 2.8, 0.2), 0.075 * i, g)
                for i, (s, o, g) in enumerate(
                    [(0, 4, 0.42), (7, 4, 0.4), (2, 5, 0.36), (7, 5, 0.32), (0, 6, 0.2)]
                )
            ],
        ),
        3.2,
        0.3,
        5000,
    ),
    -3,
    fout=0.6,
)
