const GEO_OPTIONS = {
  enableHighAccuracy: true,
  timeout: 20000,
  maximumAge: 0,
};

const TARGET_ACCURACY_M = 40; // stop watching early once a fix is this good
const WATCH_MS = 12000;
const CITY_LEVEL_M = 2500; // worse than this means there is no real fix at all

// A cached fix is only reused when it is both recent and tight. Anything
// coarser than this was previously accepted for up to 90 s, which is what made
// proximity labels look random: one load would use a 1500 m cell-tower fix and
// the next a 25 m GPS fix.
const CACHE_KEY = 'present_geo_fix';
const CACHE_MS = 30_000;
const CACHE_MAX_ACCURACY_M = 60;

// Marking is refused above this. A ±200 m fix cannot honestly place a student
// inside a 50 m circle, and pretending otherwise is how attendance gets abused.
export const MAX_MARK_ACCURACY_M = 100;

export function getDistance(lat1, lon1, lat2, lon2) {
  const R = 6371e3;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function readCache() {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const parsed = JSON.parse(sessionStorage.getItem(CACHE_KEY) || '');
    if (!Number.isFinite(parsed?.lat) || !Number.isFinite(parsed?.lng)) return null;
    if (!(Date.now() - parsed.at < CACHE_MS)) return null;
    if (!(parsed.accuracy > 0) || parsed.accuracy > CACHE_MAX_ACCURACY_M) return null;
    return { lat: parsed.lat, lng: parsed.lng, accuracy: parsed.accuracy };
  } catch {
    return null;
  }
}

function writeCache(pos) {
  if (typeof sessionStorage === 'undefined' || !pos) return;
  if (!(pos.accuracy > 0) || pos.accuracy > CACHE_MAX_ACCURACY_M) return;
  try {
    sessionStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ ...pos, at: Date.now() })
    );
  } catch {
    // quota / private mode
  }
}

function mapGeoError(err) {
  const code = err?.code;
  if (code === 1) {
    return new Error(
      'Location permission was denied. Allow location access and try again.'
    );
  }
  if (code === 2) {
    return new Error(
      'Location is unavailable. Turn on location services and try again.'
    );
  }
  if (code === 3) {
    return new Error('Location timed out. Try again in a moment.');
  }
  return new Error(err?.message || 'Could not get your location.');
}

function toSample(pos) {
  const c = pos?.coords;
  const lat = Number(c?.latitude);
  const lng = Number(c?.longitude);
  const accuracy = Number(c?.accuracy);
  // Reject garbage instead of letting NaN leak into distance maths, where it
  // silently evaluates every comparison as false.
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (!Number.isFinite(accuracy) || accuracy <= 0) return null;
  return { lat, lng, accuracy };
}

export async function getCurrentPosition({
  onUpdate,
  allowCache = false,
  maxWaitMs = WATCH_MS,
  targetAccuracy = TARGET_ACCURACY_M,
} = {}) {
  if (allowCache) {
    const cached = readCache();
    if (cached) return cached;
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Geolocation is not supported on this device.');
  }

  return new Promise((resolve, reject) => {
    let best = null;
    let settled = false;
    let watchId = null;
    let timer = null;

    function finish(err) {
      if (settled) return;
      settled = true;
      if (watchId != null) navigator.geolocation.clearWatch(watchId);
      if (timer) clearTimeout(timer);
      if (best) {
        writeCache(best);
        resolve(best);
        return;
      }
      reject(
        err ||
          new Error(
            'Could not get your location. Allow location access and try again.'
          )
      );
    }

    function onPos(raw) {
      if (settled) return;
      const sample = toSample(raw);
      if (!sample) return;
      if (!best || sample.accuracy < best.accuracy) {
        best = sample;
        onUpdate?.(best);
      }
      if (best.accuracy <= targetAccuracy) finish();
    }

    function onErr(err) {
      if (settled) return;
      if (err?.code === 1) {
        finish(mapGeoError(err));
        return;
      }
      if (best) finish();
    }

    try {
      navigator.geolocation.getCurrentPosition(onPos, onErr, GEO_OPTIONS);
      watchId = navigator.geolocation.watchPosition(onPos, onErr, GEO_OPTIONS);
    } catch (err) {
      finish(mapGeoError(err));
      return;
    }

    timer = setTimeout(() => finish(), maxWaitMs);
  });
}

export function isCityLevel(pos) {
  return !pos || (pos.accuracy || 9999) > CITY_LEVEL_M;
}

export function assertUsableLocation(pos) {
  if (isCityLevel(pos)) {
    throw new Error(
      `Location looks city-wide (±${Math.round(pos?.accuracy || 0)}m), not a campus fix. Turn on location access and try again.`
    );
  }
  return pos;
}

/**
 * Decide whether a fix is inside a session radius.
 *
 * The old check added `min(accuracy, 250) + 20 m` to the radius, so a 50 m
 * classroom accepted students ~190 m away with an indoor fix and ~270 m away
 * with a poor one — the allowed distance changed with every reading, which is
 * why proximity looked random.
 *
 * A fix is now credited for its own uncertainty, but that credit is capped at
 * half the radius. A coarse fix therefore cannot stretch the circle more than
 * 50%, and `MAX_MARK_ACCURACY_M` still refuses to mark on one that is too
 * coarse to be meaningful.
 */
export function evaluateProximity(studentPos, sessionPos, radiusMeters) {
  const radius = Number(radiusMeters) || 0;
  const distance = getDistance(
    studentPos.lat,
    studentPos.lng,
    sessionPos.lat,
    sessionPos.lng
  );
  const accuracy = Number(studentPos.accuracy) || 0;
  const credit = Math.min(accuracy, Math.max(10, radius * 0.4), radius * 0.5);
  const limit = radius + credit;
  return {
    within: distance <= limit,
    distance: Math.round(distance),
    accuracy: Math.round(accuracy),
    radius: Math.round(radius),
    credit: Math.round(credit),
    limit: Math.round(limit),
    // True when the fix is good enough to trust for a mark.
    reliable: accuracy > 0 && accuracy <= MAX_MARK_ACCURACY_M,
  };
}

// Backwards-compatible name used by older call sites.
export function isWithinRange(studentPos, sessionPos, maxMeters) {
  return evaluateProximity(studentPos, sessionPos, maxMeters);
}

export function proximityLabel(studentPos, session) {
  if (!studentPos || !session?.location) {
    return { key: 'unknown', text: 'Location unavailable' };
  }
  const result = evaluateProximity(
    studentPos,
    session.location,
    session.location.radius
  );
  const distance = result.distance;
  if (result.within) {
    // Never claim a confident "In range" from a fix that is too coarse to
    // mean anything — that was the misleading part of the old behaviour.
    return {
      key: result.reliable ? 'in' : 'near',
      text: result.reliable ? 'In range' : `Approx. location (±${result.accuracy} m)`,
      distance,
      accuracy: result.accuracy,
    };
  }
  const key = distance <= result.radius * 3 ? 'near' : 'far';
  return {
    key,
    text: key === 'near' ? 'Nearby' : 'Far from class',
    distance,
    accuracy: result.accuracy,
  };
}
