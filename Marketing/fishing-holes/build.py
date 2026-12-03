#!/usr/bin/env python3
"""build.py — "My Fishing Holes": save your spots with drop-a-pin, share the circle (2026-12).

For fishermen (Wes, 2026-12-03). Same style as the store how-to videos: normal
speed, and every tap shown first as a still with a highlight; typing plays
faster.

Inputs: raw/<take>.mp4 (simulator recordings, tools/take.sh), raw/buddy.png
(the shared link's web page, Chrome headless at phone width) and beats/*.mp3
(beats/gen.py).
Pieces:
  ("play", take, from, to[, blur[, speed]])  footage
  ("tap",  take, at, shape, hold[, blur])    a still with a highlight
  ("pan",  png, seconds, y0, y1)             a tall page scrolled from y0 to y1 (px)
shape is ("ring", x, y) or ("row", x, y, w, h) in screen points (440x956).
Output: out/favcircles-fishing-holes.mp4 (1080x2346, H.264/AAC).
"""
import html, os, subprocess

DIR = os.path.dirname(os.path.abspath(__file__))
OUT, RAW, BEATS = f"{DIR}/out", f"{DIR}/raw", f"{DIR}/beats"
CAPS = f"{OUT}/caps"
os.makedirs(CAPS, exist_ok=True)
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
FONT = '-apple-system,"SF Pro Display","Helvetica Neue",Arial,sans-serif'
W, H = 1080, 2346
K = W / 440.0                      # screen points -> video pixels

PEOPLE = [(188, 306)]              # the home screen's row of people
ROW = lambda y, h=48: ("row", 220, y, 400, h)

