# Tool registry

One file `<id>.json` per local tool that `mycs run <id>` starts, checked against
`schemas/registry.schema.json`. The build compiles these files into the CLI. Each entry needs an
implementation in `src/tools/index.ts`, and each implementation an entry.

`requires` lists what the tool does not run without, and `optional` what it runs without, with
less: ids of `src/core/doctor/requirements.ts` (programs such as `ffmpeg` or `blender`, model
caches such as `whisper-small`, the `remotion` package cache). `mycs doctor`, `mycs tools` and
`mycs workflow show` read them. A tool that starts a new program or downloads a new model adds it
there first; `test/requirements.test.ts` fails until it does.

A paid entry (`"paid": true`) also needs a quote step in `TOOL_QUOTES`: the runtime reserves the
worst case before the call and settles after. Its models and prices are in `data/models.json`
(`schemas/models.schema.json`); a file `<home>/models/<id>.json` adds a model or replaces the one
with that id. The adapters are in `src/tools/paid/`.
