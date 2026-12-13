'use strict';
// قاعدة البيانات: SQLite مدمجة في Node (node:sqlite) — ملف واحد دائم على القرص
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

// على Railway يُستخدم القرص الدائم (Volume) تلقائياً إن وُجد
const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'mafia_united.db');

const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  membership_no TEXT UNIQUE,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  avatar TEXT,
  bio TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'MEMBER' CHECK (role IN ('OWNER','ADMIN','MODERATOR','POINTS_MANAGER','MEMBER')),
  permissions TEXT,                       -- JSON: صلاحيات مخصصة للمشرف (NULL = افتراضيات الدور)
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','banned','suspended')),
  status_reason TEXT,
  balance INTEGER NOT NULL DEFAULT 0,
  total_earned INTEGER NOT NULL DEFAULT 0,
  total_deducted INTEGER NOT NULL DEFAULT 0,
  level_id INTEGER REFERENCES levels(id) ON DELETE SET NULL,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER,
  created_at TEXT NOT NULL,
  last_seen TEXT,
  deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT
);

CREATE TABLE IF NOT EXISTS levels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  min_points INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  color TEXT DEFAULT '#c9a227',
  created_at TEXT NOT NULL
);

-- سجل معاملات النقاط: لا يُعدَّل ولا يُحذف (محمي بمشغلات)
CREATE TABLE IF NOT EXISTS point_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  type TEXT NOT NULL CHECK (type IN ('add','deduct','reversal')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  delta INTEGER NOT NULL,                 -- التغيير الفعلي على الرصيد (+/-)
  balance_before INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  reason TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','request','contest','reward','reversal')),
  ref_id INTEGER,
  reverses_id INTEGER REFERENCES point_transactions(id),
  actor_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_tx_request ON point_transactions(ref_id) WHERE source = 'request';
CREATE UNIQUE INDEX IF NOT EXISTS ux_tx_contest ON point_transactions(ref_id) WHERE source = 'contest';
CREATE UNIQUE INDEX IF NOT EXISTS ux_tx_reverses ON point_transactions(reverses_id) WHERE reverses_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_tx_user ON point_transactions(user_id, created_at);
CREATE INDEX IF NOT EXISTS ix_tx_date ON point_transactions(created_at);
CREATE TRIGGER IF NOT EXISTS trg_tx_no_update BEFORE UPDATE ON point_transactions
BEGIN SELECT RAISE(ABORT, 'point transactions are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_tx_no_delete BEFORE DELETE ON point_transactions
BEGIN SELECT RAISE(ABORT, 'point transactions are immutable'); END;

CREATE TABLE IF NOT EXISTS point_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  activity_type TEXT NOT NULL,
  description TEXT NOT NULL,
  requested_points INTEGER NOT NULL CHECK (requested_points > 0),
  proof TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  awarded_points INTEGER,
  reject_reason TEXT,
  reviewer_id INTEGER REFERENCES users(id),
  reviewed_at TEXT,
  transaction_id INTEGER REFERENCES point_transactions(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_req_status ON point_requests(status);

CREATE TABLE IF NOT EXISTS contests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  image TEXT,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  terms TEXT NOT NULL DEFAULT '',
  winners_count INTEGER NOT NULL DEFAULT 1 CHECK (winners_count > 0),
  prize_type TEXT NOT NULL DEFAULT '',
  prize_value TEXT NOT NULL DEFAULT '',
  bonus_points INTEGER NOT NULL DEFAULT 0 CHECK (bonus_points >= 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed','finished')),
  notified INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  finished_by INTEGER REFERENCES users(id),
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS contest_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  note TEXT,
  proof TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected')),
  review_note TEXT,
  reviewer_id INTEGER REFERENCES users(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(contest_id, user_id)
);

CREATE TABLE IF NOT EXISTS contest_winners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  rank INTEGER NOT NULL,
  selected_by INTEGER NOT NULL REFERENCES users(id),
  selected_at TEXT NOT NULL,
  prize_delivered INTEGER NOT NULL DEFAULT 0,
  delivered_by INTEGER REFERENCES users(id),
  delivered_at TEXT,
  delivery_note TEXT,
  UNIQUE(contest_id, user_id),
  UNIQUE(contest_id, rank)
);

CREATE TABLE IF NOT EXISTS reward_periods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  period_type TEXT NOT NULL DEFAULT 'biweekly' CHECK (period_type IN ('weekly','biweekly')),
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  amount REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  winners_count INTEGER NOT NULL DEFAULT 1,
  min_points INTEGER NOT NULL DEFAULT 0,
  conditions TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','cancelled')),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reward_winners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  period_id INTEGER NOT NULL REFERENCES reward_periods(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  period_points INTEGER NOT NULL,
  amount REAL NOT NULL,
  selected_by INTEGER NOT NULL REFERENCES users(id),
  selected_at TEXT NOT NULL,
  selection_note TEXT,
  delivered INTEGER NOT NULL DEFAULT 0,
  delivered_by INTEGER REFERENCES users(id),
  delivered_at TEXT,
  delivery_note TEXT,
  UNIQUE(period_id, user_id)
);

CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  publish_at TEXT NOT NULL,
  expires_at TEXT,
  notified INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS announcement_reads (
  announcement_id INTEGER NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at TEXT NOT NULL,
  PRIMARY KEY (announcement_id, user_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_notif_user ON notifications(user_id, is_read);

CREATE TABLE IF NOT EXISTS activity_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  target_type TEXT,
  target_id INTEGER,
  details TEXT,
  ip TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_log_actor ON activity_log(actor_id, created_at);
CREATE INDEX IF NOT EXISTS ix_log_target ON activity_log(target_type, target_id);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

// إعدادات افتراضية (ليست بيانات وهمية — قيم تشغيل قابلة للتعديل من OWNER)
const DEFAULT_SETTINGS = {
  site_name: 'MAFIA UNITED POINTS',
  registration_enabled: 'false',
  requests_enabled: 'true',
  request_max_points: '500',
  request_daily_limit: '5',
  max_points_per_operation: '10000',
  allow_negative_balance: 'false',
  staff_can_award_self: 'false',
  contests_enabled: 'true',
  contest_require_entry_approval: 'true',
  reward_amount: '10',
  reward_currency: 'USD',
  reward_period_type: 'biweekly',
  reward_min_points: '1',
  reward_winners_count: '1',
  reward_conditions: 'أن يكون الحساب نشطاً، وأن يكسب العضو نقاطاً خلال الفترة.',
  reward_auto_create: 'true',
  levels_enabled: 'true',
  leaderboard_include_staff: 'false',
  timezone_offset_minutes: '180',
  week_start_day: '6',
  notify_points_added: 'true',
  notify_points_deducted: 'true',
  notify_request_approved: 'true',
  notify_request_rejected: 'true',
  notify_announcement: 'true',
  notify_contest_start: 'true',
  notify_contest_win: 'true',
  notify_reward: 'true',
  notify_level_change: 'true',
};
{
  const ins = db.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);
}

function now() { return new Date().toISOString(); }

// تنفيذ دالة داخل معاملة ذرّية (كل شيء أو لا شيء)
let depth = 0;
function tx(fn) {
  if (depth > 0) return fn();
  db.exec('BEGIN IMMEDIATE');
  depth++;
  try {
    const r = fn();
    depth--;
    db.exec('COMMIT');
    return r;
  } catch (e) {
    depth--;
    try { db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
    throw e;
  }
}

const getSetting = (k) => {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(k);
  return r ? r.value : DEFAULT_SETTINGS[k];
};
const settingBool = (k) => getSetting(k) === 'true';
const settingInt = (k) => parseInt(getSetting(k), 10) || 0;
const allSettings = () => Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map(r => [r.key, r.value]));

module.exports = { db, tx, now, getSetting, settingBool, settingInt, allSettings, DEFAULT_SETTINGS, DATA_DIR, DB_FILE };
