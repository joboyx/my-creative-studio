---
# Adapted from OpenMontage skills/creative/sound-design.md and skills/creative/video-stitching.md
# (AGPL-3.0); modified: cutting to music beats and to speech for mycs.
id: techniques/cut-on-beats
kind: technique
title: Cutting on beats
verified: 2026-12-03
sources:
  - https://librosa.org/doc/latest/generated/librosa.beat.beat_track.html
  - OpenMontage skills/creative/sound-design.md
  - OpenMontage skills/creative/video-stitching.md
---

# Cutting on beats

A cut that lands on the music feels intended; a cut a few frames off feels like a mistake. Cut to the beat grid when music drives the edit, and to the speech when a voice does.

## Find the beats

- Get the beat times from the music file, not by ear: `mycs run audio.beats --source <music>` writes a beats asset (librosa through uv) with `tempo_bpm`, `beats`, `downbeats` and the `strength` of each beat. The studio page draws them as ticks on the music's waveform (downbeats taller). Check the first and last few against the waveform.
- Run it on the `accompaniment` or `drums` stem (`audio.separate`) when vocals or a busy mix hide the pulse; a `steady` check that fails means the tracker lost the pulse or the music changes tempo, so place those cuts by ear.
- Mark the downbeats (beat 1 of each bar) and the section changes (verse to chorus, a drop). Those carry the big cuts.
- Tempo sets the cut rate: at 120 BPM a beat is 0.5 s; cutting every 2 beats is 1 s a shot, every bar (4 beats) 2 s.

## Place the cuts

- Cut on the beat or one frame before it. The eye reads a change a little after the ear hears the hit, so a cut a frame early feels on time; a frame late feels slow.
- Not every beat. Cut on every 2nd or 4th beat and keep the faster rate for the peak. A cut on every beat for a whole piece reads as a slideshow.
- Big change (new scene, new subject) on a downbeat or section change; small change (new angle of the same thing) on a weak beat.
- Motion across the cut: end the outgoing shot on a movement and start the next one moving, on the beat.
- A shot held through a hit (a whip pan, a flash, a hard stop of motion) can hit the beat inside the shot instead of with a cut.

## With speech

- Speech wins over the beat. Never cut a word to land on a beat; move the picture cut, keep the audio (a J-cut or L-cut of 0.3 to 0.5 s).
- Cut at word bounds from the transcript times, in the gaps between sentences.
- Duck the music 6 to 12 dB under speech; let it come up on the beat where the speech stops (`techniques/mixing-and-ducking`).

## Check

- Play the cut at full speed with the sound on, then look at the cut points against the beat times: list the cuts more than 2 frames off the nearest planned beat.
- Watch for a sound jump at each cut: a 5 ms fade at the cut, or a cut at a quiet moment, removes the click.
