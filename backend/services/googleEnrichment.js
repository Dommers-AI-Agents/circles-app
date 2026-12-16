// services/googleEnrichment.js
// Google Places enrichment for a save: canonical venue first (zero Google
// spend when anyone on the platform already saved this venue with Google
// data), a Google lookup only for venues new to the whole platform.
// Moved out of checkInController and createPlace (2026-10-17) so Add Place
// (share extension), check-ins and Build my map all use one process; Wes:
// "use the same process we have for manually adding a place".
const { Client } = require('@googlemaps/google-maps-services-js');
const { googleMapsApiKey } = require('../config/config');
const { venueCandidates } = require('./googleAddressGuard');

const googleMapsClient = new Client({});

// Helper function to enrich place data with Google Places API
// options.skipPhotos: don't fetch/re-host the Google photo — pass it when the
// canonical venue already has photos, or every additional saver mints another
// Firebase Storage copy of the same image (billed Photo request + a
// byte-identical duplicate in the gallery).
async function enrichPlaceWithGoogleData(placeName, location, options = {}) {
  try {
    if (!googleMapsApiKey) {
      console.warn('Google Maps API key not configured, skipping enrichment');
      return {};
    }
    
    // Search for the place using name and location
    const searchQuery = placeName;
    const searchLocation = location ? `${location.latitude},${location.longitude}` : null;
    
    // First try to find the place
    const searchResponse = await googleMapsClient.findPlaceFromText({
      params: {
        input: searchQuery,
        inputtype: 'textquery',
        fields: ['place_id', 'name', 'formatted_address', 'geometry', 'photos', 'types', 'rating', 'price_level'],
        locationbias: searchLocation ? `circle:1000@${searchLocation}` : undefined,
        key: googleMapsApiKey
      }
    });
    
    // An address entry is never this venue (services/googleAddressGuard)
    let candidates = venueCandidates(searchResponse.data.candidates);
    // A name someone typed or picked on Apple Maps: only Google's listing of
    // THAT venue, never the nearest business to "Mom's house"
    if (options.mustMatchName) {
      candidates = candidates.filter((c) => isSameVenueListing(placeName, location, c, options.address));
    }
    if (candidates.length === 0) {
      console.log(`No Google Places results found for: ${placeName}`);
      // A definite "no such place" (not an error): check-ins remember it so
      // the same name at the same spot doesn't bill again (checkInGuards).
      return { noMatch: true };
    }
    
    const candidate = candidates[0];
    const placeId = candidate.place_id;
    
    // Get detailed place information
    const detailsResponse = await googleMapsClient.placeDetails({
      params: {
        place_id: placeId,
        // Every field this call's groups already pay for (googlePlaceFields)
        fields: require('./googlePlaceFields').DETAILS_ALL,
        // Pin to English so weekday_text day names match the dayIndex map below
        language: 'en',
        key: googleMapsApiKey
      }
    });
    
    const placeDetails = detailsResponse.data.result;

    // Re-host the photo on Firebase Storage. Persisting raw
    // maps.googleapis.com URLs (the old behavior) billed a Places Photo
    // request on every render of the place, forever, and embedded the server
    // API key in client-readable documents — the create-place path rejects
    // exactly these URLs for the same reason.
    let photos = [];
    if (!options.skipPhotos && placeDetails.photos && placeDetails.photos.length > 0) {
      const photoUrl = `https://maps.googleapis.com/maps/api/place/photo?maxwidth=800&photoreference=${placeDetails.photos[0].photo_reference}&key=${googleMapsApiKey}`;
      try {
        const { downloadAndUploadMultipleImages } = require('./storage');
        const { uploadedUrls } = await downloadAndUploadMultipleImages([photoUrl]);
        photos = uploadedUrls || [];
      } catch (photoError) {
        console.error('⚠️ Check-in photo re-host failed, continuing without photo:', photoError.message);
      }
    }

    // Forward Google's raw types and let the shared cascade
    // (services/placeCategoryDerivation) classify the venue. This replaced a
    // hand-rolled if-chain here that covered five categories and emitted
    // 'shopping' — not a value in the place-category enum ('retail' is), so
    // check-ins at stores were filed under Other and never matched the
    // Shopping filter chip.
    return {
      googlePlaceId: placeId,
      name: placeDetails.name || placeName,
      address: placeDetails.formatted_address || '',
      photos: photos,
      googleTypes: placeDetails.types || [],
      rating: placeDetails.rating || null,
      userRatingsTotal: placeDetails.user_ratings_total || null,
      priceLevel: placeDetails.price_level || null,
      website: placeDetails.website || null,
      phoneNumber: placeDetails.formatted_phone_number || null,
      description: placeDetails.editorial_summary?.overview || null,
      // ?? not || — false is a real answer ("does not deliver"), null = unknown
      delivery: placeDetails.delivery ?? null,
      dineIn: placeDetails.dine_in ?? null,
      reservable: placeDetails.reservable ?? null,
      takeout: placeDetails.takeout ?? null,
      curbsidePickup: placeDetails.curbside_pickup ?? null,
      // The rest of the free signals (types are above as googleTypes)
      googleSignals: require('./googlePlaceFields').googleSignals(placeDetails),
      // Convert Google's weekday_text strings to { day, hours } objects -
      // the iOS OpeningHour model requires an integer `day` and fails to
      // decode plain strings (which breaks any response containing the place)
      openingHours: placeDetails.opening_hours && placeDetails.opening_hours.weekday_text
        ? placeDetails.opening_hours.weekday_text.map((text, i) => {
            const dayIndex = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
            const dayName = text.split(':')[0].trim().toLowerCase();
            // weekday_text is Monday-first; iOS uses 0=Sunday, so the positional
            // fallback (unrecognized day name) is (i + 1) % 7
            return { day: dayIndex[dayName] != null ? dayIndex[dayName] : (i + 1) % 7, hours: text };
          })
        : null
    };
  } catch (error) {
    console.error('Error enriching place with Google data:', error);
    return {};
  }
}

