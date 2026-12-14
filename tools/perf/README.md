# Performance harness (desktop Chrome, not the TV)

Run on a Mac/PC with Chrome and node >= 22. No installs, no real provider credentials.

    node tools/perf/mock.js &                 # synthetic Xtream + M3U provider and static server on :8099 (10k live, 10k movies, 3k series, 20k M3U)
    node tools/perf/bench.js --throttle=6 --runs=5 [--mode=m3u] [--only=startup,home,grid,search,mem] [--profile=1]

LAT=1 node tools/perf/mock.js makes the mock answer like a real panel did from the TV (categories ~400 ms, each shelf 200-1300 ms).

CPU throttling (default 6x) is only a stand-in for the TV's slow CPU. Nothing here was measured on a 55NANO86.

## Findings (2026-12-14, 6x throttle, Chrome 159 on an iMac)

- Cold start, Xtream mock: first layout is ~450-570 ms (about 75-95 ms unthrottled). Hiding the hero meta line drops it to ~110-136 ms.
  Cause: the meta line starts with the star character (U+2605), which none of the bundled Hanken/Marquee fonts contain, so the first
  layout pays a system font-fallback lookup. On webOS (fontconfig) this lookup may be slower or faster; it needs a check on the TV.
  Suggested fix (not applied, it touches the look): ship a tiny font with U+2605 under the Hanken family, or draw the star with CSS/SVG.
- M3U with 20k entries: time to first card ~1.5 s versus ~0.85 s for Xtream; parseM3U (three regexes per line) is the main cost.
- Row navigation: 28-37 ms median key-to-frame at 6x, 1-3 layouts and ~6 style recalcs per key. Moving the keys.js focus/scroll
  "lock" to a once-per-frame callback changed nothing measurable (reverted).
- Memory: 30 section/grid cycles and 30 section switches left the heap at ~2.4 MB and the DOM node and listener counts unchanged.
- Search over 10k + 10k + 3k items: ~690 ms first query (includes the list download), ~410 ms after, at 6x.

