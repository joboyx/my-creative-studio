<p align="center">
  <img src="docs/images/icon.png" alt="mycs icon: the letters m, y, c and s in orange, violet, blue and pink on a dark rounded square, with a play button inside the c" width="128">
</p>

<h1 align="center">my-creative-studio</h1>

<p align="center">An agent skill and CLI (<code>mycs</code>) that runs a creative media job the way a studio runs one: brief, user gates, a budget, checks on every output, and a live page where you steer.</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg" alt="License: AGPL-3.0"></a>
  <a href="#requirements"><img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-7aa2f7.svg" alt="Platform: macOS, Linux and Windows"></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-%E2%89%A5%2022.12-339933.svg" alt="Node.js 22.12 or later"></a>
  <a href="https://github.com/joboyx/my-creative-studio/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/joboyx/my-creative-studio/ci.yml?branch=main&label=CI" alt="CI status of the main branch"></a>
</p>

<p align="center">
  <a href="https://joboyx.github.io/my-creative-studio/media/reel.mp4"><img src="docs/media/hero.webp" width="960" alt="Animated loop from the demo reel. The prompt: cut this talk into 3 clips, is typed in 3D. Four giant letters, m, y, c and s, land on a black floor. Your agent finds 3 clips: the whole talk is a wall of frames, and three parts light up. Make: real takes play inside the m. You watch: the studio page fills up, from planning to 2 of 3 clips passed. You decide: a note, Show the tablet going in, is typed next to the stopped video and sent. Check: version 9 fails, version 12 passes, and the note is marked as addressed in version 12. Ship: three finished clips stand next to the s. The letters join into the mycs logo."></a>
</p>

<p align="center"><a href="https://joboyx.github.io/my-creative-studio/media/reel.mp4">▶ Watch the 50 s reel</a> (with sound; plays in the browser). It follows one real job: the clips, the studio page, the note, the refused version and the numbers all come from that run.</p>

**Pre-release:** under active development; expect breaking changes until v1.

## Why

An AI agent with ffmpeg and a model API can already make media. Left alone, it also decides for you, spends without a limit, and hands over files that nobody checked.

my-creative-studio gives the agent the structure of a real production. A run goes through brief, concept, pre-production, production, post, review rounds, delivery and wrap. You decide at the gates and set the budget, and the CLI refuses the agent when it tries to decide for you. Every output gets measured checks. A job with no budget is free: it runs to the finished files without a stop. With a budget, nothing ships before you pass the final review on what you saw.

## Features

- **Studio stages and gates.** Eight stages from brief to wrap. Gate presets decide where the run waits for you: Steer asks at every gate, Checkpoints (the default) at the concept and budget, the storyboard of paid work and the final review of a job with a budget, and at none of a free job, and Autopilot at none.
- **Live studio page.** `mycs serve` starts a page that shows the run as it happens, on a desktop or a phone. It opens on Now: where the job is, what is being worked on and for how long, how each part does and what waits on you. It says so when a tool fails or dies, and shows early results before a part is finished. When the job is done it opens on Results: play every finished file, download it, or ask for a change, which opens the job again. You answer gates, compare versions, and pin review notes to a time in a video.
- **Rules the agent cannot get around.** A user decision without your answer exits with code 3 (`needs_user`). A delivery is refused while a check fails. When the final gate asks, your pass covers only what you saw: a new version or check after it means you pass again.
- **Typed tools with checks.** Cut, reframe, caption, zoom, assemble, clean and mix audio, separate stems, find beats, crop and lay out stills, render motion (Remotion) and 3D (Blender). Each tool records its output and its checks, such as loudness, safe area, contrast and black frames.
- **Free footage, sounds and memes.** Search public archives for footage and stills, and free catalogues for sound effects, green screen memes and music that fit a moment you describe. Every file keeps its licence and credit line, and items with unverified rights stay out until you allow them.
- **Paid generation with a budget.** Image, video, speech, music, sound effects, talking heads, lip-sync and dubbing through fal, Replicate, OpenAI, ElevenLabs and Google. A run starts at $0, where every paid call is refused, until you give it a budget; then you approve the concept and budget before the first paid call. Each call reserves its worst-case cost first, and `spend_caps` limits each provider per run.
- **Fifteen workflows.** Clips from a long video, a still image, a product promo, an explainer, a music video, a talking head, dubbing, a 3D scene and more. Each is a Markdown template that you can replace with your own.
- **Delivery and hand-off.** Platform presets for Reels, Shorts and TikTok, masters and subtitles, C2PA labels, OpenTimelineIO and FCPXML export, and upload to YouTube.
- **Share and remember.** Read-only snapshots and share links of a run, a wrap report, lessons that later jobs read, and a library of earlier runs.
- **Local first.** Hardware video encoders, Core ML and GPU paths where the machine has them, and every model downloads once into a local cache.

