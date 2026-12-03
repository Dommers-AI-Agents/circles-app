#!/usr/bin/env python3
"""build_ig.py — Instagram cut (1080x1920, ~40 s) of the fishing-holes video, plus
how a bass-fishing creator shares the circle: copy the link, put it on an
Instagram story as a link sticker, followers tap it and see every spot
(Wes, 2026-12-03: "Short clip I can post on instagram. And show how a bass
fisherman influencer could share that circle of fishing holes on their
instagram feed").

Reuses the takes in raw/ and the piece helpers of build.py. Feed captions on
Instagram can't hold a tappable link, so the share is shown the way creators
do it: a story link sticker. The story is a plain mock-up (no Instagram logo
or screens): a lake photo, the creator's handle, the sticker.

    cd beats_ig && /tmp/fish-venv/bin/python gen.py
    python3 build_ig.py        # out/favcircles-fishing-holes-ig.mp4
"""
import html, os, subprocess

DIR = os.path.dirname(os.path.abspath(__file__))
src = open(f"{DIR}/build.py").read()
exec(src[:src.index("clips = []")], globals())  # same folder, so its DIR/RAW/OUT match
# build.py's helpers render pieces at 1080x2346; the Instagram frame is 1080x1920
IH = 1920
IG_BEATS = f"{DIR}/beats_ig"
HANDLE = "samcarter_bass"          # the demo account's name, as a creator handle

# step, caption, crop top (px of the 2346 frame), pieces
STEPS_IG = [
    ("i1", "Drop a pin on your fishing hole", 0, [
        ("play", "pin1", 12.8, 14.2),
        ("tap", "pin1", 14.2, ("ring", 132, 449), 1.2),
        ("play", "pin1", 14.4, 16.6),
        ("play", "pin1", 18.4, 20.5)]),
    ("i2", "Name it", 0, [
        ("play", "pin1", 24.0, 31.5, None, 2.5)]),
    ("i3", "Private note: only you see it", 0, [
        ("tap", "pin1", 41.7, ROW(459, 60), 0.6),
        ("play", "pin1", 41.9, 45.8, None, 2.0)]),
    ("i4", "Every spot, one circle", 426, [
        ("tap", "pin1", 47.5, ROW(836, 56), 0.6),
        ("play", "rate1", 4.6, 9.5, None, 1.6),
        ("play", "share", 0.6, 4.8)]),
    ("i5", "Share → copy the link", 0, [
        ("tap", "share", 15.3, ("ring", 396.6, 84), 0.8),
        ("play", "share", 15.5, 17.0),
        ("tap", "share", 19.7, ("row", 300, 92, 230, 44), 0.8),
        ("play", "share", 23.4, 25.0),
        ("tap", "share", 29.2, ("ring", 76, 350), 0.8)]),
]

