// Store characters: the three store badges again as standing figures, the size of the cactus and the
// mini Totem (Wes, 2026-11-26: "can we make a new version of these three but make them more of a
// character larger like the cactus and the mini totem").
// Each one stands on the same base: the store's 1½ in "TAP OR SCAN" label in the recess at the front,
// a 38 mm NFC sticker in the pocket underneath, the store's name cut into the front, SAVE US ON
// FAVCIRCLES round the label (an invitation, never points), place categories on both sides, the
// FavCircles stamp (mark, FAVCIRCLES, CHARLOTTE · EST. 2026) on the back, the mark underneath. Nothing leans over the label, so a phone can reach it.
// One piece, printed upright, no supports: everything leaves at 45 degrees or steeper.
// Lettering and faces are engraved (fill with a paint pen). Two colours (Wes, 2026-11-26: "I like two
// colors"): the base is one filament and the figure another, split flat at z = K_H (12 mm), so the
// printer swaps filament once. piece="base" and piece="figure" are the two halves of the same print.
//   character="monkee"     Fresh Monkee: the monkey crouched over a smoothie     (window code JKI750)
//   character="caffeena"   Caffeena Coffee House: a race car driven by a coffee cup   (FHVMPK)
//   character="port"       Port Coffee: the ship riding in a cup                (4HOA4V)
//   character="coffee"     any coffee shop: a cup of coffee on its saucer, steam curling up, a leaf of
//                          latte art (Wes, 2026-12-03: "more like port coffee's design. not the heart or
//                          circle. focus on coffee"). Front says COFFEE_NAME (default FRESH COFFEE).
//   character="finders"    Finders' Coffee, South End: FIND THE GOOD cup + the finder's tool, a portafilter
//   character="rhino"      Rhino Market & Deli: the rhino, head down over a deli sandwich
//   character="woodenrobot" Wooden Robot Brewery: a barrel-bodied robot, can head, pitchfork across it (after their logo)
//   character="yume"       YUME Ramen Sushi & Bar: ramen lifted on chopsticks, two nigiri, the tree house in its hexagon (CVQXRN)
//   character="sal"        Sal's Bakery: a round baker in his whites, toque, mustache, wooden spoon, baguette, cupcake (5GJRC2)
//   character="giddygoat"  The Giddy Goat Coffee Roasters: the goat reared up on a coffee bean, holding a steaming cup, in their logo's pose (prints WITH supports)
//   character="goldencow"  Golden Cow Creamery: the crowned cow's head from their logo, a cone on one side, a cup of ice cream on the other (prints WITH supports; piece="scoops" is the ice cream, printed in white)
//   character="leroyfox"   Leroy Fox Kitchen & Cocktails: their LEROY FOX badge as a sign, a fox looking over it, chicken and waffles, a cocktail
//   character="valente"    Valente's Italian Deli, Wall Twp., NJ: their logo as a sign in the Italian flag's colours (green base, white plaque, red script: piece="top"), a sub, a provolone and a salami in front (DZULJ8)
//   character="show"       preview of all three, in each store's colours
// The figures follow each store's logo and theme; they don't copy the logo.
include <../totem-print/totem.scad>
part = "none";            // totem.scad draws nothing: it lends the lettering font, icons, mark and domed()
character = "show";
piece = "whole";          // "whole", or "base" / "figure": the print cut at the top of the base, one colour each; "cup": Fresh Monkee's smoothie

// ---- the shared base (new names: totem.scad's own would be evaluated before these exist) ----
K_W = 78; K_D = 94; K_H = 12; K_CORNER = 12; K_R = 2;
K_LABEL_Y = -K_D / 2 + 3 + LABEL_D / 2;    // label 3 mm from the front edge
K_CY = 24;                                 // where the figure stands, behind the label
K_CUT = 0.8;                               // engraving depth
K_NAME_MAX = 5.4; K_NAME_W = 52;
K_TAG = "SAVE US ON FAVCIRCLES";
K_ICONS = [["coffee", "food", "drink"], ["shop", "music", "park"]];
K_ICONS_COFFEE = [["coffee", "togo", "bean"], ["croissant", "donut", "beans"]];
K_ICONS_FINDERS = [["coffee", "bean", "leaf"], ["madeleine", "togo", "beans"]];   // leaf = their matcha, madeleine = Littl Madeleine
K_ICONS_RHINO = [["coffee", "sandwich", "beer"], ["shop", "food", "drink"]];   // the deli counter, local beer, the market
COFFEE_NAME = "FRESH COFFEE";   // the general coffee figure's front; a shop's own name goes here

function k_name_size(t) = min(K_NAME_MAX, K_NAME_W / ((cwsum(t, len(t)) + 0.12 * (len(t) - 1)) * 1.38));
module kbase2d() { offset(r = K_CORNER) square([K_W - 2 * K_CORNER, K_D - 2 * K_CORNER], center = true); }
module k_name2d(name) { text(name, size = k_name_size(name), font = FONT, halign = "center", valign = "center", spacing = 1.12); }
module k_tag2d() { translate([0, K_LABEL_Y]) arc_text2d(K_TAG, LABEL_D / 2 + 4.4, 4, 0.14); }   // 4 mm caps: a paint pen fills them
module k_side_icons(cut, icons = K_ICONS) {       // three categories on each side face
  for (si = [0, 1]) for (i = [0:2])
    translate([(si == 0 ? -1 : 1) * (K_W / 2 - K_CUT), (si == 0 ? 1 : -1) * (i - 1) * 15, K_H / 2 - 0.4])
      rotate([90, 0, si == 0 ? -90 : 90]) linear_extrude(cut) k_icon(icons[si][i]);
}
// the stamp on the back: the mark, FAVCIRCLES, the city and year in a rounded frame, as on the Totem's
// base (Wes, 2026-11-26: "add the Favcircles Charlotte est 2026 stamp with the heart in a circle on the
// back base like the last larger base design"). Sized to this base's 54 mm of flat back.
K_CITY = "CHARLOTTE";
module k_stamp2d() {
  difference() { offset(r = 2.5) square([47.5, 4.6], center = true); offset(r = 1.8) square([47.5, 4.6], center = true); }
  translate([-20.6, 0]) logo2d(7.8);
  translate([-15, 1.75]) text("FAVCIRCLES", size = 3.0, font = FONT, halign = "left", valign = "center", spacing = 1.12);
  translate([-15, -2.35]) text(str(K_CITY, " · EST. 2026"), size = 2.0, font = FONT, halign = "left", valign = "center", spacing = 1.12);
}
// coffee icons (the coffee figure's sides), about 7 mm, strokes 1.2 mm or more; anything else is totem.scad's
module k_icon(n) {
  if (n == "bean") rotate(30) difference() { scale([0.75, 1]) circle(3.6, $fn = 32);
    translate([0, -3.6]) hull() { translate([0.5, 0.6]) circle(0.45, $fn = 10); translate([-0.5, 3.6]) circle(0.45, $fn = 10); translate([0.5, 6.6]) circle(0.45, $fn = 10); } }
  else if (n == "beans") { translate([-1.8, 0]) rotate(-20) scale(0.62) k_icon("bean"); translate([1.9, 0.4]) rotate(25) scale(0.62) k_icon("bean"); }
  else if (n == "togo") { polygon([[-2.6, 2.4], [2.6, 2.4], [2, -3.6], [-2, -3.6]]); translate([0, 3]) square([6.4, 1.2], center = true); translate([0, 4]) square([4.4, 0.9], center = true); }
  else if (n == "croissant") { translate([0, -0.6]) difference() { circle(3.8, $fn = 40); translate([0, -1.9]) circle(3.3, $fn = 40); }
    for (a = [60, 90, 120]) translate([3.1 * cos(a), 3.1 * sin(a) - 0.6]) rotate(a) square([2.2, 0.6], center = true); }
  else if (n == "donut") difference() { circle(3.5, $fn = 32); circle(1.3, $fn = 20); }
  else if (n == "leaf") rotate(35) { difference() { scale([0.55, 1]) circle(3.8, $fn = 32); translate([0, -0.3]) square([0.6, 6], center = true); }
    translate([0, -4.2]) square([0.9, 1.6], center = true); }
  else if (n == "madeleine") difference() {     // the shell-shaped cake
    translate([0, -2.4]) intersection() { circle(5, $fn = 48); translate([-5, 0]) square([10, 5.2]); }
    for (a = [35, 62, 90, 118, 145]) translate([0, -2.4]) rotate(a) translate([1.6, -0.3]) square([3.6, 0.6]);
    translate([0, -2.4]) circle(1, $fn = 16);
  }
  else if (n == "sandwich") {      // two halves of a bun, the filling between
    translate([0, 0.9]) intersection() { scale([1, 0.62]) circle(3.7, $fn = 40); translate([-4, 0]) square([8, 4]); }
    translate([0, -0.3]) square([7.4, 1.2], center = true);
    translate([0, -2.4]) offset(r = 0.5) square([6.2, 1.2], center = true);
  }
  else if (n == "beer") {          // a mug with its handle and a head of foam
    translate([-0.8, -0.8]) square([4.6, 5.4], center = true);
    translate([2.2, -0.9]) difference() { circle(2.1, $fn = 24); circle(0.9, $fn = 16); translate([-3, -3]) square([3, 6]); }
    for (x = [-2.4, -0.8, 0.8]) translate([x, 2.3]) circle(1.25, $fn = 20);
  }
  else if (n == "ramen") {         // a bowl, noodles and chopsticks
    translate([0, -1.2]) intersection() { circle(3.8, $fn = 40); translate([-4, -4]) square([8, 4]); }
    translate([0, -0.6]) square([8.6, 1.2], center = true);
    for (s = [-1, 1]) translate([0.8 + s * 0.9, 0.6]) rotate(-22) translate([-0.45, 0]) square([0.9, 5]);
  }
  else if (n == "sushi") {         // a nigiri: the fish over the rice
    translate([0, -1.6]) offset(r = 1) square([5.6, 1.4], center = true);
    difference() { translate([0, 1.2]) offset(r = 0.9) square([6.6, 1], center = true); for (x = [-1.6, 0.4, 2.4]) translate([x, 1.2]) rotate(-35) square([0.6, 4], center = true); }
  }
  else if (n == "cupcake") {       // fluted wrapper, swirl of icing, a cherry
    polygon([[-3, -4], [3, -4], [3.8, 0], [-3.8, 0]]);
    translate([0, 0.6]) offset(r = 0.6) polygon([[-3.6, 0], [3.6, 0], [1.4, 3.4], [-1.4, 3.4]]);
    translate([0, 5]) circle(1.1, $fn = 20);
  }
  else if (n == "bread") difference() {   // a loaf with three slashes
    offset(r = 1.6) square([7, 3], center = true);
    for (x = [-2.4, 0, 2.4]) translate([x, 0.6]) rotate(-35) square([0.7, 3.4], center = true);
  }
  else if (n == "icecream") {      // a scoop in a cone
    polygon([[-2.7, 0.6], [2.7, 0.6], [0, -4.6]]);
    translate([0, 2]) circle(2.9, $fn = 32);
  }
  else if (n == "scoops") {        // two scoops in a cup
    polygon([[-3.6, -0.4], [3.6, -0.4], [2.4, -4.4], [-2.4, -4.4]]);
    translate([-1.7, 1.4]) circle(2.1, $fn = 24); translate([1.7, 1.4]) circle(2.1, $fn = 24);
  }
  else ring_icon(n);
}
module kbase(name, icons = K_ICONS) {
  difference() {
    union() {
      linear_extrude(K_H - K_R) kbase2d();
      translate([0, 0, K_H - K_R - 0.01]) domed(K_R, K_R) kbase2d();
    }
    translate([0, K_LABEL_Y, K_H - LABEL_T]) cylinder(d = LABEL_D, h = 5, $fn = 128);
    translate([0, K_LABEL_Y, -1]) cylinder(d = TAG_D, h = 1 + K_H - LABEL_T - TAG_COVER, $fn = 128);
    translate([0, -K_D / 2 + K_CUT, K_H / 2 - 0.3]) rotate([90, 0, 0]) linear_extrude(3) k_name2d(name);
    translate([0, 0, K_H - K_CUT]) linear_extrude(3) k_tag2d();
    k_side_icons(3, icons);
    translate([0, K_D / 2 - K_CUT, K_H / 2 - 1]) rotate([90, 0, 180]) linear_extrude(3) k_stamp2d();
    translate([0, 26, -1]) linear_extrude(1 + 0.6) mirror([0, 1, 0]) logo2d(13);
  }
}
module k_label() { color("#fffdf7") translate([0, K_LABEL_Y, K_H - LABEL_T]) cylinder(d = LABEL_D - 0.6, h = 0.3, $fn = 96); }

// a ball that can start in mid-air: a 45 degree cone underneath it
module drop(r) { hull() { sphere(r); translate([0, 0, -r * sqrt(2) + 0.3]) sphere(0.3, $fn = 12); } }
// engrave a drawing into the side of a solid that faces the customer:
//   children(0) the drawing, x across and y up;  children(1) the solid
// (the tool starts in front of the solid, so no face of it lies on the solid's own surface)
module front_cut(depth = K_CUT) {
  difference() {
    rotate([90, 0, 0]) linear_extrude(150) children(0);
    translate([0, depth, 0]) children(1);
  }
}
// figures are drawn standing on z = 0, centred on their own spot
module on_base() { translate([0, K_CY, K_H - 0.01]) children(); }

// ---------- Fresh Monkee: the monkey crouched over a smoothie ----------
// In profile across the back of the base, head turned to the customer, a hand either side of a green
// smoothie, the tail curling up and out past the base's edge (Wes, 2026-11-27: "get rid of the pole
// he's holding. Have him turn sideways and a bit crouched with both hands holding the smoothie ... the
// smoothie is green ... The monkey stays brown. His tail is curvy and can hang off the base. make full
// use of the width of the rear of the base").
// The smoothie is its OWN print, in the base's colour (Wes, 2026-11-27: "lets do the one swap version
// with the drop in cup"): printed in place beside the monkey it cost a filament change on every layer
// (233 of them, 9.5 h). It slides in from the right between the hands and drops into a socket in the base.
MK_S = 1.12;
MK_HX = -3; MK_HZ = 54;         // head centre
MK_CUP = [21, 0];
function mk_cup_r(z) = 8.5 + 3 * z / 26;
// engrave from the +x side: children(0) the drawing (x = across, y = up), children(1) the solid
module side_cut(depth = K_CUT) { rotate([0, 0, 90]) front_cut(depth) { children(0); rotate([0, 0, -90]) children(1); } }

// --- the smoothie (green) ---
module mk_cup_plain() {
  translate([MK_CUP[0], MK_CUP[1], 0]) {
    cylinder(r1 = mk_cup_r(0), r2 = mk_cup_r(26), h = 26.01, $fn = 128);
    translate([0, 0, 26]) cylinder(r1 = 11.5, r2 = 12.3, h = 0.81, $fn = 128);                       // the lid's rim
    translate([0, 0, 26.8]) cylinder(r = 12.3, h = 1.61, $fn = 128);
    translate([0, 0, 28.4]) scale([1, 1, 5 / 11.3]) intersection() { sphere(11.3, $fn = 96); translate([-12, -12, 0]) cube(24); }   // the dome
  }
}
module mk_leaf2d() {            // a leaf with its rib, on the cup's outer side
  translate([0, 11]) rotate(-18) difference() {
    intersection() { translate([-3.4, 0]) circle(7, $fn = 64); translate([3.4, 0]) circle(7, $fn = 64); }
    square([1.3, 9], center = true);
    for (y = [-2.5, 0.5, 3.5]) for (m = [0, 1]) mirror([m, 0]) translate([0, y]) rotate(-38) translate([0, -0.6]) square([3.4, 1.2]);
  }
}
module mk_cup() {
  difference() {
    mk_cup_plain();
    translate([MK_CUP[0], MK_CUP[1], 0]) for (z = [2.6, 19.4])               // the sleeve's two edges
      translate([0, 0, z]) difference() { cylinder(r = 14, h = 1.3, $fn = 128); translate([0, 0, -0.01]) cylinder(r1 = mk_cup_r(z) - K_CUT, r2 = mk_cup_r(z) - K_CUT + 1.32, h = 1.32, $fn = 128); }   // roofed at 45 degrees
    side_cut() { mk_leaf2d(); mk_cup_plain(); }
  }
}

