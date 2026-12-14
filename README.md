# Assignment Hub backend

Express and MongoDB API for the existing assignment pages and the quiz and assessment system. The quiz API supports student accounts, publishing and scheduling, timed attempts, autosave, grading, controlled result release, audit events, recovery review and CSV export.

Quiz questions support authenticated raster image uploads in a separate GridFS bucket. Notifications are available in-app and through configured SMTP email and browser push. The analytics API includes score, participation, submission and question-level breakdowns.

## Local setup

1. Install dependencies with `npm ci` and run MongoDB.
2. Copy `.env.example` to `.env` and configure `MONGO_URI`, a unique `AUTH_SECRET` of at least 32 characters, and `ADMIN_USERNAME` and `ADMIN_PASSWORD` (at least 12 characters).
3. Run `npm run dev` for local development or `npm start` for a regular server process. The default port is 5000.
4. Run `npm test` for backend unit tests.

On startup, the configured administrator is created or updated to match `ADMIN_USERNAME`, `ADMIN_PASSWORD`, and (when set) `ADMIN_EMAIL`. Restart the backend after changing `.env`. The server does not create a fixed default password.

The existing assignment records require no migration. Mongoose creates the new `Student`, `Quiz`, `QuizAttempt` and `QuizEvent` collections and indexes; verify that index creation succeeded before students start quizzes. Back up the database before deployment.

## API and operations

All routes are under `/api`. Legacy student assignment retrieval remains at `/api/assignments/:studentName`. Admin assignment routes and all quiz management routes require an admin bearer token. Student quiz routes require a student bearer token. See [QUIZ_FEATURE.md](QUIZ_FEATURE.md) for the endpoint list, lifecycle, integrity and recovery behavior, deployment setup and known limitations.
