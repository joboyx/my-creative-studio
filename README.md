# my-creative-studio

An agent skill that runs a creative job the way a studio runs one: brief, concept, pre-production, production, post, review rounds, delivery and wrap. It gives the agent typed tools for video, image, audio, motion and 3D, and gives you a live studio page to watch and steer the run.

Status: in development. The first version is not released yet.

## Install

Needs Node 22.12 or later.

```sh
git clone https://github.com/<owner>/my-creative-studio.git
cd my-creative-studio
npm ci
npm run build
ln -s "$PWD/bin/mycs" ~/.local/bin/mycs   # or put bin/ on your PATH
mycs setup
```

## Quick start

```sh
mycs init launch-cut && cd launch-cut
mycs run start --title "Launch cut" --size standard --budget 20
mycs stage W1
mycs gate open concept-and-budget --title "Pick a concept and approve $20" --options night-drive,city-lights
mycs wait                     # returns when the user answers; call again on "waiting"
mycs status
```

`mycs --help` lists every command; each command's `--help` has an example.

## License

MIT
