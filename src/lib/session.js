// Session time-window helpers.
//
// Firestore stores `endTime` as a Timestamp (so security rules can compare it
// against request.time). Older/legacy documents may carry an ISO string, a
// Date or a millisecond number, so every reader goes through these helpers
// instead of assuming a shape.

export function sessionEndMillis(session) {
  const end = session?.endTime;
  if (end == null) return Infinity;
  if (typeof end === 'number') return end;
  if (typeof end.toMillis === 'function') return end.toMillis();
  if (end instanceof Date) return end.getTime();
  const parsed = new Date(end).getTime();
  return Number.isFinite(parsed) ? parsed : Infinity;
}

// A session is over when the lecturer closed it or its window elapsed.
// Missing endTime is treated as open so legacy rows stay usable.
export function isSessionOver(session, now = Date.now()) {
  if (!session) return true;
  if (session.isActive === false) return true;
  return sessionEndMillis(session) <= now;
}

export function minutesLeft(session, now = Date.now()) {
  const ms = sessionEndMillis(session) - now;
  return ms > 0 ? Math.ceil(ms / 60000) : 0;
}

export function formatWindow(session) {
  const end = sessionEndMillis(session);
  if (!Number.isFinite(end)) return null;
  return new Date(end).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
}
