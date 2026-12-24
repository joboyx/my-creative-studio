"""Folders of the film, shared by every Python step (also the ones Blender runs)."""

import json
import os
import sys

HERE = os.path.dirname(os.path.realpath(__file__))
REPO = os.path.realpath(os.path.join(HERE, *['..'] * 4))
FONT = os.path.join(REPO, 'data/fonts/ibm-plex-sans/IBMPlexSans-Bold.ttf')


def folder(name):
    """Return the folder that an environment variable names, or stop with the fix."""
    value = os.environ.get(name)
    if not value:
        sys.exit(f'{name} is not set. Run the step through film.mjs, which sets it.')
    return os.path.realpath(value)


with open(os.path.join(HERE, '../film.json')) as f_:
    # the text, timing, cues and job of the film
    film = json.load(f_)

KIT = folder('MYCS_FILM_KIT')
OUT = folder('MYCS_FILM_OUT')


def kit(*parts):
    """Return the path of a file in the kit (source footage, sounds, the demo job)."""
    return os.path.join(KIT, *parts)


def out(*parts):
    """Return the path of a file that the film steps make."""
    return os.path.join(OUT, *parts)
