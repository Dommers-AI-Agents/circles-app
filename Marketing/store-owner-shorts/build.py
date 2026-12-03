#!/usr/bin/env python3
"""build.py — five short store-owner videos (1080x1920, ~30-45 s) for SMS and Instagram.

Wes, 2026-12-03: "create a new short video that I can share over sms and also on
instagram that starts out saying something like 'What's in it for me, a business
owner?', and list the many benefits in an organized clear manner, and/or 'Stop
paying for loyalty programs that don't work' ... Make 5 videos."

Each video: a hook card (frame 0 = the poster/IG cover), one scene per benefit
(numbered headline over a real app screen in a phone frame), a recap list, and the
end card. Narration: edge-tts Ava (pip install edge-tts), "FavCircles" spoken
"FaveCircles". Screens in screens/ are real: Sal's Bakery (Demo) takes from
../store-page-tutorial/raw, the site's app screenshots, and order.favcircles.com/test-bakery-demo.

Copy rules (memory: store-owner-pitch-message, store-starter-kit): "saves your store";
no circles pitch; no prices; no texting/SMS to customers; no delivery; "you choose"
for points; "their turn", not tables.

    python3 build.py              # all five -> out/<id>.mp4
    python3 build.py loyalty      # one
"""
import asyncio, html, json, os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT, TMP, SCR = f"{HERE}/out", f"{HERE}/out/tmp", f"{HERE}/screens"
HOME = f"{HERE}/../share-demo/home_frame.png"
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
FONT = '-apple-system,"SF Pro Display","Helvetica Neue",Arial,sans-serif'
W, H, FPS = 1080, 1920, 30
VENC = ["-c:v", "libx264", "-preset", "medium", "-crf", "21", "-pix_fmt", "yuv420p", "-r", str(FPS)]
AENC = ["-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2"]
AUDIO = "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo"
VOICE = "en-US-AvaNeural"

END_VO = "Claim your store free on FavCircles. Learn more at favcircles.com."