MK_SOCKET = 1.2;                // how deep the cup sits in the base
MK_FIT = 0.3;                   // room round the cup, in the socket and between the hands
module mk_straw() {             // with its bend ring
  translate([MK_CUP[0] + 3.5, MK_CUP[1], 30]) { cylinder(r = 2, h = 15, $fn = 40); translate([0, 0, 11]) cylinder(r1 = 2, r2 = 2.6, h = 0.61, $fn = 40); translate([0, 0, 11.6]) cylinder(r = 2.6, h = 1.2, $fn = 40); }
}
module mk_cup_piece() {         // the whole smoothie as it stands on the base: cup, lid, straw, and the foot that goes in the socket
  mk_cup(); mk_straw();
  translate([MK_CUP[0], MK_CUP[1], -MK_SOCKET]) cylinder(r = mk_cup_r(0), h = MK_SOCKET + 0.01, $fn = 128);
}
// the room the cup needs to slide in from +x, a little high, and drop into its socket
module mk_cup_way() {
  hull() for (dx = [0, 70]) for (dz = [0, MK_SOCKET + 0.4]) translate([dx, 0, dz]) minkowski() { mk_cup_plain(); cylinder(r = MK_FIT, h = 0.01, $fn = 16); }
}
module mk_socket() { translate([MK_CUP[0], MK_CUP[1], -MK_SOCKET - 0.15]) cylinder(r = mk_cup_r(0) + MK_FIT, h = 5, $fn = 128); }

// --- the monkey (brown) ---
module mk_head() {
  translate([MK_HX, -1, MK_HZ]) scale([1.05, 0.95, 1]) drop(16);
  for (s = [-1, 1]) hull() { translate([MK_HX + s * 17.6, -1, MK_HZ + 1.5]) scale([1, 0.45, 1]) sphere(7.4); translate([MK_HX + s * 7.5, -1, MK_HZ - 13]) sphere(1, $fn = 16); }
  // a shallow muzzle, carried down to the chest by the jaw
  hull() { translate([MK_HX, -12.6, MK_HZ - 5]) scale([10.5, 5.2, 7.2]) sphere(1, $fn = 64); translate([MK_HX, -7.5, MK_HZ - 17]) sphere(1.5, $fn = 24); }
}
module mk_mask2d() {
  hull() for (s = [-1, 1]) translate([MK_HX + s * 6.4, MK_HZ + 3.6]) circle(7.4, $fn = 64);
  translate([MK_HX, MK_HZ - 5.6]) scale([12.6, 8.8]) circle(1, $fn = 96);
  for (s = [-1, 1]) translate([MK_HX + s * 19.4, MK_HZ + 1.8]) circle(3.5, $fn = 48);              // inner ears
}
module mk_face2d() {
  for (s = [-1, 1]) translate([MK_HX + s * 6.4, MK_HZ + 4.2]) arc2d(3.3, 10, 170, 1.7);            // eyes shut, smiling
  for (s = [-1, 1]) translate([MK_HX + s * 1.8, MK_HZ - 0.4]) circle(0.95, $fn = 20);              // nostrils
  translate([MK_HX, MK_HZ + 1.2]) arc2d(7.6, 212, 328, 1.5);                                       // the smile, cheek to cheek
  intersection() { translate([MK_HX, MK_HZ - 4.4]) circle(5, $fn = 64); translate([MK_HX - 8, MK_HZ - 18.2]) square([16, 12.6]); }   // open mouth
}
// the tail: an S in plan, always climbing better than 45 degrees, out past the base's edge and curling back
MK_TP = [[-18, 0], [-23, 3], [-28, 6], [-33, 6], [-37, 3], [-40, -1], [-41.5, -5], [-40.5, -9], [-37.5, -11], [-34.8, -9.4], [-34.6, -6.4]];
function mk_tz(i) = i == 0 ? 5 : mk_tz(i - 1) + 1.15 * norm(MK_TP[i] - MK_TP[i - 1]);
function mk_tr(i) = 3.7 - 1.3 * i / (len(MK_TP) - 1);
module mk_tail() {
  for (i = [0:len(MK_TP) - 2]) hull() for (j = [i, i + 1]) translate([MK_TP[j][0], MK_TP[j][1], mk_tz(j)]) sphere(mk_tr(j), $fn = 32);
}
// one side (the customer's, y < 0): haunch, shin and foot, arm, and a hand that stands on the knee,
// because the cup is not there to lean on while this prints
MK_KNEE = [13, -13.5, 14]; MK_PALM = [20.5, -12.6, 23]; MK_TIP = [25.2, -13.2, 24.6]; MK_ELBOW = [6.5, -13.5, 23];
module mk_hand() { hull() { translate(MK_KNEE) sphere(6, $fn = 64); translate(MK_PALM) sphere(4.4, $fn = 48); translate(MK_TIP) sphere(3.2, $fn = 40); } }
module mk_fingers2d() {         // three grooves: four fingers
  d = [MK_TIP[0] - MK_PALM[0], MK_TIP[2] - MK_PALM[2]]; a = atan2(d[1], d[0]);
  translate([MK_PALM[0], MK_PALM[2]]) rotate(a) for (o = [-1.7, 0, 1.7]) translate([1.6, o - 0.4]) square([9, 0.8]);
}
module mk_limb() {
  hull() { translate([-13, -8, 9]) sphere(9, $fn = 64); translate(MK_KNEE) sphere(6, $fn = 64); translate([12, -13.8, 3]) sphere(4, $fn = 32); }   // haunch and shin
  hull() { translate([12, -13.8, 2.6]) sphere(4.2, $fn = 32); translate([17.6, -14.6, 2]) scale([1, 1, 0.8]) sphere(3.8, $fn = 32); }             // foot
  for (dy = [-2.9, 0, 2.9]) translate([20.6, -14.6 + dy, 1.5]) sphere(1.9, $fn = 24);                                                         // toes
  hull() { translate([-3, -11, 37]) sphere(5.5, $fn = 48); translate(MK_ELBOW) sphere(4.6, $fn = 48); }      // upper arm, elbow on the thigh
  hull() { translate(MK_ELBOW) sphere(4.6, $fn = 48); translate(MK_PALM) sphere(4.2, $fn = 48); }             // forearm
  difference() { mk_hand(); front_cut() { mk_fingers2d(); mk_hand(); } }
  hull() { translate([18.6, -11.6, 26.4]) sphere(1.8, $fn = 24); translate([22, -11.4, 27.2]) sphere(1.5, $fn = 24); }   // thumb, over the top
}
module mk_torso() { hull() { translate([-13, 0, 10]) sphere(12, $fn = 96); translate([-5, 0, 32]) sphere(11, $fn = 96); } }   // back and chest
module mk_pin2d() { translate([-13.5, 26.5]) difference() { mini_pin2d(10.5); translate([0, 2.05]) circle(1.35, $fn = 32); } }
module mk_body() {
  difference() {                // a map pin on the flank, behind the arm (Wes, 2026-11-27: "a small engraving near the back of the monkey of a map pin")
    mk_torso();
    front_cut(2 * K_CUT) { mk_pin2d(); mk_torso(); }
  }
  difference() {                // the face is cut into the head alone
    mk_head();
    front_cut() { mk_mask2d(); mk_head(); }
    front_cut(2.4 * K_CUT) { mk_face2d(); mk_head(); }
  }
  mk_limb(); mirror([0, 1, 0]) mk_limb();
  mk_tail();
  // the tuft: three spikes
  for (t = [[0.8, 5.2, 9.4, 3.2], [-1.2, -4.6, 7.2, 2.8], [0, 0.6, 6.2, 2.6]])
    hull() { translate([MK_HX + t[0], -1, MK_HZ + 15]) sphere(t[3], $fn = 32); translate([MK_HX + t[1], -1, MK_HZ + 15 + t[2]]) sphere(1.4, $fn = 24); }
}
module monkee() { scale(MK_S) difference() { mk_body(); mk_cup_way(); } }

// ---------- Caffeena: a race car, a coffee cup at the wheel ----------
CAR_CUP_X = -3;
CAR_WHEELS = [[-22, 11, 7.7], [24, 9.5, 6.7]];     // x, radius, axle height: big at the back
module car_body() {
  intersection() {
    // side view: a tall spoiler lip, a flat deck, a long hood down to the nose
    rotate([90, 0, 0]) linear_extrude(50, center = true)
      polygon([[-34, -1], [-34, 13], [-37, 16], [-37, 21], [-34, 21], [-30, 16.5], [10, 16.5], [34, 7.5], [36.5, 5.5], [36.5, -1]]);
    // from above: narrowing to the nose
    translate([0, 0, -2]) linear_extrude(40) offset(r = 4) offset(delta = -4) polygon([[-37, -15], [4, -15], [36.5, -8], [36.5, 8], [4, 15], [-37, 15]]);
    // from the front: round shoulders
    rotate([90, 0, 90]) linear_extrude(100, center = true) polygon([[-15, -2], [-15, 10], [-12.5, 15], [-8.5, 17.5], [-8.5, 30], [8.5, 30], [8.5, 17.5], [12.5, 15], [15, 10], [15, -2]]);
  }
  // the headrest fairing behind the driver, and a cowl in front
  hull() { translate([-12, 0, 16.4]) sphere(6.5, $fn = 48); translate([-29, 0, 16.4]) sphere(2.5, $fn = 32); }
  hull() { translate([9, 0, 15.6]) scale([1, 1.5, 1]) sphere(5, $fn = 48); translate([19, 0, 11.6]) sphere(2, $fn = 24); }
}
module car_wheels() {           // sunk into the base so only the printable part of each tyre shows
  for (w = CAR_WHEELS) for (s = [-1, 1]) translate([w[0], s * 15, w[2]]) rotate([90, 0, 0])
    hull() { cylinder(r = w[1], h = 7, center = true, $fn = 96); cylinder(r = w[1] - 1.4, h = 9, center = true, $fn = 96); }
}
module car_hubs() {
  for (w = CAR_WHEELS) for (s = [-1, 1]) translate([w[0], s * 19.5, w[2]]) rotate([90, 0, 0])
    linear_extrude(2 * K_CUT, center = true) { ring2d(w[1] - 4.2, 1.3); circle(2.2, $fn = 32); }
}
module car_stripes() {          // two racing stripes down the hood
  for (y = [-2.4, 2.4]) hull() for (x = [14.5, 33]) translate([x, y, 4]) cylinder(d = 2.2, h = 40, $fn = 24);
}
module car_cup() {
  translate([CAR_CUP_X, 0, 0]) {
    translate([0, 0, 12]) cylinder(r1 = 8.5, r2 = 10.5, h = 26.01);
    translate([0, 0, 38]) cylinder(r1 = 10.5, r2 = 11.6, h = 1.11);                // the lid
    translate([0, 0, 39.1]) cylinder(r = 11.6, h = 2.2);
    translate([0, 0, 41.29]) scale([1, 1, 0.45]) sphere(10.6);
    translate([0, -5.6, 44.4]) scale([1.5, 1, 1]) cylinder(r1 = 2.2, r2 = 1.6, h = 2.2, $fn = 32);   // the sip spout
  }
}
module car_cup_face2d() {
  for (s = [-1, 1]) translate([CAR_CUP_X + s * 3.9, 32]) scale([1.8, 2.5]) circle(1, $fn = 32);
  translate([CAR_CUP_X, 31.5]) arc2d(5.6, 222, 318, 1.6);
}
module car_door2d() { translate([1.5, 7.6]) { ring2d(5.4, 1.2); text("C", size = 5.2, font = FONT, halign = "center", valign = "center"); } }
module caffeena() {
  difference() {
    union() { car_body(); car_wheels(); car_cup(); }
    car_hubs();
    front_cut() { car_door2d(); car_body(); }
    front_cut() { car_cup_face2d(); car_cup(); }
    difference() { car_stripes(); translate([0, 0, -K_CUT]) car_body(); }
  }
}

// ---------- Port Coffee: the ship in the cup ----------
PORT_SEA = 29;                  // the coffee's surface
module port_cup() { translate([0, 0, 3]) cylinder(r1 = 13, r2 = 21, h = 28, $fn = 160); }
module port_handle() {          // a handle with 45 degree corners: it prints in mid-air without support
  rotate([90, 0, 0]) linear_extrude(6.4, center = true) offset(r = 0.8) offset(delta = -0.8) difference() {
    polygon([[13, 7], [27, 21], [27, 25], [21.5, 30.5], [13, 30.5]]);
    polygon([[13, 12.6], [22.5, 22.1], [22.5, 24], [19.5, 27], [13, 27]]);
  }
}
module port_ship() {
  translate([-1, 0, PORT_SEA]) {
    intersection() {            // the hull, bow to the right
      rotate([90, 0, 0]) linear_extrude(20, center = true) polygon([[-14, -1], [-16, 8], [19, 9.2], [10, -1]]);
      translate([0, 0, -2]) linear_extrude(15) offset(r = 1.5) offset(delta = -1.5) polygon([[-17, -5.5], [7, -5.5], [19.5, 0], [7, 5.5], [-17, 5.5]]);
    }
    rotate([90, 0, 0]) linear_extrude(8, center = true) polygon([[-12, 7.8], [-11, 13], [6, 13], [9, 8.4]]);
    rotate([90, 0, 0]) linear_extrude(6.4, center = true) polygon([[-8, 12.5], [-7.2, 17], [2, 17], [3.6, 12.5]]);
    translate([-3, 0, 16.5]) cylinder(r = 3.1, h = 8, $fn = 48);                   // the funnel, with its band
    translate([-3, 0, 22.4]) cylinder(r1 = 3.1, r2 = 3.9, h = 0.81, $fn = 48);
    translate([-3, 0, 23.2]) cylinder(r = 3.9, h = 2, $fn = 48);
  }
}
module port_ship2d() {
  for (x = [-9, -5, -1, 3]) translate([x - 1, PORT_SEA + 4.8]) circle(1.15, $fn = 24);                 // portholes
  for (x = [-7.5, -4, -0.5, 3]) translate([x - 1, PORT_SEA + 10.8]) square([1.9, 1.9], center = true); // cabin windows
}
module port_cup2d() {
  translate([0, 19]) text("PORT", size = 5.6, font = FONT, halign = "center", valign = "center", spacing = 1.1);
  for (i = [-2:2]) translate([i * 4.4, 9.4]) arc2d(2.2, 20, 160, 1.2);             // waves
}
// the cup, handle and ship are 35% larger than first drawn, the saucer is not (Wes, 2026-11-27: "make the
// white part a little bigger? perhaps not the white circle base it sits on, but taller and bigger.
// perhaps 35% larger"). Scaled from the cup's foot, so it still stands in the saucer.
PORT_GROW = 1.35;
module port() {
  cylinder(r = 21.5, h = 2, $fn = 160); translate([0, 0, 1.99]) cylinder(r1 = 21.5, r2 = 20, h = 1.5, $fn = 160);   // saucer
  translate([0, 0, 3]) scale(PORT_GROW) translate([0, 0, -3]) difference() {
    union() {
      difference() { port_cup(); translate([0, 0, PORT_SEA]) cylinder(r = 18.4, h = 5, $fn = 160); }
      port_handle();
      port_ship();
    }
    front_cut() { port_cup2d(); port_cup(); }
    front_cut() { port_ship2d(); port_ship(); }
  }
}


// ---------- any coffee shop: a cup of coffee ----------
// Port's cup and saucer without the ship: steam curls up off the coffee, a rosetta (leaf) of latte art
// is cut into the coffee's surface, COFFEE and three beans on the cup's front. Same 35% larger cup.
module cf_steam(x, y, h, a, ph) {   // a wisp: sideways at most 1 mm per mm up, so it prints without support
  for (i = [0:13]) let(t0 = i / 14, t1 = (i + 1) / 14, r = 1.95 - 0.5 * t1)
    hull() {
      translate([x + a * sin(360 * t0 + ph), y, PORT_SEA - 1 + h * t0]) sphere(r + 0.5 * (t1 - t0), $fn = 24);
      translate([x + a * sin(360 * t1 + ph), y, PORT_SEA - 1 + h * t1]) sphere(r, $fn = 24);
    }
}
module cf_rosetta2d() {             // the leaf: stacked smiles, widest at the front, a stem through them (paint white)
  translate([0, -3.6]) square([1.3, 13], center = true);
  for (i = [0:4]) let(w = 6.6 - i * 1.05, y0 = -9.5 + i * 3) translate([0, y0 + w]) arc2d(w, 212, 328, 1.15);
}
module cf_cup2d() {
  translate([0, 19]) text("COFFEE", size = 4.6, font = FONT, halign = "center", valign = "center", spacing = 1.08);
  for (i = [-1:1]) translate([i * 7, 9.8]) rotate(-i * 20) scale(0.95) k_icon("bean");
}
module coffee() {
  cylinder(r = 21.5, h = 2, $fn = 160); translate([0, 0, 1.99]) cylinder(r1 = 21.5, r2 = 20, h = 1.5, $fn = 160);   // saucer
  translate([0, 0, 3]) scale(PORT_GROW) translate([0, 0, -3]) difference() {
    union() {
      difference() { union() { port_cup(); port_handle(); } translate([0, 0, PORT_SEA]) cylinder(r = 18.4, h = 5, $fn = 160); }   // the handle's top stops at the rim
      cf_steam(-6.5, 8, 17, 2.4, 0);
      cf_steam(0, 10, 22, 2.6, 140);
      cf_steam(6.5, 8, 15, 2.2, 260);
    }
    front_cut() { cf_cup2d(); port_cup(); }
    translate([0, 0, PORT_SEA - 0.6]) linear_extrude(2) cf_rosetta2d();
  }
}

