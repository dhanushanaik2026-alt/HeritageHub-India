
require("dotenv").config();

const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const multer = require("multer");

const app = express();
app.set("trust proxy", 1);
if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is missing. Create a .env file in the project root using .env.example.");
}
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});
pool.on("error", error => console.error("PostgreSQL connection error:", error.message));
const PORT = process.env.PORT || 3000;

app.disable("x-powered-by");
app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" }
}));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));

app.use(session({
    store: new PgSession({
        pool,
        tableName: "user_sessions_store",
        createTableIfMissing: true
    }),
    secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: 7 * 24 * 60 * 60 * 1000
    }
}));

const authLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false
});

const uploadDir = path.join(__dirname, "..", "uploads");
fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
    destination: (_r, _f, cb) => cb(null, uploadDir),
    filename: (_r, f, cb) => cb(
        null,
        crypto.randomBytes(16).toString("hex") + path.extname(f.originalname).toLowerCase()
    )
});

const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_r, f, cb) => {
        if (!/^image\/(jpeg|png|webp|gif)$/.test(f.mimetype)) {
            return cb(new Error("Unsupported image type. Please choose a JPG, PNG, WEBP or GIF image."));
        }
        cb(null, true);
    }
});

const asyncRoute = fn => (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next);

const log = async (user, type, desc, related = null) =>
    pool.query(
        "INSERT INTO user_activity_logs(user_id,user_name,activity_type,description,related_record_id) VALUES($1,$2,$3,$4,$5)",
        [
            user?.user_id || null,
            user?.full_name || null,
            type,
            desc,
            String(related ?? "") || null
        ]
    );

const adminLog = async (user, type, desc, related = null) =>
    pool.query(
        "INSERT INTO admin_activity_logs(admin_id,action_type,description,related_record_id) VALUES($1,$2,$3,$4)",
        [user.user_id, type, desc, String(related ?? "") || null]
    );

const requireAuth = (req, res, next) =>
    req.session.user ? next() : res.status(401).json({ error: "Please log in to continue." });

const requireAdmin = (req, res, next) =>
    req.session.user?.role === "admin"
        ? next()
        : res.status(req.session.user ? 403 : 401).json({ error: "Administrator access required." });

const safeUser = u => ({
    user_id: u.user_id,
    full_name: u.full_name,
    email: u.email,
    role: u.role,
    profile_image: u.profile_image,
    account_status: u.account_status,
    created_at: u.created_at,
    last_login: u.last_login
});

// ==============================
// GENERAL APIs
// ==============================

app.get("/api/homepage", asyncRoute(async (_q, s) => {
    const r = await pool.query("SELECT setting_key,setting_value FROM homepage_settings");
    s.json(Object.fromEntries(r.rows.map(x => [x.setting_key, x.setting_value])));
}));

app.get("/api/health", asyncRoute(async (_q, s) => {
    await pool.query("SELECT 1");
    s.json({ ok: true, database: "connected" });
}));

// ==============================
// AUTH APIs
// ==============================

app.post("/api/auth/register", authLimit, asyncRoute(async (req, res) => {
    let { full_name, email, password, confirm_password } = req.body;

    if (!full_name?.trim() || !email || !password ||
        password.length < 8 || password !== confirm_password) {
        return res.status(400).json({
            error: "Enter your name, a valid email, and matching passwords (minimum 8 characters)."
        });
    }

    email = email.trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: "Enter a valid email address." });
    }

    const hash = await bcrypt.hash(password, 12);

    try {
        const r = await pool.query(
            "INSERT INTO users(full_name,email,password_hash) VALUES($1,$2,$3) RETURNING *",
            [full_name.trim(), email, hash]
        );

        req.session.user = safeUser(r.rows[0]);
        await log(r.rows[0], "registration", "Created a HeritageHub account");
        res.status(201).json({ user: req.session.user });

    } catch (e) {
        if (e.code === "23505") {
            return res.status(409).json({ error: "An account with this email already exists." });
        }
        throw e;
    }
}));