# A scene: ("hook", text, sub, vo) | ("point", title, line, screen, scroll, vo)
#          ("list", heading, [(row, cue-word)], vo, struck)  — rows appear as the cue is spoken
VIDEOS = {
    "whats-in-it": {
        "title": "What's in it for a store owner?",
        "scenes": [
            ("hook", "What's in it for me, a business owner?", "5 things FavCircles does for your store",
             "What's in it for me, a business owner? Here are five things FavCircles does for your store."),
            ("point", "Get found", "Every customer who saves your store puts you on their map, and their friends' maps.",
             "home.jpg", 0, "One. Get found. Every customer who saves your store puts you on their map, and their friends' maps."),
            ("point", "Reach them anytime", "Post specials, news and events, and they land right on your customers' phones.",
             "specials.jpg", 280, "Two. Reach them anytime. Post specials, news and events, and they land right on your customers' phones."),
            ("point", "Loyalty that works", "Customers scan your register card and earn the points you choose. No download, no hardware.",
             "points.jpg", 0, "Three. Loyalty that works. Customers scan your register card and earn the points you choose. No download, and no hardware."),
            ("point", "Order ahead", "Customers order from your menu and pay at pickup. No fees, no cut.",
             "web-order.png", 1650, "Four. Order ahead. Customers order from your menu and pay at pickup. No fees, and no cut."),
            ("point", "Know your regulars", "See who's new, who came back, and your busiest hours.",
             "dash.png", 0, "Five. Know your regulars. See who's new, who came back, and your busiest hours."),
            ("list", "One app for your store", [("Get found", "found"), ("Reach them anytime", "reach"),
              ("Loyalty that works", "loyalty"), ("Order ahead", "orders"), ("Know your regulars", "regulars")],
             "So: get found, reach your customers, loyalty, orders, and your regulars. All in one app.", False),
        ],
    },
    "loyalty": {
        "title": "Stop paying for loyalty programs that don't work",
        "scenes": [
            ("hook", "Stop paying for loyalty programs that don't work.", "Here's what works instead",
             "Stop paying for loyalty programs that don't work. Here's what works instead."),
            ("list", "Sound familiar?", [("Punch cards that get lost", "punch"), ("Points, and nothing else", "points"),
              ("Pricey platforms and hardware", "pricey")],
             "Punch cards get lost. Points-only programs can't tell anyone what's new. And pricey platforms need hardware.", True),
            ("point", "Scan to earn", "Customers scan your register card and earn the points you choose. No app download, nothing to install.",
             "points.jpg", 0, "With FavCircles, customers scan your register card and earn the points you choose. No app download, and nothing to install."),
            ("point", "Never left at home", "Their card for your store lives in Apple Wallet.",
             "points.jpg", 280, "Their card for your store lives in Apple Wallet, so it's never left at home."),
            ("point", "Redeem in one tap", "Their reward shows on their phone. Your staff tap Given, and it's done.",
             "storecard.png", 280, "When they redeem, the reward shows on their phone. Your staff tap Given, and it's done."),
            ("point", "Brings them back for you", "Win-back, birthday and almost-there nudges go out on their own.",
             "dash.png", 0, "And FavCircles brings them back for you. Win-back, birthday and almost-there nudges go out on their own, with bonus points if you like."),
            ("point", "More than points", "Post specials and news to your customers anytime.",
             "specials.jpg", 280, "Unlike a points-only program, you can post specials and news to your customers anytime."),
            ("list", "Loyalty that works", [("Scan to earn", "scan"), ("Apple Wallet card", "wallet"),
              ("Redeem in one tap", "redeem"), ("Automatic nudges", "nudges"), ("Specials and news", "specials")],
             "Scan to earn. A card in Apple Wallet. Redeem in one tap. Automatic nudges. And specials and news.", False),
        ],
    },
    "mailing-list": {
        "title": "More than a mailing list",
        "scenes": [
            ("hook", "Still collecting emails and phone numbers?", "There's a better way to stay connected",
             "Still collecting emails and phone numbers? There's a better way to stay connected."),
            ("list", "The old way", [("Email lists", "email"), ("Phone numbers", "phone"), ("Points-only loyalty", "points")],
             "Email lists. Phone numbers. Points-only loyalty. None of them keep customers connected to your store.", True),
            ("point", "Yours to reach", "Every customer who saves your store is yours to reach.",
             "dash.png", 0, "On FavCircles, every customer who saves your store is yours to reach."),
            ("point", "On their map", "And you're on their map, and their friends' maps too.",
             "home.jpg", 0, "And you're on their map, and their friends' maps too."),
            ("point", "Always up to date", "Your specials, news, events, hours and menu stay right on their phone.",
             "storecard.png", 280, "Your specials, news, events, hours and menu stay right on their phone, with no effort from them."),
            ("point", "Rewards included", "Loyalty points and rewards, in the same place.",
             "points.jpg", 0, "And your loyalty rewards are right there too."),
            ("list", "More than a mailing list", [("Yours to reach", "reach"), ("On their friends' maps", "maps"),
              ("Specials, news and events", "specials"), ("Hours, menu and details", "hours"), ("Loyalty rewards", "loyalty")],
             "Customers you can reach, on their friends' maps, with your specials, your hours and menu, and loyalty rewards. That's more than a mailing list.", False),
        ],
    },
    "ordering": {
        "title": "Online ordering with no fees and no cut",
        "scenes": [
            ("hook", "Online ordering with no fees and no cut?", "Here's how it works on FavCircles",
             "Want online ordering with no fees and no cut? Here's how it works on FavCircles."),
            ("point", "Your menu from a photo", "Photograph your printed menu, or upload the PDF, and it becomes your online menu.",
             "web-order.png", 1650, "Photograph your printed menu, or upload the PDF, and it becomes your online menu."),
            ("point", "Pay at pickup", "Customers order in the app or on the web and pay when they pick up. No card fees, no commission.",
             "web-order.png", 330, "Customers order in the app or on the web, and pay when they pick up. No card fees, and no commission."),
            ("point", "Your own web page", "order.favcircles.com/your-store: photos, hours, what's on and your menu. Link it from Instagram or Google.",
             "web-order.png", 0, "You get your own web page, with your photos, hours, what's on, and your menu. Link it from Instagram or Google, or use it as your website."),
            ("point", "Every order, right away", "Your team gets a notification and an email for every order.",
             "dash.png", 0, "Your team gets a notification and an email for every order."),
            ("point", "A waitlist, too", "Customers join the line from their phone and get a notification when it's their turn.",
             "web-order.png", 1130, "And there's a waitlist. Customers join the line from their phone, and get a notification when it's their turn."),
            ("list", "No fees. No cut.", [("Menu from a photo", "menu"), ("Pay at pickup", "pickup"),
              ("Your own web page", "page"), ("Order alerts", "alerts"), ("Waitlist", "waitlist")],
             "Your menu from a photo. Pay at pickup. Your own web page. Order alerts. And a waitlist. With no fees, and no cut.", False),
        ],
    },
    "regulars": {
        "title": "Bring your regulars back on autopilot",
        "scenes": [
            ("hook", "Haven't seen a regular in a while?", "FavCircles brings them back for you",
             "Haven't seen a regular in a while? FavCircles brings them back for you."),
            ("point", "Win-back nudges", "FavCircles notices who hasn't been in, and nudges them back, with bonus points if you like.",
             "dash.png", 0, "FavCircles notices who hasn't been in lately, and nudges them back, with bonus points if you like."),
            ("point", "Birthday treats", "Birthday treats go out on their own.",
             "points.jpg", 0, "Birthday treats go out on their own."),
            ("point", "Almost there", "Customers close to a reward get a friendly reminder to come back.",
             "points.jpg", 280, "Customers who are close to a reward get a friendly reminder to come back and get it."),
            ("point", "Bring a friend", "Customers share your store, and both earn the points you choose on the friend's first purchase.",
             "place.png", 0, "Bring a friend. Customers share your store, and both earn the points you choose when the friend makes a first purchase."),
            ("point", "See who's back", "Insights show who's new, who came back, and your busiest hours.",
             "dash.png", 280, "And insights show you who's new, who came back, and your busiest hours."),
            ("list", "Regulars on autopilot", [("Win-back nudges", "win"), ("Birthday treats", "birthday"),
              ("Almost-there reminders", "almost"), ("Bring a friend", "friend"), ("Insights", "insights")],
             "Win-back nudges. Birthday treats. Almost-there reminders. Bring a friend. And insights. All on autopilot.", False),
        ],
    },
}