STORY_CSS = """*{margin:0;padding:0;box-sizing:border-box}
html,body{width:1080px;height:1920px;overflow:hidden;font-family:%s}
.bg{position:absolute;inset:0;background:url('file://%s') center/cover}
.shade{position:absolute;inset:0;background:linear-gradient(rgba(0,0,0,.55),rgba(0,0,0,0) 22%%,rgba(0,0,0,0) 70%%,rgba(0,0,0,.45))}
.bar{position:absolute;top:70px;left:30px;right:30px;height:6px;border-radius:3px;background:rgba(255,255,255,.4)}
.bar i{display:block;width:38%%;height:100%%;border-radius:3px;background:#fff}
.who{position:absolute;top:110px;left:36px;display:flex;align-items:center;gap:22px;color:#fff;font-size:40px;font-weight:600}
.av{width:86px;height:86px;border-radius:50%%;background:#c98b6b;display:flex;align-items:center;justify-content:center;font-size:36px;border:4px solid #fff}
.who span{opacity:.75;font-weight:400}
.t{position:absolute;top:470px;left:60px;right:60px;text-align:center;color:#fff;font-size:84px;font-weight:800;line-height:1.15;text-shadow:0 4px 24px rgba(0,0,0,.6)}
.s{position:absolute;top:760px;left:0;right:0;text-align:center;color:#fff;font-size:52px;font-weight:600;text-shadow:0 3px 18px rgba(0,0,0,.6)}
.k{position:absolute;top:1150px;left:50%%;transform:translateX(-50%%) rotate(-3deg);background:#fff;color:#2f6fed;font-size:58px;font-weight:800;
padding:30px 50px;border-radius:26px;display:flex;align-items:center;gap:22px;box-shadow:0 12px 40px rgba(0,0,0,.35);white-space:nowrap}
.k svg{width:58px;height:58px}
.m{position:absolute;left:%dpx;top:%dpx;width:%dpx;height:%dpx;border-radius:40px;border:10px solid #F46036;
box-shadow:0 0 0 6px rgba(255,255,255,.9),0 0 46px 10px rgba(244,96,54,.65)}"""
LINK_SVG = ('<svg viewBox="0 0 24 24" fill="none" stroke="#2f6fed" stroke-width="2.6" stroke-linecap="round">'
            '<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/></svg>')
STICKER_BOX = (190, 1110, 700, 200)   # left, top, width, height of the ring around the sticker