app.post("/api/auth/login", authLimit, asyncRoute(async (req, res) => {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    const r = await pool.query("SELECT * FROM users WHERE email=$1", [email]);
    const u = r.rows[0];

    if (
        !u ||
        u.account_status !== "active" ||
        (req.body.login_type === "admin" && u.role !== "admin") ||
        (req.body.login_type === "user" && u.role !== "user") ||
        !(await bcrypt.compare(password, u.password_hash))
    ) {
        return res.status(401).json({
            error: "Incorrect email or password, or account inactive."
        });
    }

    await pool.query("UPDATE users SET last_login=now() WHERE user_id=$1", [u.user_id]);

    await new Promise((resolve, reject) =>
        req.session.regenerate(e => e ? reject(e) : resolve())
    );

    req.session.cookie.maxAge = req.body.remember
        ? 30 * 24 * 60 * 60 * 1000
        : 24 * 60 * 60 * 1000;

    req.session.user = safeUser({ ...u, last_login: new Date() });

    await log(req.session.user, "login", "Logged in");
    res.json({ user: req.session.user });
}));

app.post("/api/auth/logout", requireAuth, asyncRoute(async (req, res) => {
    await log(req.session.user, "logout", "Logged out");
    req.session.destroy(() => res.json({ ok: true }));
}));

app.get("/api/auth/me", asyncRoute(async (req, res) => {
    if (!req.session.user) return res.json({ user: null });
    const result = await pool.query("SELECT * FROM users WHERE user_id=$1", [req.session.user.user_id]);
    if (!result.rows.length) return res.json({ user: null });
    req.session.user = safeUser(result.rows[0]);
    res.json({ user: req.session.user });
}));

app.post("/api/auth/forgot-password", authLimit, (_req, res) =>
    res.json({
        message: "For account recovery, contact the site administrator. Password-reset email is not configured."
    })
);

// ==============================
// STATES, CATEGORIES AND ITEMS
// ==============================

app.get("/api/states", asyncRoute(async (_q, s) => {
    const r = await pool.query("SELECT state_id,state_name FROM states ORDER BY state_name");
    s.json(r.rows);
}));

app.get("/api/categories", asyncRoute(async (_q, s) => {
    const r = await pool.query("SELECT category_id,category_name FROM categories ORDER BY category_name");
    s.json(r.rows);
}));

app.get("/api/items", asyncRoute(async (req, res) => {
    const v = [];
    const w = [];

    if (req.query.state) {
        v.push(req.query.state);
        w.push(`(
            EXISTS(
                SELECT 1 FROM heritage_item_states hs
                JOIN states sx USING(state_id)
                WHERE hs.item_id=h.item_id AND sx.state_name=$${v.length}
            )
            OR (
                NOT EXISTS(
                    SELECT 1 FROM heritage_item_states hs
                    WHERE hs.item_id=h.item_id
                )
                AND s.state_name=$${v.length}
            )
        )`);
    }

    if (req.query.category) {
        v.push(req.query.category);
        w.push(`c.category_name=$${v.length}`);
    }

    if (req.query.q) {
        v.push(`%${req.query.q}%`);
        w.push(`(h.item_name ILIKE $${v.length} OR h.details ILIKE $${v.length})`);
    }

    const r = await pool.query(`
        SELECT
            h.item_id,
            s.state_name state,
            c.category_name category,
            h.item_name title,
            h.details,
            h.source_pdf source,
            h.source_page page,
            COALESCE(
                (
                    SELECT json_agg(
                        json_build_object('src',i.image_path,'order',i.image_order)
                        ORDER BY i.image_order
                    )
                    FROM item_images i
                    WHERE i.item_id=h.item_id
                ),
                '[]'
            ) images
        FROM heritage_items h
        JOIN states s USING(state_id)
        JOIN categories c USING(category_id)
        ${w.length ? "WHERE " + w.join(" AND ") : ""}
        ORDER BY s.state_name,c.category_name,h.item_name
        LIMIT 5000
    `, v);

    res.json(r.rows);
}));

// ==============================
// USER DASHBOARD
// ==============================

