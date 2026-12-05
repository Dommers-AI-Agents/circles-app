// FavCircles friend coin (Wes, 2026-12-05: "a coin type chip ... for early favcircles power users.
// a gift ... something a friend can scan and tap that will open an app clip that will connect
// their friend and show the user around their profile ... a personal welcome").
//   Face (printed face DOWN on the smooth plate): the QR, inlaid flush in the first two layers.
//   Back: the owner's name raised, a ring-and-heart mark, SCAN OR TAP, a raised rim.
//   Inside: a 25 mm NFC sticker, sealed in at a pause (PAUSE_Z), same link as the QR.
//   Keyring lug at the top.
// Two filaments: "body" (light) and "ink" (dark). make-coin.sh passes -D qr=[...] and -D name="..."
// Parts: -D 'part="body"' | "ink" | "preview" (both, coloured). Units mm.
$fn = 96;

qr = [[1]];           // the module matrix, rows top to bottom as the code is read (make-coin.sh)
name = "WES";
part = "preview";

D = 44;               // coin
R = D / 2;
MOD = 0.95;           // QR module: two 0.42 mm lines, the smallest a 0.4 nozzle prints crisply
FIRST = 0.2;          // layer heights of the 0.16 Fine process (first layer 0.2)
LH = 0.16;
function z_at(layers) = FIRST + LH * (layers - 1);
INLAY = z_at(2);      // 0.36: the code is the first two layers
BODY = z_at(21);      // 3.56: top of the coin body
RAISE = 4 * LH;       // 0.64: name, mark, words and rim stand up this much on the back
POCKET_BOT = z_at(7); // 1.16
POCKET_TOP = z_at(11);// 1.80: open pocket; the pause comes before the next layer
PAUSE_Z = z_at(12);   // 1.96: drop the sticker in here
NFC_D = 25.8;         // 25 mm NTAG216 sticker + clearance
LUG_Y = R + 3.2; LUG_R = 5; HOLE_R = 2.4;
INK = "#1E2A4A"; BODYC = "#F7F4EE";

n = len(qr);
side = n * MOD;

// The code as it reads on the face. Seen from below, so the solid is mirrored.
module code2d() {
  mirror([1, 0, 0]) translate([-side / 2, side / 2])
    for (r = [0:n - 1], c = [0:n - 1]) if (qr[r][c] == 1)
      translate([c * MOD, -(r + 1) * MOD]) square([MOD + 0.001, MOD + 0.001]);
}

module outline2d() {
  circle(R);
  hull() { translate([0, R - 3]) circle(LUG_R); translate([0, LUG_Y]) circle(LUG_R); }   // a rounded tab
}
module hole2d() { translate([0, LUG_Y + 0.2]) circle(HOLE_R, $fn = 40); }

module heart2d(w) {
  s = w / 2;
  translate([0, -s * 0.15]) union() {
    rotate(45) square([s * 1.05, s * 1.05], center = true);
    translate([-s * 0.37, s * 0.37]) circle(s * 0.525, $fn = 32);
    translate([s * 0.37, s * 0.37]) circle(s * 0.525, $fn = 32);
  }
}

// The back, as seen from above
module back2d() {
  difference() { circle(R - 0.9); circle(R - 2.0); }                              // rim
  translate([0, 10.2]) { difference() { circle(3.6); circle(2.6); } heart2d(3.4); } // the circle mark
  name_size = min(8.5, 29 / (0.85 * max(1, len(name))));   // Avenir Heavy runs ~0.83 em a letter: at most 29 mm wide
  translate([0, -0.6]) text(name, size = name_size, font = "Avenir Next:style=Heavy", halign = "center", valign = "center");
  translate([0, -10.4]) text("SCAN OR TAP", size = 2.7, font = "Avenir Next:style=Heavy", halign = "center", valign = "center", spacing = 1.08);
}

module coin_solid() {
  difference() {
    union() {   // eased edges: a stepped 0.4 mm bevel top and bottom (a hull would fill in round the tab)
      linear_extrude(FIRST) offset(r = -0.4) outline2d();
      translate([0, 0, FIRST]) linear_extrude(BODY - FIRST - LH) outline2d();
      translate([0, 0, BODY - LH]) linear_extrude(LH) offset(r = -0.4) outline2d();
    }
    translate([0, 0, -1]) linear_extrude(BODY + 2) hole2d();
  }
}

module ink() {
  color(INK) {
    translate([0, 0, 0]) linear_extrude(INLAY) code2d();
    translate([0, 0, BODY - 0.01]) linear_extrude(RAISE + 0.01) back2d();
  }
}

module body() {
  color(BODYC) difference() {
    coin_solid();
    translate([0, 0, -0.01]) linear_extrude(INLAY + 0.01) code2d();
    translate([0, 0, POCKET_BOT]) cylinder(d = NFC_D, h = POCKET_TOP - POCKET_BOT);
  }
}

if (part == "body") body();
if (part == "ink") ink();
if (part == "preview") { body(); ink(); }
// The face as a phone sees it: from below, flipped back to reading order (for the scan test)
if (part == "face") rotate([0, 180, 0]) { body(); ink(); }