def run(args):
    subprocess.run(args, check=True)


def dur(path):
    return float(subprocess.check_output(["ffprobe", "-v", "quiet", "-show_entries", "format=duration",
                                          "-of", "csv=p=0", path]).strip())


def spoken(text):
    return text.replace("favcircles.com", "FaveCircles dot com").replace("FavCircles", "FaveCircles")


async def tts(text, mp3):
    import edge_tts
    words = []
    with open(mp3, "wb") as f:
        async for c in edge_tts.Communicate(spoken(text), VOICE, rate="+8%", boundary="WordBoundary").stream():
            if c["type"] == "audio":
                f.write(c["data"])
            elif c["type"] == "WordBoundary":
                words.append({"w": c["text"], "t": c["offset"] / 1e7})
    json.dump(words, open(mp3[:-4] + ".json", "w"))


def narrate(text, mp3):
    key = mp3[:-4] + ".txt"
    if os.path.exists(mp3) and os.path.exists(key) and open(key).read() == text:
        return json.load(open(mp3[:-4] + ".json"))
    asyncio.run(tts(text, mp3))
    open(key, "w").write(text)
    return json.load(open(mp3[:-4] + ".json"))


def render(name, body, transparent=False):
    page, png = f"{TMP}/{name}.html", f"{TMP}/{name}.png"
    open(page, "w").write(f"<!doctype html><meta charset=utf8><style>{CSS}</style>{body}")
    args = [CHROME, "--headless", "--disable-gpu", "--hide-scrollbars", "--allow-file-access-from-files",
            f"--screenshot={png}", f"--window-size={W},{H}"]
    if transparent:
        args.append("--default-background-color=00000000")
    run(args + [f"file://{page}"])
    return png


