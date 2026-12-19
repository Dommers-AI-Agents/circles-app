#!/usr/bin/env python3
"""build.py — two short vertical videos (1080x1920, Instagram + website), 2026-12-19.

Wes: "I just saw this fb post. Pat said their favorite bar but who knows what
bar. I found it in the comments. Then I added it to my want to go circle…
Make a short video showing this process. Go slow on the long press… perhaps
showing how you can share the place on fb… Then create another separate video
showing how you can do the same thing from google or Apple Maps (use google)"
— stopping at the FavCircles save card.

    python3 build.py friend   # out/favcircles-friend-post-to-map.mp4
    python3 build.py google   # out/favcircles-save-from-google-maps.mp4

Real app on the demo simulator (demo account Sam Carter) for every app shot.
Drawn: the friend's post (a made-up friend, a CC BY-SA photo of the bar by
StellarD on Wikimedia Commons, credited on screen) and "your post" showing the
place link's real preview (its photo, title and address). No Facebook logo or
screens; no real people.
Google Maps is the real Google Maps web page in Safari (the simulator has no
Google Maps app); its Share opens the same iOS share sheet and FavCircles card.
"""
import html, os, sys, subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(HERE, "..", "fishing-holes", "build.py")).read()
exec(src[:src.index("clips = []")], globals())
OUT, RAW, BEATS = f"{HERE}/out", f"{HERE}/raw", f"{HERE}/beats"
CAPS = f"{OUT}/caps"
os.makedirs(CAPS, exist_ok=True)
IH = 1920
which = sys.argv[1] if len(sys.argv) > 1 else "friend"

# step, caption, crop top (px of the 2346 frame) or None for a 1920 still clip, pieces
FRIEND = [
    ("a1", "Saw a friend's favorite spot?", None, [("still", "post", 2.0), ("still", "post_ring", 3.0)]),
    ("a2", "Press and hold the FavCircles icon", 100, [
        ("tap", "icon_press", 2.0, ("ring", 370, 241), 3.0),
        ("play", "icon_press", 4.6, 6.3, None, 0.5),
        ("tap", "icon_go", 2.0, ("row", 285, 510, 250, 60), 2.2),
        ("play", "icon_go", 11.6, 12.4)]),
    ("a3", "Search its name and pick it", 0, [
        ("tap", "icon_go", 12.3, ("row", 220, 223, 392, 58), 1.2),
        ("play", "icon_go", 12.5, 17.5),
        ("tap", "icon_go", 18.6, ("row", 220, 287, 400, 60), 1.6),
        ("play", "icon_go", 19.6, 22.5)]),
    ("a4", "Choose its circle: Want to go", 213, [
        ("tap", "icon_go", 25.4, ("row", 220, 421, 392, 72), 1.2),
        ("play", "icon_go", 26.0, 29.5),
        ("tap", "icon_go", 29.8, ("row", 220, 844, 400, 60), 1.3),
        ("play", "icon_go", 30.4, 33.5)]),
    ("a5", "A private note, just for you", 426, [
        ("tap", "icon_go", 34.0, ("row", 220, 750, 400, 58), 1.0),
        ("play", "icon_go", 34.4, 39.5, None, 1.3),
        ("tap", "icon_go", 41.8, ("row", 220, 836, 400, 56), 1.0),
        ("play", "icon_go", 42.2, 44.5)]),
    ("a6", "It's on your map", 213, [
        ("tap", "icon_go", 46.8, ("ring", 360, 794), 0.8),
        ("play", "icon_go", 47.4, 54.8)]),
    ("a7", "Share it: Send a Link", 0, [
        ("tap", "fp_share", 4.0, ("ring", 340, 84), 1.2),
        ("play", "fp_share", 5.6, 7.8),
        ("tap", "fp_share", 8.6, ("row", 290, 135, 230, 44), 1.2),
        ("play", "fp_share", 10.5, 14.5),
        ("still", "yourpost", 4.0)]),
]
GOOGLE = [
    ("b1", "In Google Maps, tap Share", 0, [
        ("play", "gmaps2", 1.0, 5.0),
        ("play", "gmaps2", 5.0, 7.2),
        ("tap", "gmaps2", 8.8, ("row", 366, 696, 106, 50), 1.5),
        ("play", "gmaps2", 9.3, 12.0)]),
    ("b2", "Pick FavCircles", 0, [
        ("tap", "gmaps2", 15.8, ("ring", 266, 740), 1.5),
        ("play", "gmaps2", 16.4, 18.6)]),
    ("b3", "Choose your circle and Save", 0, [
        ("play", "gmaps2", 18.6, 23.4),
        ("tap", "gmaps2", 23.7, ("row", 220, 630, 330, 50), 1.2),
        ("play", "gmaps2", 24.2, 26.6)]),
    ("b4", "Done: it's on your map", 0, [
        ("play", "gmaps2", 26.6, 31.5)]),
]