// ---------- Finders' Coffee (South End, Charlotte): "Find the Good" ----------
// Wes, 2026-12-03: "try again and use their about section" (finderscoffee.com: "We believe in finding
// the good", signed "Find the Good", Wylie is "Chief Finder"). A cup of coffee with FIND THE GOOD on it,
// steam and a latte leaf, and beside it the finder's tool: a portafilter (Wes, 2026-12-03: "instead of a
// magnifying glass, can you replace the finders tool with a portafilter"), its handle raised, a coffee
// bean in its lens: the good, found. Drawn from their words, not their logo (the site shows none).
FD_GROW = 1.12;                 // Port's cup, a little smaller, so the glass fits beside it
FD_CUP = [-7, 0];               // cup centre (handle to the left)
FD_PF = [23, -9];               // the portafilter's basket: x across, y depth (handle runs back from it)
FD_PF_R = 11; FD_PF_H = 9;      // basket radius and height, rim included
FD_PF_TILT = 56;                // handle elevation in degrees: its underside stays 34 degrees off vertical
FD_PF_TURN = 12;                // handle swings this far out to the right of straight back
FD_PF_LEN = 40;
module fd_cup2d() {
  translate([0, 20.5]) text("FIND THE", size = 3.3, font = FONT, halign = "center", valign = "center", spacing = 1.06);
  translate([0, 14.2]) text("GOOD", size = 4.4, font = FONT, halign = "center", valign = "center", spacing = 1.1);
}
module fd_cup() {
  translate([FD_CUP[0], FD_CUP[1], 0]) {
    cylinder(r = 18.5, h = 2, $fn = 160); translate([0, 0, 1.99]) cylinder(r1 = 18.5, r2 = 17, h = 1.5, $fn = 160);   // saucer
    translate([0, 0, 3]) scale(FD_GROW) translate([0, 0, -3]) mirror([1, 0, 0]) difference() {
      union() {
        difference() { union() { port_cup(); port_handle(); } translate([0, 0, PORT_SEA]) cylinder(r = 18.4, h = 5, $fn = 160); }
        cf_steam(-6, 8, 15, 2.2, 40);
        cf_steam(1, 10, 20, 2.5, 200);
      }
      front_cut() { mirror([1, 0, 0]) fd_cup2d(); port_cup(); }
      translate([0, 0, PORT_SEA - 0.6]) linear_extrude(2) translate([0, -2]) cf_rosetta2d();
    }
  }
}
// the portafilter, resting on its basket with the handle raised: a basket of tamped coffee with a lip
// and two ears, a bean pressed into the puck (the good, found), a neck, and a turned handle with a
// round end. The lip and ears flare out at 45 degrees, so nothing prints over air.
function fd_dir() = [sin(FD_PF_TURN) * cos(FD_PF_TILT), cos(FD_PF_TURN) * cos(FD_PF_TILT), sin(FD_PF_TILT)];
module fd_basket() {
  cylinder(r1 = FD_PF_R - 2.2, r2 = FD_PF_R - 0.6, h = FD_PF_H - 1.6, $fn = 96);                // body, a little tapered
  translate([0, 0, FD_PF_H - 2.4]) cylinder(r1 = FD_PF_R - 0.6, r2 = FD_PF_R + 0.8, h = 1.4, $fn = 96);   // lip flares at 45
  translate([0, 0, FD_PF_H - 1.01]) cylinder(r = FD_PF_R + 0.8, h = 1, $fn = 96);
  for (a = [-90, 90]) rotate(a) hull() {                                                     // the two ears that lock it in
    translate([FD_PF_R + 0.5, 0, FD_PF_H - 1]) cube([2.6, 4.2, 2], center = true);
    translate([FD_PF_R - 1.5, 0, FD_PF_H - 4.5]) cube([0.5, 4.2, 0.5], center = true);
  }
}
module fd_handle() {
  d = fd_dir();
  start = [sin(FD_PF_TURN) * (FD_PF_R - 1), cos(FD_PF_TURN) * (FD_PF_R - 1), FD_PF_H - 4];
  hull() { translate(start) sphere(3.1, $fn = 32); translate(start + d * 8) sphere(2.6, $fn = 32); }        // metal neck
  hull() { translate(start + d * 8) sphere(3.0, $fn = 32); translate(start + d * (FD_PF_LEN - 4)) sphere(3.9, $fn = 40); }   // wooden grip, wider toward the end
  translate(start + d * (FD_PF_LEN - 4)) sphere(4.3, $fn = 40);                                // round end
  for (k = [10.5, 13.5]) hull() { translate(start + d * k) sphere(3.4, $fn = 32); translate(start + d * (k + 0.6)) sphere(3.4, $fn = 32); }   // collar rings
}
module fd_portafilter() {
  translate([FD_PF[0], FD_PF[1], 0]) {
    difference() {
      union() { fd_basket(); fd_handle(); }
      translate([0, 0, FD_PF_H - 1.6]) cylinder(r = FD_PF_R - 1.8, h = 5, $fn = 96);       // the tamped puck sits 1.6 mm down
    }
    translate([0, 0, FD_PF_H - 1.61]) linear_extrude(1.2) rotate(20) scale(1.25) k_icon("bean");   // the bean on the puck
  }
}
module finders() { fd_cup(); fd_portafilter(); }

// ---------- Rhino Market & Deli: the rhino, head down over a sandwich ----------
// Wes, 2026-12-04: "Design a 3d model for Rhino market." (rhinomarket.com: family-run market and deli,
// six Charlotte shops, known for its sandwiches.) The rhino stands in profile across the back of the
// base, facing right with its head lowered, as in their logo: big front horn, small second horn,
// shoulder hump, nose down to a deli sandwich lying on the base in front of it. Armour folds, eye,
// mouth, toes and a map pin on the haunch are engraved on both sides.
// Wes, 2026-12-04: "the sandwich looks like its in his mouth, and why is there extra material between
// his legs?" So the sandwich lies clear of the head, the chin comes down to the base on its own, and
// the belly is open: its underside is a short flat bridge from the back legs to the front ones.
RH_HAUNCH = [-22, 0, 24.5]; RH_HAUNCH_R = 15.5;
RH_SHOULDER = [2, 0, 27]; RH_SHOULDER_R = 16.5;
RH_SKULL = [19, 0, 21]; RH_SNOUT = [29.5, 0, 11.5];
RH_LEGS = [-25, 6];                    // short thick legs, at x
RH_LEG_Y = 7.4; RH_LEG_R = 7;
RH_SW = [25.5, -18];                   // the sandwich, lying on the base on the customer's side of the nose
module rh_sw2d(d = 0) { offset(r = 6.4 + d) square([0.6, 9.2], center = true); }   // 13.4 x 22
module rh_lettuce2d() { rh_sw2d(-0.5); for (y = [-7.5:2.5:7.5]) for (s = [-1, 1]) translate([s * 5.15, y]) circle(1.25, $fn = 20);
  for (x = [-3.6, 0, 3.6]) for (s = [-1, 1]) translate([x, s * 9.7]) circle(1.25, $fn = 20); }
module rh_sandwich() {
  translate([RH_SW[0], RH_SW[1], 0]) rotate(90) difference() {
    union() {
      linear_extrude(3.0) rh_sw2d();                                                        // bottom of the roll
      translate([0, 0, 2.99]) linear_extrude(1.2, scale = [1.14, 1.06]) rh_lettuce2d();     // lettuce, frilled, starting inside the roll and flaring out at 45
      translate([0, 0, 4.18]) linear_extrude(1.3) rh_sw2d(-0.7);                            // the meat
      hull() { translate([0, 0, 5.47]) linear_extrude(0.01) rh_sw2d(-0.7); translate([0, 0, 6.5]) linear_extrude(0.01) rh_sw2d(0.3); }   // cheese, widening to the roll
      hull() for (y = [-4.6, 4.6]) translate([0, y, 6.5]) scale([1, 1, 0.66]) intersection() { sphere(6.7, $fn = 64); translate([-8, -8, 0]) cube(16); }   // top of the roll
    }
    // sesame seeds
    for (p = [[-2.4, -7.6, 20], [1.8, -6, -30], [3.2, -8.6, 60], [-0.6, -9.3, -10], [-3.4, 6.4, -40], [1.2, 7.6, 25], [3.4, 5, 70], [-1.2, 9.2, 0], [-2.8, -2.4, 50], [0.4, -1.2, -20], [3, -3.6, 10], [-0.8, 2.6, 35], [2.6, 1.4, -45]])
      translate([p[0], p[1], 6.5 + 0.66 * sqrt(max(1, 44.9 - p[0] * p[0] - pow(max(0, abs(p[1]) - 4.6), 2))) - 0.5]) rotate(p[2]) scale([1.9, 1, 1]) cylinder(r = 0.6, h = 3, $fn = 16);
  }
}
module rh_legs() {
  for (x = RH_LEGS) for (s = [-1, 1]) {
    hull() { translate([x, s * RH_LEG_Y, 0]) cylinder(r = RH_LEG_R, h = 9, $fn = 64); translate([x, s * 5.5, 20]) sphere(10, $fn = 64); }   // a thick thigh, blending into the body
    translate([x, s * RH_LEG_Y, 0]) cylinder(r1 = RH_LEG_R + 1.2, r2 = RH_LEG_R, h = 4.2, $fn = 64);                                      // the foot spreads
  }
}
// under the belly: open. The underside leaves each leg at 45 degrees and then runs flat, a bridge the
// printer lays from the back legs to the front ones (11 mm) and from left to right (4 mm)
module rh_under() {
  difference() {
    union() {
      rotate([90, 0, 0]) linear_extrude(23.4, center = true)
        polygon([[-33, -1], [-18, -1], [-18, 6], [-15, 9], [-4, 9], [-1, 6], [-1, -1], [12, -1], [12, 22], [-33, 22]]);
      rh_legs();
    }
    rotate([90, 0, 90]) translate([0, 0, -50]) linear_extrude(66) polygon([[-4.5, -1], [-4.5, 5.5], [-2, 8], [2, 8], [4.5, 5.5], [4.5, -1]]);
  }
}
module rh_trunk() {                // back, hump and rump
  hull() { translate(RH_HAUNCH) sphere(RH_HAUNCH_R, $fn = 96); translate(RH_SHOULDER) sphere(RH_SHOULDER_R, $fn = 96); }
  hull() { translate(RH_SHOULDER + [-1, 0, 9.5]) scale([1.25, 0.8, 1]) sphere(6.8, $fn = 64); translate(RH_SHOULDER) sphere(RH_SHOULDER_R - 1, $fn = 64); }   // the hump
  rh_under();
}
module rh_head() {                 // neck, skull and the long square-lipped snout, lowered until the chin meets the base;
  hull() {                         // the neck's underside climbs back from there to the chest at 45 degrees
    translate([12, 0, 28.4]) sphere(10, $fn = 64);              // the neck: small enough that its underside stays at 45
    translate(RH_SKULL) scale([1, 0.92, 1]) sphere(9.5, $fn = 64);
    translate(RH_SNOUT) scale([1, 0.95, 1]) sphere(7, $fn = 64);
    for (s = [-1, 1]) translate([RH_SNOUT[0] - 3, s * 3.2, 2]) sphere(2, $fn = 24);
    for (s = [-1, 1]) translate([12.6, s * 5.5, 16.4]) sphere(2, $fn = 24);
  }
  hull() {                          // the wide lip
    translate(RH_SNOUT + [3.4, 0, -1]) scale([1, 1.5, 1]) sphere(4.6, $fn = 48); translate(RH_SNOUT) sphere(6, $fn = 32);
    translate([RH_SNOUT[0] + 2.6, 0, 0.8]) sphere(0.8, $fn = 16);
  }
}
module rh_horns() {
  P = [[32.4, 14.2, 4.3], [35, 22.5, 3.5], [36.6, 28.5, 2.6], [37.2, 33.5, 1.7], [36.9, 37.5, 0.9]];    // x, z, radius: curving up and a touch back
  for (i = [0:len(P) - 2]) hull() for (j = [i, i + 1]) translate([P[j][0], 0, P[j][1]]) sphere(P[j][2], $fn = 40);
  hull() { translate([25, 0, 24.6]) sphere(3.3, $fn = 40); translate([26.2, 0, 32]) sphere(1, $fn = 24); }
}
module rh_ears() {
  for (s = [-1, 1]) hull() { translate([18.6, s * 6, 28.4]) sphere(3.2, $fn = 40); translate([17.4, s * 8.6, 35]) scale([1, 0.6, 1]) sphere(3.4, $fn = 40); translate([16.8, s * 9.6, 40]) sphere(1, $fn = 20); }
}
module rh_tail() {                 // hanging down the rump, lying on it all the way, a tuft at the end
  T = [[-36.2, 30], [-37.3, 25], [-36.6, 20], [-35, 16.5], [-33.9, 14]];
  for (i = [0:len(T) - 2]) hull() for (j = [i, i + 1]) translate([T[j][0], 0, T[j][1]]) sphere(2.1, $fn = 32);
  hull() { translate([-34.1, 0, 13.4]) scale([1, 0.85, 1]) sphere(2.8, $fn = 32); translate([-32.9, 0, 9]) sphere(0.6, $fn = 12); }
}
module rh_solid() { rh_trunk(); rh_head(); rh_horns(); rh_ears(); rh_tail(); }
// engraved on both sides (x across, y up)
module rh_folds2d() {
  translate([-33, 25]) arc2d(20, -50, 52, 1.3);            // front of the rump plate
  translate([17, 26]) arc2d(18, 126, 230, 1.3);            // back of the shoulder plate
  translate([2, 28]) arc2d(14.5, -46, 44, 1.3);            // the neck
  for (x = RH_LEGS) for (o = [-3.2, 0, 3.2]) translate([x + o - 0.55, -1]) square([1.1, 4.8]);   // three toes a foot
}
module rh_face2d() {
  translate([20.8, 23.4]) circle(1.55, $fn = 28);                                     // eye
  translate([20.8, 23.6]) arc2d(3.5, 35, 150, 1.0);                                   // its lid
  translate([34.8, 14]) scale([1.3, 1]) circle(0.95, $fn = 20);                       // nostril
  translate([29.5, 18.4]) arc2d(9.6, 244, 300, 1.1);                                  // the mouth, a small smile
}
module rh_pin2d() { translate([-24, 29.5]) difference() { mini_pin2d(10); translate([0, 1.95]) circle(1.3, $fn = 32); } }
module rh_cuts() {
  front_cut() { rh_folds2d(); rh_trunk(); }
  front_cut(1.2) { rh_face2d(); rh_head(); }
  front_cut(2 * K_CUT) { rh_pin2d(); rh_trunk(); }
}
module rhino() {
  difference() { rh_solid(); rh_cuts(); mirror([0, 1, 0]) rh_cuts(); }
  rh_sandwich();
}

