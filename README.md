# my-creative-studio

An agent skill that runs a creative job the way a studio runs one: brief, concept, pre-production, production, post, review rounds, delivery and wrap. It gives the agent typed tools for video, image, audio, motion and 3D, and gives you a live studio page to watch and steer the run.

Status: in development. The first version is not released yet.

## Install

Needs Node 22.12 or later and ffmpeg.

```sh
git clone https://github.com/joboyx/my-creative-studio.git
cd my-creative-studio
npm ci
npm run build
ln -s "$PWD/bin/mycs" ~/.local/bin/mycs   # or put bin/ on your PATH
mycs setup
```

On Windows, install Node and ffmpeg with `winget install OpenJS.NodeJS.LTS Gyan.FFmpeg`, then run the same steps and call `bin\mycs.cmd` (put `bin\` on your PATH).

## Quick start

```sh
mycs init launch-cut && cd launch-cut
mycs run start --title "Launch cut" --size standard   # preset and budget from the home settings
mycs stage W1
mycs gate open concept-and-budget --title "Pick a concept and approve the $10 budget" --options night-drive,city-lights
mycs wait                     # returns when the user answers; call again on "waiting"
mycs status
```

In this version the user answers in chat. The agent relays the user's own answer with `mycs gate resolve concept-and-budget night-drive --by user`, and never answers for the user. The studio page, where the user answers directly, comes in the next milestone.

Only the user changes who decides or how much may be spent: the gate preset, a gate's mode, the budget, and resuming a pause the user made. The agent gets exit 3 (`needs_user`) when it tries these without `--by user`. Without `--gates` and `--budget`, `mycs run start` takes them from the home settings.

When the user names a budget for the run, relay it: `mycs run start --title "Launch cut" --size standard --budget 20 --by user`.

`mycs --help` lists every command; each command's `--help` has an example.

## License

Copyright (c) 2026 Joboy Jordan. Licensed under the GNU Affero General Public License v3.0 (AGPL-3.0-only); see `LICENSE`. Parts are adapted from [OpenMontage](https://github.com/calesthio/OpenMontage) (AGPL-3.0); each adapted file names its source at the top.
