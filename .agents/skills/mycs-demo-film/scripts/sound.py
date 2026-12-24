# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy==2.3.5", "scipy==1.16.3"]
# ///
"""Cut the music to 50 seconds, lay the effects of film.json on it, and master the mix to -14 LUFS.

uv run sound.py: writes sound.m4a to the work folder.
"""

import json
import os
import re
import subprocess

import numpy as np
from scipy import signal as sg
from scipy.io import wavfile
from scipy.ndimage import minimum_filter1d, uniform_filter1d
from settings import film, kit, out

SR = 48000
DUR = film['frames'] / 25
# Bars of "Encryption" (first bar, how many, gain dB): opening, four sections, one bar of rest, finale, last hit.
PLAN = {
    'bpm': 125,
    'o': 0.5395,
    'open': (0, 2, 5),
    'sec': [(2, 4, -1.5), (10, 4, -1.2), (46, 4, 3), (26, 6, -0.6)],
    'rest': 1,
    'fin': (76, 4, 0.8),
    'hit': 60,
}


def load(f):
    return (
        np.frombuffer(
            subprocess.run(
                ['ffmpeg', '-v', 'error', '-i', f, '-ac', '2', '-ar', str(SR), '-f', 'f32le', '-'],
                capture_output=True,
            ).stdout,
            dtype=np.float32,
        )
        .reshape(-1, 2)
        .astype(float)
    )


def reverb(x, d, seed=3):
    n = int(d * SR)
    ir = np.random.default_rng(seed).normal(size=(n, 2)) * np.exp(-6.9 * np.arange(n) / n)[:, None]
    ir = sg.sosfilt(sg.butter(1, [160, 4200], 'band', fs=SR, output='sos'), ir, axis=0)
    ir /= np.sqrt((ir**2).sum(0))
    return np.stack([sg.fftconvolve(x[:, c], ir[:, c]) for c in (0, 1)], 1)


def build():
    P = PLAN
    y = load(kit(film['music']))
    L = 240 / P['bpm']
    PRE, XF = 0.004, 0.006
    mix = np.zeros((int((DUR + 1) * SR), 2))
    t = 0.0
    marks = []

    def put(src, n, g, at, first=False):
        a = int(round((P['o'] + src * L - PRE) * SR))
        m = int(round((n * L + XF) * SR))
        pad = max(0, -a)
        z = np.vstack([np.zeros((pad, 2)), y[max(0, a) : a + m]])[:m] * 10 ** (g / 20)
        f = int(XF * SR)
        r = np.sin(np.linspace(0, np.pi / 2, f))[:, None]
        z = z.copy()
        z = np.vstack([z, np.zeros((m - len(z), 2))])
        z[:f] *= r
        z[-f:] *= r[::-1]
        i = int(round((at - PRE) * SR))
        if i < 0:
            z = z[-i:]
            i = 0
        mix[i : i + len(z)] += z[: len(mix) - i]

    def tail(end, beats, d, wet):  # let the last beats ring on past a hard stop
        b = int(beats * L / 4 * SR)
        e = int((end - PRE) * SR)
        x = mix[e - b : e].copy()
        x *= np.hanning(2 * b)[:b][:, None]
        r = reverb(x, d)
        r[:b] *= np.linspace(0, 1, b)[:, None] ** 2
        j = mix[e - b : e - b + len(r)]
        j += r[: len(j)] * wet

    marks.append(('opening', 0.0))
    put(*P['open'], 0.0)
    t = P['open'][1] * L
    for i, s in enumerate(P['sec']):
        marks.append((f'section {i + 1}' + (' = drop' if i == 0 else ''), t))
        put(*s, t)
        if i == 1:
            ringat = t + s[1] * L
        t += s[1] * L
    tail(ringat, 1, 1.6, 0.35)
    marks.append(('near-silence', t))
    tail(t, 1, 1.5, 0.5)
    t += P['rest'] * L
    marks.append(('finale', t))
    put(*P['fin'], t)
    t += P['fin'][1] * L
    marks.append(('last hit', t))
    # last hit: first beat of a full bar, released into a long tail
    a = int((P['o'] + P['hit'] * L - PRE) * SR)
    m = int(L / 4 * SR * 0.96)
    h = y[a : a + m].copy()
    h[:96] *= np.linspace(0, 1, 96)[:, None]
    q = int(0.6 * m)
    h[-q:] *= (np.cos(np.linspace(0, np.pi, q)) / 2 + 0.5)[:, None]
    i = int((t - PRE) * SR)
    room = DUR - t
    r = reverb(h, min(3.2, room * 1.5), 5) * 0.75
    r[: len(h)] += h
    n = min(len(r), len(mix) - i)
    mix[i : i + n] += r[:n]
    e = int(DUR * SR)
    mix = mix[:e]
    f = int(0.5 * SR)
    mix[-f:] *= (np.cos(np.linspace(0, np.pi, f)) / 2 + 0.5)[:, None]
    return mix, L, dict(marks)


