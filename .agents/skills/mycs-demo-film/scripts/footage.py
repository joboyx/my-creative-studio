# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy==2.3.5"]
# ///
"""Cut the footage pieces of the match cut, where each circle of the talk lands on the next one.

uv run footage.py: writes foot/<piece>.npy to the work folder. circles.json holds the circle (x, y,
radius) of every frame, in pixels of the 1920x1080 talk; a new piece needs its circles measured there.
"""

import os
import subprocess as sp

import numpy as np
from settings import film, kit, out

TALK = kit(film['talk'])
# piece, start in the talk in seconds, frames
PIECES = [
    ('earth', 132.25, 14),
    ('flame', 168.0, 14),
    ('ball', 366.2, 14),
    ('blue', 375.0, 14),
    ('glass', 358.2, 8),
    ('spark', 164.6, 8),
    ('foam', 361.6, 8),
    ('still', 366.0, 56),
]


def grab(start, frames):
    """Return `frames` frames of the talk from `start`, at 25 frames per second."""
    seek = ['ffmpeg', '-v', 'error', '-ss', str(start), '-i', TALK, '-t', str(frames / 25 + 0.2)]
    raw = ['-vf', 'fps=25', '-frames:v', str(frames), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']
    data = sp.run(seek + raw, capture_output=True, check=True).stdout
    return np.frombuffer(data, np.uint8).reshape(-1, 1080, 1920, 3)


os.makedirs(out('foot'), exist_ok=True)
for piece, start, frames in PIECES:
    np.save(out(f'foot/{piece}.npy'), grab(start, frames))
