# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Cut the README loop from finished film frames: every second frame of the ranges `hero` of film.json."""

import os
import shutil
import subprocess as sp
from concurrent.futures import ThreadPoolExecutor

from settings import film, out

QUALITY, STEP = '50', 2
folder = out('hero')
shutil.rmtree(folder, ignore_errors=True)
os.makedirs(folder)
frames = [f for a, b in film['hero'] for f in range(a, b, STEP)]


def one(f):
    """Make the WebP picture of one frame."""
    png, webp = f'{folder}/{f:04d}.png', f'{folder}/{f:04d}.webp'
    size = 'scale=960:540:flags=lanczos,hqdn3d=3:3:0:0'
    jpg = out(f'film-final/{f:04d}.jpg')
    sp.run(['ffmpeg', '-v', 'error', '-y', '-i', jpg, '-vf', size, png], check=True)
    sp.run(['cwebp', '-quiet', '-q', QUALITY, '-m', '6', png, '-o', webp], check=True)


with ThreadPoolExecutor(6) as pool:
    list(pool.map(one, frames))
parts = []
for f in frames:
    parts += ['-frame', f'{folder}/{f:04d}.webp', f'+{STEP * 40}+0+0+0-b']
loop = ['webpmux', *parts, '-loop', '0', '-bgcolor', '255,0,0,0', '-o', out('hero.webp')]
sp.run(loop, check=True, capture_output=True)
print(len(frames), 'frames,', len(frames) * STEP / 25, 's,', os.path.getsize(out('hero.webp')), 'bytes')