def render_ig(name, body, css):
    page, png = f"{CAPS}/{name}.html", f"{CAPS}/{name}.png"
    open(page, "w").write(f"<!doctype html><meta charset=utf8><style>{css}</style>{body}")
    subprocess.run([CHROME, "--headless", "--disable-gpu", "--hide-scrollbars", f"--screenshot={png}",
                    f"--window-size={W},{IH}", "--default-background-color=00000000", f"file://{page}"],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return png


def story_png(name, sticker, ring):
    css = STORY_CSS % (FONT, f"{RAW}/lake-cover.jpg", *STICKER_BOX)
    body = ('<div class=bg></div><div class=shade></div><div class=bar><i></i></div>'
            f'<div class=who><div class=av>SC</div>{HANDLE} <span>now</span></div>'
            '<div class=t>My Lake Norman<br>bass spots \U0001F3A3</div><div class=s>Tap the link \U0001F447</div>'
            + (f'<div class=k>{LINK_SVG}MY FISHING HOLES</div>' if sticker else '')
            + ('<div class=m></div>' if ring else ''))
    return render_ig(name, body, css)


def still(png, secs, out, fade_from=None):
    """A still for `secs`; with fade_from, it fades in over that still."""
    if fade_from:
        run(["ffmpeg", "-y", "-v", "error", "-loop", "1", "-t", f"{secs:.2f}", "-framerate", "30", "-i", fade_from,
             "-loop", "1", "-t", f"{secs:.2f}", "-framerate", "30", "-i", png, "-filter_complex",
             "[1:v]format=rgba,fade=t=in:st=0.15:d=0.35:alpha=1[o];[0:v][o]overlay=0:0,format=yuv420p[v]",
             "-map", "[v]", "-t", f"{secs:.2f}", *VENC, out])
    else:
        run(["ffmpeg", "-y", "-v", "error", "-loop", "1", "-t", f"{secs:.2f}", "-framerate", "30", "-i", png,
             "-vf", "format=yuv420p", "-t", f"{secs:.2f}", *VENC, out])
    return out


IG_CAP_CSS = CAP_CSS.replace(f"height:{H}px", f"height:{IH}px").replace("margin-bottom:250px", "margin-bottom:210px")


def finish(name, caption, silent, mp3, out, crop_top=None):
    """Crop a 1080x2346 step to 1920 (or take a 1920 one as is), caption it, lay the voice on."""
    speech, shown = dur(mp3), dur(silent)
    length = max(shown, speech + 0.8)
    pad = length - shown
    cap_png = render_ig(f"igcap_{name}", f"<div class=cap>{html.escape(caption)}</div>", IG_CAP_CSS)
    crop = "" if crop_top is None else f"crop={W}:{IH}:0:{crop_top},"
    v0 = f"[0:v]{crop}tpad=stop_mode=clone:stop_duration={max(pad, 0):.2f}[v0]"
    cap_end = length - 0.25
    run(["ffmpeg", "-y", "-v", "error", "-i", silent, "-i", mp3,
         "-loop", "1", "-t", f"{length:.2f}", "-framerate", "30", "-i", cap_png,
         "-filter_complex",
         f"{v0};[2:v]format=rgba,fade=t=in:st=0.1:d=0.2:alpha=1,fade=t=out:st={cap_end - 0.25:.2f}:d=0.25:alpha=1[cap];"
         f"[v0][cap]overlay=0:0:enable='between(t,0.1,{cap_end:.2f})'[v];[1:a]adelay=200|200,apad,{AUDIO}[a]",
         "-map", "[v]", "-map", "[a]", "-t", f"{length:.2f}", *VENC, *AENC, out])
    print(f"{name:4s} {length:5.1f}s  speech {speech:.1f}s  picture {shown:.1f}s")
    return out


clips = []
for name, caption, crop_top, pieces in STEPS_IG:
    parts = [piece(f"ig_{name}_{j}", p) for j, p in enumerate(pieces)]
    silent = f"{OUT}/igs_{name}.mp4"
    concat(parts, silent, False)
    clips.append(finish(name, caption, silent, f"{IG_BEATS}/{name}.mp3", f"{OUT}/igc_{name}.mp4", crop_top))

# The creator's story: the photo, the link sticker going on, the tap
a = story_png("story_a", False, False)
b = story_png("story_b", True, False)
c = story_png("story_c", True, True)
parts = [still(a, 1.3, f"{OUT}/igst_a.mp4"), still(b, 2.4, f"{OUT}/igst_b.mp4", fade_from=a),
         still(c, 1.2, f"{OUT}/igst_c.mp4", fade_from=b)]
concat(parts, f"{OUT}/igs_i6.mp4", False)
clips.append(finish("i6", "Story → link sticker", f"{OUT}/igs_i6.mp4", f"{IG_BEATS}/i6.mp3", f"{OUT}/igc_i6.mp4"))

# What a follower gets: the circle's page, every spot
secs, y0, y1 = 5.5, 0, 880
y = f"if(lt(t,1.2),{y0},if(gt(t,{secs - 1.0:.2f}),{y1},{y0}+({y1}-{y0})*(t-1.2)/{secs - 2.2:.2f}))"
run(["ffmpeg", "-y", "-v", "error", "-loop", "1", "-framerate", "30", "-t", f"{secs:.2f}", "-i", f"{RAW}/buddy.png",
     "-vf", f"crop={W}:{IH}:0:'{y}',format=yuv420p", "-an", "-t", f"{secs:.2f}", *VENC, f"{OUT}/igs_i7.mp4"])
clips.append(finish("i7", "Followers tap → every spot", f"{OUT}/igs_i7.mp4", f"{IG_BEATS}/i7.mp3", f"{OUT}/igc_i7.mp4"))

# End card over the last story frame
card = render_ig("igcard", f'<div class=card>{LOGO}<p class=tag>Your fishing holes.<br>One map. Share it.</p>'
                 '<div class=note><div class=pill>Free on the App Store</div></div></div>',
                 CARD_CSS.replace(f"height:{H}px", f"height:{IH}px"))
card_clip(c, card, f"{IG_BEATS}/i8.mp3", f"{OUT}/igc_i8.mp4", 0.4, 1.6, False)
clips.append(f"{OUT}/igc_i8.mp4")

final = f"{OUT}/favcircles-fishing-holes-ig.mp4"
concat(clips, final, True)
print(f"built {final}  {dur(final):.1f}s")
