// A printed code disc for a store figure's base (Wes, 2026-12-17: the white paper "TAP OR SCAN"
// label "looks cheap relative to the rest ... Can we print a white QR code that can be glued to it?").
// A thin disc that sits in the base's 38.6 mm label recess in place of the paper label, held by
// removable glue dots. The code is the link the label carries (window code + /p?t=totem). The NFC
// sticker stays in its own pocket under the base, so tap still works through the disc.
// Light disc, dark code: dark on light is what scans. make-disc.sh builds it and checks it reads.
//
// Face UP is the way to print it (Wes, 2026-12-17: "Seems to work well"): the code is inlaid flush in
// the TOP two layers. Printed face down, the face copied the Textured PEI plate's grain and its
// glints inside the dark squares stopped the code reading under a strong light. face_up=false keeps
// that version for a smooth plate.
// The store's name is engraved underneath, in the disc's own colour (Wes, 2026-12-18: "add their
// name to the bottom of the chip ... No additional colors"), so each disc says whose it is.
// Parts: -D 'part="body"' | "ink" | "face" (scan-test render in a dark base) | "under" (the name).
$fn = 160;
part = "ink";
qr = [[1]];
face_up = true;
name_lines = [];                      // e.g. ["LEROY", "FOX"]; face up only (face down, the code is there)
name_size = 4.5;                      // capital height, mm; make-disc.sh fits it to the longest line
NAME_FONT = "Avenir Next:style=Bold";

RECESS_D = 38.6; RECESS_T = 0.5;      // totem.scad LABEL_D, LABEL_T: bases already printed have this
D = 38.0; R = D / 2;                  // 0.3 mm clear all round
FIRST = 0.2; LH = 0.16;
function z_at(l) = FIRST + LH * (l - 1);
T = z_at(6);                          // 1.0 mm: sits 0.5 mm proud of the 0.5 mm recess
INLAY = face_up ? 2 * LH : z_at(2);   // the code, two layers deep: 0.32 on top, 0.36 on the plate
NAME_DEPTH = z_at(2);                 // 0.36: the name, two layers into the underside (two solid layers stay between it and the code)
EDGE = 0.3;                           // the face's rim is eased so the proud edge isn't sharp
CORNER_GAP = 0.75;                    // light rim left outside each corner of the code

n = len(qr);
// 29 squares (the link at level L): 0.89 mm each, printed and scanned 2026-12-17. The coin's 0.95 mm
// does not fit this recess; 0.745 mm melted into blobs.
MOD = (D - 2 * CORNER_GAP) / (n * sqrt(2));
side = n * MOD;

module code2d() {
  mirror([face_up ? 0 : 1, 0, 0]) translate([-side / 2, side / 2])
    for (r = [0:n - 1], c = [0:n - 1]) if (qr[r][c] == 1)
      translate([c * MOD, -(r + 1) * MOD]) square([MOD + 0.001, MOD + 0.001]);
}
// Read from underneath, so mirrored here
module name2d() {
  k = len(name_lines); gap = name_size * 1.42;
  mirror([1, 0, 0]) for (i = [0:1:k - 1])
    translate([0, ((k - 1) / 2 - i) * gap]) text(name_lines[i], size = name_size, font = NAME_FONT, halign = "center", valign = "center", spacing = 1.04);
}
module disc0() {
  hull() {
    cylinder(r = R - EDGE, h = 0.01);
    translate([0, 0, EDGE]) cylinder(r = R, h = T - EDGE);
  }
}
// The eased rim is always on the face: on top when face up, on the plate when face down
module disc() { if (face_up) translate([0, 0, T]) mirror([0, 0, 1]) disc0(); else disc0(); }
Z0 = face_up ? T - INLAY : 0;
module ink() { translate([0, 0, Z0]) linear_extrude(INLAY) code2d(); }
module body() {
  difference() {
    disc();
    translate([0, 0, face_up ? Z0 : -0.01]) linear_extrude(INLAY + 0.01) code2d();
    if (face_up && len(name_lines) > 0) translate([0, 0, -0.01]) linear_extrude(NAME_DEPTH + 0.01) name2d();
  }
}

if (part == "ink") ink();
if (part == "body") body();
// As it sits in a black base, seen from above
module seated(c1, c2) {
  if (face_up) translate([0, 0, -T]) { color(c1) body(); color(c2) ink(); }
  else rotate([0, 180, 0]) { color(c1) body(); color(c2) ink(); }
  color("#1c1c1e") translate([0, 0, -T]) difference() {
    translate([0, 0, -3]) linear_extrude(3 + RECESS_T) square(70, center = true);
    cylinder(d = RECESS_D, h = 5);
  }
}
if (part == "face") seated(FACE_BODY, FACE_INK);
// Turned over: the name. A flat render can't show a cut in the same colour, so its floor is drawn darker
if (part == "under") rotate([0, 180, 0]) { color(FACE_BODY) body(); color("#6b5a2a") translate([0, 0, NAME_DEPTH - 0.02]) linear_extrude(0.04) name2d(); }
FACE_BODY = "#e0b03c"; FACE_INK = "#17181c";
echo(modules = n, square_mm = MOD, code_mm = side, thick_mm = T);
