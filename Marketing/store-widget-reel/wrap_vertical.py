#!/usr/bin/env python3
"""wrap_vertical.py <in.mp4> <out.mp4> "<headline>" "<footer>" — a 1920x1080
video set in a 1080x1920 Instagram frame: headline above, the video full width,
a line below (for the AI-assistant videos)."""
import subprocess, sys, html, os
src, out, head, foot = sys.argv[1:5]
CH = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
page, png = "/tmp/wrap.html", "/tmp/wrap.png"
open(page, "w").write(f"""<!doctype html><meta charset=utf8><style>*{{margin:0;padding:0;box-sizing:border-box}}
html,body{{width:1080px;height:1920px;font-family:-apple-system,"SF Pro Display",Arial,sans-serif;color:#fff;
background:linear-gradient(160deg,#0E2A47,#1d4f7d)}}
.h{{position:absolute;top:250px;left:60px;right:60px;text-align:center;font-size:84px;font-weight:800;line-height:1.1;letter-spacing:-1px}}
.h span{{color:#4FD1C5}}
.f{{position:absolute;top:1390px;left:60px;right:60px;text-align:center;font-size:50px;font-weight:700;line-height:1.3;opacity:.95}}
.b{{position:absolute;bottom:200px;left:0;right:0;text-align:center;font-size:64px;font-weight:800}}.b span{{color:#4FD1C5}}
</style><div class=h>{head}</div><div class=f>{html.escape(foot)}</div><div class=b><span>Fav</span>Circles</div>""")
subprocess.run([CH, "--headless", "--disable-gpu", "--hide-scrollbars", f"--screenshot={png}", "--window-size=1080,1920", f"file://{page}"],
               check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
subprocess.run(["ffmpeg", "-y", "-v", "error", "-loop", "1", "-framerate", "30", "-i", png, "-i", src, "-filter_complex",
                "[1:v]scale=1080:608[v1];[0:v][v1]overlay=0:700:shortest=1,format=yuv420p[v];[1:a]aresample=48000[a]",
                "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-r", "30",
                "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart", out], check=True)
print("wrote", out)