app.get("/api/user/dashboard", requireAuth, asyncRoute(async (req, res) => {
    const id = req.session.user.user_id;

    const q = await pool.query(`
        SELECT
            (SELECT count(*) FROM favorites WHERE user_id=$1) favorites,
            (SELECT count(*) FROM user_activity_logs WHERE user_id=$1) activities,
            (SELECT count(*) FROM recently_viewed WHERE user_id=$1) viewed,
            (SELECT count(*) FROM reviews WHERE user_id=$1) reviews,
            (SELECT count(*) FROM suggestions WHERE user_id=$1) suggestions
    `, [id]);

    const recent = await pool.query(`
        SELECT
            h.item_id,
            h.item_name title,
            s.state_name state,
            c.category_name category,
            rv.viewed_at
        FROM recently_viewed rv
        JOIN heritage_items h USING(item_id)
        JOIN states s USING(state_id)
        JOIN categories c USING(category_id)
        WHERE rv.user_id=$1
        ORDER BY rv.viewed_at DESC
        LIMIT 8
    `, [id]);

    res.json({
        stats: q.rows[0],
        recent: recent.rows,
        user: req.session.user
    });
}));

app.get("/api/user/favorites", requireAuth, asyncRoute(async (req, res) => {
    const r = await pool.query(`
        SELECT
            f.favorite_id,
            f.created_at,
            h.item_id,
            h.item_name title,
            h.details,
            s.state_name state,
            c.category_name category,
            COALESCE(
                (
                    SELECT json_agg(i.image_path ORDER BY i.image_order)
                    FROM item_images i
                    WHERE i.item_id=h.item_id
                ),
                '[]'
            ) images
        FROM favorites f
        JOIN heritage_items h USING(item_id)
        JOIN states s USING(state_id)
        JOIN categories c USING(category_id)
        WHERE f.user_id=$1
        ORDER BY f.created_at DESC
    `, [req.session.user.user_id]);

    res.json(r.rows);
}));

// ==============================
// IMPORTANT: BY-KEY ROUTES FIRST
// These must be before routes containing :itemId
// ==============================

app.post("/api/user/favorites/by-key", requireAuth, asyncRoute(async (req, res) => {
    const { title, state, category, action } = req.body;

    if (!title || !state || !category) {
        return res.status(400).json({ error: "Item details are required." });
    }

    const q = await pool.query(`
        SELECT h.item_id
        FROM heritage_items h
        JOIN states s USING(state_id)
        JOIN categories c USING(category_id)
        WHERE h.item_name=$1
          AND s.state_name=$2
          AND c.category_name=$3
        LIMIT 1
    `, [title, state, category]);

    if (!q.rowCount) {
        return res.status(404).json({ error: "Heritage item not found in database." });
    }

    const id = q.rows[0].item_id;

    if (action === "remove") {
        await pool.query(
            "DELETE FROM favorites WHERE user_id=$1 AND item_id=$2",
            [req.session.user.user_id, id]
        );
    } else {
        await pool.query(
            "INSERT INTO favorites(user_id,item_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
            [req.session.user.user_id, id]
        );
    }

    await log(
        req.session.user,
        action === "remove" ? "favorite_removed" : "favorite_added",
        (action === "remove" ? "Removed " : "Added ") +
            title + " " +
            (action === "remove" ? "from" : "to") + " favorites",
        id
    );

    res.json({ ok: true, item_id: id });
}));

app.post("/api/user/view/by-key", requireAuth, asyncRoute(async (req, res) => {
    const { title, state, category } = req.body;

    if (!title || !state || !category) {
        return res.status(400).json({ error: "Item details are required." });
    }

    const q = await pool.query(`
        SELECT h.item_id
        FROM heritage_items h
        JOIN states s USING(state_id)
        JOIN categories c USING(category_id)
        WHERE h.item_name=$1
          AND s.state_name=$2
          AND c.category_name=$3
        LIMIT 1
    `, [title, state, category]);

    if (!q.rowCount) {
        return res.status(404).json({ error: "Item not found." });
    }

    const id = q.rows[0].item_id;

    await pool.query(`
        INSERT INTO recently_viewed(user_id,item_id)
        VALUES($1,$2)
        ON CONFLICT(user_id,item_id)
        DO UPDATE SET viewed_at=now()
    `, [req.session.user.user_id, id]);

    await log(req.session.user, "item_viewed", "Viewed " + title, id);

    res.json({ ok: true });
}));

// ==============================
// NUMERIC ITEM ID ROUTES
// ==============================

