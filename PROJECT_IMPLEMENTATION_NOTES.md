# Inspection and integration notes

## Inspection completed
- Original project is a single-page HTML/CSS/inline-JavaScript frontend.
- Heritage data is stored in `data.json`; there are no separate frontend JS or CSS files in the source ZIP.
- Existing favorites, local reviews, recently opened item counters and analytics use browser `localStorage`.
- Original backend is a minimal Express + PostgreSQL API (`/api/health`, `/api/states`, `/api/items`).
- Original PostgreSQL schema contains states, categories, heritage items, item-state links and item images.
- Original seed script inserted rows on every run and could duplicate the collection; it has been changed to an idempotent importer.
- The project contains 1,102 collection records, 28 states, 6 categories and 3,840 image assets. Every image path referenced by `data.json` was checked and exists in the extracted project.
- Original homepage visuals and interactive code are retained; only the data source integration, account navigation and backend event synchronization were extended.

## Implementation plan applied
1. Retain all existing source assets/data and inspect the frontend/backend/schema.
2. Expand the PostgreSQL schema and create a safe, repeatable data import.
3. Add role-based authentication, sessions, account setup and protected APIs.
4. Add separate user/admin dashboard pages and integrate homepage sign-in/favorites/activity.
5. Validate JavaScript syntax, JSON structure, state/category counts and image references.

## Validation boundary
Node.js syntax checks passed for the backend, seed/migration/admin scripts and dashboard/auth scripts. The inline homepage JavaScript also passed `node --check`. The PostgreSQL service and browser are not available in this build environment, so database migrations, seeding, session behavior and end-to-end UI workflows still require execution on the target Windows computer. Follow README setup instructions and confirm `/api/health` before relying on the dashboards.