def loud(f):
    e = subprocess.run(
        ['ffmpeg', '-hide_banner', '-nostats', '-i', f, '-af', 'ebur128=peak=true', '-f', 'null', '-'],
        capture_output=True,
        text=True,
    ).stderr
    s = e[e.rindex('Summary') :]
    return (
        float(re.search(r'I:\s+(-?[\d.]+)', s)[1]),
        float(re.search(r'Peak:\s+(-?[\d.]+)', s)[1]),
        float(re.search(r'LRA:\s+(-?[\d.]+)', s)[1]),
    )


def limit(x, ceil):  # look-ahead peak limiter on the 4x oversampled signal
    u = sg.resample_poly(x, 4, 1, axis=0)
    p = np.abs(u).max(1).reshape(-1, 4).max(1)
    g = np.minimum(1, ceil / np.maximum(p, 1e-9))
    w = int(0.004 * SR)
    g = minimum_filter1d(g, 2 * w + 1)
    g = uniform_filter1d(g, w)
    s = np.empty_like(g)
    rel = np.exp(-1 / (0.09 * SR))
    c = 1.0
    for i, v in enumerate(g.tolist()):
        c = v if v < c else 1 - (1 - c) * rel if 1 - (1 - c) * rel < v else v
        s[i] = c
    return x * s[:, None]


def master(x, f):
    tmp = f + '.wav'
    g = 0.0
    ce = 10 ** (-1.6 / 20)
    for _ in range(6):
        z = limit(x * 10 ** (g / 20), ce)
        wavfile.write(tmp, SR, z.astype(np.float32))
        subprocess.run(
            [
                'ffmpeg',
                '-v',
                'error',
                '-y',
                '-i',
                tmp,
                '-c:a',
                'aac',
                '-b:a',
                '256k',
                '-movflags',
                '+faststart',
                f,
            ],
            check=True,
        )
        I, T, R = loud(f)
        if abs(I + 14) <= 0.1 and T <= -1:
            break
        g += -14 - I
        ce *= 10 ** (min(0, -1.15 - T) / 20)
    os.remove(tmp)
    return I, T, R, z


music, _, marks = build()
rng = np.random.default_rng(11)
bus = np.zeros_like(music)
effects = {}


def small(z):
    """Return what small speakers play of a sound: levels are judged on that."""
    return sg.sosfilt(sg.butter(2, 150, 'high', fs=SR, output='sos'), z, axis=0)


def level(z, window=0.1):
    """Return the level of the loudest window of a sound, in dB."""
    z = small(z)
    n = int(window * SR)
    if len(z) <= n:
        return 10 * np.log10((z**2).sum() / n / 2 + 1e-12)
    c = np.cumsum((z**2).sum(1))
    return 10 * np.log10((c[n:] - c[:-n]).max() / n / 2 + 1e-12)


def lay(name, at, relative, anchor='start'):
    """Lay an effect on the film at `at` seconds, `relative` dB against the music around it."""
    if name not in effects:
        effects[name] = load(kit(f'sound/fx/{name}.wav'))
    z = effects[name]
    offset = {'start': 0, 'end': len(z) / SR, 'peak': np.abs(small(z)).max(1).argmax() / SR}[anchor]
    i = int((at - offset) * SR)
    around = music[int(max(0, at - 0.35) * SR) : int((at + 0.35) * SR)]
    z = z * 10 ** ((level(around, 0.3) + relative - level(z)) / 20)
    skip = max(0, -i)
    bus[i + skip : i + len(z)] += z[skip : len(music) - i]


KEYS = [f'key-{n}' for n in (1, 3, 2, 6, 4, 7)]
with open(kit('typing.json')) as f_:
    prompt = json.load(f_)
for n, frame in enumerate(prompt):
    lay(KEYS[n % 6], frame / 25, -5 + rng.uniform(-2, 1))
for run in film['typing']:
    for n in range(run['letters']):
        at = run['first'] + n * (run['last'] - run['first']) / (run['letters'] - 1)
        lay(KEYS[n % 6], round(at) / 25, run['db'] + rng.uniform(-2, 1))
for cue in film['cues']:
    for name, relative, *anchor in cue['play']:
        lay(name, cue['frame'] / 25, relative, *anchor)
# The reversed whoosh leads out of the near silence at a set level: there is no music to measure there.
z = load(kit('sound/fx/whoosh-reverse.wav'))
i = int(marks['finale'] * SR) - len(z)
bus[i : i + len(z)] += z * 10 ** ((-24 - level(z)) / 20)
fade = int(0.5 * SR)
bus[-fade:] *= (np.cos(np.linspace(0, np.pi, fade)) / 2 + 0.5)[:, None]
loudness, peak, spread, _ = master(music + bus, out('sound.m4a'))
print(f'{loudness} LUFS, peak {peak} dBTP, range {spread} LU')