// ---------- Wooden Robot Brewery: a robot whose body is a wooden barrel ----------
// Wes, 2026-12-08: "Can you create a 3d model totem for the wooden robot brewery?" (Urban Farmhouse
// Brewery, South End + NoDa), then, with their logo: "Can you make the robot look more like the
// picture?" So, after the logo: a can-shaped head (a screen round leaf eyes, three dots, a toothy
// grille), an oak barrel body with hoops, metal pipe arms with ball elbows, and a pitchfork held across
// the front of the barrel, tines up to the right beside the head.
// Printable without support: the fork's shaft starts on the base and climbs at 32 degrees, its tines fan
// out at 21-43 degrees with a solid web between them (the crossbar). The left elbow rests on the base;
// the right one sits on a 45 degree bracket out of the barrel's side. Every forearm climbs to its fist on
// the shaft at 45 degrees or steeper. The FavCircles pin is on the back of the barrel.
WR_H = 36; WR_END = 13.5; WR_MID = 16.5;                     // barrel height, end and belly radius
function wr_r(z) = WR_END + (WR_MID - WR_END) * sin(180 * max(0, min(WR_H, z)) / WR_H);
function wr_prof(d = 0) = concat([[0, 0]], [for (i = [0:36]) [wr_r(i * WR_H / 36) + d, i * WR_H / 36]], [[0, WR_H]]);
WR_HOOPS = [[3.2, 5.6], [16.8, 19.2], [30.4, 32.8]];   // three rings, as in the logo (Wes: "add the third ring ... in the middle")
module wr_barrel_plain() { rotate_extrude($fn = 128) polygon(wr_prof()); }
module wr_hoop(z1, z2) {                                     // raised 0.9 mm, its underside a 35 degree bevel
  rotate_extrude($fn = 128) polygon([[0, z1 - 1.6], [wr_r(z1 - 1.6), z1 - 1.6], [wr_r(z1) + 0.9, z1], [wr_r(z2) + 0.9, z2], [0, z2]]);
}
module wr_staves() {                                         // grooves between the staves, 0.7 mm deep
  intersection() {
    difference() { wr_barrel_plain(); rotate_extrude($fn = 128) polygon(wr_prof(-0.7)); }
    for (a = [0:22.5:359]) rotate(a + 11.25) translate([0, -0.45, -1]) cube([30, 0.9, WR_H + 2]);
  }
}
module wr_pin2d() { translate([0, 18]) mini_pin2d(12); }
module wr_barrel() {
  difference() {
    wr_barrel_plain(); wr_staves();
    mirror([0, 1, 0]) front_cut(2 * K_CUT) { wr_pin2d(); wr_barrel_plain(); }   // the pin, on the back
  }
  for (h = WR_HOOPS) wr_hoop(h[0], h[1]);
}
// the head: a can, sitting on a short neck, its underside widening at 45 degrees
WR_HZ = 36; WR_HR = 10.5; WR_HT = 24;                         // neck at the barrel's lid, can radius, height
WR_NECK = 7; WR_NECK_H = 4;                                  // a plain cylinder of a neck (Wes: "make the neck more cylindrical")
// the can's underside widens from the neck at 45 degrees (a flat ledge would print in mid-air); seen from above
// it hides under the can
module wr_head_solid() {
  translate([0, 0, WR_HZ - 0.5]) cylinder(r = WR_NECK, h = WR_NECK_H + 0.5, $fn = 64);
  rotate_extrude($fn = 96) hull() {
    translate([0, WR_HZ + WR_NECK_H]) square([WR_NECK, 0.01]);
    translate([0, WR_HZ + WR_NECK_H + WR_HR - WR_NECK]) square([WR_HR, 0.01]);
    translate([WR_HR - 2, WR_HZ + WR_HT - 2]) circle(2, $fn = 24);
    translate([0, WR_HZ + WR_HT - 0.01]) square([1, 0.01]);
  }
}
module wr_leaf2d(w, h) { R = (w * w / 4 + h * h / 4) / h; intersection() { translate([0, h / 2 - R]) circle(R, $fn = 96); translate([0, R - h / 2]) circle(R, $fn = 96); } }   // a leaf (vesica), w wide, h tall
module wr_face2d() {                                         // x across, y up (z)
  Z = WR_HZ + 3;
  translate([0.6, Z + 14.4]) difference() { offset(r = 1.2) square([14, 6.2], center = true); offset(r = 0.4) square([14, 6.2], center = true); }   // the screen
  for (s = [-1, 1]) translate([s * 3.7 + 0.6, Z + 14.4]) rotate(s * -10) difference() { wr_leaf2d(6, 3.4); square([4.6, 0.6], center = true); }  // leaf eyes, a vein left standing
  for (x = [-1.8, 0, 1.8]) translate([x, Z + 9.6]) circle(0.6, $fn = 16);       // three dots
  translate([0, Z + 6.6]) difference() { offset(r = 1.1) square([8.6, 1.6], center = true); for (x = [-3.3, -1.1, 1.1, 3.3]) translate([x, 0]) square([0.7, 6], center = true); }   // the grille, teeth standing
}
module wr_head() {
  difference() {
    wr_head_solid();
    front_cut(1.2) { wr_face2d(); wr_head_solid(); }
  }
}
// the pitchfork, across the front, with the logo's ladder head (three tines, two crossbars, square openings:
// Wes, 2026-12-08: "make the top of the fork more square like the image"), printed in one piece with the robot
// (Wes: "can we not build the wooden robot and pitchfork as one piece?" ... "do 1."). The right hand holds the
// fork right under its head: that fist is what carries the head's low right corner, so the crossbars climb
// from it to the shaft at 58 degrees (steeper than the 45 used elsewhere; their undersides may print a little
// rough). Nothing starts in mid-air.
WR_FA = 32;                                                  // shaft, degrees from upright, leaning right
WR_F0 = [-16, -19.5];                                        // its foot on the base (x, y); clear of the barrel's middle ring
WR_FL = 58;                                                  // shaft length from the base to the first crossbar
WR_ROD = 3;                                                  // the fork's bars: 3 x 3 mm, edges chamfered 0.5
WR_SOCK = 4.5;                                               // the shaft starts this far below the base top (cut off there)
function wr_dir() = [sin(WR_FA), 0, cos(WR_FA)];
function wr_shaft(z) = [WR_F0[0] + z * tan(WR_FA), WR_F0[1], z];
function wr_fork_pt(x, y) = wr_shaft(0) + x * [cos(WR_FA), 0, -sin(WR_FA)] + y * wr_dir();   // a point of wr_fork2d, placed
module wr_fork2d() {                                         // x across, y along the shaft (0 = top of the base)
  w = WR_ROD; t = 1.7; gap = 2.9;                            // tine width, square openings
  P = t + gap;                                               // tine pitch
  translate([-w / 2, -WR_SOCK + 0.6]) square([w, WR_FL + WR_SOCK - 0.6]);                       // the shaft
  translate([-P - t / 2, WR_FL]) square([2 * P + t, t]);                                        // first crossbar
  translate([-P - t / 2, WR_FL + t + gap]) square([2 * P + t, t]);                              // second crossbar
  for (x = [-P, 0, P]) translate([x, WR_FL]) polygon([[-t / 2, 0], [t / 2, 0], [t / 2, 13], [0, 15.5], [-t / 2, 13]]);   // tines, pointed
  translate([0, WR_FL - 1.6]) square([w + 1.2, 3.2], center = true);                             // the ferrule
}
module wr_fork_flat() {                                      // the fork lying flat, edges chamfered
  linear_extrude(0.5) offset(delta = -0.5) wr_fork2d();
  translate([0, 0, 0.49]) linear_extrude(WR_ROD - 0.98) wr_fork2d();
  translate([0, 0, WR_ROD - 0.5]) linear_extrude(0.5) offset(delta = -0.5) wr_fork2d();
}
module wr_fork_placed() {                                    // standing across the robot
  translate(wr_shaft(0)) multmatrix([[cos(WR_FA), sin(WR_FA), 0, 0], [0, 0, -1, 0], [-sin(WR_FA), cos(WR_FA), 0, 0]]) translate([0, 0, -WR_ROD / 2]) wr_fork_flat();
}
module wr_collar() { translate(wr_shaft(0)) cylinder(r1 = 3.6, r2 = 2.9, h = 1.4, $fn = 40); }   // round the socket
// arms: pipes and ball joints
module wr_pipe(p, q, r1 = 2.3, r2 = 2.1) { hull() { translate(p) sphere(r1, $fn = 32); translate(q) sphere(r2, $fn = 32); } }
WR_SH_L = [-13.6, -1, 30]; WR_EL_L = [-18, -11, 3.4]; WR_HA_L = wr_shaft(24);   // left: shoulder, elbow on the base, forearm across the barrel to a fist low on the shaft
WR_SH_R = [13.6, -1, 30];  WR_EL_R = [21, -5, 14];    WR_HA_R = wr_fork_pt(4.6, WR_FL - 2);   // right: elbow out to the side, fist under the fork head's right corner
// a fist tapers down into its forearm; its ball sits 1.2 mm toward the forearm's side, so its lowest point is
// inside the shaft or the forearm, never beside them in mid-air
module wr_fist(h, el, side) { c = h + [side * 1.2, 1, 0]; u = (el - c) / norm(el - c); hull() { translate(c) sphere(3.4, $fn = 40); translate(c + 4 * u) sphere(1.8, $fn = 24); } }
module wr_arms() {
  for (s = [WR_SH_L, WR_SH_R]) translate(s) sphere(3.6, $fn = 40);
  wr_pipe(WR_SH_L, WR_EL_L); translate(WR_EL_L) sphere(3.4, $fn = 40); wr_pipe(WR_EL_L, WR_HA_L, 2.1, 2.1);
  wr_pipe(WR_SH_R, WR_EL_R); translate(WR_EL_R) sphere(3.4, $fn = 40); wr_pipe(WR_EL_R, WR_HA_R, 2.1, 2.1);
  hull() { translate(WR_EL_R) sphere(3.4, $fn = 40); translate([wr_r(4) - 1.5, -1, WR_EL_R[2] - (WR_EL_R[0] - wr_r(4) + 1.5) - 4]) sphere(0.5, $fn = 12); }   // its bracket
  wr_fist(WR_HA_L, WR_EL_L, -1); wr_fist(WR_HA_R, WR_EL_R, 0);
}
// a beer mug on the left and a coffee cup on the right (Wes, 2026-12-08: "add a beer mug on one side and a
// coffee cup on the other"; then "get rid of the beer foam ... get rid of the rising coffee steam, put a heart in
// the center of the cup that barista's do"). Handles face outward, their corners at 45 degrees.
WR_MUG = [-28, 4]; WR_CUP = [28.5, 8];
module wr_handle(o, i, w) { rotate([90, 0, 0]) linear_extrude(w, center = true) offset(r = 0.5) offset(delta = -0.5) difference() { polygon(o); polygon(i); } }
module wr_mug_body() { cylinder(r = 5.6, h = 14, $fn = 64); }
module wr_mug() {
  translate([WR_MUG[0], WR_MUG[1], 0]) {
    difference() {
      union() {
        cylinder(r = 6, h = 1.6, $fn = 64);                                         // the thick glass foot
        wr_mug_body();
      }
      translate([0, 0, 13.2]) cylinder(r = 4.7, h = 2, $fn = 64);                   // the beer, just below the rim
      front_cut(0.9) { for (x = [-2.6, 0, 2.6], z = [4.2, 8.4]) translate([x, z + (x == 0 ? 2.1 : 0)]) scale([0.75, 1]) circle(1.35, $fn = 24); wr_mug_body(); }   // the dimples
    }
    mirror([1, 0, 0]) wr_handle([[5, 2.5], [9.6, 7.1], [9.6, 10.5], [7.6, 12.5], [5, 12.5]], [[5, 5.8], [7.6, 8.4], [7.6, 9.9], [6.6, 10.9], [5, 10.9]], 3);
  }
}
module wr_cup_body() { translate([0, 0, 1.3]) cylinder(r1 = 4, r2 = 5.4, h = 10, $fn = 64); }
module wr_latte_heart2d() {        // the barista's heart: lobes away from the customer, its point toward them
  translate([0, -0.2]) { translate([0, -0.55]) rotate(45) square(2.6, center = true); for (sx = [-1, 1]) translate([sx * 0.92, 0.4]) circle(1.32, $fn = 32); }
}
module wr_cup() {
  translate([WR_CUP[0], WR_CUP[1], 0]) {
    cylinder(r1 = 6, r2 = 6.8, h = 1.3, $fn = 64);                                 // the saucer
    difference() {
      wr_cup_body();
      translate([0, 0, 10.1]) cylinder(r = 4.7, h = 2, $fn = 64);                   // the coffee, 1.2 mm below the rim
      front_cut(0.9) { translate([0, 6.2]) k_icon("bean"); wr_cup_body(); }
    }
    wr_handle([[3.8, 2.6], [8, 7.1], [8, 8.6], [6.6, 10], [4.2, 10]], [[4.6, 5.9], [6.5, 7.9], [6.5, 8.1], [5.9, 8.7], [4.6, 8.7]], 2.6);   // starts inside the wall
    translate([0, 0, 10.09]) linear_extrude(0.8) scale(1.25) wr_latte_heart2d();               // latte art: a poured heart (paint it white)
  }
}
module woodenrobot() { wr_barrel(); wr_head(); wr_arms(); wr_fork_placed(); wr_collar(); wr_mug(); wr_cup(); }

