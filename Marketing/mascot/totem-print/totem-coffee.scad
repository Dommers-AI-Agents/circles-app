// FavCircles Totem, coffee shop edition (Wes, 2026-12-03: "Create a general totem design for a coffee shop").
// For any coffee shop: no store name on the model (MAKER_FOR in make-totem.sh adds one under the base).
// Same ring, base, slot, label recess, NFC pocket and assembly as totem.scad. Only these change:
//   - the heart inside the ring becomes a mug on a saucer, its steam rising into a heart
//     (same two halves, stem, socket and dowels as the heart; printed flat, no supports)
//   - a heart engraved on the mug's side (paint it red)
//   - coffee-shop icons round the ring (front and back) instead of the place categories
//   - the base front says COFFEE YOU LOVE; SIGN [label] UP on top, FAVCIRCLES over the ring stay
// Parts are the same names: -D 'part="ring"' | "heart_front" (mug front) | "heart_back" | "base" | assembly.
// Gotcha (see memory): a variable re-assigned here is evaluated where totem.scad first defines it,
// so overrides are plain constants; modules defined here replace totem.scad's everywhere.
include <totem.scad>

// ---- the mug (heart-local frame: mating face z = 0, up = +y; the ring's opening is a 41 mm
// circle centred at y = +4, its bottom at y = -37; keep 3 mm clear of it) ----
DOME_R = 2.4;          // rounded edges; thin steam and handle survive (the heart used 7)
HALF_T = 11;           // each half 11 mm: 22 mm deep, like the classic heart
DOWELS = [[-10, -4], [8, -4]];  // inside the mug body
HEART_S = 24;          // only moves the stem's top (HEART_TIP + 10 = -20) up into the saucer
HEART_DESIGN = "mug_heart";

MUG_W = 36; MUG_BOT = -20; MUG_TOP = 12;          // body: 30 mm wide, slightly tapered
SAUCER_W = 50; SAUCER_H = 4.5;                    // under the mug, its bottom at MUG_BOT - SAUCER_H + 0.5
STEAM_W = 5.2;                                    // steam strokes: thick enough to print and to survive the rounding
STEAM_HEART_Y = 30; STEAM_HEART_W = 22;           // the heart the steam rises into

module mug_body2d() {
  hull() {
    translate([-MUG_W / 2, MUG_TOP - 1]) square([MUG_W, 1]);
    translate([-MUG_W / 2 + 3, MUG_BOT]) offset(r = 3) square([MUG_W - 6, 2]);
  }
}
module handle2d() {
  translate([MUG_W / 2 - 1.5, -3]) difference() {
    scale([1, 1.15]) circle(10, $fn = 64);
    scale([1, 1.3]) circle(4.6, $fn = 48);
    translate([-20, -20]) square([18.5, 40]);
  }
}
module saucer2d() {
  translate([0, MUG_BOT - SAUCER_H / 2 + 0.5]) hull() {
    translate([-SAUCER_W / 2 + 2, 0]) circle(SAUCER_H / 2, $fn = 24);
    translate([SAUCER_W / 2 - 2, 0]) circle(SAUCER_H / 2, $fn = 24);
    translate([0, -SAUCER_H / 2 - 0.6]) square([SAUCER_W * 0.55, 1.2], center = true);
  }
}
// a wavy steam stroke from (x, y0) to (x, y1)
module steam2d(x, y0, y1, amp, phase = 0) {
  for (i = [0:15]) let(t0 = i / 16, t1 = (i + 1) / 16)
    hull() {
      translate([x + amp * sin(360 * t0 + phase), y0 + (y1 - y0) * t0]) circle(STEAM_W / 2, $fn = 20);
      translate([x + amp * sin(360 * t1 + phase), y0 + (y1 - y0) * t1]) circle(STEAM_W / 2, $fn = 20);
    }
}
module steam_heart2d() { translate([0, STEAM_HEART_Y]) polygon(heart_pts(STEAM_HEART_W / 2)); }

