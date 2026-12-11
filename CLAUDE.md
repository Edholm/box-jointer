# CLAUDE.md

Guidance for working in this repo. See [README.md](README.md) for the user-facing
description and a summary of how the jig works.

## What this is

A Go web app for planning box joint layouts on the Woodpeckers Adjusta-Joint.
The user gives a board width. The app suggests layouts, lets the user edit a
custom layout on a phone, and prints a key-by-key template for setting up the
jig.

The owner's manual (`Woodpeckers_AdjustA-Joint-Instructions_*.pdf`) may be in
the repo root for reference. It is copyrighted and gitignored, so **never
commit it**. Setting up the template is covered in its section 5 (p. 8–9).

## Stack and conventions

- Go standard library only unless there's a strong reason (`net/http`,
  `html/template`, `embed`). Static assets are embedded with `//go:embed` so the
  output is a single binary.
- Frontend: plain HTML, CSS and vanilla JS. No build step. The layout is drawn
  as SVG.
- The 3D box preview (`web/static/preview3d.js`) uses three.js, vendored
  unmodified in `web/static/vendor/three/` (see `VERSION` there) and loaded
  through an import map. Load it lazily, only when the user opens the
  preview. Don't add a CDN dependency; the binary must work offline.
- **Mobile-first**: design for a narrow touch screen first, with 44px minimum
  touch targets and no hover-only interactions.
- **Tabs**: the page has three tabs, Layout, Box and Jig, kept in the URL
  hash (`#box`). The share parameters stay in the query string, so keep the
  hash when rewriting the URL.
- **Units**: the UI defaults to **metric (mm)**, with inches (fractions such as
  1-3/8") under Options. Every length shown or typed goes through the `units`
  object in `app.js`; never hard-code "mm" or `"` elsewhere. State, the API,
  share links and saved layouts are always in mm.
- **Print**: use `@media print` CSS. Anything drawn to scale uses physical units
  and has a scale-check ruler on the page.
- Run `gofmt`, `go vet ./...` and `go test ./...` before committing.
- Commit messages follow Conventional Commits. A `feat`/`fix`/`perf` commit
  pushed to master makes a release (semantic-release, `.releaserc.json`) that
  is **deployed to production** automatically (`.github/workflows/`). Use
  `docs`, `ci`, `chore`, `test` or `refactor` for changes that shouldn't
  release.

## Domain model

Put the jig rules in one `jig` package with named constants. All layout math
uses integer **key counts**; convert to length only for display.

- **Key**: the template has 64 keys: **62 adjustable keys** with **one fixed
  key at each end**. Each adjustable key is either `Toward` (faces the user, the
  "A" side) or `Away` (faces the sliding table, the "B" side). Number the
  adjustable keys 1–62 from the fence (left) end. The printed chart covers only
  these 62.
- **Fixed stop (key 0)**: the fixed key at the left end is a plate that sticks
  out on **both** sides of the template, so it is never a finger or socket. The
  stylus rests against it when the fence is set, at the board's reference
  edge. It is **not part of any layout** and adds no width. (Confirmed from a
  photo of the owner's jig: a layout set from key 1 matched the board. An
  earlier version counted key 0 in the first run, which shifted every key by
  one.)
- **Layout**: an alternating run-length list of segments starting at the
  reference edge, counted in adjustable keys from key 1, for example
  `[3,2,3,2,3]` = keys 1–3 toward, 4–5 away, and so on. The first segment is
  always `Toward`.
- **Boards**: for board B, `Away` keys are fingers and `Toward` keys are
  sockets. Board A is the inverse, with the same left-to-right order (flip each
  key; do **not** reverse the order). So board A starts with a finger at the
  reference edge and board B starts with a socket.
- **Constraints** (from the manual):
  - Minimum run length is 2 keys for 1/8" and 3/16" blades and 3 keys for a 1/4"
    blade. The manual says this "per pin"; it applies to every run, because a
    socket on one board is a pin on the other.
  - The first run (`Toward`) also needs that minimum. This is the manual's "the
    first two keys (three for 1/4" blades) must face you".
  - The minimum is a **warning, not an error** (`Layout.ShortRuns`): a blade
    thinner than one key (≈3.34 mm), such as a 3 mm blade, cuts 1-key pins.
    Suggestions keep to the minimum; the editor allows down to 1 key.
    `Layout.Validate` checks only the hard limits.
  - A layout cut in one pass spans at most 62 keys, the adjustable ones.
  - **Two passes** (`TwoPass`): a board wider than 62 keys is cut from both
    edges: once with edge 1 against the fence, then turned around (same end
    down) with edge 2 against the fence. Each pass stops at the board's
    centre line, so the passes share only the centre run. One template
    serves both passes, so such a layout must be **symmetrical** (an odd
    number of runs that mirror each other; `ErrNotSymmetric`). The template
    holds the layout's first 62 keys; the keys past the centre line mirror
    the ones before it.
  - The widest layout is `MaxKeys` = 114 keys (≈381 mm), the most within
    Woodpeckers' stated 15" for a board turned around. The template itself
    reaches 2 × 62 keys.
  - Cut from both edges, any difference between the board's real width and
    the layout lands in the centre run, the same on both boards, so the joint
    still fits. Every board for the joint must be ripped at one fence
    setting: boards of different widths don't line up in the second half.
    Woodpeckers documents none of this; it's worked out from the geometry.
  - The board width is snapped to the nearest whole key. Show the leftover
    (positive or negative) so the user knows how much the last finger is
    trimmed or extended.
- **Width recommendation**: when the entered width isn't a whole number of keys
  (beyond a small tolerance, say 0.25 mm), recommend the nearest aligned widths
  below and above: `floor(w/KeyPitch)` and `ceil(w/KeyPitch)` keys, converted
  back to mm. Skip any that break the limits (fewer than 2 runs at the minimum,
  or more than 62 keys). Optionally also recommend nearby widths that allow a
  **symmetrical** layout (an odd number of equal runs, so both edges get the
  same finger). Applying a recommendation is one tap, and the user can always
  keep their own width. This is pure Go logic with table-driven tests.
- **Key pitch**: the manual says each key is "slightly wider than 1/8"". On the
  owner's jig the 62 adjustable keys measure about 207.12 mm together, so use a
  constant `KeyPitch` of **3.34 mm** (207.12 / 62, about 0.1315"). This matches
  single keys measured at 3.35–3.40 mm. One pass therefore cuts up to about
  207 mm (62 keys). Show lengths to 0.5 mm at most and mark them as approximate
  (≈). Individual keys vary, so never imply 0.01 mm precision. A user-adjustable
  pitch is a possible later feature.
- Layout generation (suggestions) and validation are pure Go functions with
  table-driven tests. The JS may mirror the rules for live editing, but Go is
  the reference implementation.

## Open questions

- What the right-hand fixed key does. It's assumed to be a stop outside the
  usable layout, like key 0, which limits a pass to 62 keys.
- Wider boards: the retail product text claims up to 15" by turning the board
  around, without a procedure; the manual doesn't describe it. The two-pass
  workflow above is the app's own. Whether the sled has room for a board
  wider than 15" is unconfirmed, so `MaxKeys` stays within it. The
  Woodpeckers "Add-An-Inch Block" (ADD-1) accessory may be related.
- Maximum stock thickness: the retail product text says 2-1/2"; the manual only
  sets the blade to about 2" for the calibration cut.
