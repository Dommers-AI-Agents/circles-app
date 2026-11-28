# "Hold. Tap. Go." — Home Screen shortcut promo (37 s, Instagram 1080x1920)

Long-press the FavCircles icon → Workouts → Sleep Sounds → the Widgets tab in
tile view → Home. Output: `../favcircles-shortcuts-37s.mp4`.

    tools/film.sh && tools/film2.sh     # films raw/*.mp4 on the demo simulator
    cd beats && python gen.py           # narration (edge-tts Ava; pip install edge-tts)
    python3 build.py                    # out/favcircles-shortcuts.mp4

## How it is filmed

Xcode 27 has no Simulator.app to click in, so the `ShortcutDemoUITests` UI test
is a command servant: it polls a `cmd` file in its runner container and performs
the touches (`sb-press:` long-presses a Home Screen icon through SpringBoard,
`sb-tap:` taps a menu row) while `simctl io recordVideo` films. `tools/c.sh`
sends commands, `tools/up.sh` keeps the servant running in tmux.

Things that cost time on this shoot:

- **Every SpringBoard touch waits about 60 s** ("wait for idle" never settles).
  A long-press happens at once and then waits; a menu tap waits and then
  happens. `beat.sh` therefore records each beat as two short files and starts
  the second recording 53 s into the tap command.
- **One long recording loses footage** after those idle minutes. Keep
  recordings short. If `recordVideo` says "A recording is already in
  progress", shut the simulator down and boot it again.
- **The simulator shows a keyboard under the icon menu** (a real phone does
  not). The edit pushes in on the icon and menu, which keeps it out of frame.
- **`test-without-building` does not reinstall the app.** After a rebuild run
  `simctl install` or you film the old build.
- The test runner's icon lands on the Home Screen: long-press it → Remove App →
  Remove from Home Screen once.
- Pin the shortcuts by writing `homeShortcutSelection` in the app container's
  preferences: `widget:workouts widget:sleepsounds widgets check-in`.
- A workout can only be discarded with no sets ticked: `reset.sh` unticks first.

## Account

A throwaway account (`isTestAccount`), signed in through the clip hand-off
file, with the widget-demo account's sample widget data copied onto it and a
one-sided follow written straight into its own user document (no follower
notification goes out). Delete it with `DELETE /api/users/me` when done.

## Sound

`raw/rain.wav` is the app's own "Rainy night" mix plus ocean, rendered with
`SleepMixer` from `FavWidgetsCore` in a throwaway package test. No music.
