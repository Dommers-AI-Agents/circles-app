#!/usr/bin/env python3
"""build.py — assemble the "Hold. Tap. Go." Home Screen shortcut promo (Instagram, 1080x1920).

Inputs (RAW folder, filmed by film.sh on the demo simulator):
  A_press/A_go   long-press the icon, tap Workouts, start Push, tick two sets
  B_press/B_go   long-press, tap Sleep Sounds, Play, add Ocean
  C_press/C_go   long-press, tap Widgets (tile view)
  D_home         the Home page
  home_frame.png the Home page still for the brand cards
  rain.wav       the app's own Rainy night mix (rendered from FavWidgetsCore)
  beats/*.mp3    narration (beats/gen.py, edge-tts Ava)

Each clip is cut from the raw take (dead time between a touch and the next is
dropped), gets touch dots where the test tapped (the simulator shows no
finger), and sits in a rounded window on the brand background. The long-press
beats push in on the icon and its menu. House-style brand cards open and close
it (navy card over a dimmed Home frame; memory demo-video-brand-card-opener).
Output: out/favcircles-shortcuts.mp4

v2 (Wes, 2026-11-28): opens on the Home Screen, the first long-press is slowed and the menu is
held while the narration names its four rows; the routine sheet gets time; new rain.
"""
import json, os, subprocess, sys

DIR = os.path.dirname(os.path.abspath(__file__))
RAW = os.environ.get("RAW", f"{DIR}/raw")
OUT = os.environ.get("OUT", f"{DIR}/out")
TMP = f"{OUT}/tmp"
os.makedirs(TMP, exist_ok=True)
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
FONT = '-apple-system,"SF Pro Display","Helvetica Neue",Arial,sans-serif'
W, H, FPS = 1080, 1920, 30
# The phone window on the canvas (same aspect as the 1320x2868 capture)
PW, PH = 820, 1782
PX, PY = (W - PW) // 2, 62
SW, SH = 1320, 2868          # source pixels
PT = SW / 440.0              # source pixels per point
VENC = ["-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p", "-r", str(FPS)]


def run(args):
    subprocess.run(args, check=True)


def ff(*args):
    run(["ffmpeg", "-v", "error", "-y", *args])


def dur(path):
    return float(subprocess.check_output(
        ["ffprobe", "-v", "quiet", "-show_entries", "format=duration", "-of", "csv=p=0", path]).strip())