app.post("/api/user/favorites/:itemId", requireAuth, asyncRoute(async (req, res) => {
    const id = Number(req.params.itemId);

    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: "Invalid item ID." });
    }

    const r = await pool.query(`
        INSERT INTO favorites(user_id,item_id)
        VALUES($1,$2)
        ON CONFLICT(user_id,item_id) DO NOTHING
        RETURNING favorite_id
    `, [req.session.user.user_id, id]);

    await log(req.session.user, "favorite_added", "Added an item to favorites", id);

    res.json({ ok: true, already_saved: !r.rowCount });
}));

app.delete("/api/user/favorites/:itemId", requireAuth, asyncRoute(async (req, res) => {
    const id = Number(req.params.itemId);

    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: "Invalid item ID." });
    }

    await pool.query(
        "DELETE FROM favorites WHERE user_id=$1 AND item_id=$2",
        [req.session.user.user_id, id]
    );

    await log(req.session.user, "favorite_removed", "Removed an item from favorites", id);

    res.json({ ok: true });
}));

app.post("/api/user/view/:itemId", requireAuth, asyncRoute(async (req, res) => {
    const id = Number(req.params.itemId);

    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: "Invalid item ID." });
    }

    await pool.query(`
        INSERT INTO recently_viewed(user_id,item_id)
        VALUES($1,$2)
        ON CONFLICT(user_id,item_id)
        DO UPDATE SET viewed_at=now()
    `, [req.session.user.user_id, id]);

    await log(req.session.user, "item_viewed", "Viewed a heritage item", id);

    res.json({ ok: true });
}));

// ==============================
// OTHER USER APIs
// ==============================

app.get("/api/user/activities", requireAuth, asyncRoute(async (req, res) => {
    const r = await pool.query(
        "SELECT * FROM user_activity_logs WHERE user_id=$1 ORDER BY created_at DESC LIMIT 200",
        [req.session.user.user_id]
    );
    res.json(r.rows);
}));

app.put("/api/user/profile", requireAuth, asyncRoute(async (req, res) => {
    const { full_name, email } = req.body;

    if (!full_name?.trim() || !email) {
        return res.status(400).json({ error: "Name and email are required." });
    }

    const r = await pool.query(
        "UPDATE users SET full_name=$1,email=$2 WHERE user_id=$3 RETURNING *",
        [full_name.trim(), email.toLowerCase().trim(), req.session.user.user_id]
    );

    req.session.user = safeUser(r.rows[0]);
    await log(req.session.user, "profile_updated", "Updated profile");

    res.json({ user: req.session.user });
}));

app.post("/api/user/profile-picture", requireAuth, upload.single("image"), asyncRoute(async (req, res) => {
    if (!req.file) {
        return res.status(400).json({
            error: "Choose an image (JPEG, PNG, WEBP or GIF; max 5 MB)."
        });
    }

    const image = "uploads/" + req.file.filename;

    const r = await pool.query(
        "UPDATE users SET profile_image=$1 WHERE user_id=$2 RETURNING *",
        [image, req.session.user.user_id]
    );

    req.session.user = safeUser(r.rows[0]);
    await log(req.session.user, "profile_updated", "Updated profile picture");

    res.json({ user: req.session.user });
}));

app.put("/api/user/password", requireAuth, asyncRoute(async (req, res) => {
    const r = await pool.query(
        "SELECT password_hash FROM users WHERE user_id=$1",
        [req.session.user.user_id]
    );

    if (!(await bcrypt.compare(req.body.current_password || "", r.rows[0].password_hash))) {
        return res.status(400).json({ error: "Current password is incorrect." });
    }

    if (!req.body.new_password || req.body.new_password.length < 8) {
        return res.status(400).json({ error: "New password must contain at least 8 characters." });
    }

    await pool.query(
        "UPDATE users SET password_hash=$1 WHERE user_id=$2",
        [await bcrypt.hash(req.body.new_password, 12), req.session.user.user_id]
    );

    await log(req.session.user, "password_changed", "Changed account password");

    res.json({ ok: true });
}));