LOGO = '<div class=logo><span class=dots><i class=b></i><i class=t></i><i class=t></i><i class=b></i></span><b><span>Fav</span>Circles</b></div>'
CSS = f"""*{{margin:0;padding:0;box-sizing:border-box}}html,body{{width:{W}px;height:{H}px;overflow:hidden;font-family:{FONT};color:#fff}}
body.grad{{background:radial-gradient(900px 700px at 85% 8%,rgba(79,209,197,.28),transparent 70%),radial-gradient(800px 800px at 0% 100%,rgba(59,139,214,.35),transparent 70%),linear-gradient(165deg,#0E2A47,#16436c 60%,#0E2A47)}}
body.home{{background:#0E2A47 url('file://{HOME}') center/cover}}
body.home::before{{content:"";position:absolute;inset:0;background:rgba(8,22,38,.62)}}
.logo{{display:flex;align-items:center;gap:18px;font-size:46px;font-weight:800;letter-spacing:-.5px}}.logo span{{color:#4FD1C5}}
.dots{{display:grid;grid-template-columns:22px 22px;gap:6px}}.dots i{{width:22px;height:22px;border-radius:50%;display:block}}
.b{{background:#3B8BD6}}.t{{background:#4FD1C5}}
.card{{position:absolute;left:70px;right:70px;top:50%;transform:translateY(-50%);background:rgba(14,42,71,.96);border:3px solid rgba(79,209,197,.55);
border-radius:56px;padding:70px 64px;box-shadow:0 30px 90px rgba(0,0,0,.55)}}
.hook h1{{font-size:96px;line-height:1.06;font-weight:900;letter-spacing:-2px;margin:44px 0 34px}}
.hook p{{font-size:46px;line-height:1.3;color:#4FD1C5;font-weight:700}}
.top{{position:absolute;left:80px;right:80px;top:250px}}
.chip{{display:inline-flex;align-items:center;gap:16px;background:#4FD1C5;color:#0E2A47;font-size:38px;font-weight:900;padding:12px 30px;border-radius:999px}}
.chip small{{font-size:30px;font-weight:700;opacity:.75}}
.top h2{{font-size:92px;line-height:1.04;font-weight:900;letter-spacing:-2px;margin:28px 0 22px}}
.top p{{font-size:46px;line-height:1.28;font-weight:600;color:rgba(255,255,255,.93)}}
.phone{{position:absolute;left:50%;transform:translateX(-50%);top:{{PT}}px;width:700px;height:1600px;border-radius:96px;background:#0b0f16;
padding:20px;box-shadow:0 -10px 80px rgba(0,0,0,.55),0 0 0 3px rgba(255,255,255,.18)}}
.phone .scr{{width:660px;height:1560px;border-radius:78px;overflow:hidden;background:#fff}}.phone img{{width:660px;display:block}}
.list h1{{font-size:70px;font-weight:900;letter-spacing:-1px;margin:40px 0 40px}}
.row{{display:flex;align-items:center;gap:34px;font-size:52px;font-weight:800;padding:24px 0;border-top:2px solid rgba(255,255,255,.12)}}
.row .n{{flex:none;width:76px;height:76px;border-radius:50%;background:#4FD1C5;color:#0E2A47;display:flex;align-items:center;justify-content:center;font-size:44px;font-weight:900}}
.row.x .n{{background:#E5484D;color:#fff}}.row.x .l{{text-decoration:line-through;text-decoration-color:#E5484D;text-decoration-thickness:6px;color:rgba(255,255,255,.75)}}
.row.hide{{visibility:hidden}}
.end h1{{font-size:84px;font-weight:900;letter-spacing:-1.5px;line-height:1.08;margin:46px 0 26px}}
.end p{{font-size:46px;line-height:1.3;color:rgba(255,255,255,.92)}}
.pill{{display:inline-block;margin-top:50px;background:#fff;color:#0E2A47;font-size:46px;font-weight:900;padding:24px 48px;border-radius:999px}}
.end .sub{{margin-top:28px;font-size:38px;color:#4FD1C5;font-weight:700}}"""
PHONE_TOP = 780


