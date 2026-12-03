# Tool registry

One file `<id>.json` per local tool that `mycs run <id>` starts, checked against
`schemas/registry.schema.json`. The build compiles these files into the CLI. Each entry needs an
implementation in `src/tools/index.ts`, and each implementation an entry.

A paid entry (`"paid": true`) also needs a quote step in `TOOL_QUOTES`: the runtime reserves the
worst case before the call and settles after. Its models and prices are in `data/models.json`
(`schemas/models.schema.json`); a file `<home>/models/<id>.json` adds a model or replaces the one
with that id. The adapters are in `src/tools/paid/`.
