#!/usr/bin/env python3
"""build.py — two "just ask your AI assistant" videos (2026-12-03, 1920x1080).

Wes: "Also add a video that shows how to do this using ChatGPT or Claude ai
chat. Do it for knightATv as well for creating their riding spots and
conferences they plan to go."

    python3 build.py fishing     # out/favcircles-ai-fishing-holes.mp4
    python3 build.py knightatv   # out/favcircles-ai-knightatv.mp4

Same layout and honesty rules as ../ai-assistant-video (its helpers are
reused): the chat panel is drawn ("Your AI assistant", not Claude's or
ChatGPT's screens); every request was really run through the FavCircles
connector as the demo account (calls.jsonl), the assistant's words summarise
what it answered; the phone is the real app on the demo simulator.
- Fishing: run through the connector code in this repo (add_place with
  `spot: true`, via `wrangler dev`); mcp.favcircles.com needs `wrangler deploy`
  before a chat does the same.
- KnightATV: run on the live connector. Their real places (from their
  PlacesWeRide and ConferencesAttending circles), saved on the demo account,
  with their own circle covers. The widget shots are the real KnightATV widget
  (../store-page-tutorial-knightatv raw takes). No show names or dates: their
  site lists none.
"""
import html, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(HERE, "..", "ai-assistant-video", "build.py")).read()
exec(src[:src.index("intro = render(")], globals())
OUT, RAW, BEATS = f"{HERE}/out", f"{HERE}/raw", f"{HERE}/beats"
CAPS = f"{OUT}/caps"
os.makedirs(CAPS, exist_ok=True)

which = sys.argv[1] if len(sys.argv) > 1 else "fishing"

VIDEOS = {
    "fishing": dict(
        out="favcircles-ai-fishing-holes.mp4",
        intro='Save your <span>fishing holes</span><br>by just asking',
        intro_sub="Your AI assistant: Claude, ChatGPT and more",
        scenes=[
            ("fw_make", "Make the circle",
             "Make a public circle called Lake Wylie Fishing Holes.",
             "Done. I made <b>Lake Wylie Fishing Holes</b>. It's public, so you can share it.",
             [("fw_grid", 2.0, 8.5)]),
            ("fw_add", "Add your spots",
             "Add my spots from my GPS: Stump Field 35.1400, -81.0500 (note: bass on a Texas rig, early morning), "
             "Creek Mouth Point 35.1500, -81.0560, and Old Bridge Pilings 35.1650, -81.0660.",
             "Added all three on Lake Wylie:<br>• Stump Field<br>• Creek Mouth Point<br>• Old Bridge Pilings<br>"
             "Your note on Stump Field is private: only you see it.",
             [("fw_open", 3.5, 9.5), ("fw_open", 10.0, 15.5)]),
            ("fw_share", "Share it",
             "Give me the link so I can send it to my fishing buddy.",
             "Here it is:<br><b>api.favcircles.com/circle/wj1unmSQd1Dh4fZAYx8B</b><br>"
             "Anyone you send it to sees all three spots on a map.",
             [("fw_page", 0.0, 8.0)]),
        ]),
    "knightatv": dict(
        out="favcircles-ai-knightatv.mp4",
        intro='<span>KnightATV</span>: riding spots<br>and trade shows, by asking',
        intro_sub="Set up with your AI assistant: Claude, ChatGPT and more",
        scenes=[
            ("kn_rides", "Where you ride",
             "Make a public circle called Places We Ride with Silver Lake Sand Dunes, Mines & Meadows, "
             "Rausch Creek Trailriders, the Anthracite Outdoor Adventure Area and Hatfield-McCoy's Rockhouse Trailhead.",
             "Done. <b>Places We Ride</b> has 5 places:<br>• Silver Lake Sand Dunes ORV Area, MI<br>• Mines &amp; Meadows, PA<br>"
             "• Rausch Creek Trailriders, PA<br>• Anthracite Outdoor Adventure Area, PA<br>• Hatfield-McCoy Rockhouse Trailhead, WV",
             [("kn_rides", 4.0, 16.5)]),
            ("kn_shows", "Your trade shows",
             "Make another called Conferences We're Attending with the Las Vegas Convention Center, OC Fair & Event Center, "
             "Indiana Convention Center and Orange County Convention Center.",
             "Done. <b>Conferences We're Attending</b> has 4 places:<br>• Las Vegas Convention Center<br>• OC Fair &amp; Event Center<br>"
             "• Indiana Convention Center<br>• Orange County Convention Center",
             [("kn_shows", 4.0, 19.5)]),
        ],
        widget=("kn_widget", "Show them in your widget",
                [("circles", 2.0, 11.6), ("cust2", 3.4, 10.4), ("cust2", 26.4, 32.6)])),
}
V = VIDEOS[which]

EXTRA_CSS = """.u{font-size:31px}.a{font-size:30px}
.steps2{margin-top:44px;display:flex;flex-direction:column;gap:26px}
.steps2 .step{font-size:40px}.path{display:inline-block;margin-top:12px;background:#fff;color:#0E2A47;font-weight:800;
font-size:34px;padding:14px 26px;border-radius:16px}"""
CSS = BASE_CSS + EXTRA_CSS


