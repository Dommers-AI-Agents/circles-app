// backend/utils/hoursText.js — a store's opening hours as the words a page
// prints. Rows come from globalPlaces.googleData.openingHours in either
// shape the app writes: { day, open:'HH:MM', close:'HH:MM', isClosed } for
// one stretch, or { day, hours:'11 AM–2 PM, 5–9 PM' } for a split day.
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** '09:30' or '0930' → '9:30 AM'; on the hour drops the minutes. */
function clock12(hhmm) {
  const digits = String(hhmm || '').replace(/\D/g, '').padStart(4, '0').slice(0, 4);
  const h = parseInt(digits.slice(0, 2), 10);
  const m = digits.slice(2, 4);
  if (!Number.isFinite(h)) return '';
  return `${h % 12 === 0 ? 12 : h % 12}${m !== '00' ? `:${m}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

/** [{ day, label, text }] for all seven days, Sunday first; null when there are no hours. */
function formatHours(openingHours) {
  if (!Array.isArray(openingHours) || !openingHours.length) return null;
  const byDay = new Map();
  openingHours.forEach((row) => {
    if (!row || typeof row.day !== 'number' || row.day < 0 || row.day > 6) return;
    let text;
    if (row.isClosed) text = 'Closed';
    else if (row.hours) text = String(row.hours);
    else if (row.open && row.close) text = `${clock12(row.open)}–${clock12(row.close)}`;
    else if (row.open) text = `${clock12(row.open)}–late`;
    else return;
    byDay.set(row.day, text);
  });
  if (!byDay.size) return null;
  return DAY_LABELS.map((label, day) => ({ day, label, text: byDay.get(day) || 'Closed' }));
}

/** 'HH:MM' → minutes after midnight; null when unreadable. */
const minutesOf = (hhmm) => {
  const digits = String(hhmm || '').replace(/\D/g, '').padStart(4, '0').slice(0, 4);
  const h = parseInt(digits.slice(0, 2), 10);
  const m = parseInt(digits.slice(2, 4), 10);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
};

/**
 * Open right now at the store, from its open/close rows and its UTC offset
 * (Google's utcOffsetMinutes): { open: true, text: 'Open now · until 4 PM' }
 * or { open: false, text: 'Closed · opens 7 AM tomorrow' }; null when the
 * hours or the offset are missing, or a day is written as free text (a split
 * day we can't read). Store website hero (2026-12-10). Pure.
 */
function openState(openingHours, utcOffsetMinutes, now = new Date()) {
  if (!Array.isArray(openingHours) || !openingHours.length || !Number.isFinite(utcOffsetMinutes)) return null;
  const local = new Date(now.getTime() + utcOffsetMinutes * 60000);
  const day = local.getUTCDay();
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const rows = new Map();
  for (const row of openingHours) {
    if (!row || typeof row.day !== 'number') continue;
    if (row.hours) return null;
    rows.set(row.day, row);
  }
  const span = (d) => {
    const row = rows.get(d);
    if (!row || row.isClosed || !row.open) return null;
    const open = minutesOf(row.open);
    let close = row.close ? minutesOf(row.close) : 24 * 60;
    if (open === null || close === null) return null;
    if (close <= open) close += 24 * 60; // past midnight
    return { open, close, closeText: row.close ? clock12(row.close) : 'late', openText: clock12(row.open) };
  };
  // Still open from last night's late close?
  const yesterday = span((day + 6) % 7);
  if (yesterday && yesterday.close > 24 * 60 && minute < yesterday.close - 24 * 60) {
    return { open: true, text: `Open now · until ${yesterday.closeText}` };
  }
  const today = span(day);
  if (today && minute >= today.open && minute < today.close) return { open: true, text: `Open now · until ${today.closeText}` };
  if (today && minute < today.open) return { open: false, text: `Closed · opens ${today.openText}` };
  for (let ahead = 1; ahead <= 7; ahead += 1) {
    const next = span((day + ahead) % 7);
    if (next) {
      const when = ahead === 1 ? 'tomorrow' : DAY_LABELS[(day + ahead) % 7];
      return { open: false, text: `Closed · opens ${next.openText} ${when}` };
    }
  }
  return null;
}

module.exports = { formatHours, openState, clock12, DAY_LABELS };
