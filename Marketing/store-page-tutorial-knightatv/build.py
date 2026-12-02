#!/usr/bin/env python3
"""build.py — "Your store page and your store widget", KnightATV edition (2026-12).

Slower than the Sal's Bakery cut, and every tap is shown: the picture holds
still with a highlight on the thing to tap before the tap happens.

Inputs: raw/<take>.mp4 (simulator recordings) and beats/*.mp3 (beats/gen.py).
A step is a list of pieces from the takes:
  ("play", take, from, to[, blur])          footage at normal speed
  ("tap",  take, at, shape, hold[, blur])   a still with a highlight
shape is ("ring", x, y) or ("row", x, y, w, h) in screen points (440x956).
blur is a list of (y0, y1) bands in points, for things not meant for a
public video (other people's faces, the store's numbers).
Output: out/favcircles-store-page-knightatv.mp4 (1080x2346, H.264/AAC).
"""
import html, os, subprocess

DIR = os.path.dirname(os.path.abspath(__file__))
OUT, RAW, BEATS = f"{DIR}/out", f"{DIR}/raw", f"{DIR}/beats"
CAPS = f"{OUT}/caps"
os.makedirs(CAPS, exist_ok=True)
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
FONT = '-apple-system,"SF Pro Display","Helvetica Neue",Arial,sans-serif'
W, H = 1080, 2346
K = W / 440.0                      # screen points → video pixels

PEOPLE = [(188, 306)]              # the home screen's row of people
STATS = [(236, 470)]               # At a glance tiles
STATS_MOVING = [(116, 470)]        # the same tiles while the page scrolls
ROW = lambda y, h=78: ("row", 220, y, 400, h)