app.post("/api/user/reviews", requireAuth, asyncRoute(async (req, res) => {
    const { item_id, rating, review_text } = req.body;

    if (!item_id || !rating || !review_text?.trim()) {
        return res.status(400).json({ error: "Item, rating and review are required." });
    }

    const r = await pool.query(
        "INSERT INTO reviews(user_id,item_id,rating,review_text) VALUES($1,$2,$3,$4) RETURNING review_id",
        [req.session.user.user_id, item_id, rating, review_text.trim()]
    );

    await log(req.session.user, "review_submitted", "Submitted a review", r.rows[0].review_id);

    res.status(201).json({ ok: true });
}));

app.post("/api/user/suggestions", requireAuth, asyncRoute(async (req, res) => {
    const r = await pool.query(
        "INSERT INTO suggestions(user_id,suggestion_text,state_id,category_id) VALUES($1,$2,$3,$4) RETURNING suggestion_id",
        [
            req.session.user.user_id,
            req.body.suggestion_text,
            req.body.state_id || null,
            req.body.category_id || null
        ]
    );

    await log(req.session.user, "suggestion_submitted", "Submitted a suggestion", r.rows[0].suggestion_id);

    res.status(201).json({ ok: true });
}));

app.post("/api/user/tourist-records", requireAuth, asyncRoute(async (req, res) => {
    const r = await pool.query(
        "INSERT INTO tourist_records(user_id,tourist_name,destination,state_id,travel_date,visitor_count) VALUES($1,$2,$3,$4,$5,$6) RETURNING tourist_id",
        [
            req.session.user.user_id,
            req.body.tourist_name,
            req.body.destination,
            req.body.state_id || null,
            req.body.travel_date || null,
            req.body.visitor_count || null
        ]
    );

    await log(req.session.user, "tourist_record_created", "Created a tourist record", r.rows[0].tourist_id);

    res.status(201).json({ ok: true });
}));

app.post("/api/activity", requireAuth, asyncRoute(async (req, res) => {
    const allowed = [
        "search_performed",
        "state_selected",
        "category_selected",
        "feedback_submitted"
    ];

    if (!allowed.includes(req.body.activity_type)) {
        return res.status(400).json({ error: "Unsupported activity." });
    }

    await log(
        req.session.user,
        req.body.activity_type,
        String(req.body.description || req.body.activity_type).slice(0, 250)
    );

    res.json({ ok: true });
}));

// ==============================
// ADMIN APIs
// ==============================

app.get("/api/admin/overview", requireAdmin, asyncRoute(async (_q, s) => {
    const r = await pool.query(`
        SELECT
            (SELECT count(*) FROM users WHERE role='user') total_users,
            (SELECT count(*) FROM users WHERE role='user' AND account_status='active') active_users,
            (SELECT count(*) FROM users WHERE role='user' AND account_status='inactive') inactive_users,
            (SELECT count(*) FROM heritage_items) heritage_items,
            (SELECT count(*) FROM states) states,
            (SELECT count(*) FROM categories) categories,
            (SELECT count(*) FROM favorites) favorites,
            (SELECT count(*) FROM tourist_records) tourist_records,
            (SELECT count(*) FROM reviews) reviews,
            (SELECT count(*) FROM suggestions) suggestions,
            (SELECT count(*) FROM user_activity_logs) activities
    `);

    const users = await pool.query(
        "SELECT user_id,full_name,email,created_at,last_login FROM users WHERE role='user' ORDER BY created_at DESC LIMIT 8"
    );

    const activities = await pool.query(
        "SELECT * FROM user_activity_logs ORDER BY created_at DESC LIMIT 10"
    );

    s.json({ stats: r.rows[0], users: users.rows, activities: activities.rows });
}));

app.get("/api/admin/users", requireAdmin, asyncRoute(async (req, s) => {
    const q = `%${req.query.q || ""}%`;

    const r = await pool.query(`
        SELECT
            u.user_id,u.full_name,u.email,u.role,u.account_status,
            u.created_at,u.last_login,
            (SELECT count(*) FROM favorites f WHERE f.user_id=u.user_id) favorites,
            (SELECT count(*) FROM user_activity_logs a WHERE a.user_id=u.user_id) activities
        FROM users u
        WHERE u.role='user'
          AND (u.full_name ILIKE $1 OR u.email ILIKE $1)
        ORDER BY u.created_at DESC
        LIMIT 250
    `, [q]);

    s.json(r.rows);
}));

