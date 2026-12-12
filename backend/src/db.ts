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
`)

export function getMeta(key: string): string | null {
  const row = db.prepare<[string], { value: string }>('SELECT value FROM meta WHERE key = ?').get(key)
  return row?.value ?? null
}

export function setMeta(key: string, value: string): void {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}
