'use strict';
// إشعارات الجوال (Web Push): مفاتيح VAPID، الاشتراكات، والإرسال
const webpush = require('web-push');
const { db, now } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS app_secrets (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT NOT NULL,
  last_success TEXT,
  failures INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_push_user ON push_subscriptions(user_id);
CREATE TABLE IF NOT EXISTS broadcasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  target_user_id INTEGER REFERENCES users(id),
  sender_id INTEGER NOT NULL REFERENCES users(id),
  recipients INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  deleted_by INTEGER REFERENCES users(id),
  deleted_at TEXT
);
`);
// عمود لربط الإشعارات بالرسالة الجماعية التي أُرسلت منها (لحذفها لاحقاً)
if (!db.prepare(`PRAGMA table_info(notifications)`).all().some(c => c.name === 'batch_id')) {
  db.exec('ALTER TABLE notifications ADD COLUMN batch_id INTEGER');
}
db.exec('CREATE INDEX IF NOT EXISTS ix_notif_batch ON notifications(batch_id)');

// مفاتيح VAPID: تُنشأ مرة واحدة وتُحفظ في قاعدة البيانات (جدول منفصل لا تعرضه أي واجهة)
const secret = (k) => db.prepare('SELECT value FROM app_secrets WHERE key = ?').get(k)?.value;
let PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || secret('vapid_public');
let PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || secret('vapid_private');
if (!PUBLIC_KEY || !PRIVATE_KEY) {
  const k = webpush.generateVAPIDKeys();
  PUBLIC_KEY = k.publicKey; PRIVATE_KEY = k.privateKey;
  const ins = db.prepare('INSERT OR REPLACE INTO app_secrets(key, value) VALUES (?, ?)');
  ins.run('vapid_public', PUBLIC_KEY); ins.run('vapid_private', PRIVATE_KEY);
}
webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@mafia-united.app', PUBLIC_KEY, PRIVATE_KEY);

const stats = { sent: 0, failed: 0, removed: 0 };

// ===== قائمة الإرسال =====
// نحفظ نطاقات أرقام الإشعارات فقط، ونرسل بعد انتهاء المعاملة الحالية.
// إن أُلغيت المعاملة (rollback) لن نجد الإشعارات فلا يُرسل شيء خاطئ.
const queue = [];
let scheduled = false;
let flushing = Promise.resolve();
function enqueue(fromId, toId) {
  if (!(toId >= fromId)) return;
  queue.push([fromId, toId]);
  if (!scheduled) { scheduled = true; setImmediate(() => { scheduled = false; flushing = flushing.then(flush).catch(e => console.error('push', e)); }); }
}

const SELECT_TARGETS = db.prepare(`SELECT n.id AS nid, n.title, n.body, n.link, n.type, s.id AS sid, s.endpoint, s.p256dh, s.auth
  FROM notifications n
  JOIN push_subscriptions s ON s.user_id = n.user_id
  JOIN users u ON u.id = n.user_id
  WHERE n.id BETWEEN ? AND ? AND u.deleted = 0 AND u.status = 'active'`);

async function flush() {
  const ranges = queue.splice(0);
  for (const [a, b] of ranges) {
    const rows = SELECT_TARGETS.all(a, b);
    // إرسال متوازي بدفعات صغيرة
    for (let i = 0; i < rows.length; i += 50) await Promise.all(rows.slice(i, i + 50).map(sendOne));
  }
}

async function sendOne(r) {
  const payload = JSON.stringify({
    title: r.title, body: r.body || '', url: r.link ? '/' + r.link : '/', tag: 'n' + r.nid, type: r.type,
  });
  try {
    await webpush.sendNotification({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, payload,
      { TTL: 86400, urgency: 'high', timeout: 15000 });
    stats.sent++;
    db.prepare('UPDATE push_subscriptions SET last_success = ?, failures = 0 WHERE id = ?').run(now(), r.sid);
  } catch (e) {
    stats.failed++;
    // 404/410: الاشتراك انتهى (العضو ألغى الإذن أو حذف المتصفح) — نحذفه
    if (e.statusCode === 404 || e.statusCode === 410) {
      db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(r.sid); stats.removed++;
    } else {
      db.prepare('UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ?').run(r.sid);
      db.prepare('DELETE FROM push_subscriptions WHERE id = ? AND failures >= 10').run(r.sid);
    }
  }
}

function subscribe(userId, sub, userAgent) {
  const endpoint = String(sub?.endpoint || '');
  const p256dh = String(sub?.keys?.p256dh || '');
  const auth = String(sub?.keys?.auth || '');
  if (!/^https:\/\/[^\s]{10,1000}$/.test(endpoint) || !/^[A-Za-z0-9_-]{20,200}$/.test(p256dh) || !/^[A-Za-z0-9_-]{8,100}$/.test(auth)) return false;
  // نفس الجهاز إذا دخل بحساب آخر ينتقل الاشتراك للحساب الجديد
  db.prepare(`INSERT INTO push_subscriptions(user_id, endpoint, p256dh, auth, user_agent, created_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent, failures = 0`)
    .run(userId, endpoint, p256dh, auth, String(userAgent || '').slice(0, 300), now());
  // حد أقصى 10 أجهزة لكل عضو
  db.prepare(`DELETE FROM push_subscriptions WHERE user_id = ? AND id NOT IN (SELECT id FROM push_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 10)`).run(userId, userId);
  return true;
}
function unsubscribe(userId, endpoint) {
  return Number(db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND (? IS NULL OR user_id = ?)').run(String(endpoint || ''), userId, userId).changes);
}
const removeUser = (userId) => db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(userId);
const devicesOf = (userId) => db.prepare('SELECT COUNT(*) c FROM push_subscriptions WHERE user_id = ?').get(userId).c;
const waitIdle = async () => { while (scheduled || queue.length) await new Promise(r => setImmediate(r)); await flushing; };

module.exports = { PUBLIC_KEY: () => PUBLIC_KEY, enqueue, subscribe, unsubscribe, removeUser, devicesOf, stats, waitIdle };
