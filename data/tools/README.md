# Tool registry

One file `<id>.json` per local tool that `mycs run <id>` starts, checked against
`schemas/registry.schema.json`. The build compiles these files into the CLI. Each entry needs an
implementation in `src/tools/index.ts`, and each implementation an entry.