app.patch("/api/admin/users/:id/status", requireAdmin, asyncRoute(async (req, res) => {
    const status = req.body.status;

    if (!["active", "inactive"].includes(status)) {
        return res.status(400).json({ error: "Invalid account status." });
    }

    await pool.query(
        "UPDATE users SET account_status=$1 WHERE user_id=$2 AND role='user'",
        [status, req.params.id]
    );

    await adminLog(
        req.session.user,
        "user_status_updated",
        `Set user ${req.params.id} to ${status}`,
        req.params.id
    );

    res.json({ ok: true });
}));

app.delete("/api/admin/users/:id", requireAdmin, asyncRoute(async (req, res) => {
    await pool.query(
        "DELETE FROM users WHERE user_id=$1 AND role='user'",
        [req.params.id]
    );

    await adminLog(
        req.session.user,
        "user_deleted",
        `Deleted user ${req.params.id}`,
        req.params.id
    );

    res.json({ ok: true });
}));

app.get("/api/admin/users/:id/report", requireAdmin, asyncRoute(async (req, s) => {
    const id = req.params.id;

    const u = await pool.query(
        "SELECT user_id,full_name,email,created_at,last_login,account_status FROM users WHERE user_id=$1",
        [id]
    );

    if (!u.rowCount) {
        return s.status(404).json({ error: "User not found." });
    }

    const a = await pool.query(
        "SELECT * FROM user_activity_logs WHERE user_id=$1 ORDER BY created_at DESC LIMIT 300",
        [id]
    );

    const f = await pool.query(
        "SELECT h.item_name title,f.created_at FROM favorites f JOIN heritage_items h USING(item_id) WHERE f.user_id=$1 ORDER BY f.created_at DESC",
        [id]
    );

    s.json({ user: u.rows[0], activities: a.rows, favorites: f.rows });
}));

app.get("/api/admin/heritage", requireAdmin, asyncRoute(async (req, s) => {
    const r = await pool.query(`
        SELECT
            h.item_id,h.item_name title,h.details,
            s.state_id,s.state_name state,
            c.category_id,c.category_name category,
            h.source_pdf,h.source_page
        FROM heritage_items h
        JOIN states s USING(state_id)
        JOIN categories c USING(category_id)
        WHERE h.item_name ILIKE $1
        ORDER BY h.item_name
        LIMIT 500
    `, [`%${req.query.q || ""}%`]);

    s.json(r.rows);
}));

app.post("/api/admin/heritage", requireAdmin, asyncRoute(async (req, s) => {
    const { title, details, state_id, category_id } = req.body;

    if (!title || !state_id || !category_id) {
        return s.status(400).json({ error: "Title, state and category are required." });
    }

    const r = await pool.query(
        "INSERT INTO heritage_items(item_name,details,state_id,category_id) VALUES($1,$2,$3,$4) RETURNING item_id",
        [title, details || "", state_id, category_id]
    );

    await adminLog(req.session.user, "heritage_added", "Added " + title, r.rows[0].item_id);

    s.status(201).json({ item_id: r.rows[0].item_id });
}));

app.put("/api/admin/heritage/:id", requireAdmin, asyncRoute(async (req, s) => {
    const { title, details, state_id, category_id } = req.body;

    await pool.query(
        "UPDATE heritage_items SET item_name=$1,details=$2,state_id=$3,category_id=$4,updated_at=now() WHERE item_id=$5",
        [title, details, state_id, category_id, req.params.id]
    );

    await adminLog(req.session.user, "heritage_updated", "Updated heritage item", req.params.id);

    s.json({ ok: true });
}));

app.delete("/api/admin/heritage/:id", requireAdmin, asyncRoute(async (req, s) => {
    await pool.query(
        "DELETE FROM heritage_items WHERE item_id=$1",
        [req.params.id]
    );

    await adminLog(req.session.user, "heritage_deleted", "Deleted heritage item", req.params.id);

    s.json({ ok: true });
}));

