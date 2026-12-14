# Quiz and assessment system

## Setup

Install dependencies with `npm ci` in both repositories. Copy `.env.example` to `.env` in the backend, set a unique `AUTH_SECRET` of at least 32 characters, a MongoDB URI, and initial administrator credentials. The initial administrator is created only if the username does not already exist. Set `REACT_APP_API_URL` in the frontend before building. Start the backend and then the frontend. No data migration is needed for existing assignments; Mongoose creates the new quiz collections and indexes when the application starts. Check that indexes have built before opening registration to students. Back up the database before deployment.

The old fixed admin token and default password bootstrap have been removed. Existing admin accounts retain their current hashed passwords. Change any default password already present in an existing database before exposing this feature.

## Data and lifecycle

`Student` stores accounts; administrators provision them through the quiz builder. `Quiz` contains assigned student IDs and immutable published questions. `QuizAttempt` contains a copy of the published questions, stable question and option order, server deadlines, answers, grades and result-release state. `QuizEvent` contains append-only activity records.

Quizzes move from `DRAFT` to `SCHEDULED`, `AWAITING_MANUAL_START`, or `ACTIVE`, then to `CLOSED` or `CANCELLED`, and optionally `ARCHIVED`. Published content is locked. Duplicate a quiz for substantive changes. Availability is checked from server time for each start request; a 30-second reconciliation loop also advances stored statuses and finalizes expired attempts. Run this backend process continuously in deployment. Multiple instances can run the loop because attempt finalization claims each attempt atomically.

An individual timer starts at successful attempt creation. The deadline is the earliest of duration plus student accommodation and the quiz close time, or the student-specific retake window end. A database unique partial index prevents two `IN_PROGRESS` attempts for a student and quiz. Start and submission identifiers make retries idempotent. Attempts are `IN_PROGRESS`, `SUBMITTED`, or `VOIDED`; grading and result release have separate states. An administrator may extend an active deadline or authorize a student-specific retake with a reason and availability window. Answer review stays closed while any retake window or active attempt remains.

## API

All routes are under `/api`. Admin endpoints require `Authorization: Bearer <admin-token>`; student endpoints require a student token. Authentication: `POST /admin/auth/login`, `POST /auth/student/login`, `GET/POST /auth/admin/students`; administrators can inspect one student with `GET /auth/admin/students/:studentId`. Student assignment and quiz lists use `GET /student/dashboard?page=1&limit=6` and `GET /student/quizzes?page=1&limit=9`. Both return totals and page metadata.

Admin quizzes: `GET/POST /admin/quizzes`, `GET /admin/quizzes/summary`, `GET/PATCH/DELETE /admin/quizzes/:id`, and POST actions `/duplicate`, `/publish` (`mode`: `immediate`, `scheduled`, or `manual`), `/start`, `/reschedule`, `/close`, `/cancel`, `/archive`, `/release-results`. Read attempts with `GET /admin/quizzes/:id/attempts`, monitor with `/monitor`, analytics with `/analytics`, CSV with `/export`. Attempt details: `GET /admin/quizzes/attempts/:id`; `GET .../:id/activity`; `PATCH .../:id/grade`; POST `/release-result`, `/force-submit`, `/void`, `/extend-time`, `/authorize-retake`, `/resolve-recovery`.

Students: `GET /student/dashboard` returns the student's safe profile and assigned legacy/new assignments; `PATCH /student/profile` updates display name and email. `GET /student/quizzes`, `GET /student/quizzes/:id`, `POST /student/quizzes/:id/start`; `GET /student/quiz-attempts/:id`, `PATCH .../:id/answers`, POST `/heartbeat`, `/events`, `/submit`, `/recover-submission`; GET `/submission-status`, `/result`, `/review`. Errors use `{ "Error": "message" }`. Student responses never contain answer keys, rubrics or unreleased marks.

## Saving, integrity and recovery

The browser stores a student-scoped pending answer snapshot in local storage and synchronizes answers to the server. The server accepts strictly increasing revisions while the attempt is active and before its deadline. The browser calculates the countdown from server time and reconciles with heartbeat responses. Fullscreen exit, page hiding and page departure trigger best-effort submission. Page departure uses `fetch(..., { keepalive: true })`. Browser lifecycle events cannot guarantee delivery or prove misconduct; the server deadline and reconciliation process are authoritative. A refreshed strict-mode exam is not reopened for editing.

