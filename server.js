'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const { db, tx, now, getSetting, settingBool, settingInt, allSettings, DEFAULT_SETTINGS, DATA_DIR } = require('./db');
const C = require('./core');
const push = require('./push');
const { fail, can, log, notify } = C;

const app = express();
app.disable('x-powered-by');
const ON_HOST = !!(process.env.RAILWAY_ENVIRONMENT || process.env.RENDER || process.env.FLY_APP_NAME);
app.set('trust proxy', process.env.TRUST_PROXY === '1' || ON_HOST);
app.use(express.json({ limit: '200kb' }));
app.use(cookieParser());

const COOKIE = 'mup_sid';
const SESSION_DAYS = 30;
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ===== رفع الصور =====
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) => {
      const ext = ({ 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' })[file.mimetype] || '';
      cb(null, crypto.randomBytes(16).toString('hex') + ext);
    },
  }),
  limits: { fileSize: 4 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.mimetype)) cb(null, true);
    else cb(new C.AppError(400, 'نوع الملف غير مدعوم — الصور فقط (PNG, JPG, WEBP, GIF)'));
  },
});
const fileUrl = (f) => (f ? '/uploads/' + f.filename : null);

// ===== أدوات =====
const ip = (req) => req.ip;
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
const H = (fn) => (req, res, next) => { try { const r = fn(req, res, next); if (r && r.catch) r.catch(next); } catch (e) { next(e); } };
const str = (v, { min = 0, max = 1000, name = 'الحقل', optional = false } = {}) => {
  if (v == null || v === '') { if (optional) return null; fail(400, `${name} مطلوب`); }
  const s = String(v).trim();
  if (s.length < min) fail(400, `${name} قصير جداً (${min} أحرف على الأقل)`);
  if (s.length > max) fail(400, `${name} طويل جداً (${max} حرف كحد أقصى)`);
  return s;
};
const int = (v, { min = -Infinity, max = Infinity, name = 'الرقم', optional = false } = {}) => {
  if (v == null || v === '') { if (optional) return null; fail(400, `${name} مطلوب`); }
  const n = Number(v);
  if (!Number.isInteger(n)) fail(400, `${name} يجب أن يكون رقماً صحيحاً`);
  if (n < min || n > max) fail(400, `${name} يجب أن يكون بين ${min} و ${max}`);
  return n;
};
const date = (v, { name = 'التاريخ', optional = false } = {}) => {
  if (v == null || v === '') { if (optional) return null; fail(400, `${name} مطلوب`); }
  const d = new Date(v);
  if (isNaN(d)) fail(400, `${name} غير صالح`);
  return d.toISOString();
};
const bool = (v) => v === true || v === 'true' || v === '1' || v === 1 || v === 'on';
const USERNAME_RE = /^[A-Za-z0-9_.]{3,30}$/;
const page = (req, def = 25) => {
  const p = Math.max(1, parseInt(req.query.page, 10) || 1);
  const size = Math.min(200, Math.max(1, parseInt(req.query.size, 10) || def));
  return { limit: size, offset: (p - 1) * size, page: p, size };
};

function publicUser(u) {
  if (!u) return null;
  const lvl = u.level_id ? db.prepare('SELECT id, name, color, min_points FROM levels WHERE id = ?').get(u.level_id) : null;
  return {
    id: u.id, membership_no: u.membership_no, username: u.username, display_name: u.display_name, avatar: u.avatar,
    bio: u.bio, role: u.role, role_label: C.ROLE_LABELS[u.role], status: u.status, status_reason: u.status_reason,
    balance: u.balance, total_earned: u.total_earned, total_deducted: u.total_deducted, level: lvl,
    created_at: u.created_at, last_seen: u.last_seen, must_change_password: !!u.must_change_password,
  };
}

// ===== الجلسات =====
function createSession(res, userId, reqIp) {
  const token = crypto.randomBytes(32).toString('hex');
  const exp = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  db.prepare('INSERT INTO sessions(token_hash, user_id, created_at, expires_at, ip) VALUES (?,?,?,?,?)').run(hashToken(token), userId, now(), exp, reqIp);
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: process.env.COOKIE_SECURE === '1' || ON_HOST, maxAge: SESSION_DAYS * 864e5, path: '/' });
}
app.use((req, res, next) => {
  const t = req.cookies[COOKIE];
  if (t) {
    const s = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(hashToken(t));
    if (s && s.expires_at > now()) {
      const u = db.prepare('SELECT * FROM users WHERE id = ? AND deleted = 0').get(s.user_id);
      if (u && u.status === 'active') {
        req.user = u;
        if (!u.last_seen || Date.now() - new Date(u.last_seen).getTime() > 60000)
          db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(now(), u.id);
      } else {
        db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(s.token_hash);
      }
    }
  }
  next();
});
// حماية CSRF: كل طلب يغيّر البيانات يجب أن يحمل ترويسة مخصصة لا يمكن إرسالها من موقع آخر
app.use('/api', (req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.get('X-MUP') !== '1')
    return res.status(403).json({ error: 'طلب مرفوض (CSRF)' });
  next();
});
const auth = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'يجب تسجيل الدخول أولاً' }));
const perm = (...ps) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'يجب تسجيل الدخول أولاً' });
  if (!ps.some(p => can(req.user, p))) return res.status(403).json({ error: 'ليست لديك صلاحية لتنفيذ هذه العملية' });
  next();
};
const ownerOnly = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'يجب تسجيل الدخول أولاً' });
  if (req.user.role !== 'OWNER') return res.status(403).json({ error: 'هذه العملية متاحة للمالك (OWNER) فقط' });
  next();
};

// الملفات المرفوعة: للمستخدمين المسجلين فقط
app.use('/uploads', (req, res, next) => (req.user ? next() : res.status(401).end()), express.static(UPLOAD_DIR, { maxAge: '7d', fallthrough: false }));

// ===== محدد محاولات الدخول =====
const attempts = new Map();
function checkRate(key) {
  const a = attempts.get(key);
  if (a && a.count >= 8 && Date.now() - a.first < 15 * 60000) fail(429, 'محاولات كثيرة — حاول مرة أخرى بعد 15 دقيقة');
  if (a && Date.now() - a.first >= 15 * 60000) attempts.delete(key);
}
function addFail(key) {
  const a = attempts.get(key) || { count: 0, first: Date.now() };
  a.count++; attempts.set(key, a);
}

// =====================================================================
// عام + الإعداد الأول
// =====================================================================
const needsSetup = () => !db.prepare(`SELECT 1 FROM users WHERE role = 'OWNER' AND deleted = 0`).get();
app.get('/api/public/info', H((req, res) => {
  res.json({ site_name: getSetting('site_name'), registration_enabled: settingBool('registration_enabled'), needs_setup: needsSetup() });
}));

function insertUser({ username, display_name, password, role = 'MEMBER', created_by = null, avatar = null, must_change = 0, permissions = null }) {
  if (!USERNAME_RE.test(username || '')) fail(400, 'اسم المستخدم: 3-30 حرفاً إنجليزياً أو أرقام أو _ .');
  display_name = str(display_name, { min: 2, max: 40, name: 'الاسم الظاهر' });
  if (!password || String(password).length < 6) fail(400, 'كلمة المرور يجب أن تكون 6 أحرف على الأقل');
  if (String(password).length > 100) fail(400, 'كلمة المرور طويلة جداً');
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) fail(409, 'اسم المستخدم مستخدم مسبقاً');
  const r = db.prepare(`INSERT INTO users(username, display_name, password_hash, role, permissions, avatar, created_by, created_at, must_change_password)
     VALUES (?,?,?,?,?,?,?,?,?)`).run(username, display_name, bcrypt.hashSync(String(password), 10), role, permissions, avatar, created_by, now(), must_change);
  const id = Number(r.lastInsertRowid);
  db.prepare('UPDATE users SET membership_no = ? WHERE id = ?').run('MU-' + String(id).padStart(5, '0'), id);
  C.refreshLevel(id, true);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

app.post('/api/setup', H((req, res) => {
  const u = tx(() => {
    if (!needsSetup()) fail(409, 'تم إعداد الموقع مسبقاً');
    const u = insertUser({ ...req.body, role: 'OWNER' });
    if (req.body.site_name) db.prepare(`UPDATE settings SET value = ? WHERE key = 'site_name'`).run(str(req.body.site_name, { max: 60, name: 'اسم الموقع' }));
    log(u.id, 'setup_owner', 'user', u.id, { username: u.username }, ip(req));
    return u;
  });
  createSession(res, u.id, ip(req));
  log(u.id, 'login', 'user', u.id, null, ip(req));
  res.json({ ok: true });
}));

app.post('/api/auth/login', H((req, res) => {
  const username = String(req.body.username || '').trim();
  const key = ip(req) + '|' + username.toLowerCase();
  checkRate(key);
  const u = db.prepare('SELECT * FROM users WHERE username = ? AND deleted = 0').get(username);
  if (!u || !bcrypt.compareSync(String(req.body.password || ''), u.password_hash)) {
    addFail(key);
    log(u ? u.id : null, 'login_failed', 'user', u ? u.id : null, { username }, ip(req));
    fail(401, 'اسم المستخدم أو كلمة المرور غير صحيحة');
  }
  if (u.status === 'banned') fail(403, 'هذا الحساب محظور' + (u.status_reason ? ` — السبب: ${u.status_reason}` : ''));
  if (u.status === 'suspended') fail(403, 'هذا الحساب موقوف مؤقتاً' + (u.status_reason ? ` — السبب: ${u.status_reason}` : ''));
  attempts.delete(key);
  createSession(res, u.id, ip(req));
  db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(now(), u.id);
  log(u.id, 'login', 'user', u.id, null, ip(req));
  res.json({ ok: true });
}));

app.post('/api/auth/logout', H((req, res) => {
  const t = req.cookies[COOKIE];
  if (t) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(t));
  // إيقاف إشعارات الجوال لهذا الجهاز حتى لا تصل لشخص آخر يستخدمه
  if (req.user && req.body && req.body.endpoint) push.unsubscribe(req.user.id, req.body.endpoint);
  if (req.user) log(req.user.id, 'logout', 'user', req.user.id, null, ip(req));
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
}));

app.post('/api/auth/register', H((req, res) => {
  if (!settingBool('registration_enabled')) fail(403, 'التسجيل مغلق حالياً — تواصل مع الإدارة');
  const key = 'reg|' + ip(req);
  checkRate(key); addFail(key);
  const u = tx(() => {
    const u = insertUser({ username: req.body.username, display_name: req.body.display_name, password: req.body.password });
    log(u.id, 'register', 'user', u.id, { username: u.username }, ip(req));
    return u;
  });
  createSession(res, u.id, ip(req));
  log(u.id, 'login', 'user', u.id, null, ip(req));
  res.json({ ok: true });
}));

// =====================================================================
// العضو: حسابي
// =====================================================================
app.get('/api/me', auth, H((req, res) => {
  const u = req.user;
  const lvl = u.level_id ? db.prepare('SELECT * FROM levels WHERE id = ?').get(u.level_id) : null;
  const next = db.prepare('SELECT * FROM levels WHERE min_points > ? ORDER BY min_points ASC LIMIT 1').get(u.total_earned) || null;
  const t = now();
  res.json({
    user: publicUser(u),
    permissions: C.permissionsOf(u),
    site_name: getSetting('site_name'),
    requests_enabled: settingBool('requests_enabled'),
    requests_feature: process.env.ENABLE_POINT_REQUESTS === '1',
    contests_enabled: settingBool('contests_enabled'),
    rank: C.rankOf(u.id),
    push_devices: push.devicesOf(u.id),
    owner: db.prepare(`SELECT id, display_name, username, avatar, membership_no, bio FROM users WHERE role = 'OWNER' AND deleted = 0 ORDER BY id LIMIT 1`).get() || null,
    level: lvl, next_level: next,
    unread_notifications: db.prepare('SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND is_read = 0').get(u.id).c,
    new_announcements: db.prepare(`SELECT COUNT(*) c FROM announcements a WHERE a.publish_at <= ? AND (a.expires_at IS NULL OR a.expires_at > ?)
        AND NOT EXISTS (SELECT 1 FROM announcement_reads r WHERE r.announcement_id = a.id AND r.user_id = ?)`).get(t, t, u.id).c,
    pending_requests: can(u, 'requests.review') && process.env.ENABLE_POINT_REQUESTS === '1' ? db.prepare(`SELECT COUNT(*) c FROM point_requests WHERE status = 'pending'`).get().c : 0,
  });
}));