const GUARDED_RADIUS_METERS = 300;
const PIN_RADIUS_METERS = 50;

const plainName = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

// A shop INSIDE a bigger place carries that place's name after its own:
// "Pharmacy Farmacrimi Terminal 1 Airport Rome Fiumicino (FCO)" for a save
// named "Fiumicino Airport Terminal 1" (2026-11-19, Matti's Rome trip) shares
// every word of it. Google's listing of the place itself starts with the
// place's own name, so a listing that starts with a word the saved name
// doesn't have is a different venue unless the names are the same.
const LEAD_SKIP = new Set(['the', 'a', 'an', 'la', 'le', 'il', 'el', 'los', 'las']);
const nameWords = (name) => String(name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .split(/[^a-z0-9]+/).filter(Boolean).map((w) => (w.length > 3 && /[^siu]s$/.test(w) ? w.slice(0, -1) : w));
const startsWithAnotherName = (placeName, candidateName) => {
  const first = nameWords(candidateName).find((w) => !LEAD_SKIP.has(w));
  return !!first && !nameWords(placeName).includes(first);
};

/**
 * Whether a Find Place candidate is the named venue: the same name (or the
 * same distinctive words, services/venueNameMatch) and, when Google says
 * where it is, within 300 m of the save. Pure.
 * location: { latitude, longitude } or null.
 */
// "705 Tenth Ave, Belmar, NJ 07719" → { number: '705', zip: '07719' }
const addressKey = (address) => {
  const text = String(address || '');
  const number = (text.match(/^\s*(\d+[a-z]?)\b/i) || [])[1];
  const zips = text.match(/\b\d{5}\b/g) || [];
  const zip = zips.filter((z) => z !== number).pop();
  return number && zip ? `${number.toLowerCase()}|${zip}` : null;
};

/**
 * Google's listing of a named business somewhere in a city (Reels for You:
 * a clip names "Topsail Steamer" in Charlotte, with no address). One Find
 * Place call biased to the city; only a listing whose name is that business,
 * within `radiusMeters` of the city's center. Returns { googlePlaceId, name,
 * address, lat, lng } or null. Never throws.
 */
async function findListingInCity(placeName, center, { cityName = '', radiusMeters = 30000 } = {}) {
  try {
    if (!googleMapsApiKey || !placeName || !center) return null;
    const response = await googleMapsClient.findPlaceFromText({
      params: {
        input: cityName ? `${placeName}, ${cityName}` : placeName,
        inputtype: 'textquery',
        fields: ['place_id', 'name', 'formatted_address', 'geometry'],
        locationbias: `circle:${radiusMeters}@${center.lat},${center.lng}`,
        key: googleMapsApiKey
      }
    });
    const { namesLikelySameVenue } = require('./venueNameMatch');
    const hit = venueCandidates(response.data.candidates).find((c) => {
      const at = c.geometry && c.geometry.location;
      if (!at || !c.name) return false;
      const toRad = (d) => d * Math.PI / 180;
      const dLat = toRad(at.lat - center.lat);
      const dLng = toRad(at.lng - center.lng);
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(center.lat)) * Math.cos(toRad(at.lat)) * Math.sin(dLng / 2) ** 2;
      const meters = 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      return meters <= radiusMeters * 1.5
        && (plainName(placeName) === plainName(c.name) || namesLikelySameVenue(placeName, c.name)
          || plainName(c.name).startsWith(plainName(placeName)));
    });
    if (!hit) return null;
    return { googlePlaceId: hit.place_id, name: hit.name, address: hit.formatted_address || '',
      lat: hit.geometry.location.lat, lng: hit.geometry.location.lng };
  } catch (error) {
    console.warn(`[google] listing lookup failed for ${placeName}: ${error.message}`);
    return null;
  }
}

