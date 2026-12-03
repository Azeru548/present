// Security-rules tests against the Firestore emulator.
//
// These exercise the rules as *different authenticated users* — the thing the
// emulator cannot tell you on its own, and the thing a real project would need
// seeded accounts for. Run with `npm run test:rules`, which boots the emulator
// via `firebase emulators:exec`.
//
// No production Firebase project, credentials, camera or GPS are involved.

import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';

const [EMULATOR_HOST, EMULATOR_PORT] = (
  process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080'
).split(':');

const RULES = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');

const STUDENT = 'student-1';
const OTHER_STUDENT = 'student-2';
const LECTURER = 'lecturer-1';
const OTHER_LECTURER = 'lecturer-2';

const inAnHour = () => Timestamp.fromMillis(Date.now() + 60 * 60 * 1000);
const anHourAgo = () => Timestamp.fromMillis(Date.now() - 60 * 60 * 1000);

let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-present',
    firestore: { host: EMULATOR_HOST, port: Number(EMULATOR_PORT), rules: RULES },
  });
});

after(async () => {
  await testEnv?.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', STUDENT), {
      name: 'Ada Student',
      email: 'ada@example.com',
      role: 'student',
      createdAt: '2026-01-01',
      faceEnrolled: true,
      level: '300',
      department: 'CS',
    });
    await setDoc(doc(db, 'users', OTHER_STUDENT), {
      name: 'Ben Student',
      email: 'ben@example.com',
      role: 'student',
      createdAt: '2026-01-01',
      faceEnrolled: true,
      level: '300',
      department: 'CS',
    });
    await setDoc(doc(db, 'users', LECTURER), {
      name: 'Dr Lecturer',
      email: 'lecturer@example.com',
      role: 'lecturer',
      createdAt: '2026-01-01',
      faceEnrolled: false,
      level: null,
      department: null,
    });
    await setDoc(doc(db, 'users', OTHER_LECTURER), {
      name: 'Dr Other',
      email: 'other@example.com',
      role: 'lecturer',
      createdAt: '2026-01-01',
      faceEnrolled: false,
      level: null,
      department: null,
    });
  });
});

const dbFor = (uid) => testEnv.authenticatedContext(uid).firestore();
const anonDb = () => testEnv.unauthenticatedContext().firestore();

function sessionPayload(lecturerId = LECTURER, overrides = {}) {
  return {
    title: 'Week 4 Lecture',
    course: 'CS301',
    lecturerId,
    level: null,
    department: null,
    locationNote: null,
    location: { lat: 5.6, lng: -0.18, radius: 50, accuracy: 12, source: 'gps' },
    durationMinutes: 60,
    endTime: inAnHour(),
    isActive: true,
    createdAt: Timestamp.now(),
    ...overrides,
  };
}

function attendancePayload(sessionId, uid = STUDENT, overrides = {}) {
  return {
    sessionId,
    studentId: uid,
    studentName: 'Ada Student',
    studentEmail: 'ada@example.com',
    geoVerified: true,
    faceVerified: true,
    timestamp: Timestamp.now(),
    ...overrides,
  };
}

// Seeds a session that the rules would not allow a client to create (past or
// closed), so the attendance time gates can be tested.
async function seedSession(id, lecturerId, data) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'sessions', id), {
      ...sessionPayload(lecturerId),
      ...data,
    });
  });
}