// ---------- YUME Ramen Sushi & Bar (South End): a bowl of ramen, two nigiri and the tree house ----------
// Wes, 2026-12-10: "Can you design a 3D totem register print for yume?" Their logo is a hexagon round a
// house in a tree; the menu is ramen and sushi. So: a ramen bowl with 夢 (yume, "dream") on its front, an egg,
// naruto, chashu, scallions and a sheet of nori in the broth, noodles lifted out on a pair of chopsticks; two
// nigiri (salmon, and tamago in a band of nori) on a board; behind them the tree house in its hexagon, engraved
// on a standing plaque shaped like the house's gable.
// Printable without support: the bowl flares at 33 degrees, the noodles climb in waves of at most ~41 degrees
// and carry the chopsticks (27 degrees from upright) from where they pinch them; the plaque's sides are upright,
// its gable a roof; the fish drapes over the rice at 45 degrees.
YM_BOWL = [13, -3]; YM_RIM = 17; YM_BROTH = 15.2;
function ym_prof() = [[0, 0], [7.6, 0], [7.6, 1.6], [8.6, 2.6], [17.6, YM_RIM - 0.6], [17.8, YM_RIM - 0.2], [17.4, YM_RIM], [16.4, YM_RIM], [15.6, YM_BROTH], [0, YM_BROTH]];
module ym_bowl_plain() { rotate_extrude($fn = 160) polygon(ym_prof()); }
module ym_kanji2d() { translate([0, 9.6]) text("夢", size = 8.4, font = "Hiragino Sans GB:style=W6", halign = "center", valign = "center"); }
module ym_bowl() {
  difference() {
    ym_bowl_plain();
    front_cut(1.0) { ym_kanji2d(); ym_bowl_plain(); }
  }
}
// on the broth (bowl coordinates)
module ym_naruto2d() {
  difference() {
    union() { circle(3, $fn = 48); for (a = [0:30:330]) rotate(a) translate([3, 0]) circle(0.55, $fn = 12); }   // the scalloped edge
    for (i = [0:40]) let(t = i * 18, r1 = 0.25 + t / 360 * 0.95, r2 = 0.25 + (t + 18) / 360 * 0.95)
      hull() { rotate(t) translate([r1, 0]) circle(0.32, $fn = 10); rotate(t + 18) translate([r2, 0]) circle(0.32, $fn = 10); }   // the pink swirl
  }
}
module ym_toppings() {
  B = YM_BROTH - 0.05;
  translate([-7, 1.5, B]) difference() {                                           // half a soft egg, its yolk sunk in
    intersection() { scale([1, 0.7, 0.48]) sphere(5, $fn = 64); translate([-6, -6, 0]) cube([12, 12, 6]); }
    translate([0, 0, 1.75]) cylinder(r = 2.3, h = 2, $fn = 40);
  }
  translate([-1, 7, B]) linear_extrude(1.4) ym_naruto2d();                         // naruto
  translate([7.5, 4.5, B]) difference() { cylinder(r = 4.4, h = 1.3, $fn = 48); translate([0, 0, 0.8]) linear_extrude(1) difference() { circle(3.7, $fn = 48); circle(3.1, $fn = 48); } }   // chashu, its rim of fat
  for (p = [[-3, -2.5], [0.5, -1], [9.5, -5.5], [-10.5, -4.5], [-6, -8], [11, 0.5], [3.5, 11.5]])
    translate([p[0], p[1], B]) linear_extrude(0.8) difference() { circle(1.15, $fn = 20); circle(0.5, $fn = 12); }   // scallions
  translate([-7.5, 9.6, B]) hull() { cube([10.5, 1.3, 0.1]); translate([0.4, 0, 12.6]) cube([9.7, 1.3, 0.1]); }   // a sheet of nori, standing at the back
}
// the noodles: four strands out of the broth, waving up into the chopsticks' pinch
YM_LIFT = [3, -6.5]; YM_PINCH = 33;
function ym_strand(o, ph, z) = let(f = (z - YM_BROTH) / (YM_PINCH - YM_BROTH)) [YM_LIFT[0] + o[0] * (1 - f) + 0.8 * sin(360 * z / 7 + ph), YM_LIFT[1] + o[1] * (1 - f), z];
module ym_noodles() {
  for (s = [[[-2.6, -0.8], 0], [[-0.8, 1.4], 90], [[1, -1.4], 200], [[2.7, 0.9], 290]])
    for (z = [YM_BROTH - 0.6:1:YM_PINCH - 1]) hull() { translate(ym_strand(s[0], s[1], z)) sphere(0.85, $fn = 16); translate(ym_strand(s[0], s[1], z + 1)) sphere(0.85, $fn = 16); }
  hull() for (s = [0, 90, 200, 290]) translate(ym_strand([0, 0], s, YM_PINCH)) sphere(0.95, $fn = 16);   // where they're pinched
}
YM_CHOP = [0.42, 0.28, 1] / norm([0.42, 0.28, 1]);
module ym_chopsticks() {
  for (s = [-1, 1]) let(a = [YM_LIFT[0] + s * 0.75, YM_LIFT[1], YM_PINCH - 0.4], b = a + 26 * YM_CHOP + [s * 1.5, 0, 0])
    hull() { translate(a) sphere(0.75, $fn = 16); translate(b) sphere(1.25, $fn = 20); }
}
// two nigiri on a board, front left
YM_BOARD = [-22, -11];
module ym_rice() { hull() { linear_extrude(0.1) offset(r = 1.6) square([3, 7], center = true); for (x = [-1, 1], y = [-3, 3]) translate([x, y, 2.6]) sphere(1.9, $fn = 24); } }
module ym_fish() { hull() { for (x = [-1.7, 1.7]) { translate([x, 0, 5.3]) sphere(0.9, $fn = 16); for (y = [-4.9, 4.9]) translate([x, y, 3.3]) sphere(0.9, $fn = 16); for (y = [-3.4, 3.4]) translate([x, y, 4.8]) sphere(0.9, $fn = 16); } } }
module ym_salmon() {
  ym_rice();
  difference() {
    ym_fish();
    intersection() {                                                               // stripes of fat, 0.5 mm into the top
      difference() { ym_fish(); translate([0, 0, -0.5]) ym_fish(); }
      for (y = [-4.5:1.8:4.5]) translate([0, y, 0]) rotate(-30) cube([12, 0.6, 20], center = true);
    }
  }
}
module ym_tamago() {
  ym_rice();
  hull() { for (x = [-1.9, 1.9], y = [-5.2, 5.2]) translate([x, y * 0.9, 4.2]) sphere(0.8, $fn = 16); for (x = [-1.9, 1.9], y = [-5.2, 5.2]) translate([x, y * 0.9, 5.1]) sphere(0.8, $fn = 16); }   // the omelette block
  intersection() { scale([1.16, 1, 1.03]) { ym_rice(); hull() for (x = [-1.9, 1.9], y = [-5.2, 5.2]) translate([x, y, 5.1]) sphere(0.8, $fn = 16); } translate([-6, -1.1, 0]) cube([12, 2.2, 10]); }   // its band of nori
}
module ym_board() {
  translate([YM_BOARD[0], YM_BOARD[1], 0]) {
    linear_extrude(2.4) offset(r = 1.2) square([24, 10], center = true);
    translate([-6.2, 0, 2.35]) ym_salmon();
    translate([6.2, 0, 2.35]) ym_tamago();
  }
}
// the tree house in its hexagon, on a plaque shaped like a gable
YM_PLAQUE = [-20, 17]; YM_PT = 4.5; YM_HZ = 24;          // where it stands, its thickness, the hexagon's centre
module ym_hex2d(r) { translate([0, YM_HZ]) rotate(90) circle(r, $fn = 6); }
module ym_plaque2d() { offset(r = 1) offset(delta = -1) hull() { ym_hex2d(17); translate([-17 * cos(30), 0]) square([34 * cos(30), 1]); } }   // the hexagon's gable on upright sides
module ym_plaque_solid() { rotate([90, 0, 0]) linear_extrude(YM_PT, center = true) ym_plaque2d(); }
module ym_logo2d() {
  difference() { ym_hex2d(15.2); ym_hex2d(14); }                                   // the hexagon
  translate([0.5, 4.2]) text("YUME", size = 3.6, font = FONT, halign = "center", valign = "center", spacing = 1.7);   // the name under it, spaced as in the logo
  translate([0, YM_HZ]) scale(0.86) {
    difference() { polygon([[-9.5, 2.5], [9.5, 2.5], [0, 11.5]]); for (z = [4.6, 7]) translate([0, z]) square([20, 0.8], center = true); }   // the thatched roof
    difference() { translate([-6, -3]) square([12, 5.6]); translate([-4.9, -1.9]) square([9.8, 3.4]); }   // the walls
    translate([-1.3, -3]) square([2.6, 4]);                                         // the door
    for (x = [-3.6, 3.6]) translate([x - 0.8, -1]) square([1.6, 1.6]);              // windows
    polygon([[-1.5, -15.5], [1.5, -15.5], [0.8, -3], [-0.8, -3]]);                  // the trunk
    for (s = [-1, 1]) {
      hull() { translate([0, -7.5]) circle(0.75, $fn = 12); translate([s * 6, -3.2]) circle(0.75, $fn = 12); }      // branches holding the house
      hull() { translate([0, -11]) circle(0.7, $fn = 12); translate([s * 9, -8]) circle(0.6, $fn = 12); }           // the fern-like boughs
      for (i = [0:3]) translate([s * (2.4 + i * 1.95), -9.6 + i * 0.62]) rotate(s * 40 + 90) wr_leaf2d(3.6, 1.6);   // their leaves, above the bough
      for (i = [0:2]) translate([s * (3.4 + i * 1.95), -12.3 + i * 0.62]) rotate(s * -40 + 90) wr_leaf2d(3.2, 1.4);  // and below it
      for (c = [[8.3, -1.4, 1.6], [10.3, 0.2, 1.3], [9.6, -3.4, 1.2]]) translate([s * c[0], c[1]]) circle(c[2], $fn = 20);   // shrubs beside the house
    }
  }
}
module ym_plaque() {
  translate([YM_PLAQUE[0], YM_PLAQUE[1], 0]) difference() {
    ym_plaque_solid();
    front_cut(1.0) { ym_logo2d(); ym_plaque_solid(); }
  }
}
module yume() {
  translate([YM_BOWL[0], YM_BOWL[1], 0]) { ym_bowl(); ym_toppings(); ym_noodles(); ym_chopsticks(); }
  ym_board(); ym_plaque();
}
K_ICONS_YUME = [["ramen", "sushi", "drink"], ["drink", "sushi", "ramen"]];   // ramen, sushi, the bar
K_ICONS_WR = [["beer", "food", "music"], ["drink", "park", "shop"]];   // the taproom, food trucks, music; patio, merch

// ---------- Sal's Bakery: the baker ----------
// Wes, 2026-12-10: "make the totem a male baker with his hat and spoon and whatever else you think would
// make it cool". A round baker in his whites: tall pleated toque, handlebar mustache, SAL on the apron's
// bib and a heart on its pocket; the big wooden spoon stood up like a staff in his right hand, a
// baguette in the crook of his left arm, a cupcake by his feet. Everything stands on the base or leans
// on him; balls that start in mid-air get a cone under them (drop), the mustache a 45 degree underside.
SB_HZ = 53; SB_HR = 11.5;                                  // the head: two balls stacked 5 mm, so the face is upright
function sb_prof() = [[0, 0], [12.5, 0], [14.5, 4], [16.5, 12], [17, 19], [16.3, 26], [14.5, 32], [13, 36], [12, 40], [9, 44], [0, 44]];
module sb_coat() { rotate_extrude($fn = 160) polygon(sb_prof()); }
module sb_apron2d() {                                     // x across, y up; outlines only (paint pen)
  difference() {
    offset(r = 0.35) sb_apron_shape();
    offset(r = -0.35) sb_apron_shape();
  }
  translate([0, 11]) difference() { offset(r = 0.35) sb_pocket(); offset(r = -0.35) sb_pocket(); }
  translate([0, 12.4]) polygon(heart_pts(4.2));
  translate([0, 31.6]) text("SAL", size = 3.6, font = FONT, halign = "center", valign = "center", spacing = 1.1);
  translate([0, 41.4]) ring2d(9.8, 0.7);                   // the coat's collar
}
module sb_apron_shape() { offset(r = 2) offset(delta = -2) union() { translate([-11.5, 2]) square([23, 25]); translate([-6.5, 26]) square([13, 9]); } }
module sb_pocket() { offset(r = 1) offset(delta = -1) translate([-5, -3.4]) square([10, 7]); }
module sb_body() { difference() { sb_coat(); front_cut(0.7) { sb_apron2d(); sb_coat(); } } }
module sb_shoes() { for (s = [-1, 1]) hull() { translate([s * 5.6, -8, 1.8]) sphere(3, $fn = 32); translate([s * 6, -14.2, 1.6]) sphere(2.6, $fn = 32); } }

module sb_head_solid(t = 0) { hull() for (z = [0, 5]) translate([0, 0, SB_HZ + z]) sphere(SB_HR + t, $fn = 96); }
// the handlebar mustache: a chain of puffs along the upper lip, curling up at the ends. Each puff has a
// cone under it running into the face (3 in, 6 down), so it never starts in mid-air.
SB_STACHE = [[0.9, 2.5, 1.8], [2.8, 2.2, 1.95], [4.8, 1.8, 1.8], [6.5, 1.9, 1.5], [7.8, 2.7, 1.2], [8.5, 3.9, 1.0], [8.2, 5.1, 0.85]];
module sb_puff(x, z, r) {
  y = -sqrt(SB_HR * SB_HR - x * x); n = [x, y] / SB_HR;    // the face's outward direction, level
  c = n * (SB_HR + r - 1.1);
  hull() { translate([c[0], c[1], SB_HZ + z]) sphere(r, $fn = 24); translate([c[0] - 3 * n[0], c[1] - 3 * n[1], SB_HZ + z - 6]) sphere(0.3, $fn = 8); }
}
module sb_stache() {
  for (m = [0, 1]) mirror([m, 0, 0]) for (i = [0:len(SB_STACHE) - 2]) hull() {
    sb_puff(SB_STACHE[i][0], SB_STACHE[i][1], SB_STACHE[i][2]);
    sb_puff(SB_STACHE[i + 1][0], SB_STACHE[i + 1][1], SB_STACHE[i + 1][2]);
  }
}
module sb_face2d() {                                      // engraved: happy closed eyes, brows, the smile
  for (s = [-1, 1]) {
    translate([s * 4.4, SB_HZ + 6]) intersection() { ring2d(2.1, 0.95); translate([-3, 0]) square([6, 3]); }
  }
  translate([0, SB_HZ - 1.4]) intersection() { ring2d(2.8, 0.75); translate([-3, -3]) square([6, 1.6]); }
}
module sb_nose() { hull() { translate([0, -SB_HR - 0.6, SB_HZ + 3.7]) sphere(2.7, $fn = 32); translate([0, -SB_HR + 0.6, SB_HZ + 0.6]) sphere(0.3, $fn = 8); } }
module sb_ears() {                                        // teardrops, point down, 45 degree sides; the part of the point
  for (m = [0, 1]) mirror([m, 0, 0]) intersection() {       // that would stand out from the head is cut back at 45 degrees
    translate([10.8, 0.6, SB_HZ + 2.6]) rotate([0, 90, 0]) linear_extrude(3.6, center = true) rotate(90) hull() { circle(2.6, $fn = 32); translate([0, -2.6 * sqrt(2)]) circle(0.1, $fn = 8); }
    translate([11.2, 0, SB_HZ - 1.1]) rotate([0, -45, 0]) translate([-20, -10, 0]) cube([20, 20, 20]);
  }
}
SB_HAT = SB_HZ + 10;                                      // the band starts just above the brows
function sb_hat_prof() = [[0, SB_HAT - 1.5], [10.2, SB_HAT - 1.5], [12.1, SB_HAT + 0.4], [12.1, SB_HAT + 4.6], [15, SB_HAT + 7.5], [15, SB_HAT + 13], [0, SB_HAT + 13]];
module sb_hat() {
  difference() {
    union() {
      rotate_extrude($fn = 128) polygon(sb_hat_prof());
      for (a = [0:60:300]) rotate(a + 30) translate([9, 0, SB_HAT + 13]) sphere(6, $fn = 48);   // the puffed top
      translate([0, 0, SB_HAT + 13.8]) sphere(7, $fn = 48);
    }
    for (a = [0:30:330]) rotate(a) translate([14.4, -0.4, SB_HAT + 8.2]) cube([2, 0.8, 5.2]);   // pleats
    for (a = [15:30:345]) rotate(a) translate([11.5, -0.35, SB_HAT + 1.4]) cube([2, 0.7, 2.4]);   // stitching on the band
  }
}
module sb_head() { difference() { union() { sb_head_solid(); sb_ears(); } front_cut(0.7) { sb_face2d(); sb_head_solid(); } } sb_nose(); sb_stache(); sb_hat(); }

// the wooden spoon, stood on the base like a staff, in his right hand (the customer's left)
SB_SP = [-23, -5];
module sb_spoon_solid() {
  translate([SB_SP[0], SB_SP[1], 0]) {
    translate([0, 0, -1]) cylinder(r1 = 1.9, r2 = 1.5, h = 49, $fn = 32);
    hull() { translate([0, 0, 60]) scale([5, 2, 7.5]) sphere(1, $fn = 64); translate([0, 0, 47.5]) sphere(1.5, $fn = 24); }
  }
}
module sb_spoon() { difference() { sb_spoon_solid(); front_cut(0.6) { translate([SB_SP[0], 60]) scale([1, 1.5]) ring2d(3.2, 0.6); sb_spoon_solid(); } } }
module sb_arm(sh, el, ha) {                               // shoulder (in the coat), elbow resting on it, hand
  hull() { translate(sh) sphere(4, $fn = 32); translate(el) sphere(3.4, $fn = 32); }
  hull() { translate(el) sphere(3.4, $fn = 32); translate(ha) sphere(2.9, $fn = 32); }
  translate(el) drop(3.4);
  translate(ha) drop(3.2);
}
module sb_arms() {
  sb_arm([-10.5, 0, 38.5], [-14.6, -3, 23], [SB_SP[0], SB_SP[1], 35]);
  sb_arm([10.5, 0, 38.5], [14.6, -2, 26], [8, -13.6, 23.5]);
}
// the baguette, in the crook of his left arm, its end on the base
SB_BG0 = [25, 4, -3]; SB_BG1 = [8.5, -9, 45];
function sb_unit(v) = v / norm(v);
module sb_baguette() {
  u = sb_unit(SB_BG1 - SB_BG0); L = norm(SB_BG1 - SB_BG0);
  n = sb_unit([0, -1, 0] - ([0, -1, 0] * u) * u);         // the side facing the customer
  sx = cross(u, n);
  difference() {
    hull() { translate(SB_BG0) sphere(1.8, $fn = 24); translate(SB_BG0 + 6 * u) sphere(3.6, $fn = 40);
             translate(SB_BG0 + (L - 6) * u) sphere(3.6, $fn = 40); translate(SB_BG1) sphere(1.8, $fn = 24); }
    for (t = [12:6.5:L - 8]) let(p = SB_BG0 + t * u + 3.3 * n)
      hull() { translate(p + 2 * u + 1.4 * sx) sphere(0.55, $fn = 12); translate(p - 2 * u - 1.4 * sx) sphere(0.55, $fn = 12); }
  }
}
// a cupcake by his feet: fluted wrapper, swirled icing, a cherry
SB_CC = [25, -18];
function sb_icing() = [[0, 4.8], [5.3, 4.8], [5.7, 5.9], [4.3, 7.3], [4.7, 7.9], [3.1, 9.5], [3.3, 10.1], [1.6, 11.6], [0, 11.9]];
module sb_cupcake() {
  translate([SB_CC[0], SB_CC[1], 0]) {
    difference() {
      cylinder(r1 = 4, r2 = 5, h = 5, $fn = 64);
      for (a = [0:24:336]) rotate(a) translate([4.6, -0.3, 0.6]) rotate([0, -11, 0]) cube([2, 0.6, 3.8]);
    }
    rotate_extrude($fn = 96) polygon(sb_icing());
    translate([0, 0, 12.6]) drop(1.5);
  }
}
module baker() { sb_body(); sb_shoes(); sb_head(); sb_arms(); sb_spoon(); sb_baguette(); sb_cupcake(); }
K_ICONS_SAL = [["croissant", "cupcake", "coffee"], ["bread", "donut", "togo"]];   // pastry, cakes, coffee; loaves, donuts, to go