def panel(name, kick, heading, bubbles):          # the shared panel, with smaller bubbles for long requests
    chat = ('<div class=chat><div class=bar><div class=av>✦</div><div><div class=who>Your AI assistant</div>'
            '<div class=sub>FavCircles connected ✓</div></div></div>'
            f'<div class=msgs>{bubbles}</div></div>')
    return render(name, f'<div class=hole></div><div class=left><div class=kick>{kick}</div>'
                        f'<h1>{heading}</h1>{chat}</div>', CSS)


def widget_scene(i, name, heading, pieces):
    """No chat: what to tap in the app, and the real widget on the phone."""
    mp3 = f"{BEATS}/{name}.mp3"
    ph = phone(name, pieces, 0.4)
    length = max(dur(ph), dur(mp3) + 1.2)
    png = render(f"{name}_0", f'<div class=hole></div><div class=left><div class=kick>Step {i + 2} · in the app</div>'
                 f'<h1>{heading}</h1><div class=steps2>'
                 '<div class=step><div class=n>1</div><div>Open your store widget<br>'
                 '<span class=path>Me → My Storefront → Your store widget</span></div></div>'
                 '<div class=step><div class=n>2</div><div>Under <b>Circles it uses</b>, pick<br>'
                 '<span class=path>Places We Ride</span> and <span class=path>Conferences We\'re Attending</span></div></div>'
                 '<div class=step><div class=n>3</div><div>Customers see <b>Places to ride</b><br>and <b>Find us at</b> in your widget</div></div>'
                 '</div></div>', CSS)
    out = f"{OUT}/c_{i + 2:02d}_{name}.mp4"
    run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", f"color=c=black:s={W}x{H}:r=30:d={length:.2f}",
         "-i", ph, "-loop", "1", "-t", f"{length:.2f}", "-framerate", "30", "-i", png, "-i", mp3, "-filter_complex",
         f"[1:v]tpad=stop_mode=clone:stop_duration=30[p];[0:v][p]overlay={PX}:{PY}:shortest=0[b0];"
         f"[b0][2:v]overlay=0:0[v];[3:a]adelay=300|300,apad,{AUDIO}[a]",
         "-map", "[v]", "-map", "[a]", "-t", f"{length:.2f}", *VENC, *AENC, out])
    print(f"{name:9s} {length:5.1f}s")
    return out


tag = "fw" if which == "fishing" else "kn"
intro = render(f"{tag}_intro", f'<div class=bg></div><div class=card>{LOGO}<div class=big>{V["intro"]}</div>'
               f'<div class=mid>{V["intro_sub"]}</div></div>', CSS)
connect = render("connect", f'<div class=bg></div><div class=left><div class=kick>Step 1 · once</div><h1>Connect your account</h1>'
                 '<div class=steps>'
                 '<div class=step><div class=n>1</div><div>Tell your assistant:<br>'
                 '<span class=url style="font-family:inherit">“Connect to my FavCircles account”</span></div></div>'
                 '<div class=step><div class=n>2</div><div>Sign in to FavCircles and allow it</div></div>'
                 '<div class=step style="font-size:32px;font-weight:500;opacity:.9;margin-top:18px"><div style="width:68px;flex:none"></div>'
                 '<div>If it asks for an address, or you add it in Settings → Connectors, use:<br>'
                 '<span class=url style="font-size:32px;margin-top:10px">https://mcp.favcircles.com/mcp</span></div></div>'
                 '</div></div>'
                 f'<div style="position:absolute;left:1236px;top:135px;width:620px;height:810px;border-radius:36px;'
                 f'box-shadow:0 30px 80px rgba(0,0,0,.5);background:url({RAW}/connect.png) -202px -270px / 1025px auto no-repeat"></div>',
                 CSS)
outro = render(f"{tag}_outro", f'<div class=bg></div><div class=card>{LOGO}<div class=big>Connect once.<br><span>Then just ask.</span></div>'
               '<div class=pill>favcircles.com/watch</div>'
               '<div class=mid>FavCircles: free on the App Store</div></div>', CSS)

clips = [still(f"00_{tag}_intro", intro, f"{BEATS}/{tag}_s00.mp3"),
         still("01_connect", connect, f"{BEATS}/connect.mp3")]
clips += [scene(i, *s) for i, s in enumerate(V["scenes"])]
if "widget" in V:
    clips.append(widget_scene(len(V["scenes"]), *V["widget"]))
clips.append(still(f"99_{tag}_outro", outro, f"{BEATS}/s99.mp3", lead=0.5, tail=2.0, fade_out=True))

inputs, labels = [], []
for i, c in enumerate(clips):
    inputs += ["-i", c]
    labels.append(f"[{i}:v][{i}:a]")
final = f"{OUT}/{V['out']}"
run(["ffmpeg", "-y", "-v", "error", *inputs, "-filter_complex",
     "".join(labels) + f"concat=n={len(clips)}:v=1:a=1[v][a]",
     "-map", "[v]", "-map", "[a]", *VENC, *AENC, "-movflags", "+faststart", final])
print(f"built {final}  {dur(final):.1f}s")
