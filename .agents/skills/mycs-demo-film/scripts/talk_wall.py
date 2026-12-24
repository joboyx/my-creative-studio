# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow==12.0.0"]
# ///
"""Make the wall texture of the kit: the whole talk as 60 frames, 8.13 s apart (0-488 s, without the end logo).

The frames inside the three real cuts keep their colour. Faces are blurred.
"""

import io
import subprocess as sp
from concurrent.futures import ThreadPoolExecutor

from PIL import Image, ImageEnhance, ImageFilter
from settings import film, kit

S = kit(film['talk'])
D = 488 / 60
CUT = ((117.07, 141.28), (147.45, 172.48), (326.31, 363.38))


def g(i):
    return Image.open(
        io.BytesIO(
            sp.run(
                [
                    'ffmpeg',
                    '-v',
                    'error',
                    '-ss',
                    f'{(i + 0.5) * D:.2f}',
                    '-i',
                    S,
                    '-frames:v',
                    '1',
                    '-vf',
                    'scale=384:216',
                    '-f',
                    'image2pipe',
                    '-c:v',
                    'png',
                    '-',
                ],
                capture_output=True,
            ).stdout
        )
    ).convert('RGB')


with ThreadPoolExecutor(8) as e:
    L = list(e.map(g, range(60)))
W = Image.new('RGB', (4608, 1080))
sel = [[i for i in range(60) if a <= (i + 0.5) * D <= b] for a, b in CUT]
for i, im in enumerate(L):
    k = [n for n, s in enumerate(sel) if i in s]
    if not k:
        im = ImageEnhance.Color(im.filter(ImageFilter.GaussianBlur(6))).enhance(0.35)
    elif k == [2] and (i + 0.5) * D < 357.9:
        im = im.filter(ImageFilter.GaussianBlur(5))
    W.paste(im, (i % 12 * 384, i // 12 * 216))
W.save(kit('tex/talk.png'))