// ---------- The Giddy Goat Coffee Roasters (Charlotte: 1217 The Plaza, and South End) ----------
// Wes, 2026-12-11, with their logo: "Please make a 3d totem for the giddy Goat". The logo's goat prances
// on a coffee bean with a steaming cup in its hoof (the legend of the goats that found coffee). Here it
// stands in profile, facing right, in the logo's pose (Wes, 2026-12-11: first "Make it more realistic
// like the goat in the image", then "make it closer to the logo's pose"): hind hooves on a long coffee
// bean, body rising gently, head level, long ridged horns sweeping back over the shoulders, ears
// hanging, a tufted tail held up, a raised collar. The near front leg reaches forward and holds a
// steaming cup in the air; the far one is tucked, hoof down. Round eyes, a toothy grin, nostrils, the
// thigh line and a map pin are engraved on both sides; a bean on the cup.
// THIS FIGURE PRINTS WITH SUPPORTS (tree supports, from the base): the belly, chin, horns, tucked hoof
// and the cup hang in the air. The earlier support-free versions (reared up, hooves on a mug standing
// on the base) are in git history, 2026-12-11.
GG_S = 0.95;                               // the whole figure: 66 mm above the base
GG_BEAN = [-4, 0]; GG_BEAN_R = [28, 13, 8];
GG_RUMP = [-15, 0, 31]; GG_CHEST = [6, 0, 42];
GG_CUP = [31.2, 0, 27.5]; GG_CUP_H = 13;   // the cup, held in the air: centre and the height of its foot
function gg_cup_r(z) = 5 + 3 * sqrt(max(0, z) / GG_CUP_H);     // a round-bellied cup
function gg_side(P, s) = [for (p = P) [p[0], s * p[1], p[2], p[3]]];
module gg_ball(p, f = 40) { translate([p[0], p[1], p[2]]) sphere(p[3], $fn = f); }
module gg_chain(P, f = 40) { for (i = [0:len(P) - 2]) hull() { gg_ball(P[i], f); gg_ball(P[i + 1], f); } }   // x, y, z, radius: a limb through its joints
module gg_bean_solid(t = 0) { translate([GG_BEAN[0], GG_BEAN[1], 0]) intersection() { scale(GG_BEAN_R - [t, t, t]) sphere(1, $fn = 128); translate([-40, -40, 0]) cube(80); } }
module gg_crease2d() {                      // the bean's crease: a slow S along its length
  P = [for (i = [0:24]) [-24 + 48 * i / 24, 2.8 * sin(360 * i / 24)]];
  for (i = [0:23]) hull() { translate(P[i]) circle(1.1, $fn = 16); translate(P[i + 1]) circle(1.1, $fn = 16); }
}
module gg_bean() { difference() { gg_bean_solid(); difference() { translate([GG_BEAN[0], GG_BEAN[1], 0]) linear_extrude(20) gg_crease2d(); gg_bean_solid(1.8); } } }
// hind legs: hoof on the bean, pastern, cannon back to the hock, then forward up into the thigh
GG_HIND = [[-17, 5.6, 10, 3.2], [-21.5, 5.6, 19, 3.7], [-13.5, 3, 29, 8.5]];
module gg_hoof(x, y, z0, h, r) {            // a cloven hoof: longer toward the toe, narrower at the top
  hull() { translate([x, y, z0]) linear_extrude(0.01) hull() { circle(r, $fn = 40); translate([1.8, 0]) circle(r - 0.5, $fn = 32); }
           translate([x - 0.2, y, z0 + h]) linear_extrude(0.01) circle(r - 0.5, $fn = 32); }
}
module gg_hind() { for (s = [-1, 1]) { gg_hoof(-17, s * 5.6, 4, 6, 3.8); gg_chain(gg_side(GG_HIND, s), 72); } }
module gg_trunk() {
  hull() { gg_ball(concat(GG_RUMP, [9.6]), 96); translate([-4, 0, 35]) scale([1, 1.04, 1]) sphere(10.6, $fn = 96); gg_ball(concat(GG_CHEST, [10]), 96); }   // rump, belly, chest
  hull() { gg_ball([4, 0, 46.5, 7], 64); gg_ball(concat(GG_CHEST, [9]), 64); }                          // the withers
  for (s = [-1, 1]) gg_ball([9, s * 5.2, 40.5, 5.6], 64);                                               // shoulders
  gg_hind();
}
// front legs, as in the logo: the near one reaches forward and holds the cup, the far one is tucked, hoof down
GG_REACH = [[9.5, -6, 39.5, 4.4], [17.5, -5.5, 34.6, 3.5], [22.4, -3.6, 35, 3.1], [24.6, -2.2, 35.4, 2.8]];
GG_TUCK = [[9.5, 6, 39.5, 4.4], [16.8, 5.6, 33.2, 3.3], [15.2, 5.6, 26.6, 2.8]];
module gg_fore() {
  gg_chain(GG_REACH, 48);
  gg_chain(GG_TUCK, 48);
  hull() { gg_ball([15.2, 5.6, 26.6, 2.8]); gg_ball([15.9, 5.6, 22.8, 2.3]); }                          // the tucked hoof
}
GG_NECK = [[8, 0, 45, 7.4], [13, 0, 51, 5.7], [14.5, 0, 56, 5.7]];
module gg_skull() {                         // the long face: cranium, bridge of the nose, muzzle, lower jaw
  hull() { translate([14.8, 0, 57.3]) scale([1, 0.92, 1]) sphere(6.2, $fn = 64); gg_ball([21.5, 0, 55.6, 4.3], 48); translate([26.4, 0, 53.4]) scale([1, 0.95, 1]) sphere(3.2, $fn = 48); gg_ball([24.8, 0, 51.6, 2.8]); }
}
module gg_beard() { hull() { gg_ball([23, 0, 50.6, 2.2]); gg_ball([21.6, 0, 46, 0.8], 16); } }       // a tuft under the chin
module gg_eyes() { for (s = [-1, 1]) gg_ball([17.6, s * 4.4, 58.7, 2.25]); }                         // big round eyes
module gg_ears() {                          // hanging beside the head
  for (s = [-1, 1]) hull() { gg_ball([11.6, s * 6, 59.6, 2]); translate([10.4, s * 7, 55.6]) scale([1.15, 0.6, 1.5]) sphere(2.4, $fn = 32); gg_ball([10.2, s * 6.2, 50.8, 1.4], 20); }
}
GG_HORN = [[13, 2.8, 62, 3.0], [9.6, 3.6, 65.8, 2.7], [4.2, 4.4, 67.8, 2.3], [-1.8, 5, 67.4, 1.8], [-7.6, 5.6, 65, 1.0]];   // long, sweeping back level over the shoulders
module gg_horns() {
  for (s = [-1, 1]) { gg_chain(gg_side(GG_HORN, s));
    for (i = [1:3]) let(a = GG_HORN[i - 1], b = GG_HORN[i]) for (t = [0.25, 0.75]) gg_ball([a[0] + t * (b[0] - a[0]), s * (a[1] + t * (b[1] - a[1])), a[2] + t * (b[2] - a[2]), a[3] + t * (b[3] - a[3]) + 0.35], 24); }   // the ridges
}
module gg_tail() { gg_chain([[-23, 0, 34.5, 3], [-27.2, 0, 39.5, 2.7], [-29.4, 0, 44.8, 1.5]]); }   // up, with a tuft
// the collar: a band round the base of the neck, level, its edges bevelled
module gg_neck_cut(z, grow) { intersection() { gg_chain([for (p = GG_NECK) [p[0], p[1], p[2], p[3] + grow]], 72); translate([-30, -30, z]) cube([60, 60, 0.02]); } }
module gg_collar() {
  hull() { gg_neck_cut(47.6, 0); gg_neck_cut(48.8, 1.2); }
  hull() { gg_neck_cut(48.8, 1.2); gg_neck_cut(50.2, 1.2); }
  hull() { gg_neck_cut(50.2, 1.2); gg_neck_cut(51.4, 0); }
}
module gg_goat() { gg_trunk(); gg_fore(); gg_chain(GG_NECK, 72); gg_collar(); gg_skull(); gg_beard(); gg_eyes(); gg_ears(); gg_horns(); gg_tail(); }
module gg_line2d(P, w) { for (i = [0:len(P) - 2]) hull() { translate(P[i]) circle(w / 2, $fn = 12); translate(P[i + 1]) circle(w / 2, $fn = 12); } }
module gg_marks2d() {                       // engraved on both sides (x across, y up)
  translate([18, 58.7]) circle(1.05, $fn = 24);                                        // pupil
  translate([28.3, 54.3]) circle(0.7, $fn = 16);                                       // nostril
  gg_line2d([[19.4, 53.6], [22.4, 52.5], [25.8, 52.1], [28.5, 52.8]], 0.9);            // the grin
  for (x = [22, 24, 26]) translate([x - 0.35, 52.2]) square([0.7, 1.7]);               // teeth
  translate([-13.5, 29]) arc2d(8.2, -72, 48, 1.1);                                     // the thigh
  translate([-21, 9.2]) square([8.4, 0.9]);                                            // top of the hind hoof
  translate([-16.3, 3.6]) square([0.9, 3.6]);                                          // cloven
}
module gg_pin2d() { translate([-13.5, 29.6]) difference() { mini_pin2d(8.6); translate([0, 1.7]) circle(1.1, $fn = 32); } }
module gg_cuts() { front_cut(0.9) { gg_marks2d(); gg_goat(); } front_cut(1.5) { gg_pin2d(); gg_goat(); } }
module gg_cup_body() { rotate_extrude($fn = 96) polygon(concat([[0, 0]], [for (i = [0:16]) [gg_cup_r(i * GG_CUP_H / 16), i * GG_CUP_H / 16]], [[0, GG_CUP_H]])); }
module gg_steam(x, y, h, a, ph) {           // a wisp off the coffee
  for (i = [0:11]) let(t0 = i / 12, t1 = (i + 1) / 12, r = 1.9 - 0.5 * t1)
    hull() { translate([x + a * sin(360 * t0 + ph), y, GG_CUP_H - 1.6 + h * t0]) sphere(r + 0.04, $fn = 24); translate([x + a * sin(360 * t1 + ph), y, GG_CUP_H - 1.6 + h * t1]) sphere(r, $fn = 24); }
}
module gg_cup() {
  translate(GG_CUP) {
    difference() {
      gg_cup_body();
      translate([0, 0, GG_CUP_H - 1]) cylinder(r = gg_cup_r(GG_CUP_H) - 1.5, h = 3, $fn = 96);      // the coffee, just below the rim
      front_cut(0.8) { translate([0.6, 6.4]) scale(0.95) k_icon("bean"); gg_cup_body(); }
    }
    rotate(205) wr_handle([[6.6, 2.6], [10.6, 5], [11, 8.4], [9.4, 10.8], [7.6, 10.8]], [[6.6, 5], [8.8, 6.3], [9, 8], [8.2, 9], [7.6, 9]], 3.2);   // handle, toward the goat and the customer
    gg_steam(3.2, 1.4, 8.5, 1.3, 0);          // short, and on the far side of the cup: clear of the nose
    gg_steam(0.6, -2.2, 5.5, 1, 150);
  }
}
module giddygoat() {
  scale(GG_S) {
    gg_bean();
    difference() { gg_goat(); gg_cuts(); mirror([0, 1, 0]) gg_cuts(); }
    gg_cup();
  }
}
K_ICONS_GG = [["coffee", "bean", "croissant"], ["leaf", "togo", "beans"]];   // roasted in house, their croissants; matcha, to go