POST_CSS = f"""*{{margin:0;padding:0;box-sizing:border-box}}html,body{{width:1080px;height:1920px;font-family:{FONT};background:#fff;color:#1c1e21}}
.top{{height:150px;display:flex;align-items:flex-end;justify-content:center;padding-bottom:26px;font-size:44px;font-weight:700;border-bottom:2px solid #e4e6eb}}
.who{{display:flex;align-items:center;gap:26px;padding:40px 44px 20px}}.av{{width:110px;height:110px;border-radius:50%;background:#e0c3a8;
display:flex;align-items:center;justify-content:center;font-size:46px;font-weight:800;color:#5b3a1e}}
.name{{font-size:44px;font-weight:700}}.time{{font-size:34px;color:#65676b;margin-top:4px}}.txt{{font-size:50px;padding:10px 44px 30px}}
.photo{{width:1080px;height:760px;background:url('file://{RAW}/post-photo.jpg') center/cover;position:relative}}
.credit{{position:absolute;right:14px;bottom:10px;font-size:22px;color:#fff;background:rgba(0,0,0,.45);padding:4px 10px;border-radius:8px}}
.stats{{display:flex;gap:60px;padding:28px 44px;font-size:38px;color:#65676b;border-bottom:2px solid #e4e6eb}}
.c{{display:flex;gap:22px;padding:26px 44px 0}}.cav{{width:84px;height:84px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:36px}}
.bub{{background:#f0f2f5;border-radius:34px;padding:18px 28px;font-size:40px;line-height:1.3}}.bub b{{display:block;font-size:34px}}
.ring .bub{{outline:10px solid #F46036;box-shadow:0 0 0 16px rgba(255,255,255,.9),0 0 46px 10px rgba(244,96,54,.65)}}
.card{{margin:10px 44px 0;border:2px solid #dadde1;border-radius:18px;overflow:hidden}}.ci{{height:620px;background:url('file://{RAW}/card-photo.jpg') center/cover}}
.cb{{background:#f0f2f5;padding:24px 30px}}.dom{{font-size:30px;color:#65676b;letter-spacing:1px}}.ct{{font-size:44px;font-weight:700;margin-top:6px}}
.cd{{font-size:32px;color:#65676b;margin-top:6px}}"""


def post_png(name, ring):
    body = ('<div class=top>Friend\'s post</div><div class=who><div class=av>JR</div><div><div class=name>Jamie R.</div>'
            '<div class=time>Dec 10 · 🌐</div></div></div><div class=txt>Our favorite bar in València 🍸</div>'
            '<div class=photo><div class=credit>Photo: StellarD, CC BY-SA 4.0, Wikimedia Commons</div></div>'
            '<div class=stats><span>👍 40</span><span>💬 18 comments</span></div>'
            '<div class=c><div class=cav style="background:#c7dcf5;color:#1d4f7d">L</div><div class=bub><b>Lisa</b>Wait, which bar is this?? 😍</div></div>'
            f'<div class="c{" ring" if ring else ""}"><div class=cav style="background:#e0c3a8;color:#5b3a1e">JR</div>'
            '<div class=bub><b>Jamie R.</b>Café de las Horas! Sit inside under the starry ceiling ✨</div></div>')
    return render_ig(name, body, POST_CSS)


def yourpost_png():
    body = ('<div class=top>Your post</div><div class=who><div class=av style="background:#c98b6b;color:#fff">SC</div><div>'
            '<div class=name>Sam Carter</div><div class=time>Just now · 🌐</div></div></div>'
            '<div class=txt>Adding this to our Want to go list 😍</div>'
            '<div class=card><div class=ci></div><div class=cb><div class=dom>PLACES.FAVCIRCLES.COM</div>'
            '<div class=ct>Café de Las Horas on FavCircles</div><div class=cd>1 Carrer del Conte d\'Almodóvar, 46003 València</div></div></div>')
    return render_ig("yourpost", body, POST_CSS)


