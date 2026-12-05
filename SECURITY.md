# Security policy

## Supported versions

The project is in pre-release. Only the latest commit on `main` gets security fixes. After the first release, only the latest release gets them.

## Report a vulnerability

Do not open a public issue for a security problem.

Report it privately through [GitHub Security Advisories](https://github.com/joboyx/my-creative-studio/security/advisories/new). Include:

- The commit or version, and the output of `mycs --version`.
- The operating system and the Node.js version.
- Steps to reproduce the problem.
- The effect you see, for example a file served that the run did not record, a provider key in a log, or an agent that passes a gate without the user.

The rules that the CLI enforces, and the threat model they hold under, are in [AGENTS.md](AGENTS.md#cli-contract).

This is a volunteer project. The maintainer tries to reply within 14 days. When a fix is ready, the advisory is published with the change that contains the fix.