// replaces the heart's outline: totem.scad's heart_body(), stem and dowels all build on it
module heart2d() {
  union() {
    mug_body2d(); handle2d(); saucer2d();
    steam2d(-6, MUG_TOP - 1, STEAM_HEART_Y - 3, 2.4, 0);
    steam2d(6, MUG_TOP - 1, STEAM_HEART_Y - 3, 2.4, 180);
    steam_heart2d();
  }
}
// what gets engraved on the mug's face (and back, HEART_BACK_MATCH): a heart on its side, a rim line
module heart_design() {
  translate([0, -5]) polygon(heart_pts(8.5));
  translate([-MUG_W / 2 + 2.6, MUG_TOP - 3.6]) square([MUG_W - 5.2, 1.4]);
}

// ---- coffee-shop icons, about 7 mm, strokes 1.2 mm or more (Posca PC-1MR fills them) ----
module icon_bean() { rotate(30) difference() { scale([0.75, 1]) circle(3.6, $fn = 32);
  translate([0, -3.6]) hull() { translate([0.5, 0.6]) circle(0.45, $fn = 10); translate([-0.5, 3.6]) circle(0.45, $fn = 10); translate([0.5, 6.6]) circle(0.45, $fn = 10); } } }
module icon_togo() { polygon([[-2.6, 2.4], [2.6, 2.4], [2, -3.6], [-2, -3.6]]); translate([0, 3]) square([6.4, 1.2], center = true); translate([0, 4]) square([4.4, 0.9], center = true); }
module icon_croissant() { translate([0, -0.6]) difference() { circle(3.8, $fn = 40); translate([0, -1.9]) circle(3.3, $fn = 40); }   // a crescent
  for (a = [60, 90, 120]) translate([3.1 * cos(a), 3.1 * sin(a) - 0.6]) rotate(a) square([2.2, 0.6], center = true); }
module icon_donut() { difference() { circle(3.5, $fn = 32); circle(1.3, $fn = 20); } }
module icon_heart() { translate([0, 0.4]) polygon(heart_pts(3.6)); }
module icon_cake() { translate([0, -1.6]) square([6.4, 3.4], center = true); translate([0, 1.2]) square([4.8, 1.2], center = true);
  translate([0, 2.6]) square([1, 1.8], center = true); translate([0, 4.1]) circle(0.6, $fn = 12); }
module icon_beans() { translate([-1.8, 0]) rotate(-20) scale(0.62) icon_bean(); translate([1.9, 0.4]) rotate(25) scale(0.62) icon_bean(); }
module ring_icon(n) {
  if (n == "coffee") icon_coffee(); else if (n == "bean") icon_bean(); else if (n == "togo") icon_togo();
  else if (n == "croissant") icon_croissant(); else if (n == "donut") icon_donut(); else if (n == "heart") icon_heart();
  else if (n == "cake") icon_cake(); else if (n == "beans") icon_beans(); else if (n == "book") icon_book();
  else if (n == "music") icon_music();
}
FRONT_ICONS = [["coffee", "bean", "croissant", "book"], ["togo", "beans", "donut", "music"]];
RING_ICONS = ["bean", "coffee", "croissant", "heart", "togo", "cake", "heart", "donut", "bean"];

BASE_TEXT = "COFFEE YOU LOVE";   // like the Totem's PLACES YOU LOVE; fits the base's flat front

// ---- previews in the shop's colours: -D 'part="none"' -D 'view="assembly"' (or "mug") ----
view = "";
module paint_on(front = true) { intersection() {
  translate([0, 0, -1]) linear_extrude(HALF_T + 2) heart_design();
  difference() { heart_body(); translate([0, 0, -ENGRAVE_DEPTH]) heart_body(); } } }
if (view == "assembly") {
  color("#5B3A29") base();
  translate([0, RING_BACK + RING_D / 2, RING_CY]) rotate([90, 0, 0]) color("#5B3A29") ring();
  translate([0, RING_BACK, RING_CY + HEART_DY]) rotate([90, 0, 0]) {
    color("#F3E9D8") { heart_half(true); mirror([0, 0, 1]) heart_half(false); }
    color("#E0484F") paint_on();
  }
}
if (view == "mug") {
  color("#F3E9D8") heart_half(true);
  color("#E0484F") paint_on();
}
