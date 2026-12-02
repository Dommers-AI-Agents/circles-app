# "Your store page and your store widget" — store-owner how-to (84 s, 1080x2346)

Me → My Storefront → Your Place Page (details, hours, photos, buttons, view
as customers see it) → Your store widget (on, tagline, colour, icon, what it
shows) → what a customer gets. Output: `../favcircles-store-page-84s.mp4`.

    cd beats && python gen.py     # narration (edge-tts Ava; pip install edge-tts)
    python3 build.py              # out/favcircles-store-page.mp4

## How it is filmed

Real screens on the demo simulator ("Shortcut Demo 17PM"), driven by the
`ShortcutDemoUITests` command servant (see `../shortcut-demo/README.md`), one
short `simctl io recordVideo` take per screen into `raw/<take>.mp4`. `build.py`
lists each step's take and the seconds it uses.

- Account: demo-sam@favcircles.com (test account), added as a **manager** of
  Sal's Bakery (Demo) so it has Manage Store.
- The widget take turns Sal's store widget ON and sets "Fresh every morning",
  Orange, Coffee. For a retake, switch it off and clear the tagline first.
- `back` from Manage Store lands on the My Venues list, not the profile, and
  the profile may raise "Add a profile picture?": check the screen before each
  take instead of chaining takes.
- Photos' "Done" leaves arrange mode; it does not close the screen.
