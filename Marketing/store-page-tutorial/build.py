#!/usr/bin/env python3
"""build.py — "Manage your store page and store widget" (store owners, 2026-12).

Inputs: raw/<take>.mp4 (one simulator recording per screen, filmed with the
ShortcutDemoUITests servant) and beats/*.mp3/*.txt (beats/gen.py, edge-tts Ava).
Each step is one clip: its piece of a take, sped up just enough to fit its
narration, with a short caption. Brand cards open and close it.
Output: out/favcircles-store-page.mp4 (1080x2346, H.264/AAC).
"""
import html, os, subprocess

DIR = os.path.dirname(os.path.abspath(__file__))
OUT, RAW, BEATS = f"{DIR}/out", f"{DIR}/raw", f"{DIR}/beats"
CAPS = f"{OUT}/caps"
os.makedirs(CAPS, exist_ok=True)
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
FONT = '-apple-system,"SF Pro Display","Helvetica Neue",Arial,sans-serif'
W, H = 1080, 2346

# step, take, from, to (seconds in the take), caption
STEPS = [
    ("open",    "open",    4.8, 17.6, "Me → My Storefront"),
    ("details", "details", 4.4, 10.3, "Store details"),
    ("hours",   "hours",   4.6, 10.0, "Opening hours"),
    ("photos",  "photos",  4.4,  9.8, "Photos: the first is your cover"),
    ("buttons", "buttons", 4.4, 10.8, "Buttons customers tap"),
    ("view",    "view",    4.6, 20.6, "See what customers see"),
    ("widget1", "widget",  5.0, 31.6, "Your store widget"),
    ("widget2", "widget", 34.0, 42.2, "Choose what it shows"),
    ("cust",    "cust",    4.6, 23.8, "What your customers get"),
]
MAX_SPEED = 1.8


def run(args):
    subprocess.run(args, check=True)


def dur(path):
    return float(subprocess.check_output(
        ["ffprobe", "-v", "quiet", "-show_entries", "format=duration", "-of", "csv=p=0", path]).strip())


