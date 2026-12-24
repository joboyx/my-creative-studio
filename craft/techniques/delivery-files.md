---
# Adapted from OpenMontage skills/creative/short-form.md (upload specs) (AGPL-3.0); modified: the
# file kinds and checks of mycs deliver.file.
id: techniques/delivery-files
kind: technique
title: Delivering masters, subtitles and the rights log
verified: 2026-12-05
sources:
  - OpenMontage skills/creative/short-form.md
  - https://www.w3.org/TR/webvtt1/
  - https://c2pa.org/specifications/
  - https://opensource.contentauthenticity.org/docs/c2patool/
---

# Delivering masters, subtitles and the rights log

`deliver.platform` makes a file for a platform preset. Everything else that ships goes through `deliver.file`, under the same rules: refused while a check blocks delivery or the final gate waits, over a delivered file only for a later approved version (see below), and into `deliver/` only when its checks pass.

## Kinds

| `--kind`    | Goes to              | Source                                                                                  | Checks                                                                |
| ----------- | -------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `video`     | `deliver/master/`    | a version; `--encode copy` (as made) or `h264` (a new encode on this machine's encoder) | decodes; same size and length                                         |
| `audio`     | `deliver/audio/`     | an audio master                                                                         | decodes; codec, rate, length                                          |
| `image`     | `deliver/images/`    | an image                                                                                | a PNG, JPEG, WebP, AVIF or GIF picture                                |
| `subtitles` | `deliver/subtitles/` | the SRT or VTT version of `subtitles.make`; `--video` the cut they go with              | read back as a player does; in order, no overlap, none past the video |
| `archive`   | `deliver/archive/`   | a zip you made of the project files                                                     | entries readable, none outside the folder                             |
| `rights`    | `deliver/rights/`    | none: the run's delivered files                                                         | every source has a licence, every CC BY source a credit line          |

## Order

1. Before the final gate, make the subtitles of each cut: `mycs run subtitles.make --source <transcript> --video <cut> --format srt --deliverable cut-9x16-subtitles`. Subtitles must match the cut's timeline: transcribe the cut itself, not its sources. The file is a version of its own deliverable (not the cut's, where it would become the cut's latest version), so the user can read its exact text on the page (at the final gate, when that gate asks); that file is what ships. The transcript's own checks (whether its words end inside its source) stay information only.
2. The final gate passes. The pass covers only the versions, takes and picks of the run, so the source of each delivery must be one of them at that answer: pick a file that is none of them, such as a zip or a still you added, before you open the gate (`mycs asset status <asset_id> pick`). Every other input, such as the `--video` of subtitles, must be in the run at that answer too.
3. The master: `mycs run deliver.file --kind video --source <version> --deliverable cut-16x9`.
4. The platform files: `mycs run deliver.platform`.
5. The subtitles: `mycs run deliver.file --kind subtitles --source <subtitles version> --video <cut> --deliverable cut-9x16`. It copies the SRT or VTT file as the user read it.
6. Last, the rights log: `mycs run deliver.file --kind rights --deliverable rights-log`. It lists only what was delivered before it.

## A newer version after delivery

When the user gives a note after a file was delivered, make the next version, take it through review, and let the user pass the final gate again on the run as it is now (a free job needs no pass). Then run the same delivery command with the new version as `--source` and the same `--deliverable`. The tool moves the earlier file to `deliver/superseded/<deliverable>.<delivery asset id>.<ext>` (it never deletes it), records the move in the new file's `asset.add` (`supersedes`), writes the new file under the old name, and prints `"superseded":[{"asset","path"}]`. Never move, rename or delete a file in `deliver/` yourself.

A `deliver.platform` run for another set of presets counts as a delivery over every current file of the same deliverable that serves one of those presets: a later passed version for `tiktok,reels,shorts` supersedes the file in `deliver/reels/`, so each platform has one current file. A set that shares no preset with a current file (`reels`, then `shorts,tiktok`) is a delivery of its own.

Only a later version of the same deliverable that the user passed at the final gate replaces a delivered file, or a file made from that version (its crop, its JPEG). The same version again (also for an overlapping preset set), an older version, a version of another deliverable, a file that is no version, a version the user did not pass (also when the final gate is `auto`, except on a free job, whose budget is $0), or a file in `deliver/` that no delivery of the run made is refused with `already_delivered`; the message names the step that unblocks it.

## Sources the run made from code

A file a tool drew from the run's own code or spec, with no media in it, is the run's own work: licence `own`, with the script or spec as its origin, not made by a model. These tools record it so: `scene3d.build` (the GLB of a scene script), `design.render` with text and shapes only (the spec), and `motion.preview` and `motion.render` when the props name no asset (the motion project folder). A render or still of such a file takes its licence, so the rights log lists the script or spec as the source and passes. Media in the file keep their own licences:

- An asset that a design places or that the props name is a parent: the rights log lists it with its licence, as for any edit.
- An image texture in a GLB, or a picture or sound file inside a motion project, is a file the run has no licence for: the output keeps the licence `unknown`, the tool prints a notice, and the rights log fails on it. In motion, bring the file in with `mycs asset add` and name it in the props; in a scene, use colours and material settings, not an image texture.

A GLB that an earlier `scene3d.build` recorded with the licence `unknown` reads as the run's own work in the rights log when it holds no image, so its renders need no new build.

## The rights log after a supersede

Deliver the rights log again after a supersede: a rights log may replace the earlier one once the delivered set changed. It checks only the current deliveries; the superseded files are listed in their own section ("Superseded, not part of the delivered set") with what the run records about their sources, and do not fail the check. The studio page and the wrap report show a superseded file as superseded, at its path under `deliver/superseded/`.

## C2PA

When `c2patool` is installed, delivered video, audio and images get a C2PA label (the studio as the tool; `created` with the trained-model source type when a model made a part of it, else `edited`), read back before the file ships. The label is signed with the user's own certificate when the home settings set `c2pa_signing` (`sign_cert` and `private_key`: absolute paths of PEM files). Without it, c2patool signs with its built-in test certificate, which C2PA validators report as untrusted (`signingCredential.untrusted`): the delivery then prints a notice under `notices`, the asset's `c2pa` setting records `signer: test`, and the wrap and `mycs doctor` say so. Tell the user. Without `c2patool` the label is skipped and the reason is recorded as `c2pa` in the asset's settings; `mycs doctor` shows how to install it. The label is provenance, not a watermark: a re-encode by the platform drops it.
