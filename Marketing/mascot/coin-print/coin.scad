// The FavCircles friend coin (Wes, 2026-12-05: "it's like a secret cool thing ... Every coin is the
// same except for the QR code and the embedded NFC"; "the compass is awesome. lets use that").
// Round 44 mm coin, reeded edge, keyring hole inside the rim. Face (printed face DOWN): the QR,
// inlaid flush in the first two layers. Back: the compass rose, raised 0.64 mm in the second colour.
// Inside: a 25 mm NFC sticker sealed in at a pause before the 1.96 mm layer. No name on any coin.
// The other backs Wes saw (seal, topo, guilloche) stay here: -D 'design="seal"'.
// Parts: -D 'part="body"' | "ink" | "face" (scan-test render) | "show" (coloured preview).
include <topo-lines.scad>
$fn = 120;
design = "compass";
part = "ink";
qr = [[1]];
initial = "";               // optional: a letter knocked into the middle of the code (Wes, 2026-12-07:
                            // Brittany's coin has a B). Needs a high-error-correction code (make-coin.sh).
clear = 13;                 // the letter's square, in modules (odd: centred on the middle module)

D = 44; R = D / 2;
MOD = 0.95;
FIRST = 0.2; LH = 0.16;
function z_at(l) = FIRST + LH * (l - 1);
INLAY = z_at(2);            // 0.36
BODY = z_at(21);            // 3.56
RAISE = 4 * LH;             // 0.64
POCKET_BOT = z_at(7); POCKET_TOP = z_at(11); NFC_D = 25.8;
HOLE = [0, 18.3]; HOLE_R = 1.9;   // keyring hole inside the rim, above the code
REEDS = 150;
FONT = "Avenir Next:style=Demi Bold";

n = len(qr);
// With a letter the code is denser (more modules), so the squares shrink to keep the same size
M = initial == "" ? MOD : 27.55 / n;
side = n * M;
function in_clear(r, c) = initial != "" && abs(r - (n - 1) / 2) <= (clear - 1) / 2 && abs(c - (n - 1) / 2) <= (clear - 1) / 2;

module code2d() {
  mirror([1, 0, 0]) {
    translate([-side / 2, side / 2])
      for (r = [0:n - 1], c = [0:n - 1]) if (qr[r][c] == 1 && !in_clear(r, c))
        translate([c * M, -(r + 1) * M]) square([M + 0.001, M + 0.001]);
    if (initial != "") text(initial, size = (clear - (clear <= 7 ? 1.8 : 3)) * M * 0.98, font = "Avenir Next:style=Heavy", halign = "center", valign = "center");
  }
}
module ring(r1, r2) { difference() { circle(r2); circle(r1); } }
module hole_keep() { translate(HOLE) circle(HOLE_R + 1.15); }      // clear zone round the hole
module grommet() { translate(HOLE) ring(HOLE_R + 0.25, HOLE_R + 0.95); }
module heart2d(w) {
  s = w / 2;
  translate([0, -s * 0.15]) union() {
    rotate(45) square([s * 1.05, s * 1.05], center = true);
    translate([-s * 0.37, s * 0.37]) circle(s * 0.525, $fn = 32);
    translate([s * 0.37, s * 0.37]) circle(s * 0.525, $fn = 32);
  }
}
// letters round an arc; centred on angle `mid` (90 = top); bottom = reads along the bottom
module arc_text(t, r, size, mid, step, bottom = false) {
  for (i = [0:len(t) - 1]) {
    a = bottom ? mid + (i - (len(t) - 1) / 2) * step : mid - (i - (len(t) - 1) / 2) * step;
    rotate(a) translate([r, 0]) rotate(bottom ? 90 : -90)
      text(t[i], size = size, font = FONT, halign = "center", valign = bottom ? "top" : "baseline");
  }
}

// ---- the four backs (seen from above), all inside r 20.3; the lip r 20.9-22 is shared ----
module lip() { ring(R - 1.1, R - 0.25); }

module back_compass() {
  ring(19.3, 19.9);
  difference() {
    union() {
      for (a = [0:5:355]) rotate(a) translate([a % 45 == 0 ? 15.6 : (a % 15 == 0 ? 16.6 : 17.4), -0.22]) square([a % 45 == 0 ? 2.9 : (a % 15 == 0 ? 1.9 : 1.1), 0.44]);
      ring(14.6, 15.1);
      // the star: four long points, four short, each point half filled (a bevel in two colours)
      for (a = [0:90:270]) rotate(a) { polygon([[0, 0], [0, 13.6], [2.3, 2.3]]); difference() { polygon([[0, 0], [0, 13.6], [-2.3, 2.3]]); offset(-0.45) polygon([[0, 0], [0, 13.6], [-2.3, 2.3]]); } }
      for (a = [45:90:315]) rotate(a) { polygon([[0, 0], [0, 8.6], [1.6, 1.6]]); difference() { polygon([[0, 0], [0, 8.6], [-1.6, 1.6]]); offset(-0.45) polygon([[0, 0], [0, 8.6], [-1.6, 1.6]]); } }
    }
    circle(3.6);
    hole_keep();
  }
  ring(2.3, 3.0); heart2d(2.6);
}