app.post("/api/admin/heritage/:id/image", requireAdmin, upload.single("image"), asyncRoute(async (req, s) => {
    if (!req.file) {
        return s.status(400).json({ error: "Choose an image file." });
    }

    await pool.query(
        "INSERT INTO item_images(item_id,image_path,image_order) VALUES($1,$2,COALESCE((SELECT max(image_order)+1 FROM item_images WHERE item_id=$1),1))",
        [req.params.id, "uploads/" + req.file.filename]
    );

    await adminLog(req.session.user, "heritage_image_added", "Uploaded heritage image", req.params.id);

    s.json({ ok: true });
}));

app.get("/api/admin/states", requireAdmin, asyncRoute(async (_q, s) => {
    s.json((await pool.query("SELECT * FROM states ORDER BY state_name")).rows);
}));

app.post("/api/admin/states", requireAdmin, asyncRoute(async (req, s) => {
    const r = await pool.query(
        "INSERT INTO states(state_name,state_description) VALUES($1,$2) RETURNING *",
        [req.body.state_name, req.body.state_description || ""]
    );

    await adminLog(req.session.user, "state_added", "Added state " + req.body.state_name, r.rows[0].state_id);

    s.status(201).json(r.rows[0]);
}));

app.put("/api/admin/states/:id", requireAdmin, asyncRoute(async (req, res) => {
    await pool.query(
        "UPDATE states SET state_name=$1,state_description=$2 WHERE state_id=$3",
        [req.body.state_name, req.body.state_description || "", req.params.id]
    );

    await adminLog(req.session.user, "state_updated", "Updated state", req.params.id);

    res.json({ ok: true });
}));

app.delete("/api/admin/states/:id", requireAdmin, asyncRoute(async (req, res) => {
    try {
        await pool.query("DELETE FROM states WHERE state_id=$1", [req.params.id]);
        await adminLog(req.session.user, "state_deleted", "Deleted state", req.params.id);
        res.json({ ok: true });
    } catch (e) {
        res.status(409).json({
            error: "State is linked to heritage records and cannot be deleted."
        });
    }
}));

app.get("/api/admin/categories", requireAdmin, asyncRoute(async (_q, s) => {
    s.json((await pool.query("SELECT * FROM categories ORDER BY category_name")).rows);
}));

app.post("/api/admin/categories", requireAdmin, asyncRoute(async (req, s) => {
    const r = await pool.query(
        "INSERT INTO categories(category_name) VALUES($1) RETURNING *",
        [req.body.category_name]
    );

    await adminLog(req.session.user, "category_added", "Added category " + req.body.category_name, r.rows[0].category_id);

    s.status(201).json(r.rows[0]);
}));

app.put("/api/admin/categories/:id", requireAdmin, asyncRoute(async (req, res) => {
    await pool.query(
        "UPDATE categories SET category_name=$1 WHERE category_id=$2",
        [req.body.category_name, req.params.id]
    );

    await adminLog(req.session.user, "category_updated", "Updated category", req.params.id);

    res.json({ ok: true });
}));

app.delete("/api/admin/categories/:id", requireAdmin, asyncRoute(async (req, res) => {
    try {
        await pool.query("DELETE FROM categories WHERE category_id=$1", [req.params.id]);
        await adminLog(req.session.user, "category_deleted", "Deleted category", req.params.id);
        res.json({ ok: true });
    } catch (e) {
        res.status(409).json({
            error: "Category is linked to heritage records and cannot be deleted."
        });
    }
}));

app.get("/api/admin/favorites", requireAdmin, asyncRoute(async (_q, s) => {
    const r = await pool.query(`
        SELECT
            u.full_name,u.email,
            h.item_name title,
            st.state_name state,
            c.category_name category,
            f.created_at
        FROM favorites f
        JOIN users u USING(user_id)
        JOIN heritage_items h USING(item_id)
        JOIN states st USING(state_id)
        JOIN categories c USING(category_id)
        ORDER BY f.created_at DESC
        LIMIT 500
    `);

    s.json(r.rows);
}));

app.get("/api/admin/tourist-records", requireAdmin, asyncRoute(async (_q, s) => {
    const r = await pool.query(`
        SELECT t.*,u.full_name user_name,st.state_name state
        FROM tourist_records t
        LEFT JOIN users u USING(user_id)
        LEFT JOIN states st USING(state_id)
        ORDER BY t.created_at DESC
        LIMIT 500
    `);

    s.json(r.rows);
}));

