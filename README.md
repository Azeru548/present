# Present — Attendance System

Geo-location verified attendance with on-device facial recognition, built with Next.js and Firebase.

## Features

- **Lecturer dashboard** — create lecture sessions, close attendance windows early, watch the roster update live, export CSV
- **Student flow** — browse live sessions, verify location within class radius, facial identity verification
- **Two-factor check** — geolocation proximity check + in-browser facial recognition before marking attendance
- **Time-boxed sessions** — students can only mark inside the lecturer's window; the window is enforced by Firestore rules, not just the UI
- **On-device verification** — faces never leave the browser; the captured frame is matched against the student's enrolled descriptor stored in Firestore
- **Liveness challenge** — two randomly ordered actions (turn your head, move closer) are verified before any match, so a printed photo or frozen screenshot cannot check in
- **One mark per student per session** — enforced by document ID and create-only rules
- **Google sign-in** or email/password authentication

## Tech Stack

- [Next.js](https://nextjs.org/) (App Router, webpack)
- [Firebase](https://firebase.google.com/) (Auth, Firestore)
- [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker) (face detection)
- [face-api.js](https://github.com/justadudewhohacks/face-api.js) (face embedding/recognition)

All model and WASM files are served locally from `public/` — no third-party CDN or runtime API keys.

## How Face Verification Works

1. **Enrollment** — the student passes the same liveness challenge, then their face is captured in a burst, aligned, and a 128-d embedding is computed with face-api's `faceRecognitionNet` (MediaPipe only handles detection). Descriptors are stored per user in Firestore. Liveness here matters: without it a printed photo could be enrolled as the template, and every later photo would match it perfectly.
2. **Verification** — at attendance time the live face is detected with the MediaPipe FaceLandmarker, aligned, embedded, and compared (Euclidean distance) against the student's stored descriptors. Below `NEXT_PUBLIC_FACE_THRESHOLD` (default `0.6`) the match succeeds.
3. **Liveness before matching (and before enrollment)** — the student must pass two randomly ordered challenges, drawn from *turn your head to one side* and *move closer to the camera*, each with a 9 s limit. Both are measured from landmarks already produced by the FaceLandmarker (nose offset relative to the cheeks, and face-width growth against a captured baseline), so nothing extra downloads. A still image cannot change pose or distance, so it is rejected before a descriptor is ever compared.

The embedding space is unchanged from earlier versions, so existing enrollments stay valid across library upgrades.

## Session Lifecycle

A session stores `endTime` as a **Firestore Timestamp**, derived from `durationMinutes` when it is created. Three independent layers use it:

| Layer | Behaviour |
| --- | --- |
| Firestore rules | `attendance` create requires `request.time < session.endTime` and `isActive == true` |
| Student UI | refuses to open a scan for an expired session, and re-checks after the face scan |
| Lecturer dashboard | closes expired sessions on load and shows an accurate Active/Closed badge with minutes left |

There is no background scheduler, so closing is driven by the dashboard. The rules are the source of truth: even if a row still reads `isActive: true`, marking after `endTime` is rejected by the database.

### Location accuracy

Distance is the haversine distance between your fix and the pin. Three things keep it honest:

- **Bounded uncertainty credit.** Your reported GPS accuracy is credited toward the radius, but the credit is capped at **half the radius**. The old code added `accuracy + 20 m` to the radius, so a 50 m classroom accepted students 190–270 m away and the allowed distance changed with every reading — which is exactly why proximity looked random.
- **A fix quality floor.** Marking is refused when the fix is worse than **±100 m**; a cell-tower fix cannot honestly place anyone in a small circle.
- **A tight cache.** Only fixes better than ±60 m are cached, for 30 s. Previously a fix up to ±2500 m could be reused for 90 s, so one page load could be labelled from a stale city-level guess.

The fix itself comes from a 12 s `watchPosition` with `enableHighAccuracy`, keeping the most accurate sample. The lecturer's pin is human-confirmed on the map, so the pin is treated as exact and the lecturer's own GPS error is only a starting hint.

On a desktop with no GPS, browsers fall back to Wi-Fi/IP location (often ±1000 m or worse) — the app will correctly report that as approximate and refuse to mark on it. Test check-in on a phone.

## Security Model — and its limits

**Enforced by Firestore rules:**

- Attendance is readable only by the student who owns it, or the lecturer who owns the session.
- User profiles are readable only by their owner. Rosters use the name/email copied onto each attendance row, and the create rule re-checks those values against the student's own profile, so a lecturer cannot read arbitrary user documents.
- Session create/close/delete are restricted to the owning lecturer; role and email are frozen after account creation.
- Attendance is create-only, keyed `{sessionId}_{studentId}`, inside an active, unexpired window, and only for students whose level/department match.
- Face descriptors are readable only by their owner.

**Deliberate trade-off:** session documents are readable by any signed-in user. Firestore rules cannot filter a query by the student's level/department, so level targeting is applied client-side; the limit (200 rows on history, 100 on the live list) keeps those reads bounded. Sessions contain no student data.

**Not enforced server-side:**

The liveness challenge, the face comparison and the GPS check all run in the browser, and the attendance document's `geoVerified`/`faceVerified` flags are written by the client. A determined student with devtools can mark attendance without a camera. Fixing this properly requires a trusted server (Cloud Function that accepts the descriptor, compares it with the stored one under the Admin SDK, and validates the coordinate), plus App Check enforcement.

What the liveness challenge does and does not cover:

| Attack | Blocked? |
| --- | --- |
| Printed photo / photo on another phone | **Yes** — cannot change pose or distance |
| Frozen screenshot of a video call | **Yes** — same reason |
| Replayed video of the enrolled student | No — a video can turn and move |
| Modified client that skips the challenge | No — it is client-side |

So it raises the bar from *a photo you already have* to *a recording of the person performing the actions*, which is a real barrier for opportunistic spoofing but not a biometric guarantee. Server-side verification with a liveness model is the durable fix.

**App Check** is wired in and off by default. Set `NEXT_PUBLIC_FIREBASE_APPCHECK_SITE_KEY` to attach reCAPTCHA v3 tokens, then enable enforcement for Cloud Firestore in the Firebase console. That blocks SDK calls that do not originate from the app, which closes the easiest bypass.

**Lecturer accounts are self-service.** Anyone can register as a lecturer and create sessions. They can no longer read other lecturers' data, but should be gated (invite code, allowlist, or admin-set role) before real deployment.

### Testing the rules

`npm run test:rules` boots the Firestore emulator and runs 30 assertions as four simulated identities (two students, two lecturers), covering profile privacy, self-promotion, session ownership, the attendance time window and identity re-checks, and descriptor privacy. It needs Java and no Firebase project or credentials.

```bash
npm run test:rules
```

The emulator labels some expected denials as `evaluation error` instead of a clean `false`; that is its deny-explanation pass reading `resource` without a document bound. The request is still denied, which is what the tests assert.

## Getting Started

```bash
npm install
cp .env.example .env.local   # then fill in your Firebase credentials
npm run dev
```

Visit [http://localhost:3000](http://localhost:3000).

### Environment Variables

`.env.example` lists everything. The required six come from your Firebase web app config:

```
NEXT_PUBLIC_FIREBASE_API_KEY=
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=
NEXT_PUBLIC_FIREBASE_PROJECT_ID=
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=
NEXT_PUBLIC_FIREBASE_APP_ID=
```

Optional face tuning (defaults shown):

```
NEXT_PUBLIC_FACE_MODELS_URL=/weights
NEXT_PUBLIC_FACE_LANDMARKER_MODEL_URL=/vendor/face_landmarker.task
NEXT_PUBLIC_FACE_LANDMARKER_WASM_URL=/vendor/wasm
NEXT_PUBLIC_FACE_THRESHOLD=0.6
NEXT_PUBLIC_FACE_BURST_FRAMES=8
```

If the app matches strangers too eagerly, lower `NEXT_PUBLIC_FACE_THRESHOLD`; if it rejects the same person, raise it.

### Firebase Setup

1. Enable **Authentication** → Email/Password + Google providers
2. Create a **Firestore Database**
3. Deploy the rules and indexes:

```bash
npx firebase-tools deploy --only firestore:rules,firestore:indexes
```

4. Optionally configure App Check (see above)

The two composite indexes in `firestore.indexes.json` are required for the lecturer session list and the active-session query.

## Project Structure

```
src/
├── app/            Next.js App Router pages
│   ├── dashboard/  Lecturer and student dashboards, lectures, history
│   ├── login/      Role-based login pages
│   ├── register/   Role-based registration
│   └── account-recovery/  Recovery when a profile cannot be loaded
├── components/     Navbar, FaceEnrollment, AttendanceTable, …
├── context/        AuthContext (auth + profile resolution state)
└── lib/            Firebase config, auth, Firestore API, geo, face, session window
public/
├── vendor/         MediaPipe WASM runtime + face_landmarker.task model
└── weights/        face-api embedding weights
```

## Deploying

**Vercel** (zero config): import the repo, set the `NEXT_PUBLIC_*` variables, deploy.

**Netlify**: install the official Next.js runtime (`@netlify/plugin-nextjs`) — this is a server-rendered App Router app, so do **not** set the publish directory to `.next`. Build command stays `npm run build`.

Model and WASM files (~15–20 MB) are self-hosted in `public/`, so they are served from the CDN; face detection runs on each user's device, so there is no server-side GPU or API cost. The first scan downloads the models, which are then cached by the browser — they are deliberately **not** loaded for visitors who never open a camera.
