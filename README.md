# HeritageHub India — Integrated Final Project

This version preserves the supplied HeritageHub India website, its original source dataset, state/category content and local image collection, and adds a Node.js + Express + PostgreSQL authentication and dashboard layer.

## What is preserved

- Original `index.html` discovery website, galleries, smart tools and existing visual style; the interactive MapLibre map uses OpenFreeMap/OpenStreetMap tiles and local boundaries for all 28 states and 8 Union Territories.
- Original `data.json` collection (1,102 consolidated records).
- Original 28-state / 6-category collection and source references.
- Original `assets/images/` photo collection (all supplied image files retained).
- Existing browser-local favorites/reviews/analytics continue to work for visitors who are not signed in.
- When a user is signed in, favorites and item views are synchronized with PostgreSQL.

## Added

- Separate User Login, Registration and Admin Login tabs (`auth.html`).
- Server-side password hashing with bcryptjs, role checks, rate-limited login, server-side sessions stored in PostgreSQL and protected APIs.
- User dashboard: overview, saved favorites, recently viewed, activity history, profile edit, password change, profile image upload, tourist records, reviews and suggestions.
- Admin dashboard: real database statistics, user management and individual user report, heritage CRUD and image upload, state/category management, favorites, tourist records, review moderation, suggestions, user activity logs, homepage content/slideshow settings and admin activity logs.
- Unique database constraint on `(user_id, item_id)` prevents duplicate favorites.
- Server-side upload validation (image MIME type and 5 MB limit).

## Requirements

- Node.js 18 or later
- PostgreSQL 14 or later
- Visual Studio Code (recommended)

## Installation (Windows / VS Code)

1. Extract `HeritageHub_India_Final.zip`.
2. Open the extracted `HeritageHub_India_Final` folder in VS Code.
3. Install and start PostgreSQL. Create a database named `heritagehub`.
   - In pgAdmin: right-click **Databases → Create → Database**, name it `heritagehub`.
4. Open `.env` in the project root.
   - Replace `YOUR_POSTGRES_PASSWORD` in `DATABASE_URL` with the password for your local PostgreSQL `postgres` account.
   - Keep the provided `ADMIN_EMAIL` and `ADMIN_PASSWORD` values if you want the requested admin credentials.
   - Do not publish or share `.env`; it contains secrets.
5. Open the VS Code terminal in this project folder and run:

   ```bash
   npm install
   npm run db:schema
   npm run db:seed
   npm run setup:admin
   npm start
   ```

6. Open `http://localhost:3000` in your browser.

Do not open `index.html` by double-clicking it or with Live Server for the integrated version. Start the Node server with `npm start`; this serves the website and its `/api` routes from the same origin.

## Login details

### Normal user
- Open **Login / Register** from the homepage.
- Select **Create Account**, register with your name, email and password.
- Use **User Login** to sign in.
- Normal user registration always creates the `user` role. It cannot create an administrator.

### Administrator
- Select **Admin Login**.
- Email: `dhanushanaik2026@gmail.com`
- Password: `Dhanu@2026`

The administrator account is created/updated by `npm run setup:admin` using `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `ADMIN_NAME` from `.env`. The password is hashed before storage; it is never stored as plain text in the database.

**Security note:** Change the requested initial admin password after first login before using the project beyond a local demonstration. Never commit `.env` or expose the credentials in a public repository.

## Database commands

- `npm run db:schema` — creates/updates the tables and indexes.
- `npm run db:seed` — imports the preserved `data.json` records and images. It is safe to rerun; it updates matching records and avoids duplicate image rows.
- `npm run setup:admin` — creates or resets the configured administrator account.

The schema includes users, favorites, recently viewed, user activity logs, tourist records, reviews, suggestions, heritage items, states, categories, item images, homepage settings and admin activity logs. Express sessions are stored in a PostgreSQL session-store table (`user_sessions_store`).

## Project structure

```text
HeritageHub_India_Final/
├── index.html                 # Existing public HeritageHub website (integrated)
├── data.json                  # Original heritage data
├── assets/images/             # Original image collection
├── auth.html / auth.js        # Login and registration
├── dashboard.html             # User dashboard
├── admin.html                 # Admin dashboard
├── dashboard.css              # Dashboard/auth styles
├── dashboard-user.js          # User dashboard behaviour
├── dashboard-admin.js         # Admin dashboard behaviour
├── auth-bridge.js             # Homepage session/favorites integration
├── backend/server.js          # Express APIs and session/auth middleware
├── database/schema.sql        # PostgreSQL schema
├── database/migrate.js        # Schema setup
├── database/seed.js           # Heritage data importer
├── database/create-admin.js   # Secure admin setup
├── uploads/                   # Uploaded profile/heritage images
├── package.json
└── .env                       # Local database and admin configuration
```

## Important configuration / current limitations

- PostgreSQL must be installed and running, and `.env` must contain the correct database password. This environment cannot access your local PostgreSQL service, so the database migration, data import, account creation and end-to-end browser flows have **not** been executed here. Run the commands above and check `http://localhost:3000/api/health` for `{ "ok": true, "database": "connected" }`.
- The **Forgot password** action currently displays an administrator-contact message. Automated email reset is not configured because no mail provider credentials were supplied.
- Homepage content and slideshow URL settings are stored in PostgreSQL and applied by the homepage integration script when the page loads.
- Existing browser-only reviews remain local to the original website. New dashboard reviews are saved to PostgreSQL and require admin approval.
- State/category deletion is prevented by PostgreSQL foreign-key relationships when heritage items still use those records.
- This is a local development setup. Before public deployment, configure HTTPS, a strong unique `SESSION_SECRET`, secure database credentials, backups, upload scanning, email-based password reset, and production security review.