describe('users/{uid}', () => {
  it('lets an owner read their own profile', async () => {
    await assertSucceeds(getDoc(doc(dbFor(STUDENT), 'users', STUDENT)));
  });

  it('blocks reading someone else\'s profile', async () => {
    await assertFails(getDoc(doc(dbFor(STUDENT), 'users', OTHER_STUDENT)));
  });

  it('blocks listing the users collection', async () => {
    await assertFails(getDocs(collection(dbFor(STUDENT), 'users')));
  });

  it('allows creating your own profile with a valid payload', async () => {
    const db = dbFor('new-student');
    await assertSucceeds(
      setDoc(doc(db, 'users', 'new-student'), {
        name: 'New Student',
        email: 'new@example.com',
        role: 'student',
        createdAt: '2026-12-03',
        faceEnrolled: false,
      })
    );
  });

  it('rejects a profile carrying an undeclared field', async () => {
    const db = dbFor('new-student');
    await assertFails(
      setDoc(doc(db, 'users', 'new-student'), {
        name: 'New Student',
        email: 'new@example.com',
        role: 'student',
        createdAt: '2026-12-03',
        faceEnrolled: false,
        isAdmin: true,
      })
    );
  });

  it('rejects creating a profile under another uid', async () => {
    const db = dbFor(STUDENT);
    await assertFails(
      setDoc(doc(db, 'users', OTHER_STUDENT), {
        name: 'Spoof',
        email: 'spoof@example.com',
        role: 'student',
        createdAt: '2026-12-03',
        faceEnrolled: false,
      })
    );
  });

  it('blocks a student promoting themselves to lecturer', async () => {
    const db = dbFor(STUDENT);
    await assertFails(updateDoc(doc(db, 'users', STUDENT), { role: 'lecturer' }));
  });

  it('allows editing your own display name', async () => {
    await assertSucceeds(
      updateDoc(doc(dbFor(STUDENT), 'users', STUDENT), { name: 'Ada Lovelace' })
    );
  });

  it('blocks reverting faceEnrolled from true to false', async () => {
    await assertFails(
      updateDoc(doc(dbFor(STUDENT), 'users', STUDENT), { faceEnrolled: false })
    );
  });
});