app.put('/api/me', auth, upload.single('avatar'), H((req, res) => {
  const u = req.user;
  const display_name = str(req.body.display_name, { min: 2, max: 40, name: 'الاسم الظاهر' });
  const bio = str(req.body.bio, { max: 300, name: 'النبذة', optional: true });
  const avatar = req.file ? fileUrl(req.file) : (bool(req.body.remove_avatar) ? null : u.avatar);
  db.prepare('UPDATE users SET display_name = ?, bio = ?, avatar = ? WHERE id = ?').run(display_name, bio, avatar, u.id);
  log(u.id, 'profile_update', 'user', u.id, { display_name, avatar_changed: avatar !== u.avatar }, ip(req));
  res.json({ ok: true, user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(u.id)) });
}));

app.put('/api/me/password', auth, H((req, res) => {
  const u = req.user;
  if (!bcrypt.compareSync(String(req.body.current || ''), u.password_hash)) fail(400, 'كلمة المرور الحالية غير صحيحة');
  const p = String(req.body.new_password || '');
  if (p.length < 6 || p.length > 100) fail(400, 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل');
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(bcrypt.hashSync(p, 10), u.id);
  // إنهاء الجلسات الأخرى
  const t = hashToken(req.cookies[COOKIE]);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(u.id, t);
  log(u.id, 'password_change', 'user', u.id, null, ip(req));
  res.json({ ok: true });
}));

app.get('/api/me/transactions', auth, H((req, res) => {
  const p = page(req);
  const rows = db.prepare(`SELECT t.*, a.display_name AS actor_name FROM point_transactions t JOIN users a ON a.id = t.actor_id
     WHERE t.user_id = ? ORDER BY t.id DESC LIMIT ? OFFSET ?`).all(req.user.id, p.limit, p.offset);
  const total = db.prepare('SELECT COUNT(*) c FROM point_transactions WHERE user_id = ?').get(req.user.id).c;
  res.json({ rows, total, ...p });
}));

app.get('/api/me/activity', auth, H((req, res) => {
  const p = page(req);
  const rows = db.prepare(`SELECT l.*, a.display_name AS actor_name FROM activity_log l LEFT JOIN users a ON a.id = l.actor_id
     WHERE l.actor_id = ? OR (l.target_type = 'user' AND l.target_id = ?) ORDER BY l.id DESC LIMIT ? OFFSET ?`).all(req.user.id, req.user.id, p.limit, p.offset);
  res.json({ rows, ...p });
}));

// =====================================================================
// الترتيب والمستويات
// =====================================================================
app.get('/api/leaderboard', auth, H((req, res) => {
  if (req.query.period === 'reward') {
    // ترتيب فترة المكافأة الحالية: النقاط المكتسبة خلال الفترة فقط
    C.runScheduler();
    const t = now();
    const p = db.prepare(`SELECT * FROM reward_periods WHERE status != 'cancelled' AND period_type = ? AND start_at <= ? AND end_at > ? ORDER BY id DESC LIMIT 1`)
      .get(getSetting('reward_period_type'), t, t)
      || db.prepare(`SELECT * FROM reward_periods WHERE status != 'cancelled' AND start_at <= ? AND end_at > ? ORDER BY end_at ASC LIMIT 1`).get(t, t);
    if (!p) return res.json({ period: 'reward', reward: null, rows: [], mine: null });
    const rows = db.prepare(`SELECT u.id, u.membership_no, u.username, u.display_name, u.avatar, u.balance, l.name AS level_name, l.color AS level_color,
        COALESCE((SELECT SUM(tr.delta) FROM point_transactions tr WHERE tr.user_id = u.id AND tr.created_at >= ? AND tr.created_at < ?), 0) AS points
      FROM users u LEFT JOIN levels l ON l.id = u.level_id
      WHERE u.deleted = 0 AND u.status = 'active' AND u.role = 'MEMBER'
      AND EXISTS (SELECT 1 FROM point_transactions tr WHERE tr.user_id = u.id AND tr.created_at >= ? AND tr.created_at < ?)
      ORDER BY points DESC, u.balance DESC, u.id ASC LIMIT 200`).all(p.start_at, p.end_at, p.start_at, p.end_at)
      .filter(r => r.points > 0)
      .map((r, i) => ({ ...r, rank: i + 1, eligible: r.points >= p.min_points }));
    const winners = db.prepare('SELECT user_id FROM reward_winners WHERE period_id = ?').all(p.id).map(w => w.user_id);
    return res.json({ period: 'reward', reward: { id: p.id, title: p.title, amount: p.amount, currency: p.currency, winners_count: p.winners_count,
      min_points: p.min_points, start_at: p.start_at, end_at: p.end_at, period_type: p.period_type, winners }, rows, mine: rows.find(r => r.id === req.user.id) || null,
      my_points: C.periodPoints(req.user.id, p.start_at, p.end_at) });
  }
  const period = ['day', 'week', 'month', 'all'].includes(req.query.period) ? req.query.period : 'all';
  const rows = C.leaderboard(period, 200);
  const mine = rows.find(r => r.id === req.user.id) || null;
  res.json({ period, since: C.periodStart(period), rows, mine });
}));
app.get('/api/levels', auth, H((req, res) => {
  res.json({ rows: db.prepare(`SELECT l.*, (SELECT COUNT(*) FROM users u WHERE u.level_id = l.id AND u.deleted = 0) AS members FROM levels l ORDER BY min_points ASC, sort_order ASC`).all() });
}));

// =====================================================================
// الإعلانات
// =====================================================================
app.get('/api/announcements', auth, H((req, res) => {
  const t = now();
  res.json({ rows: db.prepare(`SELECT a.id, a.title, a.body, a.pinned, a.publish_at, a.expires_at, u.display_name AS author,
      EXISTS (SELECT 1 FROM announcement_reads r WHERE r.announcement_id = a.id AND r.user_id = ?) AS is_read
    FROM announcements a LEFT JOIN users u ON u.id = a.created_by
    WHERE a.publish_at <= ? AND (a.expires_at IS NULL OR a.expires_at > ?) ORDER BY a.pinned DESC, a.publish_at DESC`).all(req.user.id, t, t) });
}));
app.get('/api/announcements/:id', auth, H((req, res) => {
  const t = now();
  const a = db.prepare(`SELECT a.*, u.display_name AS author FROM announcements a LEFT JOIN users u ON u.id = a.created_by WHERE a.id = ?`).get(req.params.id);
  const staff = can(req.user, 'announcements.manage');
  if (!a || (!staff && (a.publish_at > t || (a.expires_at && a.expires_at <= t)))) fail(404, 'الإعلان غير موجود أو انتهت صلاحيته');
  db.prepare('INSERT OR IGNORE INTO announcement_reads(announcement_id, user_id, read_at) VALUES (?,?,?)').run(a.id, req.user.id, t);
  res.json({ announcement: a });
}));
app.get('/api/admin/announcements', perm('announcements.manage'), H((req, res) => {
  res.json({ rows: db.prepare(`SELECT a.*, u.display_name AS author, (SELECT COUNT(*) FROM announcement_reads r WHERE r.announcement_id = a.id) AS reads
      FROM announcements a LEFT JOIN users u ON u.id = a.created_by ORDER BY a.pinned DESC, a.publish_at DESC`).all() });
}));
function annInput(b) {
  const title = str(b.title, { min: 2, max: 150, name: 'العنوان' });
  const body = str(b.body, { min: 2, max: 10000, name: 'نص الإعلان' });
  const publish_at = date(b.publish_at, { optional: true, name: 'تاريخ النشر' }) || now();
  const expires_at = date(b.expires_at, { optional: true, name: 'تاريخ الانتهاء' });
  if (expires_at && expires_at <= publish_at) fail(400, 'تاريخ الانتهاء يجب أن يكون بعد تاريخ النشر');
  return { title, body, pinned: bool(b.pinned) ? 1 : 0, publish_at, expires_at };
}
app.post('/api/admin/announcements', perm('announcements.manage'), H((req, res) => {
  const a = annInput(req.body);
  const id = tx(() => {
    const r = db.prepare(`INSERT INTO announcements(title, body, pinned, publish_at, expires_at, created_by, created_at) VALUES (?,?,?,?,?,?,?)`)
      .run(a.title, a.body, a.pinned, a.publish_at, a.expires_at, req.user.id, now());
    const id = Number(r.lastInsertRowid);
    log(req.user.id, 'announcement_create', 'announcement', id, { title: a.title, publish_at: a.publish_at }, ip(req));
    return id;
  });
  C.runScheduler(); // ينشر الإشعارات فوراً إذا كان تاريخ النشر الآن
  res.json({ ok: true, id });
}));
app.put('/api/admin/announcements/:id', perm('announcements.manage'), H((req, res) => {
  const old = db.prepare('SELECT * FROM announcements WHERE id = ?').get(req.params.id);
  if (!old) fail(404, 'الإعلان غير موجود');
  const a = annInput(req.body);
  db.prepare(`UPDATE announcements SET title=?, body=?, pinned=?, publish_at=?, expires_at=?, updated_at=? WHERE id=?`)
    .run(a.title, a.body, a.pinned, a.publish_at, a.expires_at, now(), old.id);
  log(req.user.id, 'announcement_update', 'announcement', old.id, { title: a.title }, ip(req));
  C.runScheduler();
  res.json({ ok: true });
}));
app.post('/api/admin/announcements/:id/pin', perm('announcements.manage'), H((req, res) => {
  const a = db.prepare('SELECT * FROM announcements WHERE id = ?').get(req.params.id);
  if (!a) fail(404, 'الإعلان غير موجود');
  db.prepare('UPDATE announcements SET pinned = ? WHERE id = ?').run(a.pinned ? 0 : 1, a.id);
  log(req.user.id, a.pinned ? 'announcement_unpin' : 'announcement_pin', 'announcement', a.id, { title: a.title }, ip(req));
  res.json({ ok: true, pinned: !a.pinned });
}));
app.delete('/api/admin/announcements/:id', perm('announcements.manage'), H((req, res) => {
  const a = db.prepare('SELECT * FROM announcements WHERE id = ?').get(req.params.id);
  if (!a) fail(404, 'الإعلان غير موجود');
  const n = tx(() => {
    db.prepare('DELETE FROM announcements WHERE id = ?').run(a.id);
    // حذف إشعار هذا الإعلان من عند كل الأعضاء
    const n = Number(db.prepare(`DELETE FROM notifications WHERE type = 'announcement' AND link = ?`).run(`#/announcement/${a.id}`).changes);
    log(req.user.id, 'announcement_delete', 'announcement', a.id, { title: a.title, notifications_removed: n }, ip(req));
    return n;
  });
  res.json({ ok: true, notifications_removed: n });
}));

// =====================================================================
// الإشعارات
// =====================================================================
app.get('/api/notifications', auth, H((req, res) => {
  const p = page(req, 30);
  const where = req.query.unread === '1' ? 'AND is_read = 0' : '';
  res.json({
    rows: db.prepare(`SELECT * FROM notifications WHERE user_id = ? ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(req.user.id, p.limit, p.offset),
    total: db.prepare(`SELECT COUNT(*) c FROM notifications WHERE user_id = ? ${where}`).get(req.user.id).c,
    unread: db.prepare('SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND is_read = 0').get(req.user.id).c, ...p,
  });
}));
app.post('/api/notifications/:id/read', auth, H((req, res) => {
  const r = db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  if (!r.changes) fail(404, 'الإشعار غير موجود');
  res.json({ ok: true });
}));
app.post('/api/notifications/read-all', auth, H((req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0').run(req.user.id);
  res.json({ ok: true });
}));
app.delete('/api/notifications/:id', auth, H((req, res) => {
  const r = db.prepare('DELETE FROM notifications WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  if (!r.changes) fail(404, 'الإشعار غير موجود');
  res.json({ ok: true });
}));
app.delete('/api/notifications', auth, H((req, res) => {
  // read=1: حذف المقروءة فقط، وإلا حذف كل إشعاراتي
  const onlyRead = req.query.read === '1';
  const r = db.prepare(`DELETE FROM notifications WHERE user_id = ? ${onlyRead ? 'AND is_read = 1' : ''}`).run(req.user.id);
  res.json({ ok: true, deleted: Number(r.changes) });
}));

// =====================================================================
// طلبات النقاط
// =====================================================================
// الميزة متوقفة افتراضياً (طلب المالك). لإعادتها: متغير البيئة ENABLE_POINT_REQUESTS=1
const REQUESTS_FEATURE = process.env.ENABLE_POINT_REQUESTS === '1';
app.use(['/api/requests', '/api/admin/requests'], (req, res, next) =>
  REQUESTS_FEATURE ? next() : res.status(404).json({ error: 'ميزة طلب النقاط غير متاحة في هذا الموقع' }));
app.get('/api/requests/mine', auth, H((req, res) => {
  res.json({
    enabled: settingBool('requests_enabled'), max_points: settingInt('request_max_points'), daily_limit: settingInt('request_daily_limit'),
    rows: db.prepare(`SELECT r.*, v.display_name AS reviewer_name FROM point_requests r LEFT JOIN users v ON v.id = r.reviewer_id
      WHERE r.user_id = ? ORDER BY r.id DESC`).all(req.user.id),
  });
}));
app.post('/api/requests', auth, upload.single('proof'), H((req, res) => {
  if (!settingBool('requests_enabled')) fail(403, 'طلبات النقاط متوقفة حالياً من قبل الإدارة');
  const activity_type = str(req.body.activity_type, { min: 2, max: 80, name: 'نوع النشاط' });
  const description = str(req.body.description, { min: 5, max: 2000, name: 'وصف النشاط' });
  const max = settingInt('request_max_points') || 1e9;
  const requested_points = int(req.body.requested_points, { min: 1, max, name: 'عدد النقاط المطلوبة' });
  const lim = settingInt('request_daily_limit');
  const id = tx(() => {
    if (lim > 0) {
      const c = db.prepare('SELECT COUNT(*) c FROM point_requests WHERE user_id = ? AND created_at >= ?').get(req.user.id, C.periodStart('day')).c;
      if (c >= lim) fail(429, `وصلت للحد اليومي من الطلبات (${lim})`);
    }
    const r = db.prepare(`INSERT INTO point_requests(user_id, activity_type, description, requested_points, proof, created_at) VALUES (?,?,?,?,?,?)`)
      .run(req.user.id, activity_type, description, requested_points, fileUrl(req.file), now());
    const id = Number(r.lastInsertRowid);
    log(req.user.id, 'request_create', 'request', id, { activity_type, requested_points }, ip(req));
    // إشعار المسؤولين عن المراجعة
    for (const s of db.prepare(`SELECT * FROM users WHERE deleted = 0 AND status = 'active' AND role != 'MEMBER'`).all())
      if (can(s, 'requests.review')) notify(s.id, 'staff_request', 'طلب نقاط جديد', `${req.user.display_name}: ${activity_type} (${requested_points} نقطة)`, '#/admin/requests');
    return id;
  });
  res.json({ ok: true, id });
}));
app.get('/api/admin/requests', perm('requests.review'), H((req, res) => {
  const st = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : null;
  const p = page(req, 50);
  const where = st ? 'WHERE r.status = ?' : '';
  const args = st ? [st] : [];
  res.json({
    rows: db.prepare(`SELECT r.*, u.display_name, u.username, u.membership_no, u.avatar, u.balance, v.display_name AS reviewer_name
      FROM point_requests r JOIN users u ON u.id = r.user_id LEFT JOIN users v ON v.id = r.reviewer_id ${where}
      ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.id DESC LIMIT ? OFFSET ?`).all(...args, p.limit, p.offset),
    total: db.prepare(`SELECT COUNT(*) c FROM point_requests r ${where}`).get(...args).c,
    counts: Object.fromEntries(db.prepare('SELECT status, COUNT(*) c FROM point_requests GROUP BY status').all().map(r => [r.status, r.c])), ...p,
  });
}));
app.post('/api/admin/requests/:id/approve', perm('requests.review'), H((req, res) => {
  const result = tx(() => {
    const r = db.prepare('SELECT * FROM point_requests WHERE id = ?').get(req.params.id);
    if (!r) fail(404, 'الطلب غير موجود');
    if (r.status !== 'pending') fail(409, 'تمت مراجعة هذا الطلب مسبقاً — لا يمكن منح النقاط مرتين');
    if (r.user_id === req.user.id && req.user.role !== 'OWNER') fail(403, 'لا يمكنك مراجعة طلبك بنفسك');
    const points = int(req.body.points ?? r.requested_points, { min: 1, max: 1e9, name: 'النقاط الممنوحة' });
    const upd = db.prepare(`UPDATE point_requests SET status='approved', awarded_points=?, reviewer_id=?, reviewed_at=? WHERE id=? AND status='pending'`)
      .run(points, req.user.id, now(), r.id);
    if (!upd.changes) fail(409, 'تمت مراجعة هذا الطلب مسبقاً');
    const t = C.applyPoints({ userId: r.user_id, type: 'add', amount: points, reason: `طلب نقاط #${r.id}: ${r.activity_type}`, actor: req.user, source: 'request', refId: r.id, ip: ip(req) });
    db.prepare('UPDATE point_requests SET transaction_id = ? WHERE id = ?').run(t.id, r.id);
    log(req.user.id, 'request_approve', 'request', r.id, { user_id: r.user_id, requested: r.requested_points, awarded: points }, ip(req));
    notify(r.user_id, 'request_approved', 'تم قبول طلب نقاطك ✅', `${r.activity_type} — حصلت على ${points} نقطة`, '#/requests');
    return { tx: t };
  });
  res.json({ ok: true, ...result });
}));
app.post('/api/admin/requests/:id/reject', perm('requests.review'), H((req, res) => {
  const reason = str(req.body.reason, { min: 3, max: 500, name: 'سبب الرفض' });
  tx(() => {
    const r = db.prepare('SELECT * FROM point_requests WHERE id = ?').get(req.params.id);
    if (!r) fail(404, 'الطلب غير موجود');
    if (r.status !== 'pending') fail(409, 'تمت مراجعة هذا الطلب مسبقاً');
    if (r.user_id === req.user.id && req.user.role !== 'OWNER') fail(403, 'لا يمكنك مراجعة طلبك بنفسك');
    db.prepare(`UPDATE point_requests SET status='rejected', reject_reason=?, reviewer_id=?, reviewed_at=? WHERE id=? AND status='pending'`).run(reason, req.user.id, now(), r.id);
    log(req.user.id, 'request_reject', 'request', r.id, { user_id: r.user_id, reason }, ip(req));
    notify(r.user_id, 'request_rejected', 'تم رفض طلب نقاطك ❌', `${r.activity_type} — السبب: ${reason}`, '#/requests');
  });
  res.json({ ok: true });
}));

// =====================================================================
// النقاط (إدارة)
// =====================================================================
app.post('/api/admin/points', perm('points.manage'), H((req, res) => {
  if (!bool(req.body.confirm)) fail(400, 'يجب تأكيد العملية');
  const userId = int(req.body.user_id, { min: 1, name: 'العضو' });
  const target = db.prepare('SELECT * FROM users WHERE id = ? AND deleted = 0').get(userId);
  if (!target) fail(404, 'العضو غير موجود');
  const t = C.applyPoints({ userId, type: req.body.type, amount: req.body.amount, reason: req.body.reason, actor: req.user, ip: ip(req) });
  res.json({ ok: true, tx: t, rank: C.rankOf(userId) });
}));
app.post('/api/admin/points/:id/reverse', perm('points.reverse'), H((req, res) => {
  const t = C.reverseTransaction({ txId: int(req.params.id, { min: 1 }), reason: req.body.reason, actor: req.user, ip: ip(req) });
  res.json({ ok: true, tx: t });
}));
function txQuery(req) {
  const w = []; const a = [];
  if (req.query.user_id) { w.push('t.user_id = ?'); a.push(Number(req.query.user_id)); }
  if (req.query.actor_id) { w.push('t.actor_id = ?'); a.push(Number(req.query.actor_id)); }
  if (['add', 'deduct', 'reversal'].includes(req.query.type)) { w.push('t.type = ?'); a.push(req.query.type); }
  if (req.query.source) { w.push('t.source = ?'); a.push(String(req.query.source)); }
  if (req.query.q) { w.push('(u.display_name LIKE ? OR u.username LIKE ? OR u.membership_no LIKE ? OR t.reason LIKE ?)'); const q = `%${req.query.q}%`; a.push(q, q, q, q); }
  if (req.query.from) { w.push('t.created_at >= ?'); a.push(date(req.query.from)); }
  if (req.query.to) { w.push('t.created_at < ?'); a.push(new Date(new Date(req.query.to).getTime() + 864e5).toISOString()); }
  return { where: w.length ? 'WHERE ' + w.join(' AND ') : '', args: a };
}
const TX_SELECT = `SELECT t.*, u.display_name, u.username, u.membership_no, a.display_name AS actor_name, a.username AS actor_username,
    (SELECT r.id FROM point_transactions r WHERE r.reverses_id = t.id) AS reversed_by
  FROM point_transactions t JOIN users u ON u.id = t.user_id JOIN users a ON a.id = t.actor_id`;
app.get('/api/admin/transactions', perm('points.log'), H((req, res) => {
  const p = page(req, 50); const { where, args } = txQuery(req);
  res.json({
    rows: db.prepare(`${TX_SELECT} ${where} ORDER BY t.id DESC LIMIT ? OFFSET ?`).all(...args, p.limit, p.offset),
    total: db.prepare(`SELECT COUNT(*) c FROM point_transactions t JOIN users u ON u.id = t.user_id ${where}`).get(...args).c, ...p,
  });
}));

// =====================================================================
// الأعضاء (إدارة)
// =====================================================================
app.get('/api/admin/members', perm('members.view'), H((req, res) => {
  const p = page(req, 50);
  const w = ['u.deleted = 0']; const a = [];
  if (req.query.q) { w.push('(u.display_name LIKE ? OR u.username LIKE ? OR u.membership_no LIKE ? OR CAST(u.id AS TEXT) = ?)'); const q = `%${req.query.q}%`; a.push(q, q, q, String(req.query.q).replace(/\D/g, '')); }
  if (['active', 'banned', 'suspended'].includes(req.query.status)) { w.push('u.status = ?'); a.push(req.query.status); }
  if (C.ROLE_LABELS[req.query.role]) { w.push('u.role = ?'); a.push(req.query.role); }
  if (req.query.min !== undefined && req.query.min !== '') { w.push('u.balance >= ?'); a.push(Number(req.query.min)); }
  if (req.query.max !== undefined && req.query.max !== '') { w.push('u.balance <= ?'); a.push(Number(req.query.max)); }
  if (req.query.level_id) { w.push('u.level_id = ?'); a.push(Number(req.query.level_id)); }
  const order = ({ points: 'u.balance DESC, u.id ASC', points_asc: 'u.balance ASC, u.id ASC', newest: 'u.created_at DESC', oldest: 'u.created_at ASC', name: 'u.display_name ASC', seen: 'u.last_seen DESC' })[req.query.sort] || 'u.created_at DESC';
  const where = 'WHERE ' + w.join(' AND ');
  res.json({
    rows: db.prepare(`SELECT u.*, l.name AS level_name, l.color AS level_color FROM users u LEFT JOIN levels l ON l.id = u.level_id ${where} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...a, p.limit, p.offset).map(u => ({ ...publicUser(u), level_name: u.level_name, level_color: u.level_color })),
    total: db.prepare(`SELECT COUNT(*) c FROM users u ${where}`).get(...a).c, ...p,
  });
}));
app.get('/api/admin/members/lookup', perm('members.view', 'points.manage'), H((req, res) => {
  const q = `%${req.query.q || ''}%`;
  res.json({ rows: db.prepare(`SELECT id, membership_no, username, display_name, avatar, balance, status, role FROM users
     WHERE deleted = 0 AND (display_name LIKE ? OR username LIKE ? OR membership_no LIKE ?) ORDER BY display_name LIMIT 15`).all(q, q, q) });
}));
app.post('/api/admin/members', perm('members.create'), upload.single('avatar'), H((req, res) => {
  const u = tx(() => {
    const u = insertUser({ username: req.body.username, display_name: req.body.display_name, password: req.body.password,
      created_by: req.user.id, avatar: fileUrl(req.file), must_change: bool(req.body.must_change_password) ? 1 : 0 });
    log(req.user.id, 'member_create', 'user', u.id, { username: u.username, display_name: u.display_name }, ip(req));
    return u;
  });
  res.json({ ok: true, user: publicUser(u) });
}));
app.get('/api/admin/members/:id', perm('members.view'), H((req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u || u.deleted) fail(404, 'العضو غير موجود');
  const id = u.id;
  res.json({
    user: publicUser(u), rank: C.rankOf(id), permissions: C.permissionsOf(u),
    created_by: u.created_by ? db.prepare('SELECT id, display_name FROM users WHERE id = ?').get(u.created_by) : null,
    transactions: db.prepare(`${TX_SELECT} WHERE t.user_id = ? ORDER BY t.id DESC LIMIT 200`).all(id),
    requests: db.prepare(`SELECT r.*, v.display_name AS reviewer_name FROM point_requests r LEFT JOIN users v ON v.id = r.reviewer_id WHERE r.user_id = ? ORDER BY r.id DESC`).all(id),
    activity: db.prepare(`SELECT l.*, a.display_name AS actor_name FROM activity_log l LEFT JOIN users a ON a.id = l.actor_id
       WHERE l.actor_id = ? OR (l.target_type = 'user' AND l.target_id = ?) ORDER BY l.id DESC LIMIT 200`).all(id, id),
    contests: db.prepare(`SELECT e.*, c.title, c.status AS contest_status, w.rank AS win_rank FROM contest_entries e JOIN contests c ON c.id = e.contest_id
       LEFT JOIN contest_winners w ON w.contest_id = e.contest_id AND w.user_id = e.user_id WHERE e.user_id = ? ORDER BY e.id DESC`).all(id),
    contest_wins: db.prepare(`SELECT w.*, c.title, c.prize_type, c.prize_value FROM contest_winners w JOIN contests c ON c.id = w.contest_id WHERE w.user_id = ? ORDER BY w.id DESC`).all(id),
    rewards: db.prepare(`SELECT w.*, p.title, p.currency, s.display_name AS selected_by_name, d.display_name AS delivered_by_name FROM reward_winners w
       JOIN reward_periods p ON p.id = w.period_id JOIN users s ON s.id = w.selected_by LEFT JOIN users d ON d.id = w.delivered_by WHERE w.user_id = ? ORDER BY w.id DESC`).all(id),
    sessions: db.prepare('SELECT created_at, expires_at, ip FROM sessions WHERE user_id = ? ORDER BY created_at DESC').all(id).length,
  });
}));
app.put('/api/admin/members/:id', perm('members.edit'), upload.single('avatar'), H((req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  C.assertCanManageUser(req.user, u);
  const display_name = str(req.body.display_name, { min: 2, max: 40, name: 'الاسم الظاهر' });
  const bio = str(req.body.bio, { max: 300, optional: true, name: 'النبذة' });
  let username = u.username;
  if (req.body.username && req.body.username !== u.username) {
    if (!USERNAME_RE.test(req.body.username)) fail(400, 'اسم المستخدم: 3-30 حرفاً إنجليزياً أو أرقام أو _ .');
    if (db.prepare('SELECT 1 FROM users WHERE username = ? AND id != ?').get(req.body.username, u.id)) fail(409, 'اسم المستخدم مستخدم مسبقاً');
    username = req.body.username;
  }
  const avatar = req.file ? fileUrl(req.file) : (bool(req.body.remove_avatar) ? null : u.avatar);
  db.prepare('UPDATE users SET username=?, display_name=?, bio=?, avatar=? WHERE id=?').run(username, display_name, bio, avatar, u.id);
  const changes = {};
  if (username !== u.username) changes.username = [u.username, username];
  if (display_name !== u.display_name) changes.display_name = [u.display_name, display_name];
  if (bio !== u.bio) changes.bio = 'changed';
  if (avatar !== u.avatar) changes.avatar = 'changed';
  log(req.user.id, 'member_update', 'user', u.id, changes, ip(req));
  res.json({ ok: true });
}));
app.post('/api/admin/members/:id/status', perm('members.status'), H((req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  C.assertCanManageUser(req.user, u);
  if (u.id === req.user.id) fail(400, 'لا يمكنك تغيير حالة حسابك بنفسك');
  const status = req.body.status;
  if (!['active', 'banned', 'suspended'].includes(status)) fail(400, 'حالة غير صالحة');
  const reason = status === 'active' ? null : str(req.body.reason, { min: 3, max: 300, name: 'السبب' });
  tx(() => {
    db.prepare('UPDATE users SET status = ?, status_reason = ? WHERE id = ?').run(status, reason, u.id);
    if (status !== 'active') { db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id); push.removeUser(u.id); }
    log(req.user.id, status === 'active' ? 'member_activate' : status === 'banned' ? 'member_ban' : 'member_suspend', 'user', u.id, { from: u.status, to: status, reason }, ip(req));
  });
  res.json({ ok: true });
}));
app.post('/api/admin/members/:id/reset-password', perm('members.reset_password'), H((req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  C.assertCanManageUser(req.user, u);
  let pw = req.body.password ? String(req.body.password) : crypto.randomBytes(6).toString('base64').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 10);
  if (pw.length < 6) fail(400, 'كلمة المرور يجب أن تكون 6 أحرف على الأقل');
  tx(() => {
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(bcrypt.hashSync(pw, 10), u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    log(req.user.id, 'member_reset_password', 'user', u.id, null, ip(req));
  });
  res.json({ ok: true, password: pw });
}));
app.delete('/api/admin/members/:id', perm('members.delete'), H((req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  C.assertCanManageUser(req.user, u);
  if (u.id === req.user.id) fail(400, 'لا يمكنك حذف حسابك');
  if (u.role === 'OWNER') fail(403, 'لا يمكن حذف حساب المالك');
  tx(() => {
    // حذف ناعم: يبقى سجل النقاط والعمليات محفوظاً للتدقيق
    db.prepare(`UPDATE users SET deleted = 1, status = 'banned', status_reason = 'محذوف', username = ?, role = 'MEMBER', permissions = NULL WHERE id = ?`)
      .run(`deleted_${u.id}_${u.username}`, u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    push.removeUser(u.id);
    log(req.user.id, 'member_delete', 'user', u.id, { username: u.username, display_name: u.display_name, balance: u.balance }, ip(req));
  });
  res.json({ ok: true });
}));

// =====================================================================
// المشرفون والصلاحيات (OWNER فقط)
// =====================================================================
app.get('/api/admin/permissions', perm('members.view'), H((req, res) => {
  res.json({ permissions: C.PERMISSIONS, roles: C.ROLE_LABELS, defaults: C.ROLE_DEFAULTS, owner_only: C.OWNER_ONLY });
}));
app.get('/api/admin/staff', ownerOnly, H((req, res) => {
  res.json({ rows: db.prepare(`SELECT * FROM users WHERE deleted = 0 AND role != 'MEMBER' ORDER BY CASE role WHEN 'OWNER' THEN 0 ELSE 1 END, display_name`).all()
    .map(u => ({ ...publicUser(u), permissions: C.permissionsOf(u), custom: !!u.permissions,
      actions: db.prepare(`SELECT COUNT(*) c FROM activity_log WHERE actor_id = ?`).get(u.id).c })) });
}));
app.post('/api/admin/staff/:id', ownerOnly, H((req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ? AND deleted = 0').get(req.params.id);
  if (!u) fail(404, 'العضو غير موجود');
  if (u.role === 'OWNER') fail(403, 'لا يمكن تغيير صلاحيات المالك');
  const role = req.body.role;
  if (!['ADMIN', 'MODERATOR', 'POINTS_MANAGER', 'MEMBER'].includes(role)) fail(400, 'دور غير صالح');
  let permissions = null;
  if (role !== 'MEMBER' && Array.isArray(req.body.permissions)) {
    const list = [...new Set(req.body.permissions.filter(p => C.PERMISSIONS[p]))];
    const def = [...C.ROLE_DEFAULTS[role]].sort().join(',');
    permissions = list.slice().sort().join(',') === def ? null : JSON.stringify(list);
  }
  tx(() => {
    db.prepare('UPDATE users SET role = ?, permissions = ? WHERE id = ?').run(role, permissions, u.id);
    log(req.user.id, 'staff_permissions_update', 'user', u.id, {
      role_from: u.role, role_to: role,
      permissions: role === 'MEMBER' ? [] : C.permissionsOf({ role, permissions }),
    }, ip(req));
    if (u.role !== role) notify(u.id, 'role_change', 'تم تغيير دورك', `دورك الآن: ${C.ROLE_LABELS[role]}`, '#/home');
  });
  res.json({ ok: true });
}));
app.post('/api/admin/staff', ownerOnly, H((req, res) => {
  // إنشاء مشرف جديد مباشرة
  const role = req.body.role;
  if (!['ADMIN', 'MODERATOR', 'POINTS_MANAGER'].includes(role)) fail(400, 'دور غير صالح');
  const perms = Array.isArray(req.body.permissions) ? JSON.stringify([...new Set(req.body.permissions.filter(p => C.PERMISSIONS[p]))]) : null;
  const u = tx(() => {
    const u = insertUser({ username: req.body.username, display_name: req.body.display_name, password: req.body.password, role, permissions: perms, created_by: req.user.id, must_change: 1 });
    log(req.user.id, 'staff_create', 'user', u.id, { username: u.username, role, permissions: C.permissionsOf(u) }, ip(req));
    return u;
  });
  res.json({ ok: true, user: publicUser(u) });
}));

// =====================================================================
// إشعارات الجوال (Web Push)
// =====================================================================
app.get('/api/push/key', auth, H((req, res) => res.json({ key: push.PUBLIC_KEY(), devices: push.devicesOf(req.user.id) })));
app.post('/api/push/subscribe', auth, H((req, res) => {
  if (!push.subscribe(req.user.id, req.body, req.get('user-agent'))) fail(400, 'بيانات اشتراك الإشعارات غير صالحة');
  log(req.user.id, 'push_subscribe', 'user', req.user.id, { ua: String(req.get('user-agent') || '').slice(0, 120) }, ip(req));
  res.json({ ok: true, devices: push.devicesOf(req.user.id) });
}));
app.post('/api/push/unsubscribe', auth, H((req, res) => {
  push.unsubscribe(req.user.id, req.body.endpoint);
  res.json({ ok: true, devices: push.devicesOf(req.user.id) });
}));
app.post('/api/push/test', auth, H((req, res) => {
  if (!push.devicesOf(req.user.id)) fail(400, 'إشعارات الجوال غير مفعّلة على أي جهاز لحسابك');
  notify(req.user.id, 'test', '🔔 إشعار تجريبي', 'إذا وصلك هذا على جوالك فالإشعارات تعمل بنجاح', '#/notifications');
  res.json({ ok: true });
}));

// ---- إرسال إشعار يدوي من الإدارة
app.get('/api/admin/broadcasts', perm('notifications.send'), H((req, res) => {
  res.json({
    rows: db.prepare(`SELECT b.*, s.display_name AS sender_name, t.display_name AS target_name, d.display_name AS deleted_by_name
      FROM broadcasts b JOIN users s ON s.id = b.sender_id LEFT JOIN users t ON t.id = b.target_user_id LEFT JOIN users d ON d.id = b.deleted_by
      ORDER BY b.id DESC LIMIT 100`).all(),
    reach: db.prepare(`SELECT COUNT(DISTINCT p.user_id) AS users, COUNT(*) AS devices FROM push_subscriptions p JOIN users u ON u.id = p.user_id WHERE u.deleted = 0 AND u.status = 'active'`).get(),
    members: db.prepare(`SELECT COUNT(*) c FROM users WHERE deleted = 0 AND status = 'active'`).get().c,
  });
}));
app.post('/api/admin/broadcasts', perm('notifications.send'), H((req, res) => {
  const title = str(req.body.title, { min: 2, max: 80, name: 'عنوان الإشعار' });
  const body = str(req.body.body, { max: 300, optional: true, name: 'نص الإشعار' });
  const LINKS = ['', '#/home', '#/announcements', '#/contests', '#/leaderboard', '#/rewards', '#/my-points', '#/notifications'];
  let link = String(req.body.link || '');
  if (/^#\/(announcement|contest)\/\d+$/.test(link)) { /* رابط لإعلان أو مسابقة محددة */ } else if (!LINKS.includes(link)) fail(400, 'رابط غير صالح');
  const target = req.body.target === 'user' ? 'user' : 'all';
  const result = tx(() => {
    let targetId = null;
    if (target === 'user') {
      targetId = int(req.body.user_id, { min: 1, name: 'العضو' });
      const u = db.prepare(`SELECT * FROM users WHERE id = ? AND deleted = 0 AND status = 'active'`).get(targetId);
      if (!u) fail(404, 'العضو غير موجود أو حسابه غير نشط');
    }
    const bid = Number(db.prepare('INSERT INTO broadcasts(title, body, link, target_user_id, sender_id, created_at) VALUES (?,?,?,?,?,?)')
      .run(title, body, link || null, targetId, req.user.id, now()).lastInsertRowid);
    const r = db.prepare(`INSERT INTO notifications(user_id, type, title, body, link, created_at, batch_id)
      SELECT id, 'broadcast', ?, ?, ?, ?, ? FROM users WHERE deleted = 0 AND status = 'active' ${target === 'user' ? 'AND id = ?' : ''}`)
      .run(...[title, body, link || null, now(), bid, ...(targetId ? [targetId] : [])]);
    const n = Number(r.changes), last = Number(r.lastInsertRowid);
    db.prepare('UPDATE broadcasts SET recipients = ? WHERE id = ?').run(n, bid);
    if (n) push.enqueue(last - n + 1, last);
    log(req.user.id, 'notification_send', 'broadcast', bid, { title, target, user_id: targetId, recipients: n }, ip(req));
    return { id: bid, recipients: n };
  });
  res.json({ ok: true, ...result });
}));
app.delete('/api/admin/broadcasts/:id', perm('notifications.send'), H((req, res) => {
  const b = db.prepare('SELECT * FROM broadcasts WHERE id = ?').get(req.params.id);
  if (!b) fail(404, 'الإشعار غير موجود');
  if (b.deleted_at) fail(409, 'تم حذف هذا الإشعار مسبقاً');
  const n = tx(() => {
    const n = Number(db.prepare('DELETE FROM notifications WHERE batch_id = ?').run(b.id).changes);
    db.prepare('UPDATE broadcasts SET deleted_by = ?, deleted_at = ? WHERE id = ?').run(req.user.id, now(), b.id);
    log(req.user.id, 'notification_delete', 'broadcast', b.id, { title: b.title, removed: n }, ip(req));
    return n;
  });
  res.json({ ok: true, removed: n });
}));

// =====================================================================
// المستويات (OWNER)
// =====================================================================
function levelInput(b) {
  return {
    name: str(b.name, { min: 1, max: 40, name: 'اسم المستوى' }),
    min_points: int(b.min_points, { min: 0, max: 1e9, name: 'النقاط المطلوبة' }),
    sort_order: int(b.sort_order ?? 0, { min: 0, max: 10000, name: 'الترتيب' }),
    color: /^#[0-9a-fA-F]{6}$/.test(b.color || '') ? b.color : '#c9a227',
  };
}
app.post('/api/admin/levels', ownerOnly, H((req, res) => {
  const l = levelInput(req.body);
  if (db.prepare('SELECT 1 FROM levels WHERE min_points = ?').get(l.min_points)) fail(409, 'يوجد مستوى آخر بنفس عدد النقاط');
  const id = tx(() => {
    const id = Number(db.prepare('INSERT INTO levels(name, min_points, sort_order, color, created_at) VALUES (?,?,?,?,?)').run(l.name, l.min_points, l.sort_order, l.color, now()).lastInsertRowid);
    log(req.user.id, 'level_create', 'level', id, l, ip(req));
    for (const u of db.prepare('SELECT id FROM users WHERE deleted = 0').all()) C.refreshLevel(u.id);
    return id;
  });
  res.json({ ok: true, id });
}));
app.put('/api/admin/levels/:id', ownerOnly, H((req, res) => {
  const old = db.prepare('SELECT * FROM levels WHERE id = ?').get(req.params.id);
  if (!old) fail(404, 'المستوى غير موجود');
  const l = levelInput(req.body);
  if (db.prepare('SELECT 1 FROM levels WHERE min_points = ? AND id != ?').get(l.min_points, old.id)) fail(409, 'يوجد مستوى آخر بنفس عدد النقاط');
  tx(() => {
    db.prepare('UPDATE levels SET name=?, min_points=?, sort_order=?, color=? WHERE id=?').run(l.name, l.min_points, l.sort_order, l.color, old.id);
    log(req.user.id, 'level_update', 'level', old.id, { from: old, to: l }, ip(req));
    for (const u of db.prepare('SELECT id FROM users WHERE deleted = 0').all()) C.refreshLevel(u.id);
  });
  res.json({ ok: true });
}));
app.delete('/api/admin/levels/:id', ownerOnly, H((req, res) => {
  const old = db.prepare('SELECT * FROM levels WHERE id = ?').get(req.params.id);
  if (!old) fail(404, 'المستوى غير موجود');
  tx(() => {
    db.prepare('UPDATE users SET level_id = NULL WHERE level_id = ?').run(old.id);
    db.prepare('DELETE FROM levels WHERE id = ?').run(old.id);
    log(req.user.id, 'level_delete', 'level', old.id, old, ip(req));
    for (const u of db.prepare('SELECT id FROM users WHERE deleted = 0').all()) C.refreshLevel(u.id);
  });
  res.json({ ok: true });
}));

// =====================================================================
// المسابقات
// =====================================================================
const CONTEST_SELECT = `SELECT c.*, u.display_name AS creator_name,
   (SELECT COUNT(*) FROM contest_entries e WHERE e.contest_id = c.id) AS entries_count,
   (SELECT COUNT(*) FROM contest_entries e WHERE e.contest_id = c.id AND e.status = 'accepted') AS accepted_count,
   (SELECT COUNT(*) FROM contest_winners w WHERE w.contest_id = c.id) AS winners_selected
  FROM contests c LEFT JOIN users u ON u.id = c.created_by`;
const winnersOf = (cid) => db.prepare(`SELECT w.*, u.display_name, u.username, u.avatar, u.membership_no, s.display_name AS selected_by_name, d.display_name AS delivered_by_name
  FROM contest_winners w JOIN users u ON u.id = w.user_id JOIN users s ON s.id = w.selected_by LEFT JOIN users d ON d.id = w.delivered_by
  WHERE w.contest_id = ? ORDER BY w.rank`).all(cid);

app.get('/api/contests', auth, H((req, res) => {
  const rows = db.prepare(`${CONTEST_SELECT} WHERE c.status != 'draft' ORDER BY CASE c.status WHEN 'open' THEN 0 WHEN 'closed' THEN 1 ELSE 2 END, c.start_at DESC`).all();
  const mine = Object.fromEntries(db.prepare('SELECT contest_id, status FROM contest_entries WHERE user_id = ?').all(req.user.id).map(r => [r.contest_id, r.status]));
  res.json({ enabled: settingBool('contests_enabled'), rows: rows.map(c => ({ ...c, my_entry: mine[c.id] || null })) });
}));
app.get('/api/contests/:id', auth, H((req, res) => {
  const c = db.prepare(`${CONTEST_SELECT} WHERE c.id = ?`).get(req.params.id);
  if (!c || (c.status === 'draft' && !can(req.user, 'contests.manage'))) fail(404, 'المسابقة غير موجودة');
  res.json({ contest: c, my_entry: db.prepare('SELECT * FROM contest_entries WHERE contest_id = ? AND user_id = ?').get(c.id, req.user.id) || null, winners: winnersOf(c.id) });
}));
app.post('/api/contests/:id/join', auth, upload.single('proof'), H((req, res) => {
  if (!settingBool('contests_enabled')) fail(403, 'المسابقات متوقفة حالياً');
  const c = db.prepare('SELECT * FROM contests WHERE id = ?').get(req.params.id);
  if (!c || c.status === 'draft') fail(404, 'المسابقة غير موجودة');
  const t = now();
  if (c.status !== 'open') fail(400, 'المسابقة ليست مفتوحة للمشاركة');
  if (c.start_at > t) fail(400, 'لم تبدأ المسابقة بعد');
  if (c.end_at <= t) fail(400, 'انتهى وقت المشاركة في هذه المسابقة');
  if (!bool(req.body.accept_terms)) fail(400, 'يجب الموافقة على شروط المشاركة');
  if (db.prepare('SELECT 1 FROM contest_entries WHERE contest_id = ? AND user_id = ?').get(c.id, req.user.id)) fail(409, 'أنت مشارك بالفعل في هذه المسابقة');
  const note = str(req.body.note, { max: 1000, optional: true, name: 'الملاحظة' });
  const autoAccept = !settingBool('contest_require_entry_approval');
  const id = tx(() => {
    const id = Number(db.prepare(`INSERT INTO contest_entries(contest_id, user_id, note, proof, status, created_at) VALUES (?,?,?,?,?,?)`)
      .run(c.id, req.user.id, note, fileUrl(req.file), autoAccept ? 'accepted' : 'pending', t).lastInsertRowid);
    log(req.user.id, 'contest_join', 'contest', c.id, { entry: id, title: c.title }, ip(req));
    return id;
  });
  res.json({ ok: true, id, status: autoAccept ? 'accepted' : 'pending' });
}));

// ---- إدارة المسابقات
function contestInput(b, file, old) {
  const o = {
    title: str(b.title, { min: 2, max: 150, name: 'اسم المسابقة' }),
    description: str(b.description, { max: 5000, optional: true, name: 'الوصف' }) || '',
    terms: str(b.terms, { max: 5000, optional: true, name: 'الشروط' }) || '',
    start_at: date(b.start_at, { name: 'تاريخ البداية' }),
    end_at: date(b.end_at, { name: 'تاريخ النهاية' }),
    winners_count: int(b.winners_count ?? 1, { min: 1, max: 100, name: 'عدد الفائزين' }),
    prize_type: str(b.prize_type, { max: 100, optional: true, name: 'نوع الجائزة' }) || '',
    prize_value: str(b.prize_value, { max: 100, optional: true, name: 'قيمة الجائزة' }) || '',
    bonus_points: int(b.bonus_points || 0, { min: 0, max: 1e7, name: 'النقاط الإضافية' }),
    status: ['draft', 'open', 'closed', 'finished'].includes(b.status) ? b.status : 'draft',
    image: file ? fileUrl(file) : (bool(b.remove_image) ? null : (old ? old.image : null)),
  };
  if (o.end_at <= o.start_at) fail(400, 'تاريخ النهاية يجب أن يكون بعد تاريخ البداية');
  return o;
}
app.get('/api/admin/contests', perm('contests.manage', 'contests.entries', 'contests.winners'), H((req, res) => {
  res.json({ rows: db.prepare(`${CONTEST_SELECT} ORDER BY c.id DESC`).all() });
}));
app.post('/api/admin/contests', perm('contests.manage'), upload.single('image'), H((req, res) => {
  const o = contestInput(req.body, req.file);
  if (o.status === 'finished') fail(400, 'لا يمكن إنشاء مسابقة منتهية');
  const id = tx(() => {
    const id = Number(db.prepare(`INSERT INTO contests(title, description, image, start_at, end_at, terms, winners_count, prize_type, prize_value, bonus_points, status, created_by, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(o.title, o.description, o.image, o.start_at, o.end_at, o.terms, o.winners_count, o.prize_type, o.prize_value, o.bonus_points, o.status, req.user.id, now()).lastInsertRowid);
    log(req.user.id, 'contest_create', 'contest', id, { title: o.title, status: o.status, start: o.start_at, end: o.end_at }, ip(req));
    return id;
  });
  C.runScheduler();
  res.json({ ok: true, id });
}));
app.put('/api/admin/contests/:id', perm('contests.manage'), upload.single('image'), H((req, res) => {
  const old = db.prepare('SELECT * FROM contests WHERE id = ?').get(req.params.id);
  if (!old) fail(404, 'المسابقة غير موجودة');
  if (old.status === 'finished') fail(400, 'لا يمكن تعديل مسابقة منتهية');
  const o = contestInput(req.body, req.file, old);
  if (o.status === 'finished') fail(400, 'استخدم زر "إنهاء المسابقة" لإنهائها');
  const w = db.prepare('SELECT COUNT(*) c FROM contest_winners WHERE contest_id = ?').get(old.id).c;
  if (o.winners_count < w) fail(400, `تم اختيار ${w} فائزين بالفعل`);
  db.prepare(`UPDATE contests SET title=?, description=?, image=?, start_at=?, end_at=?, terms=?, winners_count=?, prize_type=?, prize_value=?, bonus_points=?, status=? WHERE id=?`)
    .run(o.title, o.description, o.image, o.start_at, o.end_at, o.terms, o.winners_count, o.prize_type, o.prize_value, o.bonus_points, o.status, old.id);
  log(req.user.id, 'contest_update', 'contest', old.id, { title: o.title, status_from: old.status, status_to: o.status }, ip(req));
  C.runScheduler();
  res.json({ ok: true });
}));
app.delete('/api/admin/contests/:id', perm('contests.manage'), H((req, res) => {
  const c = db.prepare('SELECT * FROM contests WHERE id = ?').get(req.params.id);
  if (!c) fail(404, 'المسابقة غير موجودة');
  if (db.prepare('SELECT 1 FROM contest_entries WHERE contest_id = ?').get(c.id)) fail(400, 'لا يمكن حذف مسابقة لديها مشاركات — يمكنك إغلاقها أو إنهاؤها');
  tx(() => {
    db.prepare('DELETE FROM contests WHERE id = ?').run(c.id);
    const n = Number(db.prepare(`DELETE FROM notifications WHERE type = 'contest_start' AND link = ?`).run(`#/contest/${c.id}`).changes);
    log(req.user.id, 'contest_delete', 'contest', c.id, { title: c.title, notifications_removed: n }, ip(req));
  });
  res.json({ ok: true });
}));
app.get('/api/admin/contests/:id/entries', perm('contests.manage', 'contests.entries', 'contests.winners'), H((req, res) => {
  const c = db.prepare(`${CONTEST_SELECT} WHERE c.id = ?`).get(req.params.id);
  if (!c) fail(404, 'المسابقة غير موجودة');
  res.json({
    contest: c, winners: winnersOf(c.id),
    rows: db.prepare(`SELECT e.*, u.display_name, u.username, u.membership_no, u.avatar, u.balance, v.display_name AS reviewer_name,
       (SELECT w.rank FROM contest_winners w WHERE w.contest_id = e.contest_id AND w.user_id = e.user_id) AS win_rank
       FROM contest_entries e JOIN users u ON u.id = e.user_id LEFT JOIN users v ON v.id = e.reviewer_id WHERE e.contest_id = ? ORDER BY e.id`).all(c.id),
  });
}));
app.post('/api/admin/entries/:id/review', perm('contests.entries'), H((req, res) => {
  const e = db.prepare('SELECT * FROM contest_entries WHERE id = ?').get(req.params.id);
  if (!e) fail(404, 'المشاركة غير موجودة');
  const status = req.body.status;
  if (!['accepted', 'rejected'].includes(status)) fail(400, 'حالة غير صالحة');
  if (db.prepare('SELECT 1 FROM contest_winners WHERE contest_id = ? AND user_id = ?').get(e.contest_id, e.user_id)) fail(400, 'لا يمكن تغيير مشاركة فائز');
  const note = status === 'rejected' ? str(req.body.note, { min: 3, max: 500, name: 'سبب الرفض' }) : str(req.body.note, { max: 500, optional: true });
  const c = db.prepare('SELECT * FROM contests WHERE id = ?').get(e.contest_id);
  tx(() => {
    db.prepare('UPDATE contest_entries SET status=?, review_note=?, reviewer_id=?, reviewed_at=? WHERE id=?').run(status, note, req.user.id, now(), e.id);
    log(req.user.id, status === 'accepted' ? 'contest_entry_accept' : 'contest_entry_reject', 'contest', e.contest_id, { entry: e.id, user_id: e.user_id, note }, ip(req));
    notify(e.user_id, 'contest_entry', status === 'accepted' ? 'تم قبول مشاركتك' : 'تم رفض مشاركتك',
      `${c.title}${note ? ' — ' + note : ''}`, `#/contest/${c.id}`);
  });
  res.json({ ok: true });
}));
app.post('/api/admin/contests/:id/winners', perm('contests.winners'), H((req, res) => {
  const ids = Array.isArray(req.body.user_ids) ? req.body.user_ids.map(Number) : [];
  if (!ids.length) fail(400, 'اختر فائزاً واحداً على الأقل');
  if (new Set(ids).size !== ids.length) fail(400, 'لا يمكن تكرار نفس العضو');
  const result = tx(() => {
    const c = db.prepare('SELECT * FROM contests WHERE id = ?').get(req.params.id);
    if (!c) fail(404, 'المسابقة غير موجودة');
    if (c.status === 'draft') fail(400, 'المسابقة ما زالت مسودة');
    if (c.status === 'finished') fail(400, 'المسابقة منتهية ولا يمكن إضافة فائزين');
    const existing = db.prepare('SELECT * FROM contest_winners WHERE contest_id = ?').all(c.id);
    if (existing.length + ids.length > c.winners_count) fail(400, `عدد الفائزين المحدد للمسابقة ${c.winners_count} (تم اختيار ${existing.length})`);
    let rank = existing.reduce((m, w) => Math.max(m, w.rank), 0);
    const added = [];
    for (const uid of ids) {
      const e = db.prepare('SELECT * FROM contest_entries WHERE contest_id = ? AND user_id = ?').get(c.id, uid);
      if (!e) fail(400, `العضو #${uid} ليس مشاركاً في المسابقة`);
      if (e.status !== 'accepted') fail(400, `مشاركة العضو #${uid} غير مقبولة — اقبلها أولاً`);
      if (existing.some(w => w.user_id === uid)) fail(409, `العضو #${uid} فائز مسبقاً`);
      const u = db.prepare('SELECT * FROM users WHERE id = ? AND deleted = 0').get(uid);
      if (!u || u.status !== 'active') fail(400, `حساب العضو #${uid} غير نشط`);
      rank++;
      const wid = Number(db.prepare('INSERT INTO contest_winners(contest_id, user_id, rank, selected_by, selected_at) VALUES (?,?,?,?,?)').run(c.id, uid, rank, req.user.id, now()).lastInsertRowid);
      if (c.bonus_points > 0)
        C.applyPoints({ userId: uid, type: 'add', amount: c.bonus_points, reason: `فوز بالمركز ${rank} في مسابقة: ${c.title}`, actor: req.user, source: 'contest', refId: wid, ip: ip(req), bypassLimits: true });
      log(req.user.id, 'contest_winner_select', 'contest', c.id, { user_id: uid, rank, bonus_points: c.bonus_points, title: c.title }, ip(req));
      notify(uid, 'contest_win', '🏆 مبروك! فزت في مسابقة', `${c.title} — المركز ${rank}${c.prize_value ? ` — الجائزة: ${c.prize_type} ${c.prize_value}` : ''}`, `#/contest/${c.id}`);
      added.push(wid);
    }
    return added;
  });
  res.json({ ok: true, winners: result });
}));
app.post('/api/admin/contest-winners/:id/deliver', perm('contests.winners'), H((req, res) => {
  const w = db.prepare('SELECT * FROM contest_winners WHERE id = ?').get(req.params.id);
  if (!w) fail(404, 'غير موجود');
  if (w.prize_delivered) fail(409, 'تم تأكيد تسليم هذه الجائزة مسبقاً');
  const note = str(req.body.note, { max: 500, optional: true });
  const c = db.prepare('SELECT * FROM contests WHERE id = ?').get(w.contest_id);
  tx(() => {
    db.prepare('UPDATE contest_winners SET prize_delivered = 1, delivered_by = ?, delivered_at = ?, delivery_note = ? WHERE id = ? AND prize_delivered = 0').run(req.user.id, now(), note, w.id);
    log(req.user.id, 'contest_prize_deliver', 'contest', w.contest_id, { winner: w.id, user_id: w.user_id, note }, ip(req));
    notify(w.user_id, 'reward', '🎁 تم تسليم جائزتك', `${c.title}${note ? ' — ' + note : ''}`, `#/contest/${c.id}`);
  });
  res.json({ ok: true });
}));
app.post('/api/admin/contests/:id/finish', perm('contests.winners'), H((req, res) => {
  const c = db.prepare('SELECT * FROM contests WHERE id = ?').get(req.params.id);
  if (!c) fail(404, 'المسابقة غير موجودة');
  if (c.status === 'finished') fail(409, 'المسابقة منتهية مسبقاً');
  if (c.status === 'draft') fail(400, 'لا يمكن إنهاء مسودة');
  db.prepare(`UPDATE contests SET status = 'finished', finished_by = ?, finished_at = ? WHERE id = ?`).run(req.user.id, now(), c.id);
  log(req.user.id, 'contest_finish', 'contest', c.id, { title: c.title, winners: db.prepare('SELECT COUNT(*) c FROM contest_winners WHERE contest_id = ?').get(c.id).c }, ip(req));
  res.json({ ok: true });
}));

// =====================================================================
// المكافآت
// =====================================================================
const periodWinners = (pid) => db.prepare(`SELECT w.*, u.display_name, u.username, u.avatar, u.membership_no, s.display_name AS selected_by_name, d.display_name AS delivered_by_name
   FROM reward_winners w JOIN users u ON u.id = w.user_id JOIN users s ON s.id = w.selected_by LEFT JOIN users d ON d.id = w.delivered_by WHERE w.period_id = ? ORDER BY w.id`).all(pid);
app.get('/api/rewards', auth, H((req, res) => {
  C.runScheduler();
  const t = now();
  const periods = db.prepare(`SELECT * FROM reward_periods WHERE status != 'cancelled' ORDER BY start_at DESC LIMIT 60`).all()
    .map(p => ({ ...p, winners: periodWinners(p.id), is_current: p.start_at <= t && p.end_at > t, my_points: C.periodPoints(req.user.id, p.start_at, p.end_at) }));
  const current = periods.filter(p => p.is_current);
  res.json({
    current: current.map(p => {
      const el = C.eligibleForPeriod(p);
      return { ...p, eligible_count: el.length, eligible: el.slice(0, 50), me_eligible: el.some(e => e.id === req.user.id) };
    }),
    history: periods.filter(p => !p.is_current),
    hall: db.prepare(`SELECT w.*, u.display_name, u.avatar, p.title, p.currency FROM reward_winners w JOIN users u ON u.id = w.user_id JOIN reward_periods p ON p.id = w.period_id ORDER BY w.id DESC LIMIT 50`).all(),
    totals: db.prepare(`SELECT COUNT(*) AS winners, COALESCE(SUM(amount),0) AS amount, COALESCE(SUM(CASE WHEN delivered=1 THEN amount ELSE 0 END),0) AS delivered FROM reward_winners`).get(),
  });
}));
app.get('/api/admin/rewards', perm('rewards.manage', 'rewards.winners'), H((req, res) => {
  C.runScheduler();
  res.json({ rows: db.prepare(`SELECT p.*, c.display_name AS creator_name FROM reward_periods p LEFT JOIN users c ON c.id = p.created_by ORDER BY p.start_at DESC`).all()
    .map(p => ({ ...p, winners: periodWinners(p.id), eligible_count: C.eligibleForPeriod(p).length })) });
}));
app.get('/api/admin/rewards/:id/eligible', perm('rewards.manage', 'rewards.winners'), H((req, res) => {
  const p = db.prepare('SELECT * FROM reward_periods WHERE id = ?').get(req.params.id);
  if (!p) fail(404, 'الفترة غير موجودة');
  const won = new Set(db.prepare('SELECT user_id FROM reward_winners WHERE period_id = ?').all(p.id).map(r => r.user_id));
  res.json({ period: p, winners: periodWinners(p.id), rows: C.eligibleForPeriod(p).map(e => ({ ...e, is_winner: won.has(e.id) })) });
}));
app.post('/api/admin/rewards', perm('rewards.manage'), H((req, res) => {
  const b = req.body;
  const opts = {
    period_type: b.period_type === 'weekly' ? 'weekly' : 'biweekly',
    title: str(b.title, { max: 150, optional: true, name: 'العنوان' }) || undefined,
    start_at: date(b.start_at, { optional: true, name: 'تاريخ البداية' }) || undefined,
    amount: b.amount !== undefined && b.amount !== '' ? Number(b.amount) : undefined,
    winners_count: b.winners_count ? int(b.winners_count, { min: 1, max: 50, name: 'عدد الفائزين' }) : undefined,
    min_points: b.min_points !== undefined && b.min_points !== '' ? int(b.min_points, { min: 0, name: 'الحد الأدنى' }) : undefined,
    conditions: str(b.conditions, { max: 2000, optional: true }) ?? undefined,
  };
  if (opts.amount !== undefined && (!(opts.amount >= 0) || opts.amount > 1e6)) fail(400, 'قيمة المكافأة غير صالحة');
  const p = tx(() => {
    if (opts.start_at) {
      const days = opts.period_type === 'weekly' ? 7 : 14;
      const end = new Date(new Date(opts.start_at).getTime() + days * 864e5).toISOString();
      if (db.prepare(`SELECT 1 FROM reward_periods WHERE status != 'cancelled' AND period_type = ? AND start_at < ? AND end_at > ?`).get(opts.period_type, end, opts.start_at))
        fail(409, 'توجد فترة أخرى من نفس النوع تتداخل مع هذه التواريخ');
    }
    return C.createNextRewardPeriod(req.user.id, opts);
  });
  res.json({ ok: true, period: p });
}));
app.put('/api/admin/rewards/:id', perm('rewards.manage'), H((req, res) => {
  const p = db.prepare('SELECT * FROM reward_periods WHERE id = ?').get(req.params.id);
  if (!p) fail(404, 'الفترة غير موجودة');
  const b = req.body;
  const title = str(b.title, { min: 2, max: 150, name: 'العنوان' });
  const amount = Number(b.amount);
  if (!(amount >= 0) || amount > 1e6) fail(400, 'قيمة المكافأة غير صالحة');
  const winners_count = int(b.winners_count, { min: 1, max: 50, name: 'عدد الفائزين' });
  const min_points = int(b.min_points, { min: 0, name: 'الحد الأدنى للنقاط' });
  const conditions = str(b.conditions, { max: 2000, optional: true }) || '';
  const status = ['open', 'closed', 'cancelled'].includes(b.status) ? b.status : p.status;
  const nw = db.prepare('SELECT COUNT(*) c FROM reward_winners WHERE period_id = ?').get(p.id).c;
  if (winners_count < nw) fail(400, `تم اختيار ${nw} فائزين بالفعل`);
  if (status === 'cancelled' && nw) fail(400, 'لا يمكن إلغاء فترة لها فائزون');
  db.prepare('UPDATE reward_periods SET title=?, amount=?, winners_count=?, min_points=?, conditions=?, status=? WHERE id=?').run(title, amount, winners_count, min_points, conditions, status, p.id);
  log(req.user.id, 'reward_period_update', 'reward_period', p.id, { title, amount, winners_count, min_points, status_from: p.status, status_to: status }, ip(req));
  res.json({ ok: true });
}));
app.post('/api/admin/rewards/:id/winner', perm('rewards.winners'), H((req, res) => {
  const uid = int(req.body.user_id, { min: 1, name: 'العضو' });
  const note = str(req.body.note, { max: 500, optional: true });
  const wid = tx(() => {
    const p = db.prepare('SELECT * FROM reward_periods WHERE id = ?').get(req.params.id);
    if (!p) fail(404, 'الفترة غير موجودة');
    if (p.status === 'cancelled') fail(400, 'الفترة ملغاة');
    if (p.end_at > now() && !bool(req.body.force_early)) fail(400, 'الفترة لم تنتهِ بعد — لا يمكن اختيار الفائز قبل نهايتها');
    const nw = db.prepare('SELECT COUNT(*) c FROM reward_winners WHERE period_id = ?').get(p.id).c;
    if (nw >= p.winners_count) fail(409, `تم اختيار ${p.winners_count} فائز لهذه الفترة بالفعل`);
    const el = C.eligibleForPeriod(p).find(e => e.id === uid);
    if (!el) fail(400, 'هذا العضو غير مؤهل لمكافأة هذه الفترة');
    if (db.prepare('SELECT 1 FROM reward_winners WHERE period_id = ? AND user_id = ?').get(p.id, uid)) fail(409, 'هذا العضو فائز مسبقاً في هذه الفترة');
    const wid = Number(db.prepare(`INSERT INTO reward_winners(period_id, user_id, period_points, amount, selected_by, selected_at, selection_note) VALUES (?,?,?,?,?,?,?)`)
      .run(p.id, uid, el.period_points, p.amount, req.user.id, now(), note).lastInsertRowid);
    if (nw + 1 >= p.winners_count) db.prepare(`UPDATE reward_periods SET status = 'closed' WHERE id = ?`).run(p.id);
    log(req.user.id, 'reward_winner_select', 'reward_period', p.id, { user_id: uid, amount: p.amount, period_points: el.period_points, note }, ip(req));
    notify(uid, 'reward', '💰 فزت بمكافأة الفترة!', `${p.title} — ${p.amount} ${p.currency}. سيتم التواصل معك للتسليم.`, '#/rewards');
    return wid;
  });
  res.json({ ok: true, id: wid });
}));
app.post('/api/admin/reward-winners/:id/deliver', perm('rewards.winners'), H((req, res) => {
  const w = db.prepare('SELECT * FROM reward_winners WHERE id = ?').get(req.params.id);
  if (!w) fail(404, 'غير موجود');
  if (w.delivered) fail(409, 'تم تأكيد التسليم مسبقاً');
  const note = str(req.body.note, { max: 500, optional: true });
  const p = db.prepare('SELECT * FROM reward_periods WHERE id = ?').get(w.period_id);
  tx(() => {
    db.prepare('UPDATE reward_winners SET delivered = 1, delivered_by = ?, delivered_at = ?, delivery_note = ? WHERE id = ? AND delivered = 0').run(req.user.id, now(), note, w.id);
    log(req.user.id, 'reward_deliver', 'reward_period', w.period_id, { winner: w.id, user_id: w.user_id, amount: w.amount, note }, ip(req));
    notify(w.user_id, 'reward', '✅ تم تسليم مكافأتك', `${p.title} — ${w.amount} ${p.currency}`, '#/rewards');
  });
  res.json({ ok: true });
}));
app.delete('/api/admin/reward-winners/:id', perm('rewards.winners'), H((req, res) => {
  const w = db.prepare('SELECT * FROM reward_winners WHERE id = ?').get(req.params.id);
  if (!w) fail(404, 'غير موجود');
  if (w.delivered) fail(400, 'لا يمكن إلغاء اختيار فائز بعد تأكيد التسليم');
  const reason = str(req.body.reason, { min: 3, max: 300, name: 'سبب الإلغاء' });
  tx(() => {
    db.prepare('DELETE FROM reward_winners WHERE id = ?').run(w.id);
    db.prepare(`UPDATE reward_periods SET status = 'open' WHERE id = ? AND status = 'closed'`).run(w.period_id);
    log(req.user.id, 'reward_winner_cancel', 'reward_period', w.period_id, { user_id: w.user_id, reason }, ip(req));
  });
  res.json({ ok: true });
}));

// =====================================================================
// سجل النشاطات
// =====================================================================
app.get('/api/admin/activity', perm('activity.view'), H((req, res) => {
  const p = page(req, 50);
  const w = []; const a = [];
  if (req.query.actor_id) { w.push('l.actor_id = ?'); a.push(Number(req.query.actor_id)); }
  if (req.query.action) { w.push('l.action = ?'); a.push(String(req.query.action)); }
  if (req.query.staff_only === '1') { w.push(`a.role != 'MEMBER'`); }
  if (req.query.q) { w.push('(a.display_name LIKE ? OR l.details LIKE ? OR tu.display_name LIKE ?)'); const q = `%${req.query.q}%`; a.push(q, q, q); }
  const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
  const from = `FROM activity_log l LEFT JOIN users a ON a.id = l.actor_id LEFT JOIN users tu ON l.target_type = 'user' AND tu.id = l.target_id`;
  res.json({
    rows: db.prepare(`SELECT l.*, a.display_name AS actor_name, a.role AS actor_role, tu.display_name AS target_name ${from} ${where} ORDER BY l.id DESC LIMIT ? OFFSET ?`).all(...a, p.limit, p.offset),
    total: db.prepare(`SELECT COUNT(*) c ${from} ${where}`).get(...a).c,
    actions: db.prepare('SELECT DISTINCT action FROM activity_log ORDER BY action').all().map(r => r.action), ...p,
  });
}));

// =====================================================================
// الإحصائيات
// =====================================================================
app.get('/api/admin/stats', perm('stats.view'), H((req, res) => {
  const period = ['day', 'week', 'month', 'all'].includes(req.query.period) ? req.query.period : 'all';
  const since = C.periodStart(period) || '0000';
  const g = (sql, ...a) => db.prepare(sql).get(...a);
  const members = g(`SELECT COUNT(*) total, SUM(status='active') active, SUM(status='banned') banned, SUM(status='suspended') suspended,
      SUM(role != 'MEMBER') staff, SUM(created_at >= ?) new_in_period, SUM(last_seen >= ?) seen_in_period FROM users WHERE deleted = 0`, since, since);
  const pts = g(`SELECT
      COALESCE(SUM(CASE WHEN type='add' THEN amount END),0) - COALESCE((SELECT SUM(r.amount) FROM point_transactions r JOIN point_transactions o ON o.id = r.reverses_id WHERE o.type='add' AND r.created_at >= ?),0) AS earned,
      COALESCE(SUM(CASE WHEN type='deduct' THEN amount END),0) - COALESCE((SELECT SUM(r.amount) FROM point_transactions r JOIN point_transactions o ON o.id = r.reverses_id WHERE o.type='deduct' AND r.created_at >= ?),0) AS deducted,
      COUNT(*) AS operations, SUM(type='reversal') AS reversals FROM point_transactions WHERE created_at >= ?`, since, since, since);
  const reqs = g(`SELECT COUNT(*) total, SUM(status='pending') pending, SUM(status='approved') approved, SUM(status='rejected') rejected,
      COALESCE(SUM(awarded_points),0) awarded FROM point_requests WHERE created_at >= ?`, since);
  const contests = g(`SELECT COUNT(*) total, SUM(status='open') open, SUM(status='finished') finished FROM contests WHERE created_at >= ?`, since);
  const cw = g(`SELECT COUNT(*) c, SUM(prize_delivered) delivered FROM contest_winners WHERE selected_at >= ?`, since);
  const rw = g(`SELECT COUNT(*) c, COALESCE(SUM(amount),0) amount, COALESCE(SUM(CASE WHEN delivered=1 THEN amount ELSE 0 END),0) delivered_amount, SUM(delivered) delivered FROM reward_winners WHERE selected_at >= ?`, since);
  const balances = g(`SELECT COALESCE(SUM(balance),0) circulating, COALESCE(SUM(total_earned),0) lifetime_earned, COALESCE(SUM(total_deducted),0) lifetime_deducted FROM users WHERE deleted = 0`);
  // سلسلة يومية لآخر 30 يوماً
  const off = settingInt('timezone_offset_minutes');
  const start30 = new Date(new Date(C.periodStart('day')).getTime() - 29 * 864e5).toISOString();
  const mod = `${off >= 0 ? '+' : '-'}${Math.abs(off)} minutes`;
  const series = db.prepare(`SELECT date(created_at, ?) d, SUM(CASE WHEN delta > 0 THEN delta ELSE 0 END) plus, SUM(CASE WHEN delta < 0 THEN -delta ELSE 0 END) minus, COUNT(*) ops
      FROM point_transactions WHERE created_at >= ? GROUP BY d ORDER BY d`).all(mod, start30);
  const regs = Object.fromEntries(db.prepare(`SELECT date(created_at, ?) d, COUNT(*) c FROM users WHERE created_at >= ? GROUP BY d`).all(mod, start30).map(r => [r.d, r.c]));
  const days = [];
  for (let i = 0; i < 30; i++) {
    const d = new Date(new Date(start30).getTime() + i * 864e5 + off * 60000).toISOString().slice(0, 10);
    const s = series.find(x => x.d === d) || {};
    days.push({ d, plus: s.plus || 0, minus: s.minus || 0, ops: s.ops || 0, registrations: regs[d] || 0 });
  }
  res.json({
    period, since: C.periodStart(period), members, points: pts, requests: reqs, contests, balances,
    winners: { contests: cw.c, contest_delivered: cw.delivered || 0, rewards: rw.c, rewards_delivered: rw.delivered || 0, total: cw.c + rw.c },
    rewards: { amount: rw.amount, delivered_amount: rw.delivered_amount },
    top: C.leaderboard(period, 5), days,
    staff_activity: db.prepare(`SELECT a.id, a.display_name, a.role, COUNT(*) c FROM activity_log l JOIN users a ON a.id = l.actor_id WHERE a.role != 'MEMBER' AND l.created_at >= ? AND l.action NOT IN ('login','logout') GROUP BY a.id ORDER BY c DESC LIMIT 10`).all(since),
  });
}));

// =====================================================================
// الإعدادات (OWNER)
// =====================================================================
app.get('/api/admin/settings', ownerOnly, H((req, res) => res.json({ settings: allSettings(), defaults: DEFAULT_SETTINGS })));
app.put('/api/admin/settings', ownerOnly, H((req, res) => {
  const b = req.body || {};
  const changed = {};
  const boolKeys = Object.keys(DEFAULT_SETTINGS).filter(k => DEFAULT_SETTINGS[k] === 'true' || DEFAULT_SETTINGS[k] === 'false');
  const intKeys = { request_max_points: [1, 1e7], request_daily_limit: [0, 1000], max_points_per_operation: [0, 1e9], reward_min_points: [0, 1e9],
    reward_winners_count: [1, 50], timezone_offset_minutes: [-720, 840], week_start_day: [0, 6] };
  tx(() => {
    const set = (k, v) => { const old = getSetting(k); if (old !== v) { db.prepare('INSERT INTO settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v); changed[k] = [old, v]; } };
    for (const [k, v] of Object.entries(b)) {
      if (!(k in DEFAULT_SETTINGS)) continue;
      if (boolKeys.includes(k)) set(k, bool(v) ? 'true' : 'false');
      else if (intKeys[k]) set(k, String(int(v, { min: intKeys[k][0], max: intKeys[k][1], name: k })));
      else if (k === 'reward_amount') { const n = Number(v); if (!(n >= 0) || n > 1e6) fail(400, 'قيمة المكافأة غير صالحة'); set(k, String(n)); }
      else if (k === 'reward_period_type') set(k, v === 'weekly' ? 'weekly' : 'biweekly');
      else if (k === 'site_name') set(k, str(v, { min: 2, max: 60, name: 'اسم الموقع' }));
      else set(k, str(v, { max: 2000, optional: true }) || '');
    }
    if (Object.keys(changed).length) log(req.user.id, 'settings_update', 'settings', null, changed, ip(req));
    if (changed.levels_enabled && b.levels_enabled !== undefined && bool(b.levels_enabled)) C.refreshAllLevels();
  });
  res.json({ ok: true, changed: Object.keys(changed) });
}));

// =====================================================================
// التصدير (CSV)
// =====================================================================
function csv(res, name, rows, cols) {
  const esc = (v) => { if (v == null) return ''; let s = String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const body = '﻿' + [cols.map(c => c[1]).join(','), ...rows.map(r => cols.map(c => esc(r[c[0]])).join(','))].join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(body);
}
app.get('/api/admin/export/:what', perm('export.data'), H((req, res) => {
  const what = req.params.what;
  log(req.user.id, 'export', 'export', null, { what }, ip(req));
  if (what === 'members') return csv(res, 'members', db.prepare(`SELECT u.*, l.name AS level_name FROM users u LEFT JOIN levels l ON l.id = u.level_id WHERE u.deleted = 0 ORDER BY u.id`).all(),
    [['membership_no', 'رقم العضوية'], ['username', 'اسم المستخدم'], ['display_name', 'الاسم الظاهر'], ['role', 'الدور'], ['status', 'الحالة'], ['balance', 'الرصيد'],
      ['total_earned', 'إجمالي المكتسب'], ['total_deducted', 'إجمالي المخصوم'], ['level_name', 'المستوى'], ['created_at', 'تاريخ التسجيل'], ['last_seen', 'آخر ظهور']]);
  if (what === 'transactions') { const { where, args } = txQuery(req); return csv(res, 'transactions', db.prepare(`${TX_SELECT} ${where} ORDER BY t.id`).all(...args),
    [['id', 'رقم العملية'], ['membership_no', 'رقم العضوية'], ['display_name', 'العضو'], ['type', 'النوع'], ['amount', 'النقاط'], ['delta', 'التغيير'], ['balance_before', 'الرصيد قبل'],
      ['balance_after', 'الرصيد بعد'], ['reason', 'السبب'], ['source', 'المصدر'], ['reverses_id', 'تصحيح للعملية'], ['actor_name', 'المسؤول'], ['created_at', 'التاريخ']]); }
  if (what === 'requests') return csv(res, 'requests', db.prepare(`SELECT r.*, u.display_name, u.membership_no, v.display_name AS reviewer_name FROM point_requests r JOIN users u ON u.id = r.user_id LEFT JOIN users v ON v.id = r.reviewer_id ORDER BY r.id`).all(),
    [['id', 'رقم الطلب'], ['membership_no', 'رقم العضوية'], ['display_name', 'العضو'], ['activity_type', 'النشاط'], ['description', 'الوصف'], ['requested_points', 'المطلوب'],
      ['status', 'الحالة'], ['awarded_points', 'الممنوح'], ['reject_reason', 'سبب الرفض'], ['reviewer_name', 'المراجع'], ['created_at', 'التاريخ'], ['reviewed_at', 'تاريخ المراجعة']]);
  if (what === 'activity') return csv(res, 'activity', db.prepare(`SELECT l.*, a.display_name AS actor_name FROM activity_log l LEFT JOIN users a ON a.id = l.actor_id ORDER BY l.id`).all(),
    [['id', '#'], ['actor_name', 'المنفذ'], ['action', 'العملية'], ['target_type', 'نوع الهدف'], ['target_id', 'الهدف'], ['details', 'التفاصيل'], ['ip', 'IP'], ['created_at', 'التاريخ']]);
  if (what === 'rewards') return csv(res, 'rewards', db.prepare(`SELECT w.*, p.title, p.currency, u.display_name, u.membership_no, s.display_name AS selected_by_name, d.display_name AS delivered_by_name FROM reward_winners w JOIN reward_periods p ON p.id = w.period_id JOIN users u ON u.id = w.user_id JOIN users s ON s.id = w.selected_by LEFT JOIN users d ON d.id = w.delivered_by ORDER BY w.id`).all(),
    [['title', 'الفترة'], ['membership_no', 'رقم العضوية'], ['display_name', 'الفائز'], ['period_points', 'نقاط الفترة'], ['amount', 'القيمة'], ['currency', 'العملة'], ['selected_by_name', 'اختاره'],
      ['selected_at', 'تاريخ الاختيار'], ['delivered', 'مسلّمة'], ['delivered_by_name', 'أكد التسليم'], ['delivered_at', 'تاريخ التسليم']]);
  fail(404, 'نوع التصدير غير معروف');
}));

// =====================================================================
// الواجهة + الأخطاء
// =====================================================================
app.use('/api', (req, res) => res.status(404).json({ error: 'المسار غير موجود' }));
// نسخة الملفات المسطّحة: نقدّم ملفات الواجهة الثلاثة فقط (لا نكشف ملفات الخادم)
for (const f of ['app.js', 'style.css', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'])
  app.get('/' + f, (req, res) => res.sendFile(path.join(__dirname, f)));
app.get('/sw.js', (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(__dirname, 'sw.js')); });

// الصفحة الرئيسية مع رقم نسخة لملفات الواجهة: بعد كل تحديث يحمّل المتصفح النسخة الجديدة تلقائياً
const fileVer = (f) => { try { return crypto.createHash('md5').update(fs.readFileSync(path.join(__dirname, f))).digest('hex').slice(0, 10); } catch (_) { return Date.now().toString(36); } };
const INDEX_HTML = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8')
  .replace('href="/style.css"', `href="/style.css?v=${fileVer('style.css')}"`)
  .replace('src="/app.js"', `src="/app.js?v=${fileVer('app.js')}"`);
const sendIndex = (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.type('html').send(INDEX_HTML); };
app.get('/{*splat}', sendIndex);

app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (req.file) fs.unlink(req.file.path, () => {}); // لا نترك ملفات لعمليات فاشلة
  if (err instanceof C.AppError) return res.status(err.status).json({ error: err.message });
  if (err instanceof multer.MulterError) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'حجم الصورة كبير (الحد 4MB)' : 'خطأ في رفع الملف' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'بيانات غير صالحة' });
  if (String(err.message).includes('UNIQUE constraint failed: point_transactions')) return res.status(409).json({ error: 'تمت هذه العملية مسبقاً — لا يمكن تكرارها' });
  if (String(err.message).includes('immutable')) return res.status(403).json({ error: 'سجل النقاط غير قابل للتعديل أو الحذف' });
  console.error(err);
  res.status(500).json({ error: 'حدث خطأ غير متوقع في الخادم' });
});

const PORT = Number(process.env.PORT) || 3000;
if (require.main === module) {
  C.runScheduler();
  setInterval(() => { try { C.runScheduler(); db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now()); } catch (e) { console.error('scheduler', e); } }, 60000);
  app.listen(PORT, () => console.log(`MAFIA UNITED POINTS يعمل على http://localhost:${PORT}`));
}
app.push = push;
module.exports = app;
