# Vendored typefaces

These are here because ffmpeg's `drawtext` needs a font *file* — it cannot use a CSS stack or
fall back per glyph the way a browser does. `server/fonts.ts` picks between them per line.

| File | Family | Role | Licence |
|---|---|---|---|
| `Fredoka-SemiBold.ttf`, `Fredoka-Bold.ttf` | Fredoka | Display / headings (H4 and up) | SIL Open Font License 1.1 |
| `RethinkSans-ExtraBold.ttf`, `RethinkSans-Bold.ttf` | Rethink Sans | Body, chips, captions | SIL Open Font License 1.1 |
| `BeVietnamPro-*.ttf` | Be Vietnam Pro | Vietnamese fallback | SIL Open Font License 1.1 |
| `BricolageGrotesque-ExtraBold.ttf` | Bricolage Grotesque | Legacy display face | SIL Open Font License 1.1 |
| `MartianMono.ttf` | Martian Mono | Monospace numerals | SIL Open Font License 1.1 |

All five are licensed under the **SIL Open Font License, Version 1.1**, which permits
redistribution provided the licence travels with the files. Full text:
<https://openfontlicense.org/open-font-license-official-text/>

Copyright belongs to the respective authors — see each family's entry on
<https://fonts.google.com> for the current notice.

## Why Be Vietnam Pro is here

Neither Fredoka nor Rethink Sans ships the Vietnamese block: both stop at U+1E9F/U+1EF2 and
carry nothing in U+1EA0–U+1EF1, so a pet called "Sữa" renders as `S□a`. `server/fonts.ts`
reads each font's own `cmap` and falls back to Be Vietnam Pro only for lines the design-system
face cannot draw, so the montage keeps the brand voice everywhere it can and the pet's name
keeps its diacritics.
