# "My Fishing Holes" — save your spots with drop-a-pin, share the circle

Wes, 2026-12-03: "create a video for fishermen showing how they create a circle
called my fishing holes and add their favorite spots using drop a pin with a
name for each spot. And then sharing that circle with someone."

    cd beats && /tmp/fish-venv/bin/python gen.py   # narration (edge-tts Ava; pip install edge-tts)
    python3 build.py                                # out/favcircles-fishing-holes.mp4

Instagram cut (Wes, 2026-12-03: "Short clip I can post on instagram. And show how a bass fisherman influencer could share that circle"): `../favcircles-fishing-holes-44s-ig.mp4` (1080x1920), `python3 build_ig.py` with `beats_ig/`. The creator shares through a story link sticker (feed captions can't hold a tappable link); the story is a plain mock-up with the handle samcarter_bass, no Instagram logo or screens.

Published cut: `../favcircles-fishing-holes-137s.mp4` (137 s, 1080x2346).
Takes (raw/, not committed): create, pin1, rate1, pin2, pin3, share, plus
raw/buddy.png (the shared link's page, Chrome headless at 500 px wide, 2.16x).
`tools/take.sh <name> <cmds…>` films one take; its .marks are only rough (the
recording starts late by a varying amount), so build.py's times come from
scene detection and contact sheets.

## Filming

Demo simulator "Shortcut Demo 17PM" (`4A0A090B-…`), signed in as the
throwaway demo account Sam Carter (isTestAccount). `tools/` drives it with the
`ShortcutDemoUITests` command servant (`tools/up.sh` starts it, `tools/c.sh`
sends commands, screenshot lands in /tmp/fish-shot.jpg). Commands added for
this shoot: `field:<placeholder>|<text>` (focus and type), `pinch:<scale>`
(zoom the map), `press:x,y[,s]`.

- After `simctl install` the app can lose its location grant and open Add
  Place over Charlotte (a pin landed in Kershaw, SC once). Re-run
  `simctl privacy … grant location-always` + `simctl location set`, relaunch,
  and screenshot the Add Place map BEFORE recording a pin take.
- Location is set ON Lake Norman (`simctl location … 35.46,-80.93`) so Add
  Place opens over the water; one pinch out shows the coves.
- Cover photo: public-domain US Forest Service photo (Tipsaw Lake at
  sunrise, Wikimedia Commons), added to the sim with `simctl addmedia`.
- The Add Place name keyboard now has a Done key (its servant label is a
  checkmark, not "Return"); a small drag of the page also closes it
  (keyboardDismissMode = onDrag). Start drags below the map, or they pan it.
- The circle stays Public: a share link only opens a Public circle for the
  person you send it to (a Private circle's link doesn't grant access).

## Fixes made for this shoot

Server (deployed 2026-12-03):
- Shared circle link: the web page listed 0 places (public API sent none
  since the 2026-10-01 security pass) — services/publicCirclePlaces; map
  buttons open the spot's coordinates; owner named; FavCircles branding.
- Link preview said "Circle on Circles": services/circleSharePreview writes
  the circle's name, place count and cover into the page.

App (ship with the next build):
- Home Activity feed crash (invalid batch updates when a refresh drops stale
  rows) fixed.
- Add Place name field: Done closes the keyboard.
- Add Place category list: it opened pinned to the screen and ran under the
  tab bar ("More…" out of reach); it now sits in the page and the page
  scrolls to show all of it.
- Add Place offered 8 categories; it now offers every place category
  (Outdoor among the common ones), as Edit Place does.
- Dropped pins (`pinDropped`): public at once, flagged for Wes to review
  instead of held private for approval; the Photo box asks for an optional
  photo of the spot; with none, the server adds the nearest lake/river/
  forest's own Wikipedia photo, credited (services/publicSpotPhoto.js).