// ---------- Golden Cow Creamery (Uptown, South End, SouthPark): the crowned cow, a cone and a cup ----------
// After their logo (Wes, 2026-12-12: "make it look more like the cow in the picture. And a cone one
// side, and a cup with ice cream on the other side"): the cow's long face seen from the front, the
// big ears held out level, the wide crown, the blaze down her face standing proud of it (paint it
// white). Head only, as in the logo, on its neck. Prints WITH tree supports, for the ears; the
// first, support-free cow (ears up at 45 degrees, a body) is in git history.
GC_S = 0.9;                                // the whole figure: 69 mm above the base, 63 mm ear to ear
GC_CONE = [-22, -12]; GC_CONE_H = 20; GC_SCOOP = 7.4;
GC_CUP = [22, -12]; GC_CUP_H = 11;
GC_RELIEF = 0.9;
K_ICONS_GC = [["icecream", "scoops", "icecream"], ["scoops", "icecream", "scoops"]];
function gc_cone_r(z) = 3.5 + 3.1 * z / GC_CONE_H;
function gc_cup_r(z) = 6.4 + 2 * z / GC_CUP_H;
module gc_ell(p, s, fn = 96) { translate(p) scale(s) sphere(1, $fn = fn); }
module gc_neck() {                         // the neck down to the base, a narrower throat under the chin
  hull() { gc_ell([0, 3, 38], [8.5, 9, 9]); translate([0, 4, 0]) scale([11.5, 11, 1]) cylinder(r = 1, h = 0.1, $fn = 96); }
  hull() { gc_ell([0, -7.5, 16.5], [7, 6.2, 5]); translate([0, -2, 0]) scale([8.5, 8.5, 1]) cylinder(r = 1, h = 0.1, $fn = 96); }
}
module gc_head_solid() {                   // broad forehead, long face, wide muzzle
  hull() { gc_ell([0, 0, 42.5], [14.5, 11, 10.5], 128); gc_ell([0, -5, 29], [8.6, 8.5, 9]); }
  hull() { gc_ell([0, -5, 29], [8.6, 8.5, 9]); gc_ell([0, -8.5, 17.5], [11.6, 8.5, 8.2]); }
}
module gc_blaze2d() { polygon([[-5.6, 56], [5.6, 56], [4.6, 42], [3, 32], [4.2, 27.5], [13, 24.4], [13, 5], [-13, 5], [-13, 24.4], [-4.2, 27.5], [-3, 32], [-4.6, 42]]); }
module gc_blaze() {                        // the blaze and muzzle, raised; its lower edge steps back at 45 degrees
  intersection() {
    rotate([90, 0, 0]) linear_extrude(60) gc_blaze2d();
    union() for (k = [0:3]) intersection() { translate([0, -GC_RELIEF * (1 - k / 4), 0]) gc_head_solid(); translate([-20, -40, 13.5 - k * GC_RELIEF / 4]) cube([40, 80, 50]); }
  }
}
module gc_ear(s) {                         // a big leaf held out level, drooping a little to its point, cupped at the front
  difference() {
    hull() { gc_ell([s * 11.5, 2, 44], [3, 2.6, 4], 48); gc_ell([s * 22, 2, 43.6], [5.5, 2.8, 6.6], 64); translate([s * 33.4, 2, 41]) sphere(1.6, $fn = 32); }
    hull() { gc_ell([s * 17, -2.1, 44], [2, 1.6, 2.2], 32); gc_ell([s * 23, -2, 43.6], [3, 1.7, 3.8], 32); translate([s * 29.5, -1.4, 42]) sphere(1, $fn = 16); }
  }
}
GC_CAP = [[0, 47], [8, 47], [12.5, 51], [13.5, 55], [16.4, 58.4], [18.3, 60.8], [19, 63], [18.4, 64.9], [16.6, 66.5], [13.6, 67.5], [10, 67.6], [5, 66.9], [0, 66.4]];
GC_RIB = [[0, 55], [13.5, 55], [17.4, 58.6], [19.5, 61], [20.3, 63.2], [19.6, 65.4], [17.6, 67.4], [14, 68.7], [10, 68.8], [5, 68.1], [0, 67.6]];
module gc_crown() {                        // wider than her head: band and jewels, a row of pearls, eight arches bowing out and dipping to the orb and cross
  rotate_extrude($fn = 128) polygon(GC_CAP);
  for (a = [0:45:179]) rotate(a) intersection() { rotate_extrude($fn = 128) polygon(GC_RIB); translate([-25, -1.6, 54]) cube([50, 3.2, 20]); }
  for (a = [22.5:45:359]) rotate(a) {
    translate([15.2, 0, 57.4]) sphere(1.9, $fn = 32);                                                      // pearls between the arches
    translate([13.6, 0, 53]) scale([0.5, 1, 1.2]) sphere(1.5, $fn = 32);
  }
  for (a = [0:45:359]) rotate(a) translate([13.4, 0, 53]) rotate(45) scale([0.6, 1, 1]) cube(2.5, center = true);   // square jewels under the arches
  translate([0, 0, 69.6]) sphere(3, $fn = 64);
  translate([0, 0, 71.6]) rotate([90, 0, 0]) linear_extrude(2.2, center = true) offset(r = 0.4)
    polygon([[-0.7, 0], [0.7, 0], [0.9, 1.2], [2.6, 2.6], [2.6, 3.6], [0.9, 3.6], [1.1, 5.6], [-1.1, 5.6], [-0.9, 3.6], [-2.6, 3.6], [-2.6, 2.6], [-0.9, 1.2]]);
}
module gc_stroke(P, r = 0.55) { for (i = [0:len(P) - 2]) hull() { translate(P[i]) circle(r, $fn = 16); translate(P[i + 1]) circle(r, $fn = 16); } }
module gc_muzzle2d() {                     // x across, y up: nostrils and the smile
  for (s = [-1, 1]) translate([s * 5, 19.6]) rotate(-s * 32) scale([1, 1.6]) circle(2, $fn = 32);
  gc_stroke([for (a = [-48:12:48]) [6.6 * sin(a), 19.4 - 6.6 * cos(a)]], 0.55);
}
module gc_eyes2d() { for (s = [-1, 1]) translate([s * 9.4, 38.6]) rotate(s * 24) scale([1.9, 1]) circle(1.7, $fn = 32); }   // almond eyes, low on the sides as in the logo
module gc_cow() {
  difference() {
    union() { gc_head_solid(); gc_blaze(); }
    front_cut(1.5) { gc_muzzle2d(); translate([0, -GC_RELIEF, 0]) gc_head_solid(); }
    front_cut(1.4) { gc_eyes2d(); gc_head_solid(); }
  }
  for (s = [-1, 1]) gc_ear(s);
  gc_neck(); gc_crown();
}
// The ice cream is white (Wes, 2026-12-12: "can we use white for the ice cream?"): the scoops are their own two
// pieces, printed in white and pressed into a seat in the cone and in the cup (a drop of glue holds them), as
// Fresh Monkee's smoothie is. In one print the white would cost two filament swaps on every layer of the scoops.
GC_FIT = 0.2;
GC_WHITE = false;                          // false: the ice cream is part of the figure, one colour (Wes, 2026-12-12: "the one with all same color for now"); true: seats in the cone and cup for the white pieces
GC_CONE_SEAT = [3.4, 5.6, 2.2]; GC_CUP_SEAT = [5, 7.2, 2.2];     // a 45 degree seat: radius at the bottom, at the top, depth
module gc_seat(s, top, d = 0) { translate([0, 0, top - s[2]]) cylinder(r1 = s[0] + d, r2 = s[1] + d, h = s[2] + 0.01, $fn = 96); }
module gc_above(z) { intersection() { children(); translate([-30, -30, z]) cube([60, 60, 60]); } }
module gc_cone_solid() { cylinder(r1 = gc_cone_r(0), r2 = gc_cone_r(GC_CONE_H), h = GC_CONE_H, $fn = 96); }
module gc_waffle2d() { for (s = [-1, 1]) for (i = [-6:6]) translate([i * 3.4, GC_CONE_H / 2]) rotate(s * 32) square([0.8, 40], center = true); }
module gc_cone() {
  translate([GC_CONE[0], GC_CONE[1], 0]) difference() {
    union() {
      difference() { gc_cone_solid(); front_cut(0.6) { intersection() { gc_waffle2d(); translate([-9, 0.8]) square([18, GC_CONE_H - 3.6]); } gc_cone_solid(); } }
      translate([0, 0, GC_CONE_H - 1.6]) cylinder(r1 = gc_cone_r(GC_CONE_H) - 0.2, r2 = gc_cone_r(GC_CONE_H) + 0.9, h = 1.6, $fn = 96);   // the rolled rim
    }
    gc_seat(GC_CONE_SEAT, GC_CONE_H, GC_FIT);
  }
}
module gc_cone_scoop() {                   // at the cone's own origin: the scoop, its skirt, a cherry, and the plug under it
  gc_seat(GC_CONE_SEAT, GC_CONE_H);
  gc_above(GC_CONE_H) {
    translate([0, 0, GC_CONE_H + 3.2]) sphere(GC_SCOOP, $fn = 96);
    for (a = [0:40:359]) rotate(a) translate([6.2, 0, GC_CONE_H + 1.3]) sphere(2.1, $fn = 32);
    translate([1.2, -0.6, GC_CONE_H + 3.2 + GC_SCOOP - 0.4]) sphere(2.3, $fn = 40);
  }
}
module gc_cup_solid() { cylinder(r1 = gc_cup_r(0), r2 = gc_cup_r(GC_CUP_H), h = GC_CUP_H, $fn = 96); }
module gc_cup() {                          // a paper cup with two bands round it
  translate([GC_CUP[0], GC_CUP[1], 0]) difference() {
    union() {
      difference() { gc_cup_solid(); front_cut(0.6) { for (z = [3.2, 7.4]) translate([-10, z]) square([20, 0.8]); gc_cup_solid(); } }
      translate([0, 0, GC_CUP_H - 1.2]) cylinder(r1 = gc_cup_r(GC_CUP_H) - 0.1, r2 = gc_cup_r(GC_CUP_H) + 0.8, h = 1.2, $fn = 96);
    }
    gc_seat(GC_CUP_SEAT, GC_CUP_H, GC_FIT);
  }
}
module gc_cup_scoops() {                   // three scoops and the spoon
  gc_seat(GC_CUP_SEAT, GC_CUP_H);
  gc_above(GC_CUP_H) {
    for (s = [-1, 1]) translate([s * 3.4, -0.6, GC_CUP_H + 1.6]) sphere(5.4, $fn = 64);
    translate([0, 1.6, GC_CUP_H + 6.6]) sphere(5.2, $fn = 64);
    hull() { translate([4.6, 3.4, GC_CUP_H]) sphere(1.3, $fn = 24); translate([8.2, 5, GC_CUP_H + 12.5]) scale([1.6, 0.8, 1]) sphere(1.5, $fn = 24); }
  }
}
module gc_scoops() { translate([GC_CONE[0], GC_CONE[1], 0]) gc_cone_scoop(); translate([GC_CUP[0], GC_CUP[1], 0]) gc_cup_scoops(); }   // where they sit on the figure
module gc_scoops_plate() {                 // the white print: both standing on their plugs
  translate([-11, 0, -(GC_CONE_H - GC_CONE_SEAT[2])]) gc_cone_scoop(); translate([11, 0, -(GC_CUP_H - GC_CUP_SEAT[2])]) gc_cup_scoops();
}
module gc_seats_filled() { translate([GC_CONE[0], GC_CONE[1], 0]) gc_seat(GC_CONE_SEAT, GC_CONE_H, GC_FIT); translate([GC_CUP[0], GC_CUP[1], 0]) gc_seat(GC_CUP_SEAT, GC_CUP_H, GC_FIT); }
module goldencow() { scale(GC_S) { gc_cow(); gc_cone(); gc_cup(); if (!GC_WHITE) { gc_scoops(); gc_seats_filled(); } } }

// ---------- Leroy Fox Kitchen & Cocktails (Cotswold and South End, Charlotte) ----------
// Their brand shows no fox: it is the black and gold LEROY FOX badge, KITCHEN on one side of it and
// COCKTAILS on the other, and fried chicken all over the menu ("fried CHICKEN fiends enter here").
// So the badge stands as a sign (letters and rim raised: paint the field black and it is their logo),
// a fox looks over the top of it with his paws on the edge, his tail up beside it; chicken and
// waffles on a plate on one side, a cocktail on the other. No supports: the head sits on the sign and
// on his chest behind it, and everything else leaves at 45 degrees or steeper.
LF_W = 56; LF_T = 5; LF_Y = 2;             // the sign: width, thickness, where it stands (y)
LF_SILL = 10;                              // the sill the badge stands on (KITCHEN & COCKTAILS)
LF_RELIEF = 0.9;
LF_FONT = "DIN Condensed:style=Bold";
LF_FOOD = [-26, -15]; LF_GLASS = [27, -15];
K_ICONS_LF = [["food", "drink", "beer"], ["beer", "drink", "food"]];
function lf_top(x) = LF_SILL + 25.4 + 3.15 * (1 - abs(x) / (LF_W / 2));     // the sign's top edge at x
module lf_ball(p, f = 40) { translate([p[0], p[1], p[2]]) sphere(p[3], $fn = f); }
module lf_chain(P, f = 48) { for (i = [0:len(P) - 2]) hull() { lf_ball(P[i], f); lf_ball(P[i + 1], f); } }
module lf_ell(p, s, fn = 96) { translate(p) scale(s) sphere(1, $fn = fn); }
// like front_cut, for a solid whose front is not in front of y = 0: the tool starts at y0, inside the solid
module lf_cut(y0, depth = K_CUT) { difference() { translate([0, y0, 0]) rotate([90, 0, 0]) linear_extrude(150) children(0); translate([0, depth, 0]) children(1); } }
// the badge, x across and y up from its lowest point: peaked top and bottom, nipped in at the waist
module lf_badge2d() { h = LF_W / 2; polygon([[0, 0], [h, 3.7], [h - 2.4, 14.7], [h, 25.4], [0, 28.55], [-h, 25.4], [-h + 2.4, 14.7], [-h, 3.7]]); }
module lf_sign2d() { offset(r = 0.6) offset(delta = -0.6) union() { translate([0, LF_SILL]) lf_badge2d(); translate([-LF_W / 2, 0]) square([LF_W, LF_SILL + 4]); } }
module lf_letters2d() { translate([0, LF_SILL + 14.3]) resize([39, 10.4]) text("LEROY FOX", size = 10, font = LF_FONT, halign = "center", valign = "center"); }
module lf_field2d() { difference() { translate([0, LF_SILL]) offset(delta = -1.9) lf_badge2d(); lf_letters2d(); } }   // sunk: what is black in the logo
module lf_sill2d() { for (l = [["KITCHEN &", 6.9], ["COCKTAILS", 2.5]]) translate([0, l[1]]) text(l[0], size = 3.3, font = FONT, halign = "center", valign = "baseline", spacing = 1.08); }
module lf_sign() {
  f = LF_Y - LF_T / 2;                     // the front face
  difference() {
    translate([0, LF_Y, 0]) rotate([90, 0, 0]) linear_extrude(LF_T, center = true) lf_sign2d();
    translate([0, f + LF_RELIEF, 0]) rotate([90, 0, 0]) linear_extrude(5) lf_field2d();
    translate([0, f + K_CUT, 0]) rotate([90, 0, 0]) linear_extrude(5) lf_sill2d();
  }
}
// the fox, sitting behind the sign: what shows over it is the top of his face (cheek fur flaring at
// the sign's edge, eyes, big ears), his muzzle and bib over the front, a paw on the edge each side
LF_HEAD = [0, 4, 47.5]; LF_HEAD_R = [11.5, 9, 9.5];
LF_NOSE = [0, -9.5, 43.2];
LF_F = LF_Y - LF_T / 2;                    // the sign's front face
module lf_body() {
  intersection() { hull() { lf_ell([0, 12.5, 9], [13, 10, 11]); lf_ell([0, 10, 36], [11.5, 8.5, 8.5]); } translate([-40, -40, 0]) cube([80, 80, 80]); }
}
module lf_cheek(s) {                       // two tufts a side, standing on the sign's top edge
  hull() {
    lf_ell(LF_HEAD, LF_HEAD_R - [1, 3, 1.5], 64);
    lf_ball([s * 16.2, 3, 41.2, 1.5], 24); lf_ball([s * 14.8, 3, 46.4, 1.1], 24);
    lf_ball([s * 14.5, LF_Y, lf_top(14.5) - 0.3, 1], 16);
  }
}
module lf_muzzle() { hull() { lf_ball([0, -3, 43.6, 5], 64); lf_ball([LF_NOSE[0], LF_NOSE[1], LF_NOSE[2], 2.8], 48); } }
module lf_bib() {                          // the fur under his chin, down the front of the sign: it carries the muzzle
  hull() { lf_muzzle(); for (s = [-1, 1]) lf_ball([s * 5.5, LF_F + 0.3, lf_top(5.5) - 0.8, 0.5], 12); lf_ball([0, LF_F + 0.3, 30.2, 0.5], 12); }
}
module lf_head_solid() { lf_ell(LF_HEAD, LF_HEAD_R, 128); for (s = [-1, 1]) lf_cheek(s); lf_bib(); }
module lf_ear_solid(s, t = 0) { hull() { lf_ell([s * 7.6, 5, 55], [5.8 - t, 3.6 - t, 3], 48); lf_ball([s * 11.6, 5, 67.4 - 2.6 * t, 1.3], 24); lf_ball([s * 10.2, 5, 49, 1], 12); } }
module lf_ear2d(s) { polygon([[s * 4.6, 58.6], [s * 10.4, 57.2], [s * 11.2, 64.4]]); }       // the inside of the ear
module lf_eyes2d() { for (s = [-1, 1]) translate([s * 5.2, 49.6]) rotate(s * 18) scale([1.9, 1]) circle(1.4, $fn = 32); }
module lf_head() {
  difference() {
    union() { lf_head_solid(); for (s = [-1, 1]) lf_ear_solid(s); }
    lf_cut(LF_HEAD[1], 0.9) { lf_eyes2d(); lf_head_solid(); }
    for (s = [-1, 1]) lf_cut(5, 0.8) { lf_ear2d(s); lf_ear_solid(s); }
  }
  hull() { lf_ball([0, LF_NOSE[1] - 2.2, LF_NOSE[2] + 1.5, 2], 32); lf_ball([0, LF_NOSE[1], LF_NOSE[2] - 0.6, 0.6], 12); }   // his nose
}
module lf_arm(s) {                         // round behind the sign, the paw resting on its top edge
  x = s * 21.5; z = lf_top(x);
  P = [[s * 10, 10, 33, 4], [s * 19, 7, 35, 3.4], [x, LF_Y + 0.4, z + 1.5, 3.3]];
  lf_chain(P);
  hull() { lf_ball(P[0]); lf_ball(P[1]); lf_ball([s * 10, LF_Y + LF_T / 2 - 0.2, 18.5, 0.4], 12); lf_ball([s * 19, LF_Y + LF_T / 2 - 0.2, 21.5, 0.4], 12); }   // a web against the back of the sign, under the arm
  for (d = [-1.15, 1.15]) hull() { lf_ball([x + d, LF_F + 0.3, z + 1.3, 1.25], 20); lf_ball([x + d, LF_F + 0.2, z - 1.9, 0.3], 8); }   // toes
  hull() { lf_ball(P[2]); lf_ball([x, LF_Y + LF_T / 2 - 0.2, z - 3.4, 0.4], 12); }
}
LF_TAIL = [[22, 15, 6, 6.5], [27, 14, 15, 7.6], [29.6, 13.2, 25, 8.2], [29.2, 12.6, 35, 7.2], [27.4, 12.2, 43, 4.6], [26, 12, 48.6, 1.7]];
module lf_tail() { lf_chain(LF_TAIL, 64); hull() { lf_ball([8, 15, 7, 6]); lf_ball(LF_TAIL[0]); } }
module lf_fox() { intersection() { union() { lf_body(); lf_head(); for (s = [-1, 1]) lf_arm(s); lf_tail(); } translate([-60, -60, 0]) cube([120, 120, 120]); } }
// chicken and waffles: a waffle on a plate, a drumstick across it, a pat of butter
module lf_chicken() {
  cylinder(r1 = 9.4, r2 = 10.8, h = 1.4, $fn = 96);
  difference() {
    translate([0, 0, 1.4]) hull() { cylinder(r = 8.6, h = 2.4, $fn = 96); cylinder(r = 8, h = 3.2, $fn = 96); }
    translate([0, 0, 3.9]) linear_extrude(2) intersection() { circle(7.4, $fn = 64); union() { for (i = [-3:3]) { translate([i * 2.6, 0]) square([0.9, 20], center = true); translate([0, i * 2.6]) square([20, 0.9], center = true); } } }
  }
  M = [[-2.6, 1.2, 8.6, 4.6], [1.6, -0.6, 8.0, 3.5], [3.6, -1.5, 7.6, 2.4]];
  lf_chain(M, 48);
  for (b = [[-5, -1.5, 11], [-2.5, -2.6, 11.6], [-0.5, 3.6, 11.2], [-4.6, 3.6, 10.6], [-1.2, 0.6, 12.6], [1.6, -3, 10], [2.6, 1.6, 10.2], [-6.6, 1, 9]]) lf_ball([b[0], b[1], b[2], 1.25], 16);   // the crust
  lf_chain([[3.6, -1.5, 7.0, 1.5], [7, -2.9, 5.9, 1.4]], 24);
  for (k = [[7.3, -1.9, 6.1], [6.7, -3.9, 6.1]]) lf_ball([k[0], k[1], k[2], 1.85], 24);    // the bone's knuckle
  translate([-3.4, -5.6, 4.5]) rotate(25) translate([-1.9, -1.9, 0]) cube([3.8, 3.8, 1.5]);
}
// the cocktail: a martini glass on a stout stem, an olive on its pick
module lf_cocktail() {
  cylinder(r1 = 6.6, r2 = 5.6, h = 1.2, $fn = 96);
  cylinder(r1 = 3.4, r2 = 2.5, h = 3.4, $fn = 64);
  cylinder(r = 2.5, h = 9.2, $fn = 64);
  difference() {
    union() { translate([0, 0, 9]) cylinder(r1 = 2.5, r2 = 9.6, h = 7.1, $fn = 128); translate([0, 0, 16.1]) cylinder(r = 9.6, h = 1.2, $fn = 128); }
    translate([0, 0, 15.6]) cylinder(r = 8.6, h = 3, $fn = 128);
  }
  lf_ball([4.4, 0, 16.3, 2.4], 40);
  hull() { lf_ball([4.4, 0, 16.6, 1], 20); lf_ball([10.6, 0, 18.5, 1], 20); }
}
module leroyfox() { lf_sign(); lf_fox(); translate([LF_FOOD[0], LF_FOOD[1], 0]) scale(1.12) lf_chicken(); translate([LF_GLASS[0], LF_GLASS[1], 0]) lf_cocktail(); }

