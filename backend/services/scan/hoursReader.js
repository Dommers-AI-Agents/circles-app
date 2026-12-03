// backend/services/scan/hoursReader.js — a photo of the hours on the door
// → a draft for the hours editor (Clairic). Never saved here: the owner
// checks it in the editor and saves through venueDetailsService.
const clairic = require('./clairic');

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']; // day 0-6, Sun = 0
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Each day's hours are asked for as the words on the sign, and the clock
// times are worked out here. Asked for typed times, Clairic reads the sign
// correctly and then gets AM/PM wrong ("1:00 PM" came back as 11:00 at 0.1
// confidence: Giddy Goat's sign, 2026-12-03).

/** The Clairic field map. Pure. */
function fields() {
  const out = {};
  DAYS.forEach((d, i) => {
    out[`${d}_hours`] = {
      type: 'text',
      instructions: `The opening hours on ${DAY_NAMES[i]}, copied exactly as printed, for example "6:30 AM - 7:00 PM" or "Closed". `
        + 'A range of days such as Monday-Thursday covers every day in it.'
    };
  });
  return out;
}

const pad = (h, min) => `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
const TIME = /(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m?\.?|p\.?m?\.?)?(?![a-z0-9])/g;

/** Every clock time in a line of text: [{ h, min, meridiem: 'a'|'p'|null }]. Pure. */
function timesIn(text) {
  const spoken = text.replace(/\bnoon\b/g, '12:00 pm').replace(/\bmidnight\b/g, '12:00 am');
  const out = [];
  for (const m of spoken.matchAll(TIME)) {
    const h = Number(m[1]); const min = Number(m[2] || 0);
    if (h > 23 || min > 59) continue;
    out.push({ h, min, meridiem: m[3] ? m[3][0] : null });
  }
  return out;
}

const on12 = (t, meridiem) => pad((t.h % 12) + (meridiem === 'p' ? 12 : 0), t.min);
const minutes = (clock) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));

/**
 * One day's hours as printed → { open, close, isClosed, unsure }, or null
 * when there is nothing to read. `unsure` means part of it was worked out,
 * not printed (no AM/PM on the sign, or a break in the middle of the day).
 * Pure.
 *   "6:30 AM - 1:00 PM" → 06:30–13:00      "11am to 9pm" → 11:00–21:00
 *   "1 - 5 PM" → 13:00–17:00               "7 - 3 PM" → 07:00–15:00, unsure
 *   "07:00 - 15:00" → 07:00–15:00          "9 - 5" → 09:00–17:00, unsure
 *   "Closed" → closed                      "Open 24 hours" → 00:00–23:59
 */
function parseHours(printed) {
  const text = String(printed || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (/24\s*(hours|hrs|hr)\b|24\s*\/\s*7/.test(text)) return { open: '00:00', close: '23:59', isClosed: false, unsure: false };
  const times = timesIn(text);
  if (times.length < 2) {
    return /\bclosed\b/.test(text) ? { open: null, close: null, isClosed: true, unsure: false } : null;
  }
  // A break in the day ("11-2, 5-9") has no place in the editor: first open, last close.
  const first = times[0]; const last = times[times.length - 1];
  let unsure = times.length > 2;
  let open; let close;
  const clock24 = !first.meridiem && !last.meridiem && (first.h > 12 || last.h > 12 || first.h === 0 || last.h === 0);
  if (clock24) {
    open = pad(first.h, first.min); close = pad(last.h, last.min);
  } else if (first.h > 12 || last.h > 12 || first.h === 0 || last.h === 0) {
    return null; // "15:00 PM": not a time anyone printed
  } else if (first.meridiem && last.meridiem) {
    open = on12(first, first.meridiem); close = on12(last, last.meridiem);
  } else if (last.meridiem) {
    // "1 - 5 PM" shares the PM; "7 - 3 PM" can't, so it opened in the morning.
    close = on12(last, last.meridiem);
    const shared = on12(first, last.meridiem);
    const shares = minutes(shared) < minutes(close);
    open = shares ? shared : on12(first, last.meridiem === 'p' ? 'a' : 'p');
    if (!shares) unsure = true;
  } else if (first.meridiem) {
    open = on12(first, first.meridiem);
    const shared = on12(last, first.meridiem);
    close = minutes(shared) > minutes(open) ? shared : on12(last, first.meridiem === 'p' ? 'a' : 'p');
    unsure = true;
  } else {
    // No AM/PM anywhere ("9 - 5"): opens in the morning, closes after it.
    open = on12(first, first.h === 12 ? 'p' : 'a');
    const morning = on12(last, last.h === 12 ? 'p' : 'a');
    close = minutes(morning) > minutes(open) ? morning : on12(last, 'p');
    unsure = true;
  }
  return { open, close, isClosed: false, unsure };
}

// Under this the model is guessing: the day is left for the owner to fill in.
const MIN_READ_CONFIDENCE = 0.3;

/**
 * Clairic answers → { hours: [{day, open, close, isClosed, unsure}], found }.
 * A day the sign doesn't mention, or one the model could barely read, comes
 * back empty (open/close null), not guessed; `found` is how many days it
 * read. Pure.
 */
function toDraft(answers) {
  let found = 0;
  const hours = DAYS.map((d, day) => {
    const answer = answers[`${d}_hours`];
    const printed = clairic.read(answer);
    const guessed = answer && typeof answer.confidence === 'number' && answer.confidence < MIN_READ_CONFIDENCE;
    const parsed = guessed ? null : parseHours(printed.value);
    if (!parsed) return { day, open: null, close: null, isClosed: false, unsure: false };
    found += 1;
    return { day, open: parsed.open, close: parsed.close, isClosed: parsed.isClosed, unsure: parsed.unsure || printed.unsure };
  });
  return { hours, found };
}

async function read(images) {
  const { answers, usage } = await clairic.extract({ fields: fields(), images });
  return { draft: toDraft(answers), usage: { engine: 'clairic', inputTokens: usage.input_tokens || 0 } };
}

module.exports = { DAYS, fields, parseHours, toDraft, read };
