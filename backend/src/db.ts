import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

/**
 * SQLite via better-sqlite3, plain SQL, no ORM.
 * One file: backend/data/claims.db (gitignored). Override the location with CLAIMS_DB_PATH (tests).
 */

const here = path.dirname(fileURLToPath(import.meta.url))

export const dbPath = process.env.CLAIMS_DB_PATH ?? path.join(here, '..', 'data', 'claims.db')

fs.mkdirSync(path.dirname(dbPath), { recursive: true })

export const db = new Database(dbPath)

db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')

db.exec(`
  CREATE TABLE IF NOT EXISTS policies (
    policy_no               TEXT PRIMARY KEY,
    holder_first_name       TEXT NOT NULL,
    city                    TEXT NOT NULL,
    make_model              TEXT NOT NULL,
    reg_no                  TEXT NOT NULL,
    first_registration_date TEXT NOT NULL,
    idv_inr                 INTEGER NOT NULL,
    start_date              TEXT NOT NULL,
    end_date                TEXT NOT NULL,
    zero_dep_addon          INTEGER NOT NULL DEFAULT 0,
    ncb_percent             INTEGER NOT NULL DEFAULT 0,
    base_od_premium_inr     INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS garages (
    garage_id TEXT PRIMARY KEY,
    name      TEXT NOT NULL,
    city      TEXT NOT NULL,
    network   INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS claims (
    claim_id                 TEXT PRIMARY KEY,
    policy_no                TEXT NOT NULL REFERENCES policies(policy_no),
    claim_type               TEXT NOT NULL CHECK (claim_type IN ('accident','theft','flood','glass')),
    incident_date            TEXT NOT NULL,
    reported_at              TEXT NOT NULL,
    garage_id                TEXT NOT NULL REFERENCES garages(garage_id),
    description              TEXT NOT NULL DEFAULT '',
    driver_had_valid_licence INTEGER NOT NULL DEFAULT 1,
    alcohol_involved         INTEGER NOT NULL DEFAULT 0,
    commercial_use           INTEGER NOT NULL DEFAULT 0,
    cause                    TEXT NOT NULL DEFAULT 'collision',
    status                   TEXT NOT NULL,
    status_updated_at        TEXT NOT NULL,
    reminders_sent           INTEGER NOT NULL DEFAULT 0,
    last_reminder_at         TEXT,
    approved_amount_inr      INTEGER,
    estimated_payable_inr    INTEGER,
    ncb_decision             TEXT CHECK (ncb_decision IS NULL OR ncb_decision IN ('CONTINUE','DECLINED')),
    ncb_decision_at          TEXT
  );

  CREATE TABLE IF NOT EXISTS claim_documents (
    claim_id TEXT NOT NULL REFERENCES claims(claim_id) ON DELETE CASCADE,
    doc_type TEXT NOT NULL,
    PRIMARY KEY (claim_id, doc_type)
  );

  -- Uploaded document/image files. The bytes live in the database (BLOB) so an
  -- upload survives restarts and travels with the SQLite file itself. Every file
  -- starts PENDING and is only CONFIRMED (or REJECTED) by a human on the ops
  -- dashboard — a doc counts as "provided" only once at least one of its files is
  -- confirmed (except at filing, where the customer ticked the doc themselves).
  CREATE TABLE IF NOT EXISTS claim_document_files (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    claim_id    TEXT NOT NULL REFERENCES claims(claim_id) ON DELETE CASCADE,
    doc_type    TEXT NOT NULL,
    file_name   TEXT NOT NULL,
    mime_type   TEXT NOT NULL,
    size_bytes  INTEGER NOT NULL,
    data        BLOB NOT NULL,
    status      TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','CONFIRMED','REJECTED')),
    uploaded_at TEXT NOT NULL,
    verified_at TEXT,
    verified_by TEXT,
    uploaded_by TEXT NOT NULL DEFAULT 'customer' CHECK (uploaded_by IN ('customer','garage'))
  );

  CREATE TABLE IF NOT EXISTS garage_reviews (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    claim_id   TEXT NOT NULL UNIQUE REFERENCES claims(claim_id) ON DELETE CASCADE,
    garage_id  TEXT NOT NULL REFERENCES garages(garage_id),
    status     TEXT NOT NULL CHECK (status IN ('PENDING','ESTIMATE_SUBMITTED','MORE_INFO_REQUESTED')),
    sent_at    TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS garage_assessments (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    review_id         INTEGER NOT NULL REFERENCES garage_reviews(id) ON DELETE CASCADE,
    outcome           TEXT NOT NULL CHECK (outcome IN ('ESTIMATE_PROVIDED','NEEDS_MORE_INFO')),
    photo_assessment  TEXT NOT NULL CHECK (photo_assessment IN ('MATCHES_DAMAGE','NEEDS_MORE_PHOTOS','NO_PHOTOS')),
    note              TEXT NOT NULL,
    submitted_at      TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS garage_assessment_lines (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    assessment_id   INTEGER NOT NULL REFERENCES garage_assessments(id) ON DELETE CASCADE,
    item            TEXT NOT NULL,
    part_type       TEXT NOT NULL,
    amount_inr      INTEGER NOT NULL CHECK (amount_inr >= 0)
  );

  -- An updated repair estimate (usually from the garage assessment) offered to the
  -- customer. The customer's own lines stay untouched until they explicitly go
  -- ahead; falling back keeps the original estimate as filed.
  CREATE TABLE IF NOT EXISTS claim_estimate_offers (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    claim_id              TEXT NOT NULL REFERENCES claims(claim_id) ON DELETE CASCADE,
    assessment_id         INTEGER REFERENCES garage_assessments(id) ON DELETE SET NULL,
    lines_json            TEXT NOT NULL,
    customer_total_inr    INTEGER NOT NULL,
    proposed_total_inr    INTEGER NOT NULL,
    proposed_payable_inr  INTEGER NOT NULL,
    status                TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','DECLINED')),
    created_at            TEXT NOT NULL,
    decided_at            TEXT
  );

  CREATE TABLE IF NOT EXISTS claim_estimate_lines (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    claim_id   TEXT NOT NULL REFERENCES claims(claim_id) ON DELETE CASCADE,
    item       TEXT NOT NULL,
    part_type  TEXT NOT NULL,
    amount_inr INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS claim_flags (
    claim_id TEXT NOT NULL REFERENCES claims(claim_id) ON DELETE CASCADE,
    flag     TEXT NOT NULL,
    PRIMARY KEY (claim_id, flag)
  );

  -- One events table powers both the customer timeline and the ops audit trail.
  CREATE TABLE IF NOT EXISTS claim_events (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    claim_id TEXT NOT NULL REFERENCES claims(claim_id) ON DELETE CASCADE,
    at       TEXT NOT NULL,
    actor    TEXT NOT NULL CHECK (actor IN ('customer','ops','system','agent')),
    type     TEXT NOT NULL,
    detail   TEXT NOT NULL DEFAULT ''
  );

  -- The B4 outbox. Nothing is really "sent"; rows are the record.
  CREATE TABLE IF NOT EXISTS notifications (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    claim_id   TEXT NOT NULL REFERENCES claims(claim_id) ON DELETE CASCADE,
    to_role    TEXT NOT NULL CHECK (to_role IN ('customer','ops_lead')),
    template   TEXT NOT NULL,
    payload    TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );

  -- key/value store for small app-level facts (the kit's "today", etc.)
  CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_claims_status ON claims(status);
  CREATE INDEX IF NOT EXISTS idx_claims_policy ON claims(policy_no);
  CREATE INDEX IF NOT EXISTS idx_events_claim  ON claim_events(claim_id);
  CREATE INDEX IF NOT EXISTS idx_notifs_claim  ON notifications(claim_id);
  CREATE INDEX IF NOT EXISTS idx_docfiles_claim ON claim_document_files(claim_id);
  CREATE INDEX IF NOT EXISTS idx_garage_reviews_garage ON garage_reviews(garage_id, status);
  CREATE INDEX IF NOT EXISTS idx_garage_assessments_review ON garage_assessments(review_id, id);
`)

// Databases created before garage photo uploads lack uploaded_by; CREATE TABLE IF NOT
// EXISTS never alters an existing table, so add the column once, in place.
const fileColumns = db.prepare('PRAGMA table_info(claim_document_files)').all() as { name: string }[]
if (!fileColumns.some((column) => column.name === 'uploaded_by')) {
  db.exec("ALTER TABLE claim_document_files ADD COLUMN uploaded_by TEXT NOT NULL DEFAULT 'customer'")
}

export function getMeta(key: string): string | null {
  const row = db.prepare<[string], { value: string }>('SELECT value FROM meta WHERE key = ?').get(key)
  return row?.value ?? null
}

export function setMeta(key: string, value: string): void {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}
