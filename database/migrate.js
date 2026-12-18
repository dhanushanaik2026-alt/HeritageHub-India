require("dotenv").config();

const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is missing. Create a .env file in the project root and set your PostgreSQL connection string.");
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function columns(client, table) {
  const result = await client.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = $1`,
    [table]
  );
  return new Set(result.rows.map(row => row.column_name));
}

async function renameLegacyColumns(client) {
  const aliases = {
    states: { state_id: ["id"], state_name: ["name"], state_description: ["description"] },
    categories: { category_id: ["id"], category_name: ["name"] },
    heritage_items: {
      item_id: ["id"],
      item_name: ["title", "name"]
    },
    users: { user_id: ["id"] },
    favorites: { favorite_id: ["id"] },
    recently_viewed: { view_id: ["id"] },
    user_activity_logs: { activity_id: ["id"] },
    tourist_records: { tourist_id: ["id"] },
    reviews: { review_id: ["id"] },
    suggestions: { suggestion_id: ["id"] },
    admin_activity_logs: { log_id: ["id"] },
    item_images: { image_id: ["id"] }
  };

  for (const [table, mapping] of Object.entries(aliases)) {
    const existing = await columns(client, table);
    if (!existing.size) continue;

    for (const [wanted, alternatives] of Object.entries(mapping)) {
      if (existing.has(wanted)) continue;
      const old = alternatives.find(name => existing.has(name));
      if (old) {
        await client.query(
          `ALTER TABLE "${table}" RENAME COLUMN "${old}" TO "${wanted}"`
        );
        existing.delete(old);
        existing.add(wanted);
        console.log(`Updated legacy column ${table}.${old} -> ${wanted}`);
      }
    }
  }
}

async function ensureColumns(client) {
  const additions = {
    states: [
      ["state_name", "TEXT"],
      ["state_description", "TEXT"]
    ],
    categories: [["category_name", "TEXT"]],
    heritage_items: [
      ["state_id", "INTEGER"],
      ["category_id", "INTEGER"],
      ["item_name", "TEXT"],
      ["details", "TEXT"],
      ["source_pdf", "TEXT"],
      ["source_page", "INTEGER"],
      ["source_references", "JSONB NOT NULL DEFAULT '[]'::jsonb"],
      ["created_at", "TIMESTAMPTZ DEFAULT now()"],
      ["updated_at", "TIMESTAMPTZ DEFAULT now()"]
    ],
    users: [
      ["full_name", "TEXT"],
      ["email", "TEXT"],
      ["password_hash", "TEXT"],
      ["role", "TEXT NOT NULL DEFAULT 'user'"],
      ["profile_image", "TEXT"],
      ["account_status", "TEXT NOT NULL DEFAULT 'active'"],
      ["created_at", "TIMESTAMPTZ NOT NULL DEFAULT now()"],
      ["last_login", "TIMESTAMPTZ"]
    ],
    favorites: [
      ["user_id", "INTEGER"],
      ["item_id", "INTEGER"],
      ["created_at", "TIMESTAMPTZ DEFAULT now()"]
    ],
    recently_viewed: [
      ["user_id", "INTEGER"],
      ["item_id", "INTEGER"],
      ["viewed_at", "TIMESTAMPTZ DEFAULT now()"]
    ],
    user_activity_logs: [
      ["user_id", "INTEGER"],
      ["user_name", "TEXT"],
      ["activity_type", "TEXT"],
      ["related_record_id", "TEXT"],
      ["description", "TEXT"],
      ["created_at", "TIMESTAMPTZ DEFAULT now()"]
    ],
    tourist_records: [
      ["user_id", "INTEGER"],
      ["tourist_name", "TEXT"],
      ["destination", "TEXT"],
      ["state_id", "INTEGER"],
      ["travel_date", "DATE"],
      ["visitor_count", "INTEGER"],
      ["status", "TEXT NOT NULL DEFAULT 'planned'"],
      ["created_at", "TIMESTAMPTZ DEFAULT now()"]
    ],
    reviews: [
      ["user_id", "INTEGER"],
      ["item_id", "INTEGER"],
      ["rating", "INTEGER"],
      ["review_text", "TEXT"],
      ["status", "TEXT NOT NULL DEFAULT 'pending'"],
      ["created_at", "TIMESTAMPTZ DEFAULT now()"]
    ],
    suggestions: [
      ["user_id", "INTEGER"],
      ["suggestion_text", "TEXT"],
      ["state_id", "INTEGER"],
      ["category_id", "INTEGER"],
      ["status", "TEXT NOT NULL DEFAULT 'pending'"],
      ["created_at", "TIMESTAMPTZ DEFAULT now()"]
    ],
    admin_activity_logs: [
      ["admin_id", "INTEGER"],
      ["action_type", "TEXT"],
      ["description", "TEXT"],
      ["related_record_id", "TEXT"],
      ["created_at", "TIMESTAMPTZ DEFAULT now()"]
    ],
    item_images: [
      ["item_id", "INTEGER"],
      ["image_path", "TEXT"],
      ["image_order", "INTEGER NOT NULL DEFAULT 1"],
      ["source_context", "JSONB NOT NULL DEFAULT '[]'::jsonb"]
    ],
    heritage_item_states: [
      ["item_id", "INTEGER"],
      ["state_id", "INTEGER"]
    ],
    homepage_settings: [
      ["setting_key", "TEXT"],
      ["setting_value", "JSONB NOT NULL DEFAULT 'null'::jsonb"],
      ["updated_by", "INTEGER"],
      ["updated_at", "TIMESTAMPTZ DEFAULT now()"]
    ]
  };

  for (const [table, defs] of Object.entries(additions)) {
    const exists = await client.query(
      "SELECT to_regclass($1) AS name",
      [`public.${table}`]
    );
    if (!exists.rows[0].name) continue;
    for (const [name, type] of defs) {
      await client.query(`ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "${name}" ${type}`);
    }
  }

  if ((await client.query("SELECT to_regclass('public.states') AS name")).rows[0].name) {
    await client.query("CREATE UNIQUE INDEX IF NOT EXISTS states_state_name_uq ON states(state_name) WHERE state_name IS NOT NULL");
  }
  if ((await client.query("SELECT to_regclass('public.categories') AS name")).rows[0].name) {
    await client.query("CREATE UNIQUE INDEX IF NOT EXISTS categories_category_name_uq ON categories(category_name) WHERE category_name IS NOT NULL");
  }
}

(async () => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await renameLegacyColumns(client);
    // Add missing fields to legacy tables before the schema creates indexes/FKs.
    await ensureColumns(client);
    const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
    await client.query(schema);
    await ensureColumns(client);
    await client.query("COMMIT");
    console.log("Database schema is ready. Existing records were preserved.");
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Database setup failed:", error.message);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
})().catch(error => {
  console.error(error);
  process.exit(1);
});