def scene_clip(vid, i, scene, n_points, k):
    """Returns the scene's mp4 (video + its narration)."""
    kind = scene[0]
    vo = scene[-1] if kind != "list" else scene[3]
    mp3 = f"{TMP}/{vid}_{i:02d}.mp3"
    words = narrate(vo, mp3)
    a = dur(mp3)
    lead, tail = (0.12, 0.4) if kind != "hook" else (0.35, 0.45)
    length = lead + a + tail
    out = f"{TMP}/{vid}_{i:02d}.mp4"
    aud = ["-i", mp3]
    afilt = f"[1:a]adelay={int(lead*1000)}|{int(lead*1000)},apad,{AUDIO}[a]"

    if kind == "hook":
        _, text, sub, _ = scene
        png = render(f"{vid}_{i}", f"<body class=home><div class='card hook'>{LOGO}<h1>{html.escape(text)}</h1><p>{html.escape(sub)}</p></div>")
        run(["ffmpeg", "-y", "-v", "error", "-loop", "1", "-framerate", str(FPS), "-t", f"{length:.2f}", "-i", png, *aud,
             "-filter_complex", f"[0:v]format=yuv420p[v];{afilt}", "-map", "[v]", "-map", "[a]", "-t", f"{length:.2f}", *VENC, *AENC, out])
    elif kind == "point":
        _, title, line, screen, scroll, _ = scene
        base = render(f"{vid}_{i}_base", f"<body class=grad><div class=top><span class=chip>{k} <small>of {n_points}</small></span>"
                      f"<h2>{html.escape(title)}</h2><p>{html.escape(line)}</p></div>")
        css_top = CSS.replace("{PT}", "0")
        phone = f"{TMP}/{vid}_{i}_phone.png"
        page = f"{TMP}/{vid}_{i}_phone.html"
        open(page, "w").write(f"<!doctype html><meta charset=utf8><style>{css_top}html,body{{width:760px;height:1250px;background:transparent}}.phone{{top:30px}}</style>"
                              f"<div class=phone><div class=scr><img src='file://{SCR}/{screen}' style='margin-top:-{scroll}px'></div></div>")
        run([CHROME, "--headless", "--disable-gpu", "--hide-scrollbars", "--allow-file-access-from-files", "--default-background-color=00000000",
             f"--screenshot={phone}", "--window-size=760,1250", f"file://{page}"])
        # phone rises from below with an ease-out; text fades in quickly
        y = f"{PHONE_TOP-30}+700*pow(1-min(t/0.55\\,1)\\,3)"
        run(["ffmpeg", "-y", "-v", "error", "-loop", "1", "-framerate", str(FPS), "-t", f"{length:.2f}", "-i", base,
             "-loop", "1", "-framerate", str(FPS), "-t", f"{length:.2f}", "-i", phone, *aud,
             "-filter_complex", f"[0:v]fade=t=in:st=0:d=0.25[b];[b][1:v]overlay=x=(W-w)/2:y='{y}':shortest=1,format=yuv420p[v];"
             + afilt.replace("[1:a]", "[2:a]"),
             "-map", "[v]", "-map", "[a]", "-t", f"{length:.2f}", *VENC, *AENC, out])
    else:  # list
        _, heading, rows, _, struck = scene
        # reveal time of each row = when its cue word is spoken
        times, wi = [], 0
        for _, cue in rows:
            t = None
            for j in range(wi, len(words)):
                if words[j]["w"].lower().strip(".,").startswith(cue):
                    t, wi = words[j]["t"], j + 1
                    break
            times.append(lead + (t if t is not None else (times[-1] - lead + 0.8 if times else 0.3)))
        states = []
        for s in range(len(rows) + 1):
            body = "".join(f"<div class='row{' x' if struck else ''}{'' if r < s else ' hide'}'><span class=n>{'✕' if struck else '✓'}</span>"
                           f"<span class=l>{html.escape(t)}</span></div>" for r, (t, _) in enumerate(rows))
            states.append(render(f"{vid}_{i}_s{s}", f"<body class=home><div class='card list'>{LOGO}<h1>{html.escape(heading)}</h1>{body}</div>"))
        marks = [0.0] + times + [length]
        lst = f"{TMP}/{vid}_{i}_list.txt"
        with open(lst, "w") as f:
            for s, png in enumerate(states):
                f.write(f"file '{png}'\nduration {max(marks[s+1]-marks[s], 0.04):.3f}\n")
            f.write(f"file '{states[-1]}'\n")
        run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", lst, *aud,
             "-filter_complex", f"[0:v]fps={FPS},format=yuv420p[v];{afilt}", "-map", "[v]", "-map", "[a]", "-t", f"{length:.2f}", *VENC, *AENC, out])
    return out