module back_seal() {
  ring(19.4, 20.0);
  ring(14.4, 14.9);
  difference() {
    union() {
      arc_text("INNER", 16.1, 2.4, 90 + 33, 9.6);
      arc_text("CIRCLE", 16.1, 2.4, 90 - 38, 9.6);
      arc_text("BY INVITATION ONLY", 15.6, 2.2, 270, 8.6, bottom = true);
      for (a = [174, 6]) rotate(a) translate([16.9, 0]) circle(0.6, $fn = 16);
    }
    hole_keep();
  }
  // three circles, interlocked, a heart where they meet
  for (a = [90, 210, 330]) rotate(a) translate([3.4, 0]) ring(5.6, 6.5);
  heart2d(3.4);
  for (a = [0:15:345]) rotate(a) translate([12.4, 0]) circle(0.42, $fn = 12);
}

module back_topo() {
  ring(19.4, 20.0);
  difference() {
    intersection() {
      circle(18.6);
      union() for (l = topo_loops) difference() { offset(r = 0.27) polygon(l); offset(r = -0.27) polygon(l); }
    }
    hole_keep();
    translate([-5.5, 3.5]) circle(4.2);
  }
  // a pin on the highest hill
  translate([-5.5, 3.2]) { difference() { hull() { translate([0, 1.8]) circle(2.6); translate([0, -2.6]) circle(0.2, $fn = 8); } translate([0, 1.8]) circle(1.0); } }
  translate([-5.5, 0.6]) scale([1, 0.35]) ring(1.6, 2.3);
}

function rose(r0, amp, k, ph, steps = 360) = [for (i = [0:steps - 1]) let(t = 360 * i / steps, r = r0 + amp * sin(k * t + ph)) [r * cos(t), r * sin(t)]];
module stroke_loop(pts, w) { difference() { offset(delta = w / 2) polygon(pts); offset(delta = -w / 2) polygon(pts); } }
module back_guilloche() {
  ring(19.4, 20.0);
  difference() {
    union() {
      for (i = [0:3]) stroke_loop(rose(16.4, 1.5, 16, i * 90), 0.5);
      for (i = [0:4]) stroke_loop(rose(9.2, 3.0, 7, i * 72), 0.5);
      ring(12.9, 13.4);
    }
    hole_keep();
    circle(4.3);
  }
  ring(3.3, 4.0); heart2d(3.2);
}

module back2d() {
  difference() {
    union() {
      lip();
      if (design == "compass") back_compass();
      if (design == "seal") back_seal();
      if (design == "topo") back_topo();
      if (design == "guilloche") back_guilloche();
    }
    hole_keep();
  }
  grommet();
}

module coin_outline() {
  difference() {
    circle(R);
    for (i = [0:REEDS - 1]) rotate(i * 360 / REEDS) translate([R, 0]) circle(0.32, $fn = 8);   // reeded edge
  }
}
module coin_solid() {
  difference() {
    union() {
      linear_extrude(FIRST) offset(r = -0.35) coin_outline();
      translate([0, 0, FIRST]) linear_extrude(BODY - FIRST - LH) coin_outline();
      translate([0, 0, BODY - LH]) linear_extrude(LH) offset(r = -0.35) coin_outline();
    }
    translate([0, 0, -1]) linear_extrude(BODY + 2) translate(HOLE) circle(HOLE_R, $fn = 40);
  }
}
// The face: the code, plus a thin ring at the very edge (outside the code's quiet zone)
module face2d() { code2d(); ring(R - 1.0, R - 0.35); }

module ink() {
  linear_extrude(INLAY) face2d();
  translate([0, 0, BODY - 0.01]) linear_extrude(RAISE + 0.01) difference() { back2d(); translate(HOLE) circle(HOLE_R); }
}
module body() {
  difference() {
    coin_solid();
    translate([0, 0, -0.01]) linear_extrude(INLAY + 0.01) face2d();
    translate([0, 0, POCKET_BOT]) cylinder(d = NFC_D, h = POCKET_TOP - POCKET_BOT);
  }
}
if (part == "body") body();
if (part == "ink") ink();
if (part == "back2d") back2d();
if (part == "face") rotate([0, 180, 0]) { color("#F7F4EE") body(); color("#1E2A4A") ink(); }
if (part == "show") { color("#C9A253") body(); color("#17181C") ink(); }
