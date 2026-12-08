# box-jointer

<p align="center">
  <img src="docs/gopher-table-saw.svg" width="420"
       alt="A Go gopher in safety glasses and ear muffs pushing a box joint sled, with a board clamped on end and a row of template keys, toward a table saw blade">
</p>

A mobile-first web app for planning box joint layouts on the
**Woodpeckers Adjusta-Joint** box joint sled. Live at
https://boxjoints.edholm.dev.

Enter your board width, pick one of the suggested layouts or draw your own
key by key, then follow a checklist (or a printed template) that shows exactly
which way to flip each of the jig's 62 adjustable keys.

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
- **Blades:** a 10" flat-top grind blade that is 1/8", 3/16" or 1/4" thick, with
  the matching stylus.
- **Fit:** fine-tuned by turning the tapered stylus. Each click is 0.0015"
  (about 0.04 mm).

## Features

- Board width input in mm, snapped to whole keys. The leftover is shown so you
  know how much the last finger is trimmed or extended.
- **Width recommendation**: if your width doesn't line up with the keys, the app
  suggests the nearest widths that do (one narrower, one wider), so the end
  fingers come out full width. It also suggests widths that give a
  symmetrical joint.
- Blade selection (1/8", 3/16", 1/4"), which sets the minimum finger width.
- Suggested layouts with equal fingers, from fine to coarse.
- An editor that works on a phone: a top-down view of the template keys, like
  looking down at the jig, where you tap a key to flip it, plus a list of runs
  you can grow or shrink a key at a time. Layouts that break the jig's rules
  are flagged.
- **Transfer to jig**: a full-screen checklist of the keys to set. Tap a key
  (or a whole run) once it's set on the jig; progress is saved per layout and
  the screen stays on where the phone allows it.
- **Saved layouts**: save a layout under a name and open it again later from
  the Saved panel, which also lists the last ten layouts you worked on. They
  are kept in the browser on that device; use Copy link to move one to
  another device.
- **Three tabs**: Layout (the joint), Box (the box maker) and Jig (setting up
  and cutting). On a phone the tabs are at the bottom of the screen.
- **Box maker**: enter the box's outside length, depth and height (the height
  is the board width), the board thickness, how many boxes and your saw kerf.
  - A 3D preview of the finished box (three.js): rotate or zoom, and pull the
    boards apart to see the joint.
  - Optionally a bottom panel in a groove. The groove goes in the lowest
    finger of the short sides that leaves 5 mm of wood under it, hidden inside
    the joint. The app says where to cut it, how big to make the panel and
    when it needs a rabbet.
  - A cut list drawn to scale: each part with its joint and groove, and the
    bottom.
  - The length to rough-cut for each box (all four sides plus kerfs, front,
    side, back, side so the grain wraps around), and how the boxes pack onto
    the boards you have (2400 mm by default): boxes stay together on a board
    where they fit, a last box can go into the offcuts if that saves a board,
    and each board is drawn with its offcut. Turn off grain matching to pack
    the parts on the fewest boards instead, with the offcut on the last one.
- **Jig**: the template keys, Transfer to jig, the cut order (board B, flip,
  board A, grooves, bottoms) and printing.
- A printable template: the keys at 1:1 seen from above, numbered 1–62 from the
  fence end, a list of runs, a drawing of both boards (A and B), a scale check
  ruler and the cut list.
- Shareable links: the layout is kept in the URL. Shared links unfurl in Slack
  and similar apps with a description of the layout and an image of both
  boards (Open Graph tags, `/og.png`). Links point at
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