def render(name, body, css):
    page, png = f"{CAPS}/{name}.html", f"{CAPS}/{name}.png"
    open(page, "w").write(f"<!doctype html><meta charset=utf8><style>{css}</style>{body}")
    subprocess.run([CHROME, "--headless", "--disable-gpu", "--hide-scrollbars", f"--screenshot={png}",
                    f"--window-size={W},{H}", "--default-background-color=00000000", f"file://{page}"],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return png


CAP_CSS = """*{margin:0;padding:0;box-sizing:border-box}
html,body{width:%dpx;height:%dpx;background:transparent}
body{font-family:%s;display:flex;align-items:flex-end;justify-content:center}
.cap{margin-bottom:250px;background:rgba(14,42,71,.94);color:#fff;font-size:54px;
font-weight:700;padding:30px 54px;border-radius:28px;border:2px solid rgba(79,209,197,.55);
max-width:960px;text-align:center;line-height:1.3;box-shadow:0 10px 40px rgba(0,0,0,.4)}""" % (W, H, FONT)

CARD_CSS = """*{margin:0;padding:0;box-sizing:border-box}
html,body{width:%dpx;height:%dpx;background:rgba(6,14,26,.62)}
body{font-family:%s;display:flex;align-items:center;justify-content:center;color:#fff;text-align:center}
.card{width:920px;background:rgba(14,42,71,.96);border-radius:48px;padding:96px 56px 100px;
box-shadow:0 34px 100px rgba(0,0,0,.6);border:2px solid rgba(79,209,197,.28)}
.dots{display:grid;grid-template-columns:118px 118px;gap:26px;justify-content:center;margin-bottom:64px}
.dots i{width:118px;height:118px;border-radius:50%%;display:block}
.b{background:#3B8BD6}.t{background:#4FD1C5}
h1{font-size:150px;font-weight:800;letter-spacing:-3px;line-height:1}
h1 span{color:#4FD1C5}
p.tag{font-size:62px;font-weight:600;margin-top:38px;line-height:1.3;opacity:.96}
.note{margin-top:90px;display:flex;flex-direction:column;align-items:center;gap:26px}
.pill{background:#fff;color:#0E2A47;font-size:52px;font-weight:800;padding:28px 60px;border-radius:999px}
.sub{font-size:48px;font-weight:600;opacity:.92}""" % (W, H, FONT)
LOGO = '<div class=dots><i class=b></i><i class=t></i><i class=t></i><i class=b></i></div><h1><span>Fav</span>Circles</h1>'

AUDIO = "aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo"
VENC = ["-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p", "-r", "30"]
AENC = ["-c:a", "aac", "-b:a", "192k"]


def still(take, at, out):
    run(["ffmpeg", "-y", "-v", "error", "-ss", f"{at:.2f}", "-i", f"{RAW}/{take}.mp4",
         "-vf", f"scale={W}:{H}", "-frames:v", "1", out])


def card_clip(bg, png, mp3, out, lead, tail, reveal):
    d = dur(mp3) + lead + tail
    ms = int(lead * 1000)
    ov = (f"[1:v]format=rgba,fade=t=out:st={d - 1.0:.2f}:d=0.6:alpha=1[ov]" if reveal
          else "[1:v]format=rgba,fade=t=in:st=0:d=0.6:alpha=1[ov]")
    post = "" if reveal else f",fade=t=out:st={d - 0.6:.2f}:d=0.6"
    run(["ffmpeg", "-y", "-v", "error",
         "-loop", "1", "-t", f"{d:.2f}", "-framerate", "30", "-i", bg,
         "-loop", "1", "-t", f"{d:.2f}", "-framerate", "30", "-i", png, "-i", mp3,
         "-filter_complex", f"{ov};[0:v][ov]overlay=0:0{post}[v];[2:a]adelay={ms}|{ms},apad,{AUDIO}[a]",
         "-map", "[v]", "-map", "[a]", "-t", f"{d:.2f}", *VENC, *AENC, out])


still("open", STEPS[0][2], f"{OUT}/first.png")
still("cust", STEPS[-1][3] - 0.3, f"{OUT}/last.png")
intro = render("intro", f'<div class=card>{LOGO}<p class=tag>Your store page<br>and your store widget</p>'
               '<div class=note><div class=sub>A one-minute guide for store owners</div></div></div>', CARD_CSS)
outro = render("outro", f'<div class=card>{LOGO}<p class=tag>Change it once.<br>It shows everywhere.</p>'
               '<div class=note><div class=pill>Me → My Storefront</div>'
               '<div class=sub>In the app and on your store\'s website</div></div></div>', CARD_CSS)
card_clip(f"{OUT}/first.png", intro, f"{BEATS}/s00.mp3", f"{OUT}/c_intro.mp4", 0.5, 1.2, True)
card_clip(f"{OUT}/last.png", outro, f"{BEATS}/s99.mp3", f"{OUT}/c_outro.mp4", 0.7, 2.0, False)

clips = [f"{OUT}/c_intro.mp4"]
for i, (name, take, a, b, caption) in enumerate(STEPS):
    mp3 = f"{BEATS}/{name}.mp3"
    speech = dur(mp3)
    length = speech + 1.3                       # the clip is as long as its narration needs
    footage = b - a
    speed = min(MAX_SPEED, max(1.0, footage / length))
    shown = footage / speed
    length = max(length, shown)
    pad = max(0.0, length - shown)
    cap_png = render(name, f"<div class=cap>{html.escape(caption)}</div>", CAP_CSS)
    vf = f"trim={a:.2f}:{b:.2f},setpts=(PTS-STARTPTS)/{speed:.4f},fps=30,scale={W}:{H}"
    if pad > 0:
        vf += f",tpad=stop_mode=clone:stop_duration={pad:.2f}"
    out = f"{OUT}/c_{i:02d}_{name}.mp4"
    cap_end = length - 0.3
    run(["ffmpeg", "-y", "-v", "error", "-i", f"{RAW}/{take}.mp4", "-i", mp3,
         "-loop", "1", "-t", f"{length:.2f}", "-framerate", "30", "-i", cap_png,
         "-filter_complex",
         f"[0:v]{vf}[v0];[2:v]format=rgba,fade=t=in:st=0.2:d=0.25:alpha=1,"
         f"fade=t=out:st={cap_end - 0.3:.2f}:d=0.3:alpha=1[cap];"
         f"[v0][cap]overlay=0:0:enable='between(t,0.2,{cap_end:.2f})'[v];"
         f"[1:a]adelay=350|350,apad,{AUDIO}[a]",
         "-map", "[v]", "-map", "[a]", "-t", f"{length:.2f}", *VENC, *AENC, out])
    clips.append(out)
    print(f"{name:8s} {length:5.1f}s  speech {speech:.1f}s  footage {footage:.1f}s at {speed:.2f}x{'  +hold' if pad else ''}")
clips.append(f"{OUT}/c_outro.mp4")

inputs, labels = [], []
for i, c in enumerate(clips):
    inputs += ["-i", c]
    labels.append(f"[{i}:v][{i}:a]")
final = f"{OUT}/favcircles-store-page.mp4"
run(["ffmpeg", "-y", "-v", "error", *inputs, "-filter_complex",
     "".join(labels) + f"concat=n={len(clips)}:v=1:a=1[v][a]",
     "-map", "[v]", "-map", "[a]", *VENC, *AENC, "-movflags", "+faststart", final])
print(f"built {final}  {dur(final):.1f}s")