def render(name, body, css, size=(W, H)):
    page, png = f"{TMP}/{name}.html", f"{TMP}/{name}.png"
    open(page, "w").write(f"<!doctype html><meta charset=utf8><style>{css}</style>{body}")
    subprocess.run([CHROME, "--headless", "--disable-gpu", "--hide-scrollbars", f"--screenshot={png}",
                    f"--window-size={size[0]},{size[1]}", "--default-background-color=00000000", f"file://{page}"],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return png


BASE = "*{margin:0;padding:0;box-sizing:border-box}html,body{width:%dpx;height:%dpx;background:transparent}" % (W, H)

# Background: navy with a teal glow; the phone window is cut out of the frame layer
BG_CSS = BASE + """body{background:radial-gradient(1200px 900px at 78%% 8%%,rgba(79,209,197,.34),transparent 62%%),
radial-gradient(1100px 1000px at 10%% 96%%,rgba(59,139,214,.42),transparent 60%%),#0B2138}"""
FRAME_CSS = BG_CSS + """
.hole{position:absolute;left:%dpx;top:%dpx;width:%dpx;height:%dpx;border-radius:74px;
box-shadow:0 0 0 3px rgba(255,255,255,.22),0 30px 90px rgba(0,0,0,.55)}""" % (PX, PY, PW, PH)

CAP_CSS = BASE + """body{font-family:%s}
.cap{position:absolute;left:0;right:0;top:1330px;display:flex;justify-content:center}
.cap div{background:rgba(14,42,71,.95);color:#fff;font-size:62px;font-weight:800;letter-spacing:-.5px;
padding:30px 54px;border-radius:34px;border:3px solid rgba(79,209,197,.65);max-width:940px;text-align:center;
line-height:1.18;box-shadow:0 16px 50px rgba(0,0,0,.5)}
.cap span{color:#4FD1C5}
.cap.low{top:1568px}
.cap small{display:block;font-size:40px;font-weight:600;opacity:.9;margin-top:10px;letter-spacing:0}""" % FONT

CARD_CSS = BASE + """html,body{background:rgba(6,14,26,.62)}
body{font-family:%s;display:flex;align-items:center;justify-content:center;color:#fff;text-align:center}
.card{width:900px;background:rgba(14,42,71,.96);border-radius:48px;padding:92px 50px 96px;
box-shadow:0 34px 100px rgba(0,0,0,.6);border:2px solid rgba(79,209,197,.28)}
.dots{display:grid;grid-template-columns:112px 112px;gap:24px;justify-content:center;margin-bottom:58px}
.dots i{width:112px;height:112px;border-radius:50%%;display:block}
.b{background:#3B8BD6}.t{background:#4FD1C5}
h1{font-size:142px;font-weight:800;letter-spacing:-3px;line-height:1}
h1 span{color:#4FD1C5}
p.tag{font-size:76px;font-weight:800;margin-top:40px;line-height:1.2}
p.tag span{color:#4FD1C5}
.note{margin-top:76px;display:flex;flex-direction:column;align-items:center;gap:26px}
.pill{background:#fff;color:#0E2A47;font-size:52px;font-weight:800;padding:26px 60px;border-radius:999px}
.sub{font-size:46px;font-weight:600;opacity:.92}""" % FONT
LOGO = '<div class=dots><i class=b></i><i class=t></i><i class=t></i><i class=b></i></div><h1><span>Fav</span>Circles</h1>'

DOT_CSS = """*{margin:0;padding:0}html,body{width:220px;height:220px;background:transparent}
i{position:absolute;left:30px;top:30px;width:160px;height:160px;border-radius:50%;
background:rgba(79,209,197,.5);border:9px solid #fff;box-shadow:0 0 0 5px rgba(14,42,71,.55),0 8px 30px rgba(0,0,0,.45)}"""


def smooth(a, b, var="on"):
    """ffmpeg expr: 0→1 eased between frames a and b of `var`."""
    u = f"clip(({var}-{a})/({b}-{a}),0,1)"
    return f"({u}*{u}*(3-2*{u}))"


def clip(name, parts, dots=(), zoom=None, blur=None, boxes=()):
    """One phone clip, 1320x2868 → PW x PH.
    parts: [(file, t_in, t_out, speed)] concatenated.
    dots:  [(t_start, t_end, x_pt, y_pt)] in the clip's own (output) time.
    zoom:  (in_start, in_end, out_start, out_end, factor, px, py) frames → a push-in and back."""
    out = f"{TMP}/{name}.mp4"
    inputs, chains, labels = [], [], []
    for i, (src, a, b, speed) in enumerate(parts):
        inputs += ["-ss", f"{a:.3f}", "-t", f"{b - a:.3f}", "-i", f"{RAW}/{src}.mp4"]
        chains.append(f"[{i}:v]setpts=(PTS-STARTPTS)/{speed},fps={FPS}[p{i}]")
        labels.append(f"[p{i}]")
    n = len(parts)
    chains.append("".join(labels) + f"concat=n={n}:v=1:a=0[cat]")
    last = "cat"
    if blur:   # (x, y, w, h) in source pixels: other people's faces and names stay out of an ad
        bx, by, bw, bh = blur
        chains.append(f"[cat]split[b0][b1];[b1]crop={bw}:{bh}:{bx}:{by},boxblur=26:3[bb];[b0][bb]overlay={bx}:{by}[blr]")
        last = "blr"
    if dots:
        inputs += ["-loop", "1", "-i", DOT]
        for j, (t0, t1, x, y) in enumerate(dots):
            px, py = x * PT - 110, y * PT - 110
            chains.append(f"[{last}][{n}:v]overlay={px:.0f}:{py:.0f}:enable='between(t,{t0:.3f},{t1:.3f})':shortest=1[d{j}]")
            last = f"d{j}"
    extra = n + (1 if dots else 0)
    for j, (t0, t1, x, y, w, h) in enumerate(boxes):   # a highlight around a menu row, in points
        png = render(f"box_{name}{j}", "<i></i>", "*{margin:0}html,body{background:transparent}"
                     f"i{{position:absolute;left:8px;top:8px;width:{w * PT - 16:.0f}px;height:{h * PT - 16:.0f}px;border-radius:40px;"
                     "border:9px solid #4FD1C5;background:rgba(79,209,197,.16);box-sizing:border-box}",
                     (int(w * PT), int(h * PT)))
        inputs += ["-loop", "1", "-i", png]
        chains.append(f"[{last}][{extra + j}:v]overlay={x * PT:.0f}:{y * PT:.0f}:enable='between(t,{t0:.3f},{t1:.3f})':shortest=1[x{j}]")
        last = f"x{j}"
    if zoom:
        a, b, c, d, factor, zx, zy = zoom
        z = f"(1+{factor - 1}*{smooth(a, b)}*(1-{smooth(c, d)}))"
        chains.append(f"[{last}]zoompan=z='{z}':x='(iw-iw/zoom)*{zx}':y='(ih-ih/zoom)*{zy}':d=1:s={PW}x{PH}:fps={FPS}[v]")
    else:
        chains.append(f"[{last}]scale={PW}:{PH}:flags=lanczos[v]")
    ff(*inputs, "-filter_complex", ";".join(chains), "-map", "[v]", *VENC, "-an", out)
    return out


def still(name, png, seconds):
    out = f"{TMP}/{name}.mp4"
    ff("-loop", "1", "-t", f"{seconds}", "-i", png, "-vf", f"scale={W}:{H},fps={FPS}", *VENC, "-an", out)
    return out



def caption(name, big, small="", low=False):
    body = f"<div class='cap{' low' if low else ''}'><div>{big}" + (f"<small>{small}</small>" if small else "") + "</div></div>"
    return render(f"cap_{name}", body, CAP_CSS)


if __name__ == "__main__":
    DOT = render("dot", "<i></i>", DOT_CSS, (220, 220))
    bg = render("bg", "", BG_CSS)
    frame = render("frame", "<div class=hole></div>", FRAME_CSS)
    # The frame layer: background everywhere except the phone window
    frame_cut = f"{TMP}/frame_cut.png"
    ff("-i", frame, "-vf",
       f"format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':"
       f"a='if(lt(hypot(max(abs(X-{PX + PW / 2})-{PW / 2 - 74},0),max(abs(Y-{PY + PH / 2})-{PH / 2 - 74},0)),74),0,255)'",
       "-frames:v", "1", "-update", "1", frame_cut)

    ICON, ROW_W, ROW_S, ROW_T = (371, 240), (285, 279), (285, 357), (285, 426)
    Z = 1.49     # push-in on the icon and its menu (keeps the simulator's keyboard out of frame)
    ZX, ZY = 0.93, 0.0
    PEOPLE = (0, 585, SW, 235)   # the Home page's row of avatars and names

    FAR = (10 ** 6, 10 ** 6 + 1)
    clips = [
        # name, parts, dots, zoom[, blur]
        # The first hold is the lesson: the Home Screen at rest, the press in
        # slow motion while the camera pushes in, then a long look at the menu.
        ("p1", [("A_press", 2.0, 4.57, 1), ("A_press", 4.57, 5.6, 0.62), ("A_press", 5.6, 6.9, 1), ("A_go", 3.0, 8.13, 1)],
         [(2.57, 4.3, *ICON)], (80, 124, *FAR, Z, ZX, ZY)),
        ("g1", [("A_go", 8.13, 9.9, 1), ("A_go", 13.05, 16.7, 1), ("A_go", 17.6, 18.7, 1),
                ("A_go", 20.2, 21.3, 1), ("A_go", 22.35, 24.3, 1)],
         [(0.02, 0.26, *ROW_W), (2.02, 2.26, 116, 823), (5.67, 5.91, 220, 621), (6.67, 6.89, 392, 371), (7.75, 7.97, 392, 453)],
         (-2, -1, 10, 24, Z, ZX, ZY)),
        ("p2", [("B_press", 2.9, 5.9, 1), ("B_go", 6.4, 7.9, 1)], [(0.5, 1.5, *ICON)], (16, 44, *FAR, Z, ZX, ZY)),
        ("g2", [("B_go", 7.9, 9.8, 1), ("B_go", 10.75, 12.4, 1), ("B_go", 14.8, 17.1, 1)],
         [(0.12, 0.36, *ROW_S), (2.1, 2.34, 62, 178), (3.74, 3.98, 359, 444)], (-2, -1, 13, 27, Z, ZX, ZY)),
        ("p3", [("C_press", 4.0, 6.7, 1), ("C_go", 6.6, 7.87, 1)], [(0.57, 1.45, *ICON)], (18, 43, *FAR, Z, ZX, ZY)),
        ("g3", [("C_go", 7.87, 10.0, 1), ("C_go", 10.8, 12.7, 1), ("C_go", 15.5, 17.0, 1)],
         [(0.12, 0.36, *ROW_T)], (-2, -1, 13, 27, Z, ZX, ZY)),
        ("d", [("D_home", 4.6, 7.7, 1)], [], None, PEOPLE),
    ]
    MENU = 5.75                      # p1: the menu is up and still from here
    words = {w["w"]: w["t"] for w in json.load(open(f"{DIR}/beats/m01.words.json"))}
    M01 = MENU + 0.15                # when "Your shortcuts pop right up…" starts, in p1
    rows = [("Workouts", 240, 78), ("Sleep", 318, 78), ("Widgets", 396, 60), ("Check", 456, 72)]
    ends = [words["Sleep"], words["Widgets"], words["Check"], words["Check"] + 1.0]
    BOXES = {"p1": [(M01 + words[w] - 0.05, M01 + e - 0.05, 163, y, 246, h) for (w, y, h), e in zip(rows, ends)]}
    caps = {
        # (start, end, big, small, low)
        "p1": [(0.0, 2.45, "An iPhone trick<br>most people miss", "", False),
               (2.6, 4.75, "Press and <span>hold</span>", "the FavCircles icon", False),
               (MENU, None, "Your <span>shortcuts</span>", "", True)],
        "g1": [(0.3, 1.75, "Tap <span>Workouts</span>", "", False), (2.3, 5.5, "Pick a routine", "", False),
               (5.9, None, "Log your sets", "last time's weights already in", False)],
        "p2": [(0.2, None, "Hold again", "", True)],
        "g2": [(0.4, None, "<span>Sleep Sounds</span>", "rain, thunder, a fade-out timer", False)],
        "p3": [(0.2, None, "One more", "", True)],
        "g3": [(0.4, None, "<span>30</span> mini apps", "pin your favorites to the icon", False)],
        "d": [(0.2, None, "All <span>free</span>", "inside FavCircles", False)],
    }
    only = set(sys.argv[1:])
    built = {}
    for name, parts, dots, zoom, *rest in clips:
        path = f"{TMP}/{name}.mp4"
        if not only or name in only or not os.path.exists(path):
            clip(name, parts, dots, zoom, *rest[:1], boxes=BOXES.get(name, ()))
        built[name] = dur(path)
        print(name, f"{built[name]:.2f}s")

    # Brand cards over the dimmed Home frame
    home = f"{RAW}/home_frame.png"
    opener = render("opener", f"<div class=card>{LOGO}<p class=tag>Hold. <span>Tap.</span> Go.</p></div>", CARD_CSS)
    closer = render("closer", f"<div class=card>{LOGO}<p class=tag>Hold. <span>Tap.</span> Go.</p>"
                    "<div class=note><div class=pill>Free on the App Store</div><div class=sub>favcircles.com</div></div></div>", CARD_CSS)
    OPEN, CLOSE = 0.0, 3.6     # no opening card: it starts on the Home Screen, where the icon is (Wes, 2026-11-28)
    homebase = f"{TMP}/homebase.png"   # the Home frame in the phone window on the background
    ff("-i", bg, "-i", home, "-i", frame_cut, "-filter_complex",
       f"[1:v]split[h0][h1];[h1]crop={PEOPLE[2]}:{PEOPLE[3]}:{PEOPLE[0]}:{PEOPLE[1]},boxblur=26:3[hbl];"
       f"[h0][hbl]overlay={PEOPLE[0]}:{PEOPLE[1]},scale={PW}:{PH}[h];[0:v][h]overlay={PX}:{PY}[a];[a][2:v]overlay=0:0", "-frames:v", "1", "-update", "1", homebase)

    # Timeline
    order = [c[0] for c in clips]
    starts, t = {}, OPEN
    for n in order:
        starts[n] = t
        t += built[n]
    body_end = t
    total = body_end + CLOSE
    json.dump({"starts": starts, "total": total}, open(f"{OUT}/timeline.json", "w"), indent=1)

    inputs = ["-loop", "1", "-t", f"{total}", "-i", bg]                       # 0
    for n in order:
        inputs += ["-i", f"{TMP}/{n}.mp4"]                                    # 1..7
    k = len(order)
    inputs += ["-loop", "1", "-t", f"{total}", "-i", frame_cut,               # k+1
               "-loop", "1", "-t", f"{total}", "-i", homebase,                # k+2
               "-loop", "1", "-t", f"{total}", "-i", opener,                  # k+3
               "-loop", "1", "-t", f"{total}", "-i", closer]                  # k+4
    fc = ["".join(f"[{i + 1}:v]" for i in range(k)) + f"concat=n={k}:v=1:a=0,setpts=PTS+{OPEN}/TB[phone]",
          f"[0:v]fps={FPS}[bg]",
          f"[bg][phone]overlay={PX}:{PY}:enable='between(t,{OPEN},{body_end})':eof_action=pass[a0]",
          f"[a0][{k + 1}:v]overlay=0:0[a1]",
          # Home frame under the cards: the opener lifts off it, the closer settles on it
          f"[{k + 2}:v]format=rgba,fade=t=in:st={body_end - 0.2}:d=0.25:alpha=1[hbc]",
          f"[a1][hbc]overlay=0:0:enable='gt(t,{body_end - 0.25})'[a3]",
          f"[{k + 4}:v]format=rgba,fade=t=in:st={body_end + 0.25}:d=0.5:alpha=1[cl]",
          f"[a3][cl]overlay=0:0:enable='gt(t,{body_end + 0.2})'[a4]"]
    last, idx = "a4", k + 5
    for n in order:
        for j, (a, b, big, small, low) in enumerate(caps.get(n, [])):
            png = caption(f"{n}{j}", big, small, low)
            t0 = starts[n] + a
            t1 = starts[n] + (b if b is not None else built[n]) - 0.08
            inputs += ["-loop", "1", "-t", f"{total}", "-i", png]
            fade_in = f",fade=t=in:st={t0:.3f}:d=0.18:alpha=1" if t0 > 0.05 else ""   # the very first caption is on the poster frame
            fc.append(f"[{idx}:v]format=rgba{fade_in},fade=t=out:st={t1 - 0.18:.3f}:d=0.18:alpha=1[c{idx}]")
            fc.append(f"[{last}][c{idx}]overlay=0:0:enable='between(t,{t0:.3f},{t1:.3f})'[v{idx}]")
            last, idx = f"v{idx}", idx + 1

    # Sound: narration, and the app's own rain from the Play tap to the tile view
    BEATS = f"{DIR}/beats"
    vo = [("h00", 0.2), ("b01", 2.55), ("m01", M01), ("b02a", starts["g1"] + 0.1), ("b02b", starts["g1"] + 2.25),
          ("b03", starts["p2"] + 0.3),
          ("b04", starts["g3"] - 0.6), ("s99", starts["d"] + 0.2)]
    amix = []
    for name, at in vo:
        inputs += ["-i", f"{BEATS}/{name}.mp3"]
        fc.append(f"[{idx}:a]aresample=44100,adelay={int(at * 1000)}:all=1,volume=1.0[n{idx}]")
        amix.append(f"[n{idx}]"); idx += 1
    rain_on = starts["g2"] + 2.25
    rain_off = starts["g3"] + 2.2
    inputs += ["-i", f"{RAW}/rain.wav"]
    fc.append(f"[{idx}:a]aresample=44100,atrim=0:{rain_off - rain_on:.2f},afade=t=in:d=0.5,"
              f"afade=t=out:st={rain_off - rain_on - 1.6:.2f}:d=1.6,volume=0.22,adelay={int(rain_on * 1000)}:all=1[rain]")
    amix.append("[rain]")
    fc.append("".join(amix) + f"amix=inputs={len(amix)}:normalize=0:duration=longest,"
              f"loudnorm=I=-16:TP=-1.5:LRA=11,apad=whole_dur={total:.2f},aformat=sample_fmts=fltp:channel_layouts=stereo[aout]")
    final = f"{OUT}/favcircles-shortcuts.mp4"
    ff(*inputs, "-filter_complex", ";".join(fc), "-map", f"[{last}]", "-map", "[aout]", "-t", f"{total:.2f}",
       "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-profile:v", "high", "-pix_fmt", "yuv420p", "-r", str(FPS),
       "-c:a", "aac", "-b:a", "192k", "-ar", "44100", "-movflags", "+faststart", final)
    print(final, f"{dur(final):.2f}s")
