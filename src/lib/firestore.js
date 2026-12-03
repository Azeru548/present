import { db } from './firebase';
import {
  collection,
  addDoc,
  updateDoc,
  setDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';

const SESSIONS = 'sessions';
const ATTENDANCE = 'attendance';

// Bound unbounded reads so a long-running deployment cannot pull every
// document a user is authorised to see in a single page load.
const ACTIVE_FETCH_LIMIT = 100;
const HISTORY_LIMIT = 200;

export async function createSession(data) {
  // endTime is derived here, not by the caller, so the stored window can never
  // disagree with durationMinutes. Rules require it to be a Timestamp.
  const endTime = Timestamp.fromMillis(
    Date.now() + Number(data.durationMinutes) * 60000
  );
  return addDoc(collection(db, SESSIONS), {
    ...data,
    lecturerId: data.lecturerId,
    isActive: true,
    endTime,
    createdAt: serverTimestamp(),
  });
}

export async function closeSession(sessionId) {
  return updateDoc(doc(db, SESSIONS, sessionId), {
    isActive: false,
    closedAt: serverTimestamp(),
  });
}

// Lazily close sessions whose window has elapsed. Rules allow the owning
// lecturer to flip isActive to false, so the dashboard can reconcile stale
// rows without a scheduled backend.
export async function closeExpiredSessions(sessions) {
  const now = Date.now();
  const expired = sessions.filter((s) => {
    if (!s.isActive) return false;
    const end = s.endTime?.toMillis?.() ?? new Date(s.endTime).getTime();
    return Number.isFinite(end) && end <= now;
  });
  await Promise.all(
    expired.map((s) =>
      closeSession(s.id).catch(() => {
        // A rule rejection or offline write must not break the dashboard.
      })
    )
  );
  return expired.map((s) => s.id);
}

export async function getSession(sessionId) {
  const snap = await getDoc(doc(db, SESSIONS, sessionId));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

// Firestore cannot combine `where(endTime, '>')` with the existing
// isActive+createdAt index without deploying a new one, so the window is
// applied here after the indexed query. Fetch a wider page, then filter.
export async function getActiveSessions() {
  const q = query(
    collection(db, SESSIONS),
    where('isActive', '==', true),
    orderBy('createdAt', 'desc'),
    limit(ACTIVE_FETCH_LIMIT)
  );
  const snap = await getDocs(q);
  const now = Date.now();
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((s) => {
      const end = s.endTime?.toMillis?.() ?? new Date(s.endTime).getTime();
      return !Number.isFinite(end) || end > now;
    });
}

export async function getAllSessions(max = HISTORY_LIMIT) {
  const q = query(
    collection(db, SESSIONS),
    orderBy('createdAt', 'desc'),
    limit(max)
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// Realtime roster + session list for the lecturer dashboard.
export function subscribeToLecturerSessions(lecturerId, onData, onError) {
  const q = query(
    collection(db, SESSIONS),
    where('lecturerId', '==', lecturerId),
    orderBy('createdAt', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => onError?.(err)
  );
}

export function subscribeToSessionAttendance(sessionId, onData, onError) {
  const q = query(
    collection(db, ATTENDANCE),
    where('sessionId', '==', sessionId)
  );
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      rows.sort((a, b) => {
        const at = a.timestamp?.toMillis?.() ?? 0;
        const bt = b.timestamp?.toMillis?.() ?? 0;
        return at - bt;
      });
      onData(rows);
    },
    (err) => onError?.(err)
  );
}

// Identity is copied onto the attendance row so the roster is one query and
// lecturers never need read access to other users' profile documents. The
// create rule cross-checks these fields against the student's own profile, so
// they cannot be forged.
export async function markAttendance(
  sessionId,
  studentId,
  studentName,
  studentEmail,
  geoVerified,
  faceVerified
) {
  const attendanceId = `${sessionId}_${studentId}`;
  return setDoc(doc(db, ATTENDANCE, attendanceId), {
    sessionId,
    studentId,
    studentName,
    studentEmail,
    geoVerified,
    faceVerified,
    timestamp: serverTimestamp(),
  });
}

export async function hasMarkedAttendance(sessionId, studentId) {
  const snap = await getDoc(doc(db, ATTENDANCE, `${sessionId}_${studentId}`));
  return snap.exists();
}

export async function getStudentAttendanceIds(studentId) {
  const q = query(
    collection(db, ATTENDANCE),
    where('studentId', '==', studentId)
  );
  const snap = await getDocs(q);
  return new Set(snap.docs.map((d) => d.data().sessionId));
}

