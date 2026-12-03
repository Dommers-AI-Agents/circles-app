#!/usr/bin/env python3
"""build.py — "Your store's own app, inside FavCircles" Instagram Reel (1080x1920).

Wes, 2026-12-03: "create one showing the mini app widget for a store and its
benefits." Real footage of the KnightATV store widget from the KnightATV how-to
takes (../store-page-tutorial-knightatv/raw, filmed on the demo account, live
store left unchanged). Narration beats/*.mp3 (beats/gen.py, Ava).

    python3 build.py      # out/favcircles-store-widget-reel.mp4
"""
import html, os, subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
TAKES = os.path.join(HERE, "..", "store-page-tutorial-knightatv", "raw")
OUT, BEATS, CAPS = f"{HERE}/out", f"{HERE}/beats", f"{HERE}/out/caps"
os.makedirs(CAPS, exist_ok=True)
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
FONT = '-apple-system,"SF Pro Display","Helvetica Neue",Arial,sans-serif'
W, H, TOP = 1080, 1920, 213        # the 1080x2346 takes, cropped to 9:16
VENC = ["-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p", "-r", "30"]
AENC = ["-c:a", "aac", "-b:a", "192k", "-ar", "48000"]
AUDIO = "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo"

# beat, caption, pieces (take, from, to)
STEPS = [
    ("w1", "Your store's own app, inside FavCircles", [("cust", 2.0, 9.5)]),
    ("w2", "Pinned to their app icon: one tap to you", [("cust2", 0.5, 5.5)]),
    ("w4", "Your riding spots, right where they log a ride", [("cust2", 13.5, 20.5)]),
    ("w5", "Where to find you", [("cust2", 26.4, 32.6)]),
    ("w6", "Rider builds: their machines on your wall", [("cust", 24.0, 30.0)]),
    ("w7", "You choose what it shows", [("widget", 29.0, 37.0)]),
]


def run(args):
    subprocess.run(args, check=True)


def dur(path):
    return float(subprocess.check_output(["ffprobe", "-v", "quiet", "-show_entries", "format=duration",
                                          "-of", "csv=p=0", path]).strip())


def render(name, body, css):
    page, png = f"{CAPS}/{name}.html", f"{CAPS}/{name}.png"
    open(page, "w").write(f"<!doctype html><meta charset=utf8><style>{css}</style>{body}")
    run([CHROME, "--headless", "--disable-gpu", "--hide-scrollbars", f"--screenshot={png}", f"--window-size={W},{H}",
         "--default-background-color=00000000", f"file://{page}"])
    return png


CAP_CSS = f"""*{{margin:0;padding:0;box-sizing:border-box}}html,body{{width:{W}px;height:{H}px;background:transparent}}
body{{font-family:{FONT};display:flex;align-items:flex-end;justify-content:center}}
.cap{{margin-bottom:220px;background:rgba(14,42,71,.94);color:#fff;font-size:56px;font-weight:800;padding:30px 50px;
border-radius:28px;border:2px solid rgba(215,38,61,.7);max-width:960px;text-align:center;line-height:1.25;box-shadow:0 10px 40px rgba(0,0,0,.4)}}"""
CARD_CSS = f"""*{{margin:0;padding:0;box-sizing:border-box}}html,body{{width:{W}px;height:{H}px;font-family:{FONT};color:#fff}}
body{{background:linear-gradient(160deg,#0E2A47,#1d4f7d);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}}
.dots{{display:grid;grid-template-columns:110px 110px;gap:24px;margin-bottom:56px}}.dots i{{width:110px;height:110px;border-radius:50%;display:block}}
.b{{background:#3B8BD6}}.t{{background:#4FD1C5}}h1{{font-size:132px;font-weight:800;letter-spacing:-3px}}h1 span{{color:#4FD1C5}}
p{{font-size:62px;font-weight:700;margin-top:40px;line-height:1.25}}.pill{{margin-top:70px;background:#fff;color:#0E2A47;font-size:48px;
font-weight:800;padding:26px 54px;border-radius:999px}}.sub{{margin-top:30px;font-size:42px;opacity:.9}}"""


def step(i, name, caption, pieces):
    parts = []
    for j, (take, a, b) in enumerate(pieces):
        p = f"{OUT}/p_{name}_{j}.mp4"
        run(["ffmpeg", "-y", "-v", "error", "-i", f"{TAKES}/{take}.mp4", "-vf",
             f"fps=30,trim={a:.2f}:{b:.2f},setpts=PTS-STARTPTS,scale={W}:2346,crop={W}:{H}:0:{TOP}", "-an", *VENC, p])
        parts.append(p)
    silent = f"{OUT}/s_{name}.mp4"
    run(["ffmpeg", "-y", "-v", "error", *sum((["-i", p] for p in parts), []), "-filter_complex",
         "".join(f"[{k}:v]" for k in range(len(parts))) + f"concat=n={len(parts)}:v=1:a=0[v]", "-map", "[v]", *VENC, silent])
    mp3 = f"{BEATS}/{name}.mp3"
    length = max(dur(silent), dur(mp3) + 0.7)
    cap = render(f"cap_{name}", f"<div class=cap>{html.escape(caption)}</div>", CAP_CSS)
    out = f"{OUT}/c_{i:02d}_{name}.mp4"
    run(["ffmpeg", "-y", "-v", "error", "-i", silent, "-i", mp3, "-loop", "1", "-t", f"{length:.2f}", "-framerate", "30", "-i", cap,
         "-filter_complex", f"[0:v]tpad=stop_mode=clone:stop_duration=10[v0];[2:v]format=rgba,fade=t=in:st=0.1:d=0.2:alpha=1[c];"
         f"[v0][c]overlay=0:0[v];[1:a]adelay=200|200,apad,{AUDIO}[a]",
         "-map", "[v]", "-map", "[a]", "-t", f"{length:.2f}", *VENC, *AENC, out])
    print(f"{name} {length:.1f}s")
    return out


clips = [step(i, *s) for i, s in enumerate(STEPS)]
card = render("end", '<div class=dots><i class=b></i><i class=t></i><i class=t></i><i class=b></i></div>'
          '<h1><span>Fav</span>Circles</h1><p>Your store\'s own app,<br>without building one</p>'
          '<div class=pill>Me → My Storefront → Your store widget</div><div class=sub>Free to try for 90 days</div>', CARD_CSS)
d = dur(f"{BEATS}/w8.mp3") + 1.8
end = f"{OUT}/c_99_end.mp4"
run(["ffmpeg", "-y", "-v", "error", "-loop", "1", "-t", f"{d:.2f}", "-framerate", "30", "-i", card, "-i", f"{BEATS}/w8.mp3",
     "-filter_complex", f"[0:v]format=yuv420p,fade=t=in:st=0:d=0.4[v];[1:a]adelay=400|400,apad,{AUDIO}[a]",
     "-map", "[v]", "-map", "[a]", "-t", f"{d:.2f}", *VENC, *AENC, end])
clips.append(end)
final = f"{OUT}/favcircles-store-widget-reel.mp4"
run(["ffmpeg", "-y", "-v", "error", *sum((["-i", c] for c in clips), []), "-filter_complex",
     "".join(f"[{k}:v][{k}:a]" for k in range(len(clips))) + f"concat=n={len(clips)}:v=1:a=1[v][a]",
     "-map", "[v]", "-map", "[a]", *VENC, *AENC, "-movflags", "+faststart", final])
print(f"built {final} {dur(final):.1f}s")
