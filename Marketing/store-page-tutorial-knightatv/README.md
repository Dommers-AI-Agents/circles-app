# "Your store page and your store widget" — KnightATV edition (135 s, 1080x2346)

Wes, 2026-12-02: "Make another one with KnightATV as the example. Go slower and
be more clear on showing the initial navigation to the owner's storefront."

Same story as `../store-page-tutorial` (Sal's Bakery), but at normal speed and
with every tap shown: the picture holds still with an orange highlight on the
thing to tap, and the first three steps are numbered (Tap Me → tap the
storefront icon → scroll to Your place page).

    cd beats && python gen.py     # narration (edge-tts Ava, a little slower)
    python3 build.py              # out/favcircles-store-page-knightatv.mp4

## Filming on a real store

KnightATV is a live store, so the takes change nothing on it:

- demo-sam was made a manager only for the shoot (and taken off Sal's so My
  Storefront opens straight into one store), then removed. The venue record
  was compared before and after.
- The widget editor saves every change at once. The takes only open the Color
  and Icon lists and tap outside them; no switch, tagline or choice is touched.
- `build.py` blurs the home screen's row of people and the store's At a glance
  numbers, and the cuts stop before comments and the owner's stats card.
- Highlight positions are screen points (440x956) read from a `dump` of the
  screen; take times come from ffmpeg scene detection (simulator recordings
  only hold frames when the screen changes, hence `fps=30` before `trim`).

The Buttons step (menu, reservations, ordering) is left out: KnightATV is a
shop, not a restaurant (Wes, 2026-12-02).

Third cut (Wes, 2026-12-02: "Spend less time on obvious things like setting
store hours, picking a color, and icon. Show the where we ride menu item"):
hours and photos are a few seconds each, colour and icon are one sentence, and
two new takes carry the riding places: `circles` (the editor's Circles it uses
rows, Places to ride opened and closed without picking) and `cust2` (a
customer's widget: Log a ride with the store's places as chips, then Find us
at). The older `widget` take predates the fix that names circles from another
account, so its stray "None" rows are blurred.
