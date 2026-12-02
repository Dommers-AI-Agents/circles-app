#!/usr/bin/env python3
"""build.py — "Run FavCircles from your AI assistant" (2026-12, 1920x1080).

Left: a plain chat panel (drawn here, not a capture of any assistant's app;
every reply is what the FavCircles connector really answered for the demo
account). Right: the real app on the simulator, filmed right after each
request ran, so the result on the phone is the real result.

Inputs: raw/<take>.mp4, art/connect.png (the real connect page), beats/*.mp3.
Output: out/favcircles-ai-assistant.mp4
"""
import html, os, subprocess

DIR = os.path.dirname(os.path.abspath(__file__))
OUT, RAW, BEATS, ART = f"{DIR}/out", f"{DIR}/raw", f"{DIR}/beats", f"{DIR}/art"
CAPS = f"{OUT}/caps"
os.makedirs(CAPS, exist_ok=True)
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
FONT = '-apple-system,"SF Pro Display","Helvetica Neue",Arial,sans-serif'
W, H = 1920, 1080
PW, PH = 442, 960                  # the phone picture
PX, PY = 1330, 60                  # where it sits
BG = "#0E2A47"

# name, heading, the person's words, the assistant's reply (from the connector), phone pieces
SCENES = [
    ("ask", "Just ask",
     "What circles do I have in FavCircles?",
     "You have 3 circles:<br>• Want to Try<br>• Favorite Local Spots<br>• Vacation<br>All three are public and empty so far.",
     [("before", 1.0, 8.0)]),
    ("make", "Make changes",
     "Make a circle called Date Night and add Beef 'N Bottle Steakhouse in Charlotte.",
     "Done. I created <b>Date Night</b> and added Beef 'N Bottle Steakhouse, 4538 South Blvd, Charlotte.",
     [("after1", 4.6, 10.6), ("open1", 5.0, 7.2), ("open1", 10.6, 15.6)]),
    ("private", "Set your privacy",
     "Make Date Night private.",
     "Date Night is now <b>Private</b>: only you can see it.",
     [("open1", 13.5, 13.7), ("priv2", 1.0, 7.0)]),
    ("store", "Run your store",
     "Set my bakery's hours to 7 to 6 on weekdays, 8 to 2 on Saturday, and closed Sunday.",
     "Hours updated for Sal's Bakery (Demo):<br>Mon–Fri 7:00–18:00<br>Saturday 8:00–14:00<br>Sunday closed",
     [("open1", 1.0, 1.2), ("hours", 1.0, 7.5)]),
]
USER_AT, REPLY_AT = 0.5, 2.6       # when each bubble appears; the phone moves after the reply


def run(args):
    subprocess.run(args, check=True)


def dur(path):
    return float(subprocess.check_output(
        ["ffprobe", "-v", "quiet", "-show_entries", "format=duration", "-of", "csv=p=0", path]).strip())