def render_ig(name, body, css, transparent=False):
    page, png = f"{CAPS}/{name}.html", f"{CAPS}/{name}.png"
    open(page, "w").write(f"<!doctype html><meta charset=utf8><style>{css}</style>{body}")
    clear = ["--default-background-color=00000000"] if transparent else []
    subprocess.run([CHROME, "--headless", "--disable-gpu", "--hide-scrollbars", "--allow-file-access-from-files", *clear,
                    f"--screenshot={png}", f"--window-size={W},{IH}", f"file://{page}"],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return png


STILLS = {}


def still_clip(tag, png, secs, crop_top):
    """A 1920 still, or a 1920 still padded to 2346 so it crops like the footage."""
    out = f"{OUT}/p_{tag}.mp4"
    pad = "" if crop_top is None else f",pad={W}:2346:0:{crop_top}:white"
    run(["ffmpeg", "-y", "-v", "error", "-loop", "1", "-framerate", "30", "-t", f"{secs:.2f}", "-i", png,
         "-vf", f"scale={W}:{IH}{pad},format=yuv420p", "-t", f"{secs:.2f}", *VENC, out])
    return out


IG_CAP_CSS = CAP_CSS.replace(f"height:{H}px", f"height:{IH}px").replace("margin-bottom:250px", "margin-bottom:190px")
# Steps whose taps are low on the screen get the caption at the top instead
TOP_CAPTION = {"a1", "a4", "a5", "a6", "b1", "b2"}
IG_CAP_TOP_CSS = IG_CAP_CSS.replace("align-items:flex-end", "align-items:flex-start").replace("margin-bottom:190px", "margin-top:200px")
# Below a centered card (the share extension): under it, not over its buttons
LOW_CAPTION = {"b3", "b4"}
IG_CAP_LOW_CSS = IG_CAP_CSS.replace("margin-bottom:190px", "margin-bottom:60px")


def step(name, caption, crop_top, pieces):
    parts = []
    for j, p in enumerate(pieces):
        if p[0] == "still":
            parts.append(still_clip(f"{name}_{j}", STILLS[p[1]], p[2], crop_top))
        else:
            parts.append(piece(f"{name}_{j}", p))
    silent = f"{OUT}/s_{name}.mp4"
    concat(parts, silent, False)
    mp3 = f"{BEATS}/{name}.mp3"
    length = max(dur(silent), dur(mp3) + 0.8)
    cap = render_ig(f"cap_{name}", f"<div class=cap>{html.escape(caption)}</div>",
                    IG_CAP_TOP_CSS if name in TOP_CAPTION else IG_CAP_LOW_CSS if name in LOW_CAPTION else IG_CAP_CSS,
                    transparent=True)
    crop = "" if crop_top is None else f"crop={W}:{IH}:0:{crop_top},"
    out = f"{OUT}/c_{name}.mp4"
    run(["ffmpeg", "-y", "-v", "error", "-i", silent, "-i", mp3, "-loop", "1", "-t", f"{length:.2f}", "-framerate", "30", "-i", cap,
         "-filter_complex",
         f"[0:v]{crop}tpad=stop_mode=clone:stop_duration=20[v0];[2:v]format=rgba,fade=t=in:st=0.1:d=0.2:alpha=1[c];"
         f"[v0][c]overlay=0:0[v];[1:a]adelay=200|200,apad,{AUDIO}[a]",
         "-map", "[v]", "-map", "[a]", "-t", f"{length:.2f}", *VENC, *AENC, out])
    print(f"{name} {length:.1f}s")
    return out


if which == "friend":
    STILLS["post"] = post_png("post", False)
    STILLS["post_ring"] = post_png("post_ring", True)
    STILLS["yourpost"] = yourpost_png()
steps = FRIEND if which == "friend" else GOOGLE
clips = [step(*s) for s in steps]
end_png = render_ig(f"end_{which}", f'<div class=card>{LOGO}<p class=tag>Never forget<br>a place.</p>'
                    '<div class=note><div class=pill>Free on the App Store</div></div></div>',
                    CARD_CSS.replace(f"height:{H}px", f"height:{IH}px"), transparent=True)
last = f"{OUT}/last_{which}.png"
run(["ffmpeg", "-y", "-v", "error", "-sseof", "-0.2", "-i", clips[-1], "-frames:v", "1", last])
card_clip(last, end_png, f"{BEATS}/{which}_end.mp3", f"{OUT}/c_end_{which}.mp4", 0.4, 1.6, False)
final = f"{OUT}/favcircles-{'friend-post-to-map' if which == 'friend' else 'save-from-google-maps'}.mp4"
concat(clips + [f"{OUT}/c_end_{which}.mp4"], final, True)
print(f"built {final} {dur(final):.1f}s")
