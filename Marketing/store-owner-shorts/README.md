# Five short store-owner videos (1080x1920, ~45-60 s each)

Wes, 2026-12-03: short videos to share by text and on Instagram that open with
"What's in it for me, a business owner?" / "Stop paying for loyalty programs that
don't work" and list the benefits clearly. Five videos, all from `build.py`:

| id | hook |
|---|---|
| whats-in-it | What's in it for me, a business owner? |
| loyalty | Stop paying for loyalty programs that don't work. |
| mailing-list | Still collecting emails and phone numbers? |
| ordering | Online ordering with no fees and no cut? |
| regulars | Haven't seen a regular in a while? |

    python3 -m venv venv && venv/bin/pip install edge-tts
    venv/bin/python build.py            # all five -> out/store-<id>.mp4 + poster
    venv/bin/python build.py loyalty    # one

Shape: hook card over the dimmed home screen (frame 0 = poster / IG cover),
numbered benefit scenes (headline over a real screen in a phone frame), a recap
list whose rows appear as each is spoken, then the claim-your-store end card.
Copy lives in `VIDEOS` in build.py. Narration is cached per scene by its text.

Screens (`screens/`) are real: Sal's Bakery (Demo) frames from
`../store-page-tutorial/raw`, the website's app screenshots, and
order.favcircles.com/test-bakery-demo (Chrome, 500px wide at 2.64x).

Publish: copy `out/store-<id>.mp4` and `-poster.jpg` to
`website/favcircles.com/videos/`, then `node website/tools/build-watch-pages.js`
(videos.json has them with `audience: "store"` plus the `store-owner-videos`
collection page) and SFTP up.