Strict-mode attempts with no heartbeat for `QUIZ_HEARTBEAT_TIMEOUT_SECONDS` (default 120; accepted range 60–3600) are finalized with `CONNECTION_TIMEOUT`. This is a fallback for disappearance, not proof that a student deliberately left. Login and event endpoints have process-local rate limits; use an edge rate limiter for multi-instance deployments.

Submission is idempotent and automatically grades MCQs. Nonempty written answers require manual marks; unanswered written questions receive zero. Percentage is rounded to two decimal places from the unrounded total, and result release is blocked until grading is complete. Student results stay hidden until explicit release. Correct answers are available only when the result is released and the quiz is closed or archived.

If a submission response is lost, the student checks the server receipt. Answers already accepted by the server remain authoritative. Any differing local snapshot received after finalization is stored as a recovery candidate for explicit administrator review. It is never silently merged. Recovery data is cleared only after the server confirms receipt or receives the candidate. The administrator decides to accept or reject the candidate and the decision is logged.

Browser recovery records are scoped to both student and attempt. Records older than 30 days are removed when that student next signs in. This is a retention limit, not a guarantee that a browser will preserve records for 30 days.

## Limitations and operations

This release uses local storage for recovery rather than IndexedDB. Browsers may disable or erase it. Fullscreen and page lifecycle behavior varies by browser and operating system; kiosk-grade lockdown is not possible in a web page. The separate legacy assignment student pages remain publicly addressable by name; quiz endpoints use authenticated student accounts. Student accounts must be created by an administrator before assigning quizzes. There is no built-in password reset or student self-service registration.

## Images, notifications, analytics and celebrations

An administrator can upload one PNG, JPEG, GIF or WebP image (up to 5 MB) per saved draft question, with required alternative text. Uploading from a new quiz first saves the draft. Quiz images use a separate `quizImages` GridFS bucket; the legacy public attachment route cannot read them. Administrators use `POST/DELETE /admin/quizzes/:quizId/questions/:questionId/image` and authenticated `GET /admin/quizzes/images/:imageId`. Students can retrieve only images in their own attempt via `GET /student/quiz-attempts/:attemptId/images/:imageId`. Published attempts retain image references in their question snapshots. Removing a draft image deletes its file only when no quiz or attempt references it.

In-app notifications are stored per recipient and deduplicated by event key. `GET /admin/notifications` and `GET /student/notifications` list them; `GET /config`, `PUT /settings`, `PATCH /:notificationId/read`, `POST /read-all`, and `POST/DELETE /subscriptions` manage settings and browser push. Student accounts may be provisioned with email addresses or students may set their own address. Administrators may set their address in the UI; `ADMIN_EMAIL` seeds a new administrator. Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM`, and optionally `SMTP_USER`/`SMTP_PASSWORD` to send email. Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, and the comma-separated exact `PUSH_ALLOWED_HOSTS` values for the push providers your browsers use. Generate a VAPID pair with `node -e "console.log(require('web-push').generateVAPIDKeys())"`; keep the private key secret. Push requires browser permission and HTTPS or localhost. `FRONTEND_URL` provides email links. The background delivery worker runs every 30 seconds and retries temporary failures. Email and push cannot deliver until their external provider configuration exists; in-app notifications still work.

Students receive assignment, availability, reschedule, cancellation, retake and result notifications, including result corrections. Administrators receive submission, grading, integrity, recovery and quiz-closing notifications. Upcoming reminders can be configured per quiz from 0 to 10080 minutes before availability; 0 disables them. Notification previews contain no score or answer key.

Set `QUIZ_EMAIL_ENABLED=false` (the default) to disable all SMTP sending. The worker skips the email branch entirely, does not require SMTP settings, and does not retry an email because of the disabled switch. In-app and browser push notifications continue. Set `QUIZ_EMAIL_ENABLED=true` and provide the SMTP variables when mailing is needed. Notifications processed while mailing is disabled are not mailed retroactively if the switch is later enabled; new notifications will use the new setting.

Analytics report participation, completion, graded score statistics, passing and release rates, completion time, submission reasons, recovery, status and score distributions, per-student latest performance, and question-level answer/mark breakdowns. Score statistics exclude ungraded submissions. Denominators are included in the API response and displayed in the admin workspace. The student result screen selects one of three variants in each of four score tiers, remembers the choice, does not replay automatically on refresh, and offers a replay button. Animations respect reduced-motion preferences.

Run `npm run build` and `CI=true npm test -- --watch=false` in the frontend. Run `npm test` in the backend. Verify a representative quiz against a running MongoDB before release, including scheduling, fullscreen behavior, disconnect/recovery, grading, release and CSV export. Configure HTTPS and persistent MongoDB backups in deployment.