def end_clip(vid):
    mp3 = f"{TMP}/end.mp3"
    narrate(END_VO, mp3)
    length = 0.3 + dur(mp3) + 1.6
    png = render("end", f"<body class=home><div class='card end'>{LOGO}<h1>Claim your store on FavCircles</h1>"
                 "<p>Get found, reach your customers, and reward your regulars. All from your phone.</p>"
                 "<div class=pill>favcircles.com/store-owners</div><div class=sub>Free to claim your store</div></div>")
    out = f"{TMP}/{vid}_end.mp4"
    run(["ffmpeg", "-y", "-v", "error", "-loop", "1", "-framerate", str(FPS), "-t", f"{length:.2f}", "-i", png, "-i", mp3,
         "-filter_complex", f"[0:v]fade=t=in:st=0:d=0.3,fade=t=out:st={length-0.5:.2f}:d=0.5,format=yuv420p[v];[1:a]adelay=300|300,apad,{AUDIO}[a]",
         "-map", "[v]", "-map", "[a]", "-t", f"{length:.2f}", *VENC, *AENC, out])
    return out


def build(vid):
    spec = VIDEOS[vid]
    n_points = sum(1 for s in spec["scenes"] if s[0] == "point")
    clips, k = [], 0
    for i, sc in enumerate(spec["scenes"]):
        if sc[0] == "point":
            k += 1
        clips.append(scene_clip(vid, i, sc, n_points, k))
    clips.append(end_clip(vid))
    final = f"{OUT}/store-{vid}.mp4"
    run(["ffmpeg", "-y", "-v", "error", *sum((["-i", c] for c in clips), []), "-filter_complex",
         "".join(f"[{j}:v][{j}:a]" for j in range(len(clips))) + f"concat=n={len(clips)}:v=1:a=1[v][a0];[a0]loudnorm=I=-16:TP=-1.5:LRA=11,{AUDIO}[a]",
         "-map", "[v]", "-map", "[a]", *VENC, *AENC, "-movflags", "+faststart", final])
    poster = f"{OUT}/store-{vid}-poster.jpg"
    run(["ffmpeg", "-y", "-v", "error", "-i", final, "-frames:v", "1", "-q:v", "3", "-vf", "scale=720:-2", poster])
    print(f"built {final} {dur(final):.1f}s {os.path.getsize(final)/1e6:.1f} MB")


if __name__ == "__main__":
    os.makedirs(TMP, exist_ok=True)
    for vid in (sys.argv[1:] or VIDEOS):
        build(vid)
