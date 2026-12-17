// A printed code disc for a store figure's base (Wes, 2026-12-17: the white paper "TAP OR SCAN"
// label "looks cheap relative to the rest ... Can we print a white QR code that can be glued to it?").
// A thin disc that glues into the base's 38.6 mm label recess in place of the paper label. The code
// is the same link the label carries (window code + /p?t=totem), inlaid flush in the first two
// layers and printed face DOWN, the way the friend coin's code is (coin-print/coin.scad). The NFC
// sticker stays in its own pocket under the base, so tap still works through the disc.
// Light disc, dark code: dark on light is what scans. make-disc.sh builds it and checks it reads.
// Parts: -D 'part="body"' | "ink" | "face" (scan-test render in a dark base) | "show" (preview).
$fn = 160;
part = "ink";
qr = [[1]];
// face_up (Wes's first disc, 2026-12-17): printed face down, the face copied the Textured PEI
// plate's grain, and its glints inside the black squares stopped the code reading under a strong
// light (it read in soft light). Face up, the code is inlaid in the TOP two layers and the face
// never touches the plate.
face_up = false;

RECESS_D = 38.6; RECESS_T = 0.5;      // totem.scad LABEL_D, LABEL_T: bases already printed have this
D = 38.0; R = D / 2;                  // 0.3 mm clear all round
FIRST = 0.2; LH = 0.16;
function z_at(l) = FIRST + LH * (l - 1);
T = z_at(6);                          // 1.0 mm: sits 0.5 mm proud of the 0.5 mm recess
INLAY = face_up ? 2 * LH : z_at(2);   // the code, two layers deep: 0.36 on the plate, 0.32 on top
EDGE = 0.3;                           // the face's rim is eased so the proud edge isn't sharp
CORNER_GAP = 0.75;                    // light rim left outside each corner of the code

n = len(qr);
// 29 squares (the link at level L): 0.89 mm each. The coin's proven size is 0.95 mm, which does not
// fit this recess; 0.745 mm melted into blobs. Anything under 0.95 mm is a test until it scans.
MOD = (D - 2 * CORNER_GAP) / (n * sqrt(2));
side = n * MOD;

module code2d() {
  mirror([face_up ? 0 : 1, 0, 0]) translate([-side / 2, side / 2])
    for (r = [0:n - 1], c = [0:n - 1]) if (qr[r][c] == 1)
      translate([c * MOD, -(r + 1) * MOD]) square([MOD + 0.001, MOD + 0.001]);
}
module disc0() {
  hull() {
    cylinder(r = R - EDGE, h = 0.01);
    translate([0, 0, EDGE]) cylinder(r = R, h = T - EDGE);
  }
}
// The eased rim is always on the face: on the plate when face down, on top when face up
module disc() { if (face_up) translate([0, 0, T]) mirror([0, 0, 1]) disc0(); else disc0(); }
Z0 = face_up ? T - INLAY : 0;
module ink() { translate([0, 0, Z0]) linear_extrude(INLAY) code2d(); }
module body() { difference() { disc(); translate([0, 0, face_up ? Z0 : -0.01]) linear_extrude(INLAY + 0.01) code2d(); } }

if (part == "ink") ink();
if (part == "body") body();
// As it sits in a black base, seen from above: the face is the plate side, so flip it
module seated(c1, c2) {
  if (face_up) translate([0, 0, -T]) { color(c1) body(); color(c2) ink(); }
  else rotate([0, 180, 0]) { color(c1) body(); color(c2) ink(); }
  color("#1c1c1e") translate([0, 0, -T]) difference() {
    translate([0, 0, -3]) linear_extrude(3 + RECESS_T) square(70, center = true);
    cylinder(d = RECESS_D, h = 5);
  }
}
if (part == "face") seated(FACE_BODY, FACE_INK);
if (part == "show") seated(FACE_BODY, FACE_INK);
FACE_BODY = "#e0b03c"; FACE_INK = "#17181c";
echo(modules = n, square_mm = MOD, code_mm = side, thick_mm = T);