## Requirements

| Need                             | Version            | For                                                  |
| -------------------------------- | ------------------ | ---------------------------------------------------- |
| Node.js                          | 22.12 or later     | The CLI and the studio page                          |
| ffmpeg and ffprobe               | Any recent version | Every video and audio tool                           |
| [uv](https://docs.astral.sh/uv/) | Any recent version | Speech to text and the other Python helpers          |
| An agent tool that loads skills  | —                  | Runs the job; the examples use Claude Code           |
| Blender                          | Optional           | The 3D tools (`mycs doctor` prints the install line) |
| `c2patool`                       | Optional           | C2PA labels on delivered files                       |
| A provider key                   | Optional           | Paid generation                                      |

`mycs doctor` lists every program, model and package the tools can use, and what each missing one turns off.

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

- `mycs setup` writes a starter `settings.json` and prints install commands for any missing tool. The file holds the gate preset and no budget: each run is free ($0) until you give it one, or set `budget_usd` there. It also tests the video encoders of this machine once and keeps the result in the studio home, so the first encode starts without that test.
- `mycs doctor` lists every program, model and package the tools and commands can use, required ones first. Each missing one names what it disables and how to install it on this machine; each model shows its size until its first use downloads it. It must show `✓` for ffmpeg, ffprobe and uv.
- `mycs doctor` also shows the video encoder the tools use: the GPU's H.264 encoder when its test encode works (VideoToolbox, NVENC, Quick Sync, VA-API or AMF), else libx264. On Apple Silicon it also shows the ProRes engine and hardware decode. Set `"video_encoder": "software"` in `settings.json` (or `MYCS_HW_VIDEO=0`) to force software.
- `mycs bench` measures each heavy step on this machine, GPU against CPU, and how many encodes to run side by side (`mycs batch`).

## Usage

### Quick start: clips from a long video

Ask your agent, in a new empty folder:

> Use my-creative-studio to cut 3 short clips for Reels from `talk.mp4` (public domain, from https://example.org/talk).

The agent follows [`SKILL.md`](skills/my-creative-studio/SKILL.md) and [`workflows/clips.md`](workflows/clips.md): it transcribes the video, proposes a plan of clips, cuts and captions them, has them reviewed, and delivers them to `deliver/<platform>/`. It starts the studio page and gives you its URL (`mycs serve` prints it). Open it to watch the run. This job is free, so it does not stop for an approval: the agent tells you when the files are ready on the page. To approve the plan or the finals yourself, say so, or set `gates` in the settings. When a gate asks, you answer it on the page or in chat; the agent then relays your answer with `--by user`.

Only you change who decides or how much may be spent: the gate preset, a gate's mode and the budget. The agent gets exit 3 (`needs_user`) when it tries these without your answer. While a gate waits for you, the agent cannot go past it, deliver or end the run (`gate_open`), and it cannot deliver or end before you pass a final gate that asks (`final_missing`). Your pass covers only what you saw: a new version, take, pick or check result after it means you pass the final gate again (`final_stale`). Only you stop a run, and a stop is final.

`mycs --help` lists every command and the run loop; each command's `--help` has an example. `mycs workflow list` lists the workflows. `mycs work start` and `mycs work end` record work the agent does by hand, and `mycs show` puts an early result on the page.

### Motion, stills and 3D

Motion (title cards, lower thirds, captions over video) is Remotion code the agent writes: the studio page plays it live before any render, and `mycs run motion.render` makes the checked video. Remotion is not bundled: `mycs motion install` adds it once per machine, after the agent asks you. Remotion is free for individuals and for companies of up to 3 people ([licence](https://www.remotion.dev/license)).

Stills (thumbnails, posters, carousels, crop and format sets) are made locally at no cost: background removal and upscaling run through `uv` on Core ML on Apple silicon, else on the CPU (the models download once, on first use), and `design.render` draws a layout spec with the shipped fonts and checks its text size, safe area and contrast.

3D (a product turntable, a model to look at) is a Blender Python script the agent writes: `mycs run scene3d.build` makes a GLB that the studio page shows in a 3D view, and `mycs run scene3d.render` renders a turntable or camera move with Eevee on the GPU. Blender is your own install (`mycs doctor` prints the install line); the studio never installs it.

### Audio

The local audio tools cost nothing: `audio.clean` (denoise and loudness), `audio.mix` (voice, music and effects from a JSON mix spec, with the music ducked under the voice), `audio.separate` (vocals, drums, bass and other stems with Demucs) and `audio.beats` (tempo, beats and downbeats with librosa). The last two run Python through uv; the first stem split downloads about 1 GB of packages once. The studio page shows audio as a waveform with play, stems of one source side by side with mute and solo, and beats as ticks on the music.

### Paid generation

Image generation and editing, video, speech, talking-head and lip-sync, music and sound effect generation, voice design and dubbing go through fal, Replicate, OpenAI, ElevenLabs or Google. Set the provider's key in the environment (`FAL_KEY`, `REPLICATE_API_TOKEN`, `OPENAI_API_KEY`, `ELEVENLABS_API_KEY`, `GEMINI_API_KEY`), or set `keys_command` in the home `settings.json` to a command that prints `NAME=value` lines. `mycs models` lists the models you have keys for, with their prices. The agent makes no paid call before you approve the concept and budget; each call reserves its worst case first, and `spend_caps` in the home settings caps what one provider may spend in each run (`{"spend_caps":{"replicate":5}}`: at most $5 on Replicate per run; it is not a total across runs).

### Craft notes

The agent reads short craft notes before it makes something: one per paid model family, techniques (loudness, captions, reframing, chaining clips), principles (editing, pacing, colour, type, sound) and a guide per stage. `mycs craft show <note>` prints a note with your own lessons from `~/.config/my-creative-studio/craft/` and the project's from `.my-creative-studio/craft/` appended; `mycs doctor` flags an engine note whose model changed or that is older than 90 days. Format and layers: [craft/README.md](craft/README.md).

### Wrap, lessons and the library

`mycs end` writes a wrap report of the run to `wrap/<run>.md`: promised against made and delivered, checks and review rounds, spend per provider, time per stage, tools with their devices and encoders, rights, and the delivered files. The agent then proposes lessons from your notes and the failed checks; `mycs learn add` keeps one for the project, and only you decide which go to your studio home for every job (`mycs learn promote <lesson> --by user`).

The studio page's Library (`#/library`) lists the runs of every project your studio home knows, with search and filters; `mycs library list` prints the same list. `mycs library reuse <asset_id> --from <dir>` brings a file of an earlier run into the current one with the rights of the media it was made from, credit lines included.

### Hand off and upload

`mycs export --deliverable <name>` writes the edit of a version as OpenTimelineIO (`.otio`) and FCPXML (`.fcpxml`) for a desktop editor, with your review notes as markers and the delivered subtitles as captions; `--bundle` copies the media in beside them. It reads both files back with OpenTimelineIO (through uv) and, on a Mac with iMovie or Final Cut Pro, checks the FCPXML against Apple's DTD (or set `MYCS_FCPXML_DTD` to a copy of it). Its output lists what each format keeps and drops.

`mycs upload` posts a delivered file to YouTube in your name. It is off until you turn it on in your home `settings.json` (`{"upload":{"platforms":["youtube"]}}`), and each upload needs your go. It reads an OAuth access token of your own Google project with the `youtube.upload` scope from `YOUTUBE_ACCESS_TOKEN` or `keys_command`; such a token lives about an hour, so `keys_command` can print a fresh one. Posts start private unless you ask for `--privacy unlisted` or `public`.

### C2PA labels

With [`c2patool`](https://github.com/contentauth/c2pa-rs) installed, delivered video, audio and images get a C2PA label. By default c2patool signs it with its built-in test certificate, which C2PA validators report as untrusted; the delivery, the wrap report and `mycs doctor` say so.

To sign with your own certificate, set `"c2pa_signing": {"sign_cert": "/abs/path/cert.pem", "private_key": "/abs/path/key.pem"}` in your home `settings.json`. Give paths only; the studio never logs the content of the files.

### Share a run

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

## Configuration

Settings live in `settings.json` files, in two layers. The studio home file applies to every project: `~/.config/my-creative-studio/settings.json` on macOS and Linux, `%APPDATA%\my-creative-studio\settings.json` on Windows, or the folder that `MY_CREATIVE_STUDIO_HOME` names. A project file, `.my-creative-studio/settings.json`, changes the other keys for one project. Keys marked "home only" are read only from the home file, because they decide who decides, what may be spent, or what runs and leaves the machine. `mycs setup` writes a starter home file with a schema for editor autocomplete.

| Key                  | Default                       | Effect                                                                                                                                                                           |
| -------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gates`              | `{"preset":"checkpoints"}`    | Home only. The gate preset (`steer`, `checkpoints`, `autopilot`), and the mode of single gates in `overrides`, such as `{"final":"ask"}` to approve the finals of free jobs too. |
| `budget_usd`         | none                          | Home only. The budget of each run. Without it, each run is free ($0) until you give it one.                                                                                      |
| `spend_caps`         | `{}`                          | Home only. The most each provider may spend in one run, in US dollars.                                                                                                           |
| `keys_command`       | none                          | Home only. A command that prints `NAME=value` lines with provider keys and tokens.                                                                                               |
| `serve_host`         | `127.0.0.1`                   | Home only. The address `mycs serve` listens on. Your phone can open the page on this machine's private network address; there is no login, so all on it can steer.               |
| `hooks`              | `{}`                          | Home only. A command to run for each event type, or for every event with `*`, which includes the start and the end of every tool run.                                            |
| `hook_timeout_s`     | `10`                          | The time a hook may run, in seconds.                                                                                                                                             |
| `share`              | none                          | Home only. The target of `mycs share push`: `s3`, `dir` or `command`.                                                                                                            |
| `upload`             | off                           | Home only. The platforms that `mycs upload` may post to.                                                                                                                         |
| `c2pa_signing`       | the c2patool test certificate | Home only. Your own certificate and key for C2PA labels, as absolute paths.                                                                                                      |
| `checks`             | the shipped check profiles    | Thresholds that replace the shipped values of a check profile.                                                                                                                   |
| `video_encoder`      | `auto`                        | `software` forces libx264 and software decode. `MYCS_HW_VIDEO=0` does the same.                                                                                                  |
| `intermediates`      | `h264`                        | `prores` writes ProRes intermediates with an H.264 preview: one lossy encode, at delivery.                                                                                       |
| `keep_intermediates` | `false`                       | `true` keeps the ProRes intermediates after `mycs end`.                                                                                                                          |
| `jobs`               | the machine limit             | The most encodes and renders that `mycs batch` runs side by side.                                                                                                                |
| `quiet_minutes`      | `15`                          | The minutes with nothing new after which the page says for how long a run is quiet, and which tool still runs; `0` turns it off.                                                 |

## Claude Code mod

The optional mod `my-creative-studio-links` draws the studio page link of each project that a Claude Code session used in a band above the prompt. A click opens the page. Install and commands: [plugins/my-creative-studio-links/README.md](plugins/my-creative-studio-links/README.md).

## Limitations

- **Pre-release.** Commands, the run format and the settings can change until v1.
- **`--by user` is trust, not proof.** The CLI cannot tell who a person is. It refuses an agent that decides for you, but an agent that writes `--by user` without your answer breaks the skill's rules, and the CLI cannot detect it. The page answers are yours.
- **The agent can edit the tool itself.** The rules hold for an agent that works through the CLI and the project folder. A process that edits the installed tool, its temp folders or the event log by hand can change anything ([threat model](AGENTS.md#threat-model)).
- **Windows.** The skill launcher needs bash, so on Windows the agent calls `mycs` from PATH. The page tests run on macOS and Linux only.
- **Tools you install.** Blender, c2patool, cloudflared or Tailscale, and the provider accounts are yours to install and pay for. Remotion has its own [licence](https://www.remotion.dev/license).
- **Upload.** `mycs upload` posts to YouTube only.
- **C2PA.** Without your own certificate, validators report the labels as untrusted.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, the checks and the pull request rules, and [AGENTS.md](AGENTS.md) for the code layout and the CLI contract. To report a security problem, see [SECURITY.md](SECURITY.md). Everyone who takes part follows the [Code of Conduct](CODE_OF_CONDUCT.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Acknowledgements

- [OpenMontage](https://github.com/calesthio/OpenMontage) (AGPL-3.0): several tools and Python helpers are adapted from it. Each adapted file names its source at the top.
- [IBM Plex Sans](https://github.com/IBM/plex) (SIL Open Font License 1.1): the caption and layout font.
- The demo reel uses ["Encryption" by JMHBM (Beat Mekanik)](https://freemusicarchive.org/music/beat-mekanik/single/encryption/), edited, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); sound effects from [sfx-kit](https://github.com/wyzowl/sfx-kit) and [SFXMint](https://sfxmint.com) (CC0); and footage from NASA's "STEMonstrations: Chemistry in Space" (credit: NASA), used under the [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/). NASA does not endorse this project.

The full list is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

Copyright (c) 2026 Joboy Jordan. Licensed under the GNU Affero General Public License v3.0 (AGPL-3.0-only); see [LICENSE](LICENSE). Parts are adapted from [OpenMontage](https://github.com/calesthio/OpenMontage) (AGPL-3.0); each adapted file names its source at the top.
