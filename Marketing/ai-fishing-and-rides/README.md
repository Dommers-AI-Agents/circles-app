# Just ask your AI assistant: fishing holes, and KnightATV's riding spots + trade shows

Wes, 2026-12-03: "Also add a video that shows how to do this using ChatGPT or
Claude ai chat. Do it for knightATv as well for creating their riding spots
and conferences they plan to go."

    cd beats && /tmp/fish-venv/bin/python gen.py
    python3 build.py fishing      # ../favcircles-ai-fishing-holes-63s.mp4
    python3 build.py knightatv    # ../favcircles-ai-knightatv-87s.mp4

Layout and helpers come from ../ai-assistant-video (drawn chat panel, real
app on the right). Every request was run through the FavCircles connector as
demo-sam (`tools/mcp.cjs`, log in calls.jsonl — not committed):

- Fishing: Lake Wylie Fishing Holes wj1unmSQd1Dh4fZAYx8B, three GPS spots
  (water checked with Apple's geocoder) added with `spot: true` through the
  connector code in this repo under `wrangler dev` (needs a `.dev.vars` with
  FAVCIRCLES_JWT_SECRET — delete it after). NOT on the website until
  mcp.favcircles.com is deployed with `spot`.
- KnightATV: on the live connector. Places We Ride zpPDECjobPwwH7G7hEfS and
  Conferences We're Attending 0te0XUhfIrzBlT7mxyKD on demo-sam hold the same
  catalog venues as KnightATV's real circles, with KnightATV's covers. Their
  site lists no shows, so no show names or dates. Widget shots reuse
  ../store-page-tutorial-knightatv/raw (circles, cust2).
- demo-sam's empty Vacation and Want to Try circles are in its trash (free plan
  allows 6 circles).