# step, caption, pieces
STEPS = [
    ("new", "1. Tap Me, then +", [
        ("play", "create", 4.0, 6.5, PEOPLE),
        ("tap", "create", 6.5, ("ring", 362.75, 904), 2.0, PEOPLE),
        ("play", "create", 6.8, 9.0),
        ("tap", "create", 12.5, ("ring", 35, 428.3), 2.0),
        ("play", "create", 12.75, 14.6)]),
    ("cover", "2. Add a cover photo", [
        ("tap", "create", 16.0, ("row", 220, 235, 170, 50), 1.8),
        ("play", "create", 21.0, 22.3),
        ("tap", "create", 22.3, ("row", 73, 227, 146, 146), 1.6),
        ("play", "create", 22.45, 24.0),
        ("tap", "create", 27.7, ("ring", 396, 884), 1.2),
        ("play", "create", 27.85, 30.0)]),
    ("name", "3. Name it, then Create", [
        ("tap", "create", 32.2, ROW(433), 1.0),
        ("play", "create", 32.4, 40.8, None, 1.6),
        ("play", "create", 40.9, 42.0),
        ("tap", "create", 42.5, ("ring", 377.3, 104), 1.4),
        ("play", "create", 45.23, 47.8)]),
    ("open", "4. Open it, tap Add Place", [
        ("tap", "pin1", 4.7, ("row", 68, 630, 136, 136), 1.6),
        ("play", "pin1", 4.85, 7.0),
        ("tap", "pin1", 9.6, ("row", 356, 832, 132, 58), 1.5),
        ("play", "pin1", 10.3, 12.8)]),
    ("pin", "5. Tap your spot on the water", [
        ("play", "pin1", 12.8, 14.2),
        ("tap", "pin1", 14.2, ("ring", 132, 449), 2.2),
        ("play", "pin1", 14.4, 16.6),
        ("play", "pin1", 18.4, 20.5)]),
    ("pname", "6. Name the spot", [
        ("tap", "pin1", 23.5, ROW(575), 1.0),
        ("play", "pin1", 24.0, 31.5, None, 1.5),
        ("play", "pin1", 31.6, 33.5)]),
    ("cat", "7. Category: Outdoor", [
        ("tap", "pin1", 35.0, ROW(726), 1.2),
        ("play", "pin1", 35.9, 37.5),
        ("tap", "pin1", 39.5, ROW(637, 46), 1.2),
        ("play", "pin1", 39.75, 41.5)]),
    ("note", "A private note: only you see it", [
        ("tap", "pin1", 41.7, ROW(459, 60), 1.0),
        ("play", "pin1", 41.9, 45.8, None, 1.3),
        ("play", "pin1", 45.9, 46.9)]),
    ("save", "8. Save, and rate it if you like", [
        ("tap", "pin1", 47.5, ROW(836, 56), 1.2),
        ("play", "pin1", 48.95, 50.5),
        ("tap", "rate1", 4.4, ("ring", 360, 794), 1.0),
        ("play", "rate1", 4.6, 11.5, None, 1.4)]),
    ("more", "Add the rest the same way", [
        ("play", "pin2", 1.6, 3.6),
        ("tap", "pin2", 3.6, ("ring", 132, 593), 1.2),
        ("play", "pin2", 3.9, 5.0),
        ("play", "pin2", 13.0, 21.4, None, 2.5),
        ("play", "pin2", 31.4, 40.6, None, 2.0),
        ("tap", "pin3", 3.6, ("ring", 308, 540), 1.0),
        ("play", "pin3", 3.9, 5.0),
        ("play", "pin3", 31.4, 41.0, None, 2.0)]),
    ("map", "All your spots, one map", [
        ("play", "share", 0.5, 9.9)]),
    ("share", "9. Share, then Share the Circle", [
        ("tap", "share", 15.3, ("ring", 396.6, 84), 1.5),
        ("play", "share", 15.5, 17.5),
        ("tap", "share", 19.7, ("row", 300, 92, 230, 44), 1.5),
        ("play", "share", 19.9, 21.0),
        ("play", "share", 23.4, 26.0)]),
    ("send", "10. Send the link to your buddy", [
        ("tap", "share", 29.2, ("ring", 76, 350), 1.3),
        ("play", "share", 29.4, 30.4),
        ("pan", "buddy.png", 7.5, 0, 894)]),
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
    if kind == "pan":
        png, secs, y0, y1 = f"{RAW}/{take}", spec[2], spec[3], spec[4]
        # hold a moment at the top, glide down, hold at the end
        y = f"if(lt(t,1.5),{y0},if(gt(t,{secs - 1.5:.2f}),{y1},{y0}+({y1}-{y0})*(t-1.5)/{secs - 3.0:.2f}))"
        run(["ffmpeg", "-y", "-v", "error", "-loop", "1", "-framerate", "30", "-t", f"{secs:.2f}", "-i", png,
             "-vf", f"crop={W}:{H}:0:'{y}',format=yuv420p", "-an", "-t", f"{secs:.2f}", *VENC, out])
    elif kind == "play":
        a, b = spec[2], spec[3]
        bands = spec[4] if len(spec) > 4 else None
        speed = spec[5] if len(spec) > 5 else 1.0
        fc = (f"[0:v]fps=30,trim={a:.2f}:{b:.2f},setpts=(PTS-STARTPTS)/{speed},fps=30,scale={W}:{H}[s];"
              + blur_chain("s", bands, "v"))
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
intro = render("intro", f'<div class=card>{LOGO}<p class=tag>Save your fishing holes.<br>Share them with your buddy.</p>'
               '<div class=note><div class=sub>Drop a pin on the water, name the spot</div></div></div>', CARD_CSS)
outro = render("outro", f'<div class=card>{LOGO}<p class=tag>Your spots.<br>Your crew.</p>'
               '<div class=note><div class=pill>Me \u2192 + \u2192 New circle</div>'
               '<div class=sub>Free on the App Store</div></div></div>', CARD_CSS)
card_clip(f"{OUT}/first.png", intro, f"{BEATS}/s00.mp3", f"{OUT}/c_intro.mp4", 0.5, 1.2, True)
card_clip(f"{OUT}/last.png", outro, f"{BEATS}/s99.mp3", f"{OUT}/c_outro.mp4", 0.7, 2.0, False)

final = f"{OUT}/favcircles-fishing-holes.mp4"
concat([f"{OUT}/c_intro.mp4", *clips, f"{OUT}/c_outro.mp4"], final, True)
print(f"built {final}  {dur(final):.1f}s")