app.get("/api/admin/reviews", requireAdmin, asyncRoute(async (_q, s) => {
    const r = await pool.query(`
        SELECT r.*,u.full_name user_name,h.item_name title
        FROM reviews r
        LEFT JOIN users u USING(user_id)
        LEFT JOIN heritage_items h USING(item_id)
        ORDER BY r.created_at DESC
        LIMIT 500
    `);

    s.json(r.rows);
}));

app.patch("/api/admin/reviews/:id", requireAdmin, asyncRoute(async (req, res) => {
    await pool.query(
        "UPDATE reviews SET status=$1 WHERE review_id=$2",
        [req.body.status, req.params.id]
    );

    await adminLog(req.session.user, "review_status_updated", "Updated review status", req.params.id);

    res.json({ ok: true });
}));

app.get("/api/admin/suggestions", requireAdmin, asyncRoute(async (_q, s) => {
    const r = await pool.query(`
        SELECT
            x.*,u.full_name user_name,
            st.state_name state,
            c.category_name category
        FROM suggestions x
        LEFT JOIN users u USING(user_id)
        LEFT JOIN states st USING(state_id)
        LEFT JOIN categories c USING(category_id)
        ORDER BY x.created_at DESC
        LIMIT 500
    `);

    s.json(r.rows);
}));

app.patch("/api/admin/suggestions/:id", requireAdmin, asyncRoute(async (req, res) => {
    await pool.query(
        "UPDATE suggestions SET status=$1 WHERE suggestion_id=$2",
        [req.body.status, req.params.id]
    );

    await adminLog(req.session.user, "suggestion_status_updated", "Updated suggestion status", req.params.id);

    res.json({ ok: true });
}));

app.get("/api/admin/activities", requireAdmin, asyncRoute(async (req, s) => {
    const r = await pool.query(`
        SELECT a.*,u.email
        FROM user_activity_logs a
        LEFT JOIN users u USING(user_id)
        ORDER BY a.created_at DESC
        LIMIT 500
    `);

    s.json(r.rows);
}));

app.get("/api/admin/logs", requireAdmin, asyncRoute(async (_q, s) => {
    const r = await pool.query(`
        SELECT a.*,u.full_name admin_name
        FROM admin_activity_logs a
        LEFT JOIN users u ON u.user_id=a.admin_id
        ORDER BY a.created_at DESC
        LIMIT 500
    `);

    s.json(r.rows);
}));

app.get("/api/admin/homepage", requireAdmin, asyncRoute(async (_q, s) => {
    const r = await pool.query("SELECT * FROM homepage_settings ORDER BY setting_key");
    s.json(r.rows);
}));

app.put("/api/admin/homepage/:key", requireAdmin, asyncRoute(async (req, res) => {
    await pool.query(`
        INSERT INTO homepage_settings(setting_key,setting_value,updated_by)
        VALUES($1,$2::jsonb,$3)
        ON CONFLICT(setting_key)
        DO UPDATE SET
            setting_value=EXCLUDED.setting_value,
            updated_by=EXCLUDED.updated_by,
            updated_at=now()
    `, [
        req.params.key,
        JSON.stringify(req.body.value),
        req.session.user.user_id
    ]);

    await adminLog(
        req.session.user,
        "homepage_updated",
        "Updated homepage setting " + req.params.key
    );

    res.json({ ok: true });
}));

// ==============================
// STATIC FILES AND ERROR HANDLING
// ==============================

app.use("/uploads", express.static(path.join(__dirname, "..", "uploads")));
app.use(express.static(path.join(__dirname, "..")));

app.use((err, _req, res, _next) => {
    console.error(err);
    if (err instanceof multer.MulterError) {
        const message = err.code === "LIMIT_FILE_SIZE"
            ? "Image is too large. Maximum allowed size is 5 MB."
            : err.message;
        return res.status(400).json({ error: message });
    }
    if (err.message && /image type|image/i.test(err.message)) {
        return res.status(400).json({ error: err.message });
    }
    res.status(500).json({
        error: "Server error. Check the terminal for the exact error message."
    });
});

app.listen(PORT, () => {
    console.log(`HeritageHub India running at http://localhost:${PORT}`);
});