def render(name, body, css, w=W, h=H):
    page, png = f"{CAPS}/{name}.html", f"{CAPS}/{name}.png"
    open(page, "w").write(f"<!doctype html><meta charset=utf8><style>{css}</style>{body}")
    subprocess.run([CHROME, "--headless", "--disable-gpu", "--hide-scrollbars", f"--screenshot={png}",
                    f"--window-size={w},{h}", "--default-background-color=00000000", f"file://{page}"],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return png


BASE_CSS = f"""*{{margin:0;padding:0;box-sizing:border-box}}
html,body{{width:{W}px;height:{H}px;background:transparent;font-family:{FONT};color:#fff;overflow:hidden}}
.bg{{position:absolute;inset:0;background:{BG}}}
.hole{{position:absolute;left:{PX}px;top:{PY}px;width:{PW}px;height:{PH}px;border-radius:56px;
box-shadow:0 0 0 14px #071a2e,0 0 0 17px #2f7f86,0 0 0 4000px {BG}}}
.left{{position:absolute;left:96px;top:70px;width:1080px}}
.kick{{font-size:30px;font-weight:800;letter-spacing:5px;color:#4FD1C5;text-transform:uppercase}}
h1{{font-size:76px;font-weight:800;letter-spacing:-1.5px;margin-top:10px;line-height:1.05}}
.chat{{margin-top:44px;background:#fff;border-radius:34px;height:730px;padding:0;color:#12263a;
box-shadow:0 30px 80px rgba(0,0,0,.45);display:flex;flex-direction:column;overflow:hidden}}
.bar{{display:flex;align-items:center;gap:18px;padding:26px 34px;border-bottom:2px solid #e8edf2;background:#f7f9fb}}
.av{{width:58px;height:58px;border-radius:50%;background:{BG};display:grid;place-items:center;font-size:30px;color:#4FD1C5}}
.who{{font-size:32px;font-weight:800}}.sub{{font-size:23px;color:#2b9c90;font-weight:700;margin-top:2px}}
.msgs{{flex:1;padding:36px 34px;display:flex;flex-direction:column;gap:28px}}
.u{{align-self:flex-end;max-width:800px;background:#3B8BD6;color:#fff;font-size:36px;line-height:1.3;
font-weight:600;padding:24px 32px;border-radius:30px 30px 8px 30px}}
.a{{align-self:flex-start;max-width:900px;background:#eef2f6;font-size:35px;line-height:1.36;
padding:26px 32px;border-radius:30px 30px 30px 8px}}
.t{{align-self:flex-start;background:#eef2f6;font-size:44px;letter-spacing:6px;color:#7b8a99;
padding:10px 30px 22px;border-radius:30px 30px 30px 8px}}
.steps{{margin-top:50px;display:flex;flex-direction:column;gap:30px}}
.step{{display:flex;gap:26px;align-items:flex-start;font-size:42px;font-weight:600;line-height:1.25}}
.n{{flex:none;width:68px;height:68px;border-radius:50%;background:#4FD1C5;color:{BG};display:grid;place-items:center;font-weight:800;font-size:38px}}
.url{{display:inline-block;margin-top:14px;background:#fff;color:{BG};font-weight:800;font-size:40px;padding:16px 30px;border-radius:18px;
font-family:ui-monospace,Menlo,monospace}}
.card{{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}}
.dots{{display:grid;grid-template-columns:86px 86px;gap:20px;margin-bottom:40px}}
.dots i{{width:86px;height:86px;border-radius:50%;display:block}}.b{{background:#3B8BD6}}.tl{{background:#4FD1C5}}
.big{{font-size:104px;font-weight:800;letter-spacing:-2px;line-height:1.08}}.big span{{color:#4FD1C5}}
.mid{{font-size:48px;font-weight:600;margin-top:34px;opacity:.95}}
.pill{{margin-top:44px;background:#fff;color:{BG};font-size:44px;font-weight:800;padding:22px 52px;border-radius:999px}}"""

AUDIO = "aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo"
VENC = ["-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p", "-r", "30"]
AENC = ["-c:a", "aac", "-b:a", "192k"]
LOGO = '<div class=dots><i class=b></i><i class=tl></i><i class=tl></i><i class=b></i></div>'


def panel(name, kick, heading, bubbles):
    chat = ('<div class=chat><div class=bar><div class=av>✦</div><div><div class=who>Your AI assistant</div>'
            '<div class=sub>FavCircles connected ✓</div></div></div>'
            f'<div class=msgs>{bubbles}</div></div>')
    return render(name, f'<div class=hole></div><div class=left><div class=kick>{kick}</div>'
                        f'<h1>{heading}</h1>{chat}</div>', BASE_CSS)


def phone(tag, pieces, hold):
    """The phone picture for a scene: its first frame held for `hold`, then the pieces."""
    parts = []
    for j, (take, a, b) in enumerate(pieces):
        out = f"{OUT}/ph_{tag}_{j}.mp4"
        pad = f",tpad=start_mode=clone:start_duration={hold:.2f}" if j == 0 and hold else ""
        run(["ffmpeg", "-y", "-v", "error", "-i", f"{RAW}/{take}.mp4", "-vf",
             f"fps=30,trim={a:.2f}:{b:.2f},setpts=PTS-STARTPTS,scale={PW}:{PH}{pad}", "-an", *VENC, out])
        parts.append(out)
    out = f"{OUT}/ph_{tag}.mp4"
    inputs = sum((["-i", p] for p in parts), [])
    run(["ffmpeg", "-y", "-v", "error", *inputs, "-filter_complex",
         "".join(f"[{i}:v]" for i in range(len(parts))) + f"concat=n={len(parts)}:v=1:a=0[v]",
         "-map", "[v]", "-an", *VENC, out])
    return out


def scene(i, name, heading, said, reply, pieces):
    mp3 = f"{BEATS}/{name}.mp3"
    ph = phone(name, pieces, REPLY_AT + 0.6)
    length = max(dur(ph), dur(mp3) + 1.2)
    u = f'<div class=u>{html.escape(said)}</div>'
    states = [panel(f"{name}_0", f"Step {i + 2}", heading, ""),
              panel(f"{name}_1", f"Step {i + 2}", heading, u + '<div class=t>•••</div>'),
              panel(f"{name}_2", f"Step {i + 2}", heading, u + f'<div class=a>{reply}</div>')]
    out = f"{OUT}/c_{i + 2:02d}_{name}.mp4"
    stat = sum((["-loop", "1", "-t", f"{length:.2f}", "-framerate", "30", "-i", s] for s in states), [])
    run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", f"color=c=black:s={W}x{H}:r=30:d={length:.2f}",
         "-i", ph, *stat, "-i", mp3, "-filter_complex",
         f"[1:v]tpad=stop_mode=clone:stop_duration=30[p];[0:v][p]overlay={PX}:{PY}:shortest=0[b0];"
         f"[b0][2:v]overlay=0:0[b1];"
         f"[b1][3:v]overlay=0:0:enable='gte(t,{USER_AT})'[b2];"
         f"[b2][4:v]overlay=0:0:enable='gte(t,{REPLY_AT})'[v];"
         f"[5:a]adelay=300|300,apad,{AUDIO}[a]",
         "-map", "[v]", "-map", "[a]", "-t", f"{length:.2f}", *VENC, *AENC, out])
    print(f"{name:8s} {length:5.1f}s")
    return out