# step, caption, pieces
STEPS = [
    ("nav1", "1. Tap Me", [
        ("play", "nav", 4.2, 7.4, PEOPLE),
        ("tap", "nav", 7.4, ("ring", 362.75, 904), 2.4, PEOPLE),
        ("play", "nav", 8.3, 11.6)]),
    ("nav2", "2. Tap the storefront icon", [
        ("tap", "nav", 12.0, ("ring", 164.3, 84), 3.2),
        ("play", "nav", 15.4, 20.4, STATS)]),
    ("nav3", "3. Scroll down to Your place page", [
        ("play", "nav", 20.4, 21.4, STATS),
        ("play", "nav", 21.4, 24.6, STATS_MOVING),
        ("play", "nav", 24.6, 25.6),
        ("tap", "nav", 26.0, ("row", 220, 527, 408, 500), 2.6)]),
    ("details", "Store details", [
        ("tap", "details", 3.0, ROW(411), 2.0), ("play", "details", 6.6, 13.2)]),
    ("hours", "Opening hours", [
        ("tap", "hours", 3.0, ROW(489), 1.3), ("play", "hours", 6.8, 9.4)]),
    ("photos", "Photos: the first is your cover", [
        ("tap", "photos", 3.0, ROW(568), 1.5), ("play", "photos", 6.7, 10.4)]),
    ("view", "See what customers see", [
        ("tap", "view", 3.0, ROW(333, 72), 2.0), ("play", "view", 8.2, 13.6)]),
    ("widget1", "Your store widget", [
        ("tap", "widget", 3.0, ROW(742), 2.2), ("play", "widget", 6.7, 13.4)]),
    ("widget3", "Choose what it shows", [
        ("play", "widget", 29.6, 34.0, [(824, 880), (934, 956)])]),
    ("ride1", "Circles it uses", [
        ("play", "circles", 2.0, 3.0),
        ("tap", "circles", 3.0, ("row", 220, 442, 408, 116), 3.4)]),
    ("ride2", "Places to ride: pick your circle", [
        ("tap", "circles", 3.0, ROW(469, 56), 2.0), ("play", "circles", 7.0, 11.6)]),
    ("cust1", "Customers: tap ⋯ then Add Widget", [
        ("tap", "cust", 4.0, ("ring", 396, 84), 2.4),
        ("play", "cust", 7.0, 11.4),
        ("tap", "cust", 11.4, ("row", 310, 211, 216, 50), 2.4)]),
    ("cust2", "What your customers get", [
        ("play", "cust2", 3.4, 10.4)]),
    ("cust3", "Your places, when they log a ride", [
        ("tap", "cust2", 12.4, ("row", 122.5, 496, 190, 42), 1.8),
        ("play", "cust2", 13.2, 16.6),
        ("tap", "cust2", 18.8, ("row", 220, 306, 424, 46), 1.8),
        ("play", "cust2", 19.3, 22.6)]),
    ("cust4", "Find us at: where you'll be", [
        ("play", "cust2", 26.4, 32.6)]),
]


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
max-width:980px;text-align:center;line-height:1.3;box-shadow:0 10px 40px rgba(0,0,0,.4)}""" % (W, H, FONT)

MARK_CSS = """*{margin:0;padding:0;box-sizing:border-box}
html,body{width:%dpx;height:%dpx;background:transparent;overflow:hidden}
.m{position:absolute;border:10px solid #F46036;box-shadow:0 0 0 6px rgba(255,255,255,.9),0 0 46px 10px rgba(244,96,54,.65)}
.ring{border-radius:50%%}.row{border-radius:30px}
.dim{position:absolute;inset:0;background:rgba(6,14,26,.28)}""" % (W, H)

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


def blur_chain(src, bands, out):
    """Filter text that blurs horizontal bands (points) of [src] into [out]."""
    if not bands:
        return f"[{src}]null[{out}]"
    parts, cur = [], src
    for i, (y0, y1) in enumerate(bands):
        y, h = int(y0 * K), int((y1 - y0) * K)
        parts.append(f"[{cur}]split[b{i}a][b{i}b];[b{i}b]crop={W}:{h}:0:{y},boxblur={min(26, h // 4 - 1)}:3[b{i}c];"
                     f"[b{i}a][b{i}c]overlay=0:{y}[b{i}o]")
        cur = f"b{i}o"
    parts.append(f"[{cur}]null[{out}]")
    return ";".join(parts)


def mark_png(name, shape):
    if shape[0] == "ring":
        _, x, y = shape
        r = 46 * K
        box = (x * K - r, y * K - r, 2 * r, 2 * r, "ring")
    else:
        _, x, y, w, h = shape
        box = ((x - w / 2) * K, (y - h / 2) * K, w * K, h * K, "row")
    return render(name, f'<div class="m {box[4]}" style="left:{box[0]:.0f}px;top:{box[1]:.0f}px;'
                        f'width:{box[2]:.0f}px;height:{box[3]:.0f}px"></div>', MARK_CSS)


def piece(tag, spec):
    out = f"{OUT}/p_{tag}.mp4"
    kind, take = spec[0], spec[1]
    src = f"{RAW}/{take}.mp4"
    if kind == "play":
        a, b = spec[2], spec[3]
        bands = spec[4] if len(spec) > 4 else None
        fc = f"[0:v]fps=30,trim={a:.2f}:{b:.2f},setpts=PTS-STARTPTS,scale={W}:{H}[s];" + blur_chain("s", bands, "v")
        run(["ffmpeg", "-y", "-v", "error", "-i", src, "-filter_complex", fc, "-map", "[v]", "-an", *VENC, out])
    else:
        at, shape, hold = spec[2], spec[3], spec[4]
        bands = spec[5] if len(spec) > 5 else None
        png = mark_png(f"mark_{tag}", shape)
        # the highlight fades in, then pulses twice
        fc = (f"[0:v]fps=30,trim={at:.2f}:{at + 0.2:.2f},setpts=PTS-STARTPTS,scale={W}:{H},select='eq(n,0)',"
              f"loop=loop={int(hold * 30)}:size=1:start=0,setpts=N/30/TB,fps=30[s];" + blur_chain("s", bands, "b") +
              f";[1:v]format=rgba,fade=t=in:st=0.35:d=0.25:alpha=1[m];"
              f"[b][m]overlay=0:0:enable='gte(t,0.35)*(lt(mod(t-0.35,0.9),0.7))'[v]")
        run(["ffmpeg", "-y", "-v", "error", "-i", src, "-loop", "1", "-t", f"{hold:.2f}", "-framerate", "30", "-i", png,
             "-filter_complex", fc, "-map", "[v]", "-an", "-t", f"{hold:.2f}", *VENC, out])
    return out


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


def concat(files, out, audio):
    inputs, labels = [], []
    for i, c in enumerate(files):
        inputs += ["-i", c]
        labels.append(f"[{i}:v][{i}:a]" if audio else f"[{i}:v]")
    tail = f"concat=n={len(files)}:v=1:a={1 if audio else 0}" + ("[v][a]" if audio else "[v]")
    maps = ["-map", "[v]"] + (["-map", "[a]", *AENC] if audio else ["-an"])
    run(["ffmpeg", "-y", "-v", "error", *inputs, "-filter_complex", "".join(labels) + tail, *maps, *VENC,
         "-movflags", "+faststart", out])


clips = []
for i, (name, caption, pieces) in enumerate(STEPS):
    parts = [piece(f"{name}_{j}", p) for j, p in enumerate(pieces)]
    silent = f"{OUT}/s_{name}.mp4"
    concat(parts, silent, False)
    mp3 = f"{BEATS}/{name}.mp3"
    speech, shown = dur(mp3), dur(silent)
    length = max(shown, speech + 1.1)
    pad = length - shown
    cap_png = render(name, f"<div class=cap>{html.escape(caption)}</div>", CAP_CSS)
    vf = "[0:v]null[v0]" if pad < 0.05 else f"[0:v]tpad=stop_mode=clone:stop_duration={pad:.2f}[v0]"
    out = f"{OUT}/c_{i:02d}_{name}.mp4"
    cap_end = length - 0.3
    run(["ffmpeg", "-y", "-v", "error", "-i", silent, "-i", mp3,
         "-loop", "1", "-t", f"{length:.2f}", "-framerate", "30", "-i", cap_png,
         "-filter_complex",
         f"{vf};[2:v]format=rgba,fade=t=in:st=0.2:d=0.25:alpha=1,"
         f"fade=t=out:st={cap_end - 0.3:.2f}:d=0.3:alpha=1[cap];"
         f"[v0][cap]overlay=0:0:enable='between(t,0.2,{cap_end:.2f})'[v];"
         f"[1:a]adelay=350|350,apad,{AUDIO}[a]",
         "-map", "[v]", "-map", "[a]", "-t", f"{length:.2f}", *VENC, *AENC, out])
    clips.append(out)
    print(f"{name:8s} {length:5.1f}s  speech {speech:.1f}s  picture {shown:.1f}s{'  +hold' if pad > 0.05 else ''}")

run(["ffmpeg", "-y", "-v", "error", "-i", clips[0], "-frames:v", "1", f"{OUT}/first.png"])
run(["ffmpeg", "-y", "-v", "error", "-sseof", "-0.2", "-i", clips[-1], "-frames:v", "1", f"{OUT}/last.png"])
intro = render("intro", f'<div class=card>{LOGO}<p class=tag>Your store page<br>and your store widget</p>'
               '<div class=note><div class=sub>A step-by-step guide for store owners</div></div></div>', CARD_CSS)
outro = render("outro", f'<div class=card>{LOGO}<p class=tag>Change it once.<br>It shows everywhere.</p>'
               '<div class=note><div class=pill>Me → My Storefront</div>'
               '<div class=sub>In the app and on your store\'s website</div></div></div>', CARD_CSS)
card_clip(f"{OUT}/first.png", intro, f"{BEATS}/s00.mp3", f"{OUT}/c_intro.mp4", 0.5, 1.2, True)
card_clip(f"{OUT}/last.png", outro, f"{BEATS}/s99.mp3", f"{OUT}/c_outro.mp4", 0.7, 2.0, False)

final = f"{OUT}/favcircles-store-page-knightatv.mp4"
concat([f"{OUT}/c_intro.mp4", *clips, f"{OUT}/c_outro.mp4"], final, True)
print(f"built {final}  {dur(final):.1f}s")