function isSameVenueListing(placeName, location, candidate, address = null) {
  if (!candidate || !candidate.name) return false;
  if (plainName(placeName) !== plainName(candidate.name) && startsWithAnotherName(placeName, candidate.name)) return false;
  const { namesLikelySameVenue, sharedWords, leadingWord } = require('./venueNameMatch');
  const lead = leadingWord(placeName);
  const nameOverlaps = () => namesLikelySameVenue(placeName, candidate.name)
    || sharedWords(placeName, candidate.name).length >= 1 || (!!lead && lead === leadingWord(candidate.name));
  // The same door: house number and zip agree, so a pin dropped a block off
  // (Federici's on 10th, 329 m; Doggie Sweets, 1.2 km) still finds its listing
  const key = addressKey(address);
  if (key && key === addressKey(candidate.formatted_address) && nameOverlaps()) return true;
  const at = candidate.geometry && candidate.geometry.location;
  let meters = null;
  if (location && at) {
    const toRad = (d) => d * Math.PI / 180;
    const dLat = toRad(at.lat - location.latitude);
    const dLng = toRad(at.lng - location.longitude);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(location.latitude)) * Math.cos(toRad(at.lat)) * Math.sin(dLng / 2) ** 2;
    meters = 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    if (meters > GUARDED_RADIUS_METERS) return false;
  }
  if (plainName(placeName) === plainName(candidate.name) || namesLikelySameVenue(placeName, candidate.name)) return true;
  // On the very pin, Google's wording may differ more ("RA Sushi Bar
  // Restaurant" is Google's "RA Sushi - Tucson", 3 m away): one distinctive
  // word or the same leading name word is enough there
  if (meters == null || meters > PIN_RADIUS_METERS) return false;
  return nameOverlaps();
}

// The app's Apple Maps filler (MKPointOfInterestCategory+Description.swift),
// optionally followed by " in <City>"
const APPLE_FILLER = [
  'A bar or nightlife venue', 'A coffee shop or casual dining spot', 'A dining establishment',
  'Accommodation services', 'Amusement park and rides', 'Animal exhibits and attractions',
  'Banking and financial services', 'Car rental services', 'Educational institution',
  'Emergency services', 'Healthcare services', 'Historical landmark or attraction',
  'Laundry services', 'Library and information services', 'Local business or point of interest',
  'Marina and boating services', 'Mini golf recreation', 'Movie theater entertainment',
  'Museum and cultural exhibits', 'Outdoor recreation area', 'Parking facility',
  'Pharmacy and medication services', 'Postal services', 'Public transportation',
  'Retail shopping location', 'Sports and event venue', 'Theater and performing arts venue',
  'Vehicle fueling or charging station', 'Located'
];

/** The app's own filler ("A dining establishment in Tucson\nPhone: …"), not words someone wrote */
function isGeneratedDescription(text) {
  return String(text || '').split('\n').map((line) => line.trim()).filter(Boolean).every((line) =>
    /^(Phone|Website|Rating): /.test(line)
    || APPLE_FILLER.some((filler) => line === filler || line.startsWith(`${filler} in `)));
}