def still(name, png, mp3, lead=0.4, tail=1.2, fade_in=False, fade_out=False):
    d = dur(mp3) + lead + tail
    out = f"{OUT}/c_{name}.mp4"
    vf = "format=yuv420p"
    if fade_in:
        vf += ",fade=t=in:st=0:d=0.5"
    if fade_out:
        vf += f",fade=t=out:st={d - 0.6:.2f}:d=0.6"
    ms = int(lead * 1000)
    run(["ffmpeg", "-y", "-v", "error", "-loop", "1", "-t", f"{d:.2f}", "-framerate", "30", "-i", png, "-i", mp3,
         "-filter_complex", f"[0:v]{vf}[v];[1:a]adelay={ms}|{ms},apad,{AUDIO}[a]",
         "-map", "[v]", "-map", "[a]", "-t", f"{d:.2f}", *VENC, *AENC, out])
    print(f"{name:8s} {d:5.1f}s")
    return out


intro = render("intro", f'<div class=bg></div><div class=card>{LOGO}<div class=big>Run <span>Fav</span>Circles<br>'
               'from your AI assistant</div><div class=mid>Works with Claude, ChatGPT and Muse</div></div>', BASE_CSS)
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
                 f'box-shadow:0 30px 80px rgba(0,0,0,.5);background:url({ART}/connect.png) -202px -270px / 1025px auto no-repeat"></div>',
                 BASE_CSS)
outro = render("outro", f'<div class=bg></div><div class=card>{LOGO}<div class=big>Connect once.<br><span>Then just ask.</span></div>'
               '<div class=pill>favcircles.com/faq</div>'
               '<div class=mid>Your places, your privacy, your store</div></div>', BASE_CSS)

clips = [still("00_intro", intro, f"{BEATS}/s00.mp3"),
         still("01_connect", connect, f"{BEATS}/connect.mp3")]
clips += [scene(i, *s) for i, s in enumerate(SCENES)]
clips.append(still("99_outro", outro, f"{BEATS}/s99.mp3", lead=0.5, tail=2.0, fade_out=True))

inputs, labels = [], []
for i, c in enumerate(clips):
    inputs += ["-i", c]
    labels.append(f"[{i}:v][{i}:a]")
final = f"{OUT}/favcircles-ai-assistant.mp4"
run(["ffmpeg", "-y", "-v", "error", *inputs, "-filter_complex",
     "".join(labels) + f"concat=n={len(clips)}:v=1:a=1[v][a]",
     "-map", "[v]", "-map", "[a]", *VENC, *AENC, "-movflags", "+faststart", final])
print(f"built {final}  {dur(final):.1f}s")