// ---------- Valente's Italian Deli (2100 Belmar Blvd., Wall Twp., NJ; window code DZULJ8) ----------
// Their brand is the logo and nothing else (no mascot, no slogan): Valente's in red brush script over a
// green ITALIAN DELI plaque, shown on the site over the Italian flag. So the logo stands as a sign in
// the flag's colours, split by height (two filament changes): green base, white counter and plaque
// (letters and border line raised: paint the field green and it is their plaque), the script in red
// above. On the counter in front, what the menu is made of: an Italian sub on its paper, a provolone
// with its cord, a salami and two slices. Their phone and address, as under the logo, are on the back.
// No supports.
VL_W = 66; VL_T = 5; VL_Y = 3;             // the sign: width, thickness, where it stands (y)
VL_PED = 12; VL_PLQ = 15;                  // the counter under the plaque, the plaque
VL_SPLIT = VL_PED + VL_PLQ;                // white below, red above
VL_RELIEF = 0.9;                          // the plaque's letters
VL_PROUD = 1.5;                            // the script stands this far off its backing
VL_SCRIPT = "Brush Script MT:style=Italic";   // the logo's own hand, or its twin
VL_SERIF = "Rockwell:style=Bold";
VL_SUB = [0, -9.5]; VL_SUB_L = 46; VL_SUB_W = 13;
VL_PROV = [-31.2, -10]; VL_SALAMI = [32, -6.5];
K_ICONS_VL = [["sandwich", "food", "shop"], ["shop", "food", "sandwich"]];
VL_F = VL_Y - VL_T / 2;                    // the sign's front face
module vl_script2d() { translate([0, VL_SPLIT + 0.7]) resize([VL_W - 5, 0], auto = true) text("Valente's", size = 10, font = VL_SCRIPT, halign = "center", valign = "baseline"); }
// what the script stands against: its outline closed up and filled straight down to the plaque, so
// the top edge follows the word and nothing starts in mid-air
module vl_backer2d() {
  intersection() {
    union() {
      minkowski() { offset(r = -2.0) offset(r = 3.3) vl_script2d(); translate([-0.01, -20]) square([0.02, 20]); }
      translate([-VL_W / 2 + 2, VL_SPLIT - 1]) square([VL_W - 4, 3]);
    }
    translate([-VL_W / 2, VL_SPLIT]) square([VL_W, 40]);
  }
}
module vl_plaque2d() { translate([-VL_W / 2, VL_PED]) square([VL_W, VL_PLQ]); }
module vl_line2d() {                       // the white line inside the plaque's edge, its corners stepped in as in the logo
  module p(d) { offset(delta = -d) difference() { vl_plaque2d(); for (x = [-1, 1], z = [VL_PED, VL_SPLIT]) translate([x * VL_W / 2, z]) circle(2.1, $fn = 32); } }
  difference() { p(1.3); p(2.2); }
}
module vl_letters2d() { translate([0, VL_PED + VL_PLQ / 2]) resize([VL_W - 13, 6.4]) text("ITALIAN DELI", size = 6, font = VL_SERIF, halign = "center", valign = "center", spacing = 1.05); }
module vl_field2d() { difference() { vl_plaque2d(); vl_line2d(); vl_letters2d(); } }   // sunk: what is green in the logo
module vl_back2d() { for (l = [["(732) 681-1896", 19.6, 3.6], ["2100 BELMAR BLVD.", 12.6, 3.1], ["WALL TWP., NJ 07719", 6.4, 3.1]]) translate([0, l[1]]) text(l[0], size = l[2], font = FONT, halign = "center", valign = "center", spacing = 1.08); }
module vl_slab(y1, y2) { translate([0, y2, 0]) rotate([90, 0, 0]) linear_extrude(y2 - y1) children(); }   // a drawing stood up, from y1 back to y2
module vl_sign() {
  b = VL_Y + VL_T / 2;
  difference() {
    vl_slab(VL_F, b) offset(r = 0.6) offset(delta = -0.6) translate([-VL_W / 2, 0]) square([VL_W, VL_SPLIT + 1]);
    translate([-50, -50, VL_SPLIT]) cube(100);
    vl_slab(VL_F - 1, VL_F + VL_RELIEF) vl_field2d();
    translate([0, b - K_CUT, 0]) rotate([90, 0, 180]) linear_extrude(3) vl_back2d();
  }
  vl_slab(VL_F + VL_PROUD, b) vl_backer2d();
  // the script, its underside sloping back to the backing at 45 degrees (it prints in mid-air
  // otherwise, and it gives the letters the logo's drop shadow)
  n = 6; for (j = [0:n - 1]) vl_slab(VL_F + j * VL_PROUD / n, VL_F + (j + 1) * VL_PROUD / n + 0.05)
    intersection() { for (k = [0:j]) translate([0, -k * VL_PROUD / n]) vl_script2d(); translate([-VL_W / 2, VL_SPLIT]) square([VL_W, 40]); }
}
// the sub: a long roll on its paper, lettuce frilling out, folded cold cuts, cheese, three slashes on top
module vl_sub2d(d = 0) { offset(r = VL_SUB_W / 2 + d) square([VL_SUB_L - VL_SUB_W, 0.01], center = true); }
module vl_frill2d(d, r, step) { vl_sub2d(d); h = (VL_SUB_L - VL_SUB_W) / 2; for (x = [-h + 1:step:h - 1], s = [-1, 1]) translate([x, s * (VL_SUB_W / 2 + d - r + 0.5)]) circle(r, $fn = 20); }
module vl_top(t = 0) { h = (VL_SUB_L - VL_SUB_W) / 2; hull() for (x = [-h, h]) translate([x, 0, 8.3]) scale([1, 1, 0.74]) intersection() { sphere(VL_SUB_W / 2 + 0.3 - t, $fn = 72); translate([-10, -10, 0]) cube(20); } }
module vl_sub() {
  linear_extrude(0.8) offset(r = 1.5) square([VL_SUB_L + 2, VL_SUB_W + 3], center = true);       // deli paper
  hull() { translate([0, 0, 0.8]) linear_extrude(0.01) vl_sub2d(-1.6); translate([0, 0, 2.4]) linear_extrude(0.01) vl_sub2d(); }
  translate([0, 0, 2.4]) linear_extrude(2.2) vl_sub2d();                                           // bottom of the roll
  translate([0, 0, 4.59]) linear_extrude(1.2, scale = [1.04, 1.14]) vl_frill2d(-0.5, 1.25, 2.5);   // lettuce, flaring out at 45
  translate([0, 0, 5.78]) linear_extrude(1.5) vl_frill2d(-0.9, 2.1, 4.4);                          // cold cuts, folded
  hull() { translate([0, 0, 7.27]) linear_extrude(0.01) vl_sub2d(-0.7); translate([0, 0, 8.3]) linear_extrude(0.01) vl_sub2d(0.3); }   // cheese, widening to the roll
  difference() {
    vl_top();
    for (x = [-12, 0, 12]) difference() { translate([x, 0, 8.3]) rotate(32) translate([-0.65, -4.6, 0]) cube([1.3, 9.2, 9]); vl_top(0.7); }
  }
}
// a provolone as it hangs in the shop (caciocavallo shape), stood on the counter: a full body, the
// cord tied round its neck, a small head above
module vl_provolone() {
  rotate_extrude($fn = 96) intersection() { hull() { translate([0, 4.5]) circle(6.3, $fn = 72); translate([0, 12.2]) circle(2.3, $fn = 32); } square(30); }
  translate([0, 0, 11.6]) cylinder(r1 = 2.3, r2 = 3.1, h = 0.8, $fn = 40);      // the cord, twice round
  for (z = [12.4, 13.3]) translate([0, 0, z]) cylinder(r = 3.1, h = 0.65, $fn = 40);
  translate([0, 0, 13]) cylinder(r = 2.8, h = 0.4, $fn = 40);
  translate([0, 0, 13.3]) cylinder(r = 2.6, h = 2.8, $fn = 40);
  translate([0, 0, 16.1]) scale([1, 1, 0.9]) sphere(3.3, $fn = 48);
}
// a salami stood on end, tied round, and two slices off it
module vl_salami() {
  difference() {
    union() { cylinder(r = 3.7, h = 16, $fn = 64); translate([0, 0, 16]) scale([1, 1, 0.7]) sphere(3.7, $fn = 64); }
    for (z = [3.2, 7.2, 11.2]) translate([0, 0, z]) difference() { cylinder(r = 5, h = 0.6, $fn = 48); cylinder(r = 3.3, h = 0.6, $fn = 48); }   // tied round
  }
  translate([0, 0, 18.3]) cylinder(r1 = 1.1, r2 = 1.7, h = 0.6, $fn = 24); translate([0, 0, 18.9]) scale([1, 1, 0.8]) sphere(1.7, $fn = 24);
  for (k = [[-2.2, -9, 1.3], [2, -7.3, 2.6]]) translate([k[0], k[1], 0]) difference() {
    cylinder(r = 3.7, h = k[2], $fn = 64);
    for (q = [[0, 0], [1.9, 0.6], [-1.6, 1.4], [0.4, -2.1], [-1.5, -1.3], [1.6, -1.8], [0.3, 2.3]]) translate([q[0], q[1], k[2] - 0.5]) cylinder(r = 0.55, h = 1, $fn = 12);
  }
}
module valente() {
  vl_sign();
  translate([VL_SUB[0], VL_SUB[1], 0]) vl_sub();
  translate([VL_PROV[0], VL_PROV[1], 0]) vl_provolone();
  translate([VL_SALAMI[0], VL_SALAMI[1], 0]) vl_salami();
}

// ---------- parts ----------
// base(c): the first colour.  figure(c): the second, from the top of the base up.
// Fresh Monkee has a third piece, the smoothie: printed on its own in the base's colour.
// Valente's has a third colour by height: figure(c) stops at k_split(c) and top(c) is the rest.
function k_split(c) = c == "valente" ? K_H - 0.01 + VL_SPLIT : 0;
module top(c) { intersection() { on_base() valente(); translate([-150, -150, k_split(c)]) cube([300, 300, 300]); } }
module figure(c) {
  intersection() {
    if (k_split(c) > 0) translate([-150, -150, 0]) cube([300, 300, k_split(c)]);
    on_base() { if (c == "monkee") monkee(); else if (c == "caffeena") caffeena(); else if (c == "coffee") coffee(); else if (c == "finders") finders(); else if (c == "rhino") rhino(); else if (c == "woodenrobot") woodenrobot(); else if (c == "yume") yume(); else if (c == "sal") baker(); else if (c == "giddygoat") giddygoat(); else if (c == "goldencow") goldencow(); else if (c == "leroyfox") leroyfox(); else if (c == "valente") valente(); else port(); }
    translate([-150, -150, K_H]) cube([300, 300, 300]);
  }
}
function store_name(c) = c == "monkee" ? "FRESH MONKEE" : c == "caffeena" ? "CAFFEENA" : c == "coffee" ? COFFEE_NAME : c == "finders" ? "FINDERS' COFFEE" : c == "rhino" ? "RHINO MARKET" : c == "woodenrobot" ? "WOODEN ROBOT" : c == "yume" ? "YUME" : c == "sal" ? "SAL'S BAKERY" : c == "giddygoat" ? "THE GIDDY GOAT" : c == "goldencow" ? "GOLDEN COW" : c == "leroyfox" ? "LEROY FOX" : c == "valente" ? "VALENTE'S" : "PORT COFFEE";
module base(c) { difference() { kbase(store_name(c), c == "coffee" ? K_ICONS_COFFEE : c == "finders" ? K_ICONS_FINDERS : c == "rhino" ? K_ICONS_RHINO : c == "woodenrobot" ? K_ICONS_WR : c == "yume" ? K_ICONS_YUME : c == "sal" ? K_ICONS_SAL : c == "giddygoat" ? K_ICONS_GG : c == "goldencow" ? K_ICONS_GC : c == "leroyfox" ? K_ICONS_LF : c == "valente" ? K_ICONS_VL : K_ICONS); if (c == "monkee") on_base() scale(MK_S) mk_socket(); } }
module cup_in_place() { on_base() scale(MK_S) mk_cup_piece(); }
module whole(c) { union() { base(c); figure(c); if (k_split(c) > 0) top(c); } }      // what comes off the plate in one piece

if (character == "show") {
  translate([-95, 0, 0]) { color("#39b54a") render() { base("monkee"); cup_in_place(); } color("#6b4226") render() figure("monkee"); k_label(); }
  translate([0, 0, 0]) { color("#2b1707") render() base("caffeena"); color("#d49c60") render() figure("caffeena"); k_label(); }
  translate([95, 0, 0]) { color("#272b4a") render() base("port"); color("#f4f1ea") render() figure("port"); k_label(); }
}
else if (character == "finders_show") { color("#2d3a2e") render() base("finders"); color("#efe6d6") render() figure("finders"); k_label(); }
else if (character == "rhino_show") { color("#5c4a3c") render() base("rhino"); color("#bc5a3a") render() figure("rhino"); k_label(); }
else if (character == "woodenrobot_show") { color("#2c3a37") render() base("woodenrobot"); color("#8a5a34") render() figure("woodenrobot"); k_label(); }
else if (character == "yume_show") { color("#26324f") render() base("yume"); color("#f4f1ea") render() figure("yume"); k_label(); }
else if (character == "sal_show") { color("#6b4a2e") render() base("sal"); color("#f6f3ec") render() figure("sal"); k_label(); }
else if (character == "giddygoat_show") { color("#4a3626") render() base("giddygoat"); color("#c8682e") render() figure("giddygoat"); k_label(); }
else if (character == "goldencow_show") { color("#1c1c1e") render() base("goldencow"); color("#e0b03c") render() figure("goldencow"); if (GC_WHITE) color("#f6f3ec") render() on_base() scale(GC_S) gc_scoops(); k_label(); }
else if (character == "leroyfox_show") { color("#1c1c1e") render() base("leroyfox"); color("#e0b03c") render() figure("leroyfox"); k_label(); }
else if (character == "valente_show") { color("#1f7a3d") render() base("valente"); color("#f6f3ec") render() figure("valente"); color("#c8202a") render() top("valente"); k_label(); }
else if (character == "coffee_show") { color("#3b2418") render() base("coffee"); color("#f1e6d6") render() figure("coffee"); k_label(); }
else if (piece == "base") base(character);
else if (piece == "figure") figure(character);
else if (piece == "top") top(character);                       // Valente's script, the third colour
else if (piece == "cup") scale(MK_S) translate([-MK_CUP[0], -MK_CUP[1], MK_SOCKET]) mk_cup_piece();   // Fresh Monkee's smoothie, standing on the plate
else if (piece == "scoops") scale(GC_S) gc_scoops_plate();   // Golden Cow's ice cream, standing on the plate (white)
else if (piece == "cup_in_place") cup_in_place();
else whole(character);
