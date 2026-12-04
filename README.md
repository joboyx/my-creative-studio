# my-creative-studio

An agent skill that runs a creative job the way a studio runs one: brief, concept, pre-production, production, post, review rounds, delivery and wrap. It gives the agent typed tools for video, image, audio, motion and 3D, and gives you a live studio page to watch and steer the run.

**Pre-release:** under active development; expect breaking changes until v1.

## Install

On macOS or Linux, with Node 22.12 or later and ffmpeg installed:

```sh
git clone https://github.com/joboyx/my-creative-studio.git ~/my-creative-studio && ~/my-creative-studio/install.sh --skills-dir ~/.claude/skills
```

`install.sh` does this:

- It checks for Node and ffmpeg. When something is missing, it lists it and changes nothing.
- It installs the dependencies and builds the CLI.
- It links `mycs` into `~/.local/bin`. `--bin-dir` picks another folder; it never uses sudo.
- With `--skills-dir`, it links the skill folder [`skills/my-creative-studio/`](skills/my-creative-studio/SKILL.md) into the skills folder of your agent tool (`~/.claude/skills` for Claude Code). Without it, it links nothing there.
- It ends with `mycs doctor`.

Run it again at any time: it changes only what is missing, and it never replaces a file it did not make. The clips workflow also needs [uv](https://docs.astral.sh/uv/) for speech to text.

The launcher `skills/my-creative-studio/scripts/mycs` (the file `mycs` links to) builds the CLI again after a `git pull` changes the sources; its setup lines go to stderr. An agent without `mycs` on its PATH calls the launcher by its full path, as the skill says.

On Windows, install Node, ffmpeg and uv first (`winget install OpenJS.NodeJS.LTS Gyan.FFmpeg astral-sh.uv`), then in PowerShell:

```powershell
git clone https://github.com/joboyx/my-creative-studio.git "$HOME\my-creative-studio"; powershell -ExecutionPolicy Bypass -File "$HOME\my-creative-studio\install.ps1" -SkillsDir "$HOME\.claude\skills"
```

`install.ps1` does the same as `install.sh`, with no admin rights: it writes `mycs.cmd` into `%USERPROFILE%\.local\bin` (`-BinDir` picks another folder) and adds that folder to your user PATH (`-NoModifyPath` only prints it), and `-SkillsDir` links the skill as a directory junction. Open a new terminal after the first install. The skill launcher `scripts/mycs` needs bash; on Windows an agent calls `mycs` from PATH.

### Setup and checks

- `mycs setup` writes a starter `settings.json` and prints install commands for any missing tool. The file holds the gate preset and no budget: each run asks you for one, until you set `budget_usd` there. It also tests the video encoders of this machine once and keeps the result in the studio home, so the first encode starts without that test.
- `mycs doctor` lists every program, model and package the tools and commands can use, required ones first. Each missing one names what it disables and how to install it on this machine; each model shows its size until its first use downloads it. It must show `✓` for ffmpeg, ffprobe and uv.
- `mycs doctor` also shows the video encoder the tools use: the GPU's H.264 encoder when its test encode works (VideoToolbox, NVENC, Quick Sync, VA-API or AMF), else libx264. On Apple Silicon it also shows the ProRes engine and hardware decode. Set `"video_encoder": "software"` in `settings.json` (or `MYCS_HW_VIDEO=0`) to force software.
- `mycs bench` measures each heavy step on this machine, GPU against CPU, and how many encodes to run side by side (`mycs batch`).

### C2PA labels

With [`c2patool`](https://github.com/contentauth/c2pa-rs) installed, delivered video, audio and images get a C2PA label. By default c2patool signs it with its built-in test certificate, which C2PA validators report as untrusted; the delivery, the wrap report and `mycs doctor` say so.

To sign with your own certificate, set `"c2pa_signing": {"sign_cert": "/abs/path/cert.pem", "private_key": "/abs/path/key.pem"}` in your home `settings.json`. Give paths only; the studio never logs the content of the files.

## Quick start: clips from a long video

Ask your agent, in a new empty folder:

> Use my-creative-studio to cut 3 short clips for Reels from `talk.mp4` (public domain, from https://example.org/talk).

The agent follows [`SKILL.md`](skills/my-creative-studio/SKILL.md) and [`workflows/clips.md`](workflows/clips.md): it transcribes the video, proposes a plan of clips, cuts and captions them, has them reviewed, and delivers them to `deliver/<platform>/`. It starts the studio page and gives you its URL (`mycs serve` prints it). Open it to watch the run and to answer the gates: the clip plan and the final delivery. You can also answer in chat; the agent then relays your answer with `--by user`.

Only you change who decides or how much may be spent: the gate preset, a gate's mode and the budget. The agent gets exit 3 (`needs_user`) when it tries these without your answer. While a gate waits for you, the agent cannot go past it, deliver or end the run (`gate_open`), and it cannot deliver or end before you pass the final gate (`final_missing`). Your pass covers only what you saw: a new version, take, pick or check result after it means you pass the final gate again (`final_stale`). Only you stop a run, and a stop is final.

Motion (title cards, lower thirds, captions over video) is Remotion code the agent writes: the studio page plays it live before any render, and `mycs run motion.render` makes the checked video. Remotion is not bundled: `mycs motion install` adds it once per machine, after the agent asks you. Remotion is free for individuals and for companies of up to 3 people ([licence](https://www.remotion.dev/license)).

Stills (thumbnails, posters, carousels, crop and format sets) are made locally at no cost: background removal and upscaling run through `uv` on Core ML on Apple silicon, else on the CPU (the models download once, on first use), and `design.render` draws a layout spec with the shipped fonts and checks its text size, safe area and contrast.

3D (a product turntable, a model to look at) is a Blender Python script the agent writes: `mycs run scene3d.build` makes a GLB that the studio page shows in a 3D view, and `mycs run scene3d.render` renders a turntable or camera move with Eevee on the GPU. Blender is your own install (`mycs doctor` prints the install line); the studio never installs it.

## Paid generation

Image generation and editing, video, speech, talking-head and lip-sync, music and sound effect generation, voice design and dubbing go through fal, Replicate, OpenAI, ElevenLabs or Google. Set the provider's key in the environment (`FAL_KEY`, `REPLICATE_API_TOKEN`, `OPENAI_API_KEY`, `ELEVENLABS_API_KEY`, `GEMINI_API_KEY`), or set `keys_command` in the home `settings.json` to a command that prints `NAME=value` lines. `mycs models` lists the models you have keys for, with their prices. The agent makes no paid call before you approve the concept and budget; each call reserves its worst case first, and `spend_caps` in the home settings caps what one provider may spend in each run (`{"spend_caps":{"replicate":5}}`: at most $5 on Replicate per run; it is not a total across runs).

## Audio

The local audio tools cost nothing: `audio.clean` (denoise and loudness), `audio.mix` (voice, music and effects from a JSON mix spec, with the music ducked under the voice), `audio.separate` (vocals, drums, bass and other stems with Demucs) and `audio.beats` (tempo, beats and downbeats with librosa). The last two run Python through uv; the first stem split downloads about 1 GB of packages once. The studio page shows audio as a waveform with play, stems of one source side by side with mute and solo, and beats as ticks on the music.

## Craft notes

The agent reads short craft notes before it makes something: one per paid model family, techniques (loudness, captions, reframing, chaining clips), principles (editing, pacing, colour, type, sound) and a guide per stage. `mycs craft show <note>` prints a note with your own lessons from `~/.config/my-creative-studio/craft/` and the project's from `.my-creative-studio/craft/` appended; `mycs doctor` flags an engine note whose model changed or that is older than 90 days. Format and layers: [craft/README.md](craft/README.md).

## Wrap, lessons and the library

`mycs end` writes a wrap report of the run to `wrap/<run>.md`: promised against delivered, checks and review rounds, spend per provider, time per stage, tools with their devices and encoders, rights, and the delivered files. The agent then proposes lessons from your notes and the failed checks; `mycs learn add` keeps one for the project, and only you decide which go to your studio home for every job (`mycs learn promote <lesson> --by user`).

The studio page's Library (`#/library`) lists the runs of every project your studio home knows, with search and filters; `mycs library list` prints the same list. `mycs library reuse <asset_id> --from <dir>` brings a file of an earlier run into the current one with the rights of the media it was made from, credit lines included.

`mycs --help` lists every command and the run loop; each command's `--help` has an example.

## Hand off and upload

`mycs export --deliverable <name>` writes the edit of a version as OpenTimelineIO (`.otio`) and FCPXML (`.fcpxml`) for a desktop editor, with your review notes as markers and the delivered subtitles as captions; `--bundle` copies the media in beside them. It reads both files back with OpenTimelineIO (through uv) and, on a Mac with iMovie or Final Cut Pro, checks the FCPXML against Apple's DTD (or set `MYCS_FCPXML_DTD` to a copy of it). Its output lists what each format keeps and drops.

`mycs upload` posts a delivered file to YouTube in your name. It is off until you turn it on in your home `settings.json` (`{"upload":{"platforms":["youtube"]}}`), and each upload needs your go. It reads an OAuth access token of your own Google project with the `youtube.upload` scope from `YOUTUBE_ACCESS_TOKEN` or `keys_command`; such a token lives about an hour, so `keys_command` can print a fresh one. Posts start private unless you ask for `--privacy unlisted` or `public`.

## Share a run

A snapshot is a read-only copy of the run page that opens with no studio server, on a phone too. Prompts, costs, local file paths and motion preview code stay out unless you ask for them (`--include-internals`; a motion preview shows as its render), and so do the files of your sources, which can be large (`--include-sources`): the page lists a source as "Not in this snapshot".

- `mycs snapshot --zip`: Dailies, as a folder and a zip.
- `mycs share quick`: a link served from your computer through cloudflared or Tailscale Funnel, while it runs.
- `mycs share push`: a link that lives 30 days, at the target you set in the `share` key of your home `settings.json`. `--follow` keeps it up to date while the run goes on.

```json
{
  "share": {
    "target": "s3",
    "endpoint": "https://s3.example.com",
    "bucket": "shares",
    "prefix": "mycs",
    "url": "https://shares.example.com/mycs",
    "private_terms": ["Example Client"]
  }
}
```

The other targets: `"dir"` with `"path"` (a folder a web server or a sync tool publishes), and `"command"` with `"command"` (for example `rclone copy "$MYCS_SHARE_DIR" remote:shares/$MYCS_SHARE_ID`) and an optional `"prune_command"`. The `s3` target reads `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` (and an optional `AWS_SESSION_TOKEN`) from the environment, else from the `NAME=value` lines that `keys_command` in your home settings prints (it gets the names it is asked for in `MYCS_KEY_NAMES`); never from a settings file. The bucket must serve its files to everyone at `url`. Add a lifecycle rule that deletes objects after 30 days, or run `mycs share prune`. A push that holds a word of `private_terms` is refused, and the last good copy stays. `mycs share doctor` checks the target: an upload, a public fetch, a delete.

## License

Copyright (c) 2026 Joboy Jordan. Licensed under the GNU Affero General Public License v3.0 (AGPL-3.0-only); see `LICENSE`. Parts are adapted from [OpenMontage](https://github.com/calesthio/OpenMontage) (AGPL-3.0); each adapted file names its source at the top.
