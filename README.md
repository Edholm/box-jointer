# <img src="web/static/favicon.svg" width="32" height="32" alt=""> box-jointer

<p align="center">
  <img src="docs/gopher-table-saw.svg" width="420"
       alt="A Go gopher in safety glasses and ear muffs pushing a box joint sled, with a board clamped on end and a row of template keys, toward a table saw blade">
</p>

A mobile-first web app for planning box joint layouts on the
**Woodpeckers Adjusta-Joint** box joint sled. Live at
https://boxjoints.edholm.dev.

Enter your board width, pick one of the suggested layouts or draw your own
key by key, then follow a checklist (or a printed template) that shows exactly
which way to flip each of the jig's 62 adjustable keys. The box maker turns the
joint into a box: a 3D preview, an optional bottom panel in a groove, and a cut
list that packs the parts onto the boards you have.

Measurements are shown in **millimetres by default**. The jig itself is
imperial (1/8" keys); switch to inches under Options, where widths are shown
as fractions (5-7/8") and can be typed as fractions or decimals.

## How the Adjusta-Joint works

From the owner's manual (rev. 012226):

- The **template is a row of 64 keys** on a rotating shelf: 62 adjustable keys
  with a fixed key at each end. Each key is slightly wider than 1/8" (the 62
  adjustable keys measure about 207 mm, so each key is about 3.34 mm). Each
  adjustable key is flipped by hand to face **towards
  you** or **towards the sliding table**. You don't add or remove parts.
- A **stylus** on the sliding table rides along the template. Where keys block
  it, the blade can't reach, so that part becomes a finger. Where it can drop
  into a void, you cut, so that part becomes a socket. Wide sockets are cleared
  by stepping over about one blade width per pass.
- **One template makes both boards.** Cut "B" reads the side of the keys that
  faces the sliding table. For cut "A" you flip the whole template over, so the
  fingers of one board become the sockets of the other. The left-to-right order
  stays the same, because both boards are referenced from the same fence edge.
- **Rules for the layout:**
  - Each finger needs at least **2 keys** with a 1/8" or 3/16" blade, or
    **3 keys** with a 1/4" blade. Each socket is a finger on the mating board,
    so the same minimum applies to sockets. The app keeps to this in its
    suggestions, but lets you edit narrower runs (down to 1 key) with a
    warning, for a blade thin enough to cut them.
  - The left-most key is a fixed stop, not part of the layout; the stylus
    rests against it at the board's edge. The first 2 adjustable keys (3 for a
    1/4" blade) must face you.
- **Wider boards:** Woodpeckers says you can "flip your board around" to cut
  boards up to 15", but doesn't say how. The app's way: cut each end in two
  passes, first with one edge against the fence, then turned around with the
  other edge against it, each pass stopping at the board's centre line. The
  same template serves both passes, so the layout must be symmetrical. Any
  error in the board's width ends up in the centre run, the same on both
  boards, so the joint still fits as long as every board is ripped at one
  fence setting.
- **Blades:** a 10" flat-top grind blade that is 1/8", 3/16" or 1/4" thick, with
  the matching stylus.
- **Fit:** fine-tuned by turning the tapered stylus. Each click is 0.0015"
  (about 0.04 mm).

## Features

The app has three tabs: **Layout**, **Box** and **Jig**. On a phone they sit at
the bottom of the screen; the open tab is kept in the URL (`#box`).

### Layout

- Board width input, snapped to whole keys. The leftover is shown so you know
  how much the last finger is trimmed or extended.
- **Boards wider than the template** (about 207 mm, up to 15" / 381 mm): the
  app switches to two passes. The boards show which half each pass cuts and
  the centre line where both stop, and the editor keeps the layout
  symmetrical: a key or run changes together with its mirror.
- **Width recommendation**: if your width doesn't line up with the keys, the app
  suggests the nearest widths that do (one narrower, one wider), so the end
  fingers come out full width. It also suggests widths that give a
  symmetrical joint.
- Blade selection (1/8", 3/16", 1/4") and units (mm or inches) under Options.
  The blade sets the narrowest finger the suggestions use.
- Suggested layouts with equal fingers, from fine to coarse.
- An editor that works on a phone: a top-down view of the template keys, like
  looking down at the jig, where you tap a key to flip it, plus a list of runs
  you can grow or shrink a key at a time. Layouts that break the jig's rules
  are flagged.
- **Saved layouts**: save a layout under a name and open it again later from
  the Saved panel, which also lists the last ten layouts you worked on. They
  are kept in the browser on that device; use Copy link to move one to
  another device.

### Box

- Enter the box's outside length, depth and height (the height is the board
  width, shared with Layout), the board thickness, how many boxes and your saw
  kerf (3 mm by default).
- A 3D preview of the finished box (three.js): rotate or zoom, and pull the
  boards apart to see the joint.
- Optionally a bottom panel in a groove. The groove goes in the lowest finger
  of the short sides that leaves 5 mm of wood under it, hidden inside the
  joint. Set your own panel height to raise the bottom; the app warns when the
  groove would cross into the next finger, and Fit to a finger moves it to the
  nearest one it fits in. The app says where to cut it, how big to make the
  panel and when it needs a rabbet.
- A cut list drawn to scale: each part with its joint and groove, and the
  bottom.
- **From the board**: the length to rough-cut for each box (all four sides
  plus kerfs), and how the parts pack onto the boards you have (2400 mm by
  default), each board drawn with its offcut. With grain matching on, each
  box's front, side, back and side stay together in that order so the grain
  wraps around the corners (a last box may go into the offcuts if that saves a
  board). With it off, the parts go on the fewest boards, with the offcut on
  the last one.

### Jig

- The template keys and **Transfer to jig**: a full-screen checklist of the
  keys to set. Tap a key (or a whole run) once it's set on the jig; progress
  is saved per layout and the screen stays on where the phone allows it.
- The cut order: board B with the template facing the table, flip the
  template, board A, then the grooves and bottoms. For a wide board it adds
  ripping every board at one fence setting, marking the centre line and the
  two passes per end.
- A printable template: the keys at 1:1 seen from above, numbered 1–62 from the
  fence end, a list of runs, a drawing of both boards (A and B; 1:2 for a
  wide board), a scale check ruler and the cut list.

### Sharing

- Shareable links: the layout and the box settings are kept in the URL. Shared
  links unfurl in Slack and similar apps with a description of the layout and
  an image of both boards (Open Graph tags, `/og.png`). Links point at
  https://boxjoints.edholm.dev; set `-base-url` / `BOX_JOINTER_BASE_URL` to
  host it elsewhere (empty uses the request's host).

## Running

Requires Go (see `go.mod`).

```bash
go run .
```

Then open http://localhost:8080. While working on the UI, `go run . -dev`
serves `web/static` from disk, so changes show up on reload without a rebuild.

Or run the container image, which is built with [ko](https://ko.build) on
every push to `master`:

```bash
docker run --rm -p 8080:8080 ghcr.io/edholm/box-jointer:latest
```

## Releases and deploys

Every push to `master` runs the tests. If the
[Conventional Commits](https://www.conventionalcommits.org) since the last `v*`
tag call for a release, semantic-release tags it and creates a GitHub release.
CI then pushes the image (tagged with the short SHA, the release version and
`latest`) and deploys the release over Tailscale SSH as the `boxjoints` user:
`ssh boxjoints@$DEPLOY_HOST deploy <tag>`. To roll back, run the **Deploy**
workflow by hand with an older tag.

Needed repository secrets: `TS_OAUTH_CLIENT_ID`, `TS_OAUTH_SECRET` (a Tailscale
OAuth client that may use `tag:ci`) and `DEPLOY_HOST`. [compose.yaml](compose.yaml)
runs the image with a health check (`box-jointer healthcheck`).

## Disclaimer

This is an independent project with no affiliation to Woodpeckers. Always
follow the jig's own manual.

The gopher is drawn after the Go gopher, designed by Renée French and
licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