describe('sessions/{sessionId}', () => {
  it('lets a lecturer create a session with a future endTime', async () => {
    await assertSucceeds(
      setDoc(doc(dbFor(LECTURER), 'sessions', 's1'), sessionPayload())
    );
  });

  it('blocks a student from creating a session', async () => {
    await assertFails(
      setDoc(doc(dbFor(STUDENT), 'sessions', 's1'), sessionPayload(STUDENT))
    );
  });

  it('rejects a session whose endTime is already in the past', async () => {
    await assertFails(
      setDoc(
        doc(dbFor(LECTURER), 'sessions', 's1'),
        sessionPayload(LECTURER, { endTime: anHourAgo() })
      )
    );
  });

  it('rejects a session attributed to a different lecturer', async () => {
    await assertFails(
      setDoc(
        doc(dbFor(LECTURER), 'sessions', 's1'),
        sessionPayload(OTHER_LECTURER)
      )
    );
  });

  it('lets any signed-in user read a session but not anonymous visitors', async () => {
    await seedSession('s1', LECTURER);
    await assertSucceeds(getDoc(doc(dbFor(OTHER_STUDENT), 'sessions', 's1')));
    await assertFails(getDoc(doc(anonDb(), 'sessions', 's1')));
  });

  it('lets the owner close a session but not another lecturer', async () => {
    await seedSession('s1', LECTURER);
    await assertFails(
      updateDoc(doc(dbFor(OTHER_LECTURER), 'sessions', 's1'), {
        isActive: false,
        closedAt: Timestamp.now(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(dbFor(LECTURER), 'sessions', 's1'), {
        isActive: false,
        closedAt: Timestamp.now(),
      })
    );
  });

  it('blocks deleting a session you do not own', async () => {
    await seedSession('s1', LECTURER);
    await assertFails(deleteDoc(doc(dbFor(OTHER_LECTURER), 'sessions', 's1')));
  });
});

describe('attendance/{sessionId}_{studentId}', () => {
  it('accepts a student marking their own attendance inside the window', async () => {
    await seedSession('s1', LECTURER);
    await assertSucceeds(
      setDoc(
        doc(dbFor(STUDENT), 'attendance', `s1_${STUDENT}`),
        attendancePayload('s1')
      )
    );
  });

  it('rejects a forged student name copied onto the mark', async () => {
    await seedSession('s1', LECTURER);
    await assertFails(
      setDoc(
        doc(dbFor(STUDENT), 'attendance', `s1_${STUDENT}`),
        attendancePayload('s1', STUDENT, { studentName: 'Someone Else' })
      )
    );
  });

  it('rejects writing a mark under an id that is not {sessionId}_{uid}', async () => {
    await seedSession('s1', LECTURER);
    await assertFails(
      setDoc(doc(dbFor(STUDENT), 'attendance', `s1_${OTHER_STUDENT}`), {
        ...attendancePayload('s1', STUDENT),
      })
    );
  });

  it('rejects a mark after the session window has elapsed', async () => {
    await seedSession('s1', LECTURER, { endTime: anHourAgo() });
    await assertFails(
      setDoc(
        doc(dbFor(STUDENT), 'attendance', `s1_${STUDENT}`),
        attendancePayload('s1')
      )
    );
  });

  it('rejects a mark once the lecturer has closed the session', async () => {
    await seedSession('s1', LECTURER, { isActive: false });
    await assertFails(
      setDoc(
        doc(dbFor(STUDENT), 'attendance', `s1_${STUDENT}`),
        attendancePayload('s1')
      )
    );
  });

  it('rejects a mark from a student outside the session level', async () => {
    await seedSession('s1', LECTURER, { level: '400' });
    await assertFails(
      setDoc(
        doc(dbFor(STUDENT), 'attendance', `s1_${STUDENT}`),
        attendancePayload('s1')
      )
    );
  });

  it('rejects a mark without both verification flags', async () => {
    await seedSession('s1', LECTURER);
    await assertFails(
      setDoc(
        doc(dbFor(STUDENT), 'attendance', `s1_${STUDENT}`),
        attendancePayload('s1', STUDENT, { faceVerified: false })
      )
    );
  });

  it('blocks updating or deleting an existing mark', async () => {
    await seedSession('s1', LECTURER);
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(
        doc(ctx.firestore(), 'attendance', `s1_${STUDENT}`),
        attendancePayload('s1')
      );
    });
    await assertFails(
      updateDoc(doc(dbFor(STUDENT), 'attendance', `s1_${STUDENT}`), {
        faceVerified: false,
      })
    );
    await assertFails(
      deleteDoc(doc(dbFor(STUDENT), 'attendance', `s1_${STUDENT}`))
    );
  });

  it('lets a student read their own mark but not another student\'s', async () => {
    await seedSession('s1', LECTURER);
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(
        doc(ctx.firestore(), 'attendance', `s1_${OTHER_STUDENT}`),
        attendancePayload('s1', OTHER_STUDENT, {
          studentName: 'Ben Student',
          studentEmail: 'ben@example.com',
        })
      );
    });
    await assertFails(
      getDoc(doc(dbFor(STUDENT), 'attendance', `s1_${OTHER_STUDENT}`))
    );
  });

  it('lets a student list only their own marks', async () => {
    await seedSession('s1', LECTURER);
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(
        doc(ctx.firestore(), 'attendance', `s1_${STUDENT}`),
        attendancePayload('s1')
      );
    });
    await assertSucceeds(
      getDocs(
        query(
          collection(dbFor(STUDENT), 'attendance'),
          where('studentId', '==', STUDENT)
        )
      )
    );
  });

  it('lets the owning lecturer list a roster and blocks another lecturer', async () => {
    await seedSession('s1', LECTURER);
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(
        doc(ctx.firestore(), 'attendance', `s1_${STUDENT}`),
        attendancePayload('s1')
      );
    });
    const roster = (db) =>
      getDocs(
        query(collection(db, 'attendance'), where('sessionId', '==', 's1'))
      );

    await assertSucceeds(roster(dbFor(LECTURER)));
    await assertFails(roster(dbFor(OTHER_LECTURER)));
  });
});

describe('face_descriptors/{uid}', () => {
  const descriptors = Array.from({ length: 128 }, (_, i) => i / 128);
  const payload = (extra = {}) => ({
    descriptor: descriptors,
    descriptors: { front: descriptors },
    updatedAt: '2026-12-03',
    createdAt: '2026-12-03',
    ...extra,
  });

  it('lets an owner store a 128-d descriptor', async () => {
    await assertSucceeds(
      setDoc(doc(dbFor(STUDENT), 'face_descriptors', STUDENT), payload())
    );
  });

  it('rejects a descriptor of the wrong length', async () => {
    await assertFails(
      setDoc(
        doc(dbFor(STUDENT), 'face_descriptors', STUDENT),
        payload({ descriptor: [0.1, 0.2, 0.3] })
      )
    );
  });

  it('blocks anyone else from reading the template', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'face_descriptors', STUDENT), payload());
    });
    await assertFails(
      getDoc(doc(dbFor(LECTURER), 'face_descriptors', STUDENT))
    );
  });
});