/**
 * Fill a bare save (name + coordinates, no googlePlaceId) from its venue:
 * the canonical record's googlePlaceId when it already has one (no Google
 * call), otherwise Google's details and photo, upgrading a bare canonical in
 * place so every save of the venue sees them. Mutates `placeData`. Returns
 * true when it found the venue on Google. Never throws.
 */
async function enrichSaveFromGoogle(placeData, options = {}) {
  try {
    const coords = placeData.location?.coordinates;
    let canonicalDoc = null;
    if (Array.isArray(coords) && coords.length === 2) {
      const { findCanonicalByNameAndLocation } = require('./globalPlaceResolver');
      canonicalDoc = await findCanonicalByNameAndLocation(placeData.name, { coordinates: coords });
    }
    const canonicalData = canonicalDoc ? canonicalDoc.data() : null;

    if (canonicalData && canonicalData.googlePlaceId) {
      // Genuinely enriched canonical: zero Google spend — the anchor
      // below overlays every venue field from it.
      placeData.googlePlaceId = canonicalData.googlePlaceId;
      console.log(`✅ Share save matched enriched canonical ${canonicalDoc.id} — skipping Google`);
    } else if (Array.isArray(coords) && coords.length === 2) {
      // No canonical, or a BARE one (seeded by an earlier bare save of
      // this venue — a bare match must not satisfy canonical-first, or
      // the venue stays bare forever).
      // (Same file. This was require('../checkInController') — a path that
      // doesn't exist from services/, so every enrichment failed bare.)
      const googleData = await enrichPlaceWithGoogleData(placeData.name, {
        latitude: coords[1],
        longitude: coords[0]
      }, {
        // A bare canonical can still carry photos (copied from the first
        // save) — re-hosting Google's photo again would add a
        // byte-identical duplicate under a new URL.
        skipPhotos: !!(canonicalData && require('./placePhotoService').hasVisiblePhotos(canonicalData.photos))
          || (Array.isArray(placeData.photos) && placeData.photos.length > 0),
        mustMatchName: options.mustMatchName === true,
        address: placeData.address
      });
      if (googleData.googlePlaceId) {
        placeData.googlePlaceId = googleData.googlePlaceId;
        if (googleData.name) placeData.name = googleData.name;
        if (googleData.address) placeData.address = googleData.address;
        // Never over the saver's own photos
        const hasPhotos = Array.isArray(placeData.photos) && placeData.photos.length > 0;
        if (!hasPhotos && googleData.photos && googleData.photos.length > 0) placeData.photos = googleData.photos;
        if (googleData.googleTypes && googleData.googleTypes.length > 0) placeData.googleTypes = googleData.googleTypes;
        if (googleData.googleSignals) placeData.googleSignals = googleData.googleSignals;
        placeData.rating = googleData.rating ?? placeData.rating;
        placeData.userRatingsTotal = googleData.userRatingsTotal ?? placeData.userRatingsTotal;
        placeData.priceLevel = googleData.priceLevel ?? placeData.priceLevel;
        placeData.website = googleData.website || placeData.website;
        placeData.phone = googleData.phoneNumber || placeData.phone;
        placeData.openingHours = googleData.openingHours || placeData.openingHours;
        placeData.delivery = googleData.delivery ?? placeData.delivery;
        placeData.dineIn = googleData.dineIn ?? placeData.dineIn;
        placeData.reservable = googleData.reservable ?? placeData.reservable;
        placeData.takeout = googleData.takeout ?? placeData.takeout;
        placeData.curbsidePickup = googleData.curbsidePickup ?? placeData.curbsidePickup;
        if (googleData.description && isGeneratedDescription(placeData.description)) {
          placeData.description = googleData.description;
          placeData.descriptionSource = 'google_editorial';
        }
        console.log(`✅ Share save enriched from Google: ${googleData.googlePlaceId}`);

        // Upgrade the bare canonical IN PLACE. Without this,
        // ensureGlobalPlaceLink matches the save to the bare record,
        // strips the enriched fields off the save, and every read
        // overlays bare data — the enrichment would vanish.
        // One venue per Google id: when another record already holds this id,
        // the save links to that one (by googlePlaceId) and the bare record is
        // left alone. Stamping the id here made a second Goldie's (2026-10-17).
        if (canonicalDoc) {
          const holder = await require('./globalPlaceResolver').findVenueByGooglePlaceId(googleData.googlePlaceId);
          if (holder && holder.id !== canonicalDoc.id) {
            console.warn(`⚠️ Bare venue ${canonicalDoc.id} duplicates ${holder.id} (${googleData.googlePlaceId}) — linking the save to ${holder.id}; merge ${canonicalDoc.id} into it`);
            canonicalDoc = null;
          }
        }
        if (canonicalDoc) {
          const { createAttributedPhoto } = require('../models/GlobalPlace');
          const upgradedName = googleData.name || canonicalData.name;
          // Google's own numbers and ids: the canonical record only
          const canonicalUpdates = {
            googlePlaceId: googleData.googlePlaceId,
            'googleData.rating': googleData.rating ?? null,
            'googleData.userRatingsTotal': googleData.userRatingsTotal ?? null,
            'googleData.priceLevel': googleData.priceLevel ?? null,
            'googleData.delivery': googleData.delivery ?? null,
            'googleData.dineIn': googleData.dineIn ?? null,
            'googleData.reservable': googleData.reservable ?? null,
            'googleData.takeout': googleData.takeout ?? null,
            'googleData.curbsidePickup': googleData.curbsidePickup ?? null,
            updatedAt: new Date().toISOString()
          };
          // Google-format hours ({ day, hours } text) — never over hours the
          // store's owner set (venueDetailsService stamps hoursSource 'owner')
          const ownerHours = (canonicalData.googleData || {}).hoursSource === 'owner';
          if (googleData.openingHours && !ownerHours) canonicalUpdates['googleData.openingHours'] = googleData.openingHours;
          if (googleData.description && isGeneratedDescription(canonicalData.description)) {
            canonicalUpdates.description = googleData.description;
            canonicalUpdates.descriptionSource = 'google_editorial';
          }
          await canonicalDoc.ref.update(canonicalUpdates);
          // Shared details (name, address, phone, website) through the ONE
          // write path, so every save's cache and the store record follow.
          // Only what Google actually returned — a blank never erases.
          const shared = {};
          if (googleData.name) shared.name = googleData.name;
          if (googleData.address) shared.address = googleData.address;
          if (googleData.phoneNumber) shared.phone = googleData.phoneNumber;
          if (googleData.website) shared.website = googleData.website;
          let appliedName = canonicalData.name;
          if (Object.keys(shared).length > 0) {
            try {
              await require('./venueDetailsService').applyVenueDetails(canonicalDoc.id, shared);
              appliedName = upgradedName;
            } catch (e) {
              console.warn(`⚠️ Google details not applied to ${canonicalDoc.id}:`, e.message);
            }
          }
          console.log(`⬆️ Upgraded bare canonical ${canonicalDoc.id} with Google enrichment`);
          // Types/serves_* kept, category from Google unless manually chosen
          await require('./venueGoogleSignals').applyGoogleDetails(canonicalDoc.id, null, {
            venue: { ...canonicalData, ...canonicalUpdates, name: appliedName }, signals: googleData.googleSignals, name: upgradedName })
            .catch((e) => console.warn('⚠️ Google signals not applied:', e.message));
        }
      }
    }
    return !!placeData.googlePlaceId;
  } catch (enrichError) {
    console.warn('⚠️ Save enrichment failed (continuing bare):', enrichError.message);
    return false;
  }
}

/**
 * Which Find Place candidate is the save's venue. Google's first pick (its
 * ranking weighs prominence) when it's within `nearMeters` of the save; only
 * when it's farther does the nearest listing win. Pure.
 * coordinates: [lng, lat] of the save, or null.
 */
function pickGoogleCandidate(candidates, coordinates, nearMeters = 500) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  if (!Array.isArray(coordinates) || coordinates.length !== 2) return candidates[0];
  const [lng, lat] = coordinates;
  const meters = (c) => {
    const loc = c && c.geometry && c.geometry.location;
    if (!loc) return Infinity;
    const toRad = (d) => d * Math.PI / 180;
    const dLat = toRad(loc.lat - lat);
    const dLng = toRad(loc.lng - lng);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat)) * Math.cos(toRad(loc.lat)) * Math.sin(dLng / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };
  if (meters(candidates[0]) <= nearMeters) return candidates[0];
  return candidates.reduce((best, c) => (meters(c) < meters(best) ? c : best), candidates[0]);
}

module.exports = { findListingInCity, enrichPlaceWithGoogleData, enrichSaveFromGoogle, pickGoogleCandidate, isSameVenueListing, isGeneratedDescription };
