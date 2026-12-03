// backend/services/circleSharePreview.js — the link preview of a shared circle.
//
// /circle/:id served a static page whose preview tags said "Circle on
// Circles" with a generic image; the page fills in the circle with JavaScript,
// which link previews (Messages, WhatsApp, Slack) never run. So a fisherman
// texting "My Fishing Holes" sent a bubble that said "Circle on Circles"
// (found 2026-12-03 filming the fishing-holes video). The server now writes
// the circle's name, place count and cover into the page, for circles anyone
// may open (the same gate as GET /api/circles/:id/public); everything else
// keeps the generic tags.
const { COLLECTIONS } = require('../models/FirestoreModels');
const { canOpenPublicCircle } = require('./circleAccess');

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** { name, description, image } for a circle an anonymous viewer may open, else null. */
async function publicCirclePreview(db, circleId) {
  const doc = await db.collection(COLLECTIONS.CIRCLES).doc(String(circleId)).get();
  if (!doc.exists) return null;
  const circle = { id: doc.id, ...doc.data() };
  if (circle.deletedAt || circle.privacy !== 'public') return null;
  if (!(await canOpenPublicCircle(circle, null))) return null;
  const count = Number(circle.placesCount) || 0;
  const places = count ? `${count} ${count === 1 ? 'place' : 'places'}` : 'Favorite places';
  const image = typeof circle.coverImage === 'string' && /^https:\/\//.test(circle.coverImage) ? circle.coverImage : null;
  return {
    name: circle.name || 'A circle',
    description: [places, circle.description].filter(Boolean).join(' · '),
    image
  };
}

/** The share page with its preview tags filled in for `preview`. Pure. */
function withPreviewTags(html, preview, circleId) {
  if (!preview) return html;
  const title = `${esc(preview.name)} on FavCircles`;
  const description = esc(preview.description);
  const url = `https://api.favcircles.com/circle/${esc(circleId)}`;
  let out = html
    .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
    .replace(/(<meta (?:property|name)="(?:og|twitter):title" content=")[^"]*"/g, `$1${title}"`)
    .replace(/(<meta (?:property|name)="(?:og|twitter):description" content=")[^"]*"/g, `$1${description}"`)
    .replace(/(<meta property="og:url" content=")[^"]*"/, `$1${url}"`);
  if (preview.image) {
    out = out.replace(/(<meta (?:property|name)="(?:og|twitter):image" content=")[^"]*"/g, `$1${esc(preview.image)}"`);
  }
  return out;
}

module.exports = { publicCirclePreview, withPreviewTags };
