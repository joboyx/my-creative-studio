---
# Adapted from OpenMontage tools/video/stock_sources (nasa, wikimedia, pexels, pixabay) and
# skills/creative/stock-sourcing-usage.md (AGPL-3.0); modified: the licence records of mycs
# source.search and source.get.
id: techniques/sourcing-licences
kind: technique
title: Sourcing footage and stills with their licences
verified: 2026-12-03
sources:
  - OpenMontage tools/video/stock_sources
  - OpenMontage skills/creative/stock-sourcing-usage.md
  - https://www.nasa.gov/nasa-brand-center/images-and-media/
  - https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia
  - https://www.pexels.com/license/
  - https://pixabay.com/service/license-summary/
---

# Sourcing footage and stills with their licences

Every source needs a licence record before it goes into a cut. The source tools write one; you check it fits the use.

## Search and get

- `mycs run source.search --query "launch pad at dawn" --kind video` searches NASA and Wikimedia Commons (no key), and Pexels and Pixabay when `PEXELS_API_KEY` or `PIXABAY_API_KEY` is set. An archive with no key is skipped and named in `skipped`.
- `mycs run source.get --search <asset_id> --pick 2` downloads result 2 as a source. Its rights carry the licence, author, page URL and credit line; the `licence` check fails a result with no known licence.

## What each licence allows

- **NASA** (`NASA-media-guidelines`): no copyright in the US for most NASA media; credit NASA. Never imply NASA endorses the work, never use the NASA logo or insignia as your own mark, and get consent for an identifiable person in a commercial use. Some items are third-party material: read the item's page.
- **Wikimedia Commons**: each file has its own licence. Public domain and CC0 need nothing. **CC BY and CC BY-SA need the credit line** as given (title, author, licence); BY-SA also asks that what you make from it carries the same licence: tell the user before you use one.
- **Pexels and Pixabay**: free to use, credit optional; not for selling the media unchanged, and not with identifiable people or brands in a way they would object to.

## Rights log

`mycs run deliver.file --kind rights --deliverable rights-log` writes the run's rights log after the other deliveries: each delivered file, the sources behind it, their licences, authors, origins and credit lines. Its `spec` check fails on a source with no licence or a CC BY source with no credit line. Put the credit lines in the video's description or end card.
