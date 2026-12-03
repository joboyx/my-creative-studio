# my-creative-studio

An agent skill that runs a creative job the way a studio runs one: brief, concept, pre-production, production, post, review rounds, delivery and wrap. It gives the agent typed tools for video, image, audio, motion and 3D, and gives you a live studio page to watch and steer the run.

Status: in development. The first version is not released yet.

## Install

Needs Node 22.12 or later and ffmpeg; the clips workflow also needs [uv](https://docs.astral.sh/uv/) for speech to text. Clone the repo into the skills folder of your agent tool (for Claude Code, `~/.claude/skills/`), so the agent finds `SKILL.md`:

```sh
git clone https://github.com/joboyx/my-creative-studio.git ~/.claude/skills/my-creative-studio
cd ~/.claude/skills/my-creative-studio
npm ci
npm run build
ln -s "$PWD/bin/mycs" ~/.local/bin/mycs   # or put bin/ on your PATH
mycs setup
mycs doctor
```

`mycs setup` writes a starter `settings.json` (the gate preset, no budget: each run asks you for one, until you set `budget_usd` there) and prints install commands for any missing tool. `mycs doctor` must show `✓` for ffmpeg, ffprobe and uv.

On Windows, install Node, ffmpeg and uv with `winget install OpenJS.NodeJS.LTS Gyan.FFmpeg astral-sh.uv`, then run the same steps and call `bin\mycs.cmd` (put `bin\` on your PATH).

## Quick start: clips from a long video

Ask your agent, in a new empty folder:

> Use my-creative-studio to cut 3 short clips for Reels from `talk.mp4` (public domain, from https://example.org/talk).

The agent follows `SKILL.md` and [`workflows/clips.md`](workflows/clips.md): it transcribes the video, proposes a plan of clips, cuts and captions them, has them reviewed, and delivers them to `deliver/<platform>/`. It starts the studio page and gives you its URL (`mycs serve` prints it). Open it to watch the run and to answer the gates: the clip plan and the final delivery. You can also answer in chat; the agent then relays your answer with `--by user`.

Only you change who decides or how much may be spent: the gate preset, a gate's mode and the budget. The agent gets exit 3 (`needs_user`) when it tries these without your answer. While a gate waits for you, the agent cannot go past it, deliver or end the run (`gate_open`), and it cannot deliver or end before you pass the final gate (`final_missing`).

## Paid generation

Image, video and speech generation go through fal, Replicate, OpenAI, ElevenLabs or Google. Set the provider's key in the environment (`FAL_KEY`, `REPLICATE_API_TOKEN`, `OPENAI_API_KEY`, `ELEVENLABS_API_KEY`, `GEMINI_API_KEY`), or set `keys_command` in the home `settings.json` to a command that prints `NAME=value` lines. `mycs models` lists the models you have keys for, with their prices. The agent makes no paid call before you approve the concept and budget; each call reserves its worst case first, and `spend_caps` in the home settings caps a provider (`{"spend_caps":{"replicate":5}}`).

`mycs --help` lists every command and the run loop; each command's `--help` has an example.

## License

Copyright (c) 2026 Joboy Jordan. Licensed under the GNU Affero General Public License v3.0 (AGPL-3.0-only); see `LICENSE`. Parts are adapted from [OpenMontage](https://github.com/calesthio/OpenMontage) (AGPL-3.0); each adapted file names its source at the top.
