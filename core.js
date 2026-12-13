'use strict';
// المنطق الأساسي: الصلاحيات، النقاط، المستويات، الإشعارات، السجل
const { db, tx, now, getSetting, settingBool, settingInt } = require('./db');
const push = require('./push');

// ===== الصلاحيات =====
const PERMISSIONS = {
  'stats.view': 'مشاهدة الإحصائيات',
  'members.view': 'مشاهدة الأعضاء وتفاصيلهم',
  'members.create': 'إضافة أعضاء',
  'members.edit': 'تعديل بيانات الأعضاء',
  'members.status': 'حظر / إيقاف / تفعيل الحسابات',
  'members.delete': 'حذف الحسابات',
  'members.reset_password': 'إعادة تعيين كلمات المرور',
  'points.manage': 'إضافة وخصم النقاط',
  'points.reverse': 'تصحيح العمليات بعملية عكسية',
  'points.log': 'مشاهدة سجل النقاط الكامل',
  'requests.review': 'مراجعة طلبات النقاط',
  'contests.manage': 'إنشاء وتعديل المسابقات',
  'contests.entries': 'قبول ورفض المشاركات',
  'contests.winners': 'تحديد الفائزين وتسليم الجوائز',
  'rewards.manage': 'إدارة فترات المكافآت',
  'rewards.winners': 'اختيار فائز المكافأة وتأكيد التسليم',
  'announcements.manage': 'إدارة الإعلانات',
  'activity.view': 'مشاهدة سجل النشاطات',
  'export.data': 'تصدير البيانات',
  'notifications.send': 'إرسال إشعارات للأعضاء',
};
// صلاحيات لا تُمنح إلا لـ OWNER
const OWNER_ONLY = ['staff.manage', 'settings.manage', 'levels.manage'];

const ROLE_DEFAULTS = {
  OWNER: Object.keys(PERMISSIONS),
  ADMIN: ['stats.view', 'members.view', 'members.create', 'members.edit', 'members.status', 'members.reset_password',
    'points.manage', 'points.reverse', 'points.log', 'requests.review', 'contests.manage', 'contests.entries',
    'contests.winners', 'rewards.manage', 'rewards.winners', 'announcements.manage', 'activity.view', 'notifications.send'],
  MODERATOR: ['stats.view', 'members.view', 'announcements.manage', 'contests.manage', 'contests.entries', 'notifications.send'],
  POINTS_MANAGER: ['members.view', 'points.manage', 'points.reverse', 'points.log', 'requests.review'],
  MEMBER: [],
};
const ROLE_LABELS = { OWNER: 'المالك', ADMIN: 'مدير', MODERATOR: 'مشرف', POINTS_MANAGER: 'مدير النقاط', MEMBER: 'عضو' };
const ROLE_RANK = { OWNER: 100, ADMIN: 50, MODERATOR: 30, POINTS_MANAGER: 30, MEMBER: 0 };

function permissionsOf(user) {
  if (!user) return [];
  if (user.role === 'OWNER') return [...Object.keys(PERMISSIONS), ...OWNER_ONLY];
  if (user.role === 'MEMBER') return [];
  let list = ROLE_DEFAULTS[user.role] || [];
  if (user.permissions) {
    try { list = JSON.parse(user.permissions); } catch (_) { /* default */ }
  }
  return list.filter(p => PERMISSIONS[p]); // لا يمكن أبداً منح صلاحيات OWNER_ONLY
}
function can(user, perm) { return permissionsOf(user).includes(perm); }

class AppError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, msg) => { throw new AppError(status, msg); };

// هل يستطيع المنفّذ إدارة هذا الحساب؟ (منع تجاوز الرتب)
function assertCanManageUser(actor, target) {
  if (!target || target.deleted) fail(404, 'العضو غير موجود');
  if (target.role === 'OWNER' && actor.role !== 'OWNER') fail(403, 'لا يمكن لأي مشرف التعديل على حساب المالك');
  if (actor.role !== 'OWNER' && target.role !== 'MEMBER' && target.id !== actor.id)
    fail(403, 'لا يمكنك إدارة حساب مشرف آخر — هذه صلاحية المالك فقط');
}

// ===== سجل النشاطات =====
function log(actorId, action, targetType, targetId, details, ip) {
  db.prepare(`INSERT INTO activity_log(actor_id, action, target_type, target_id, details, ip, created_at)
              VALUES (?,?,?,?,?,?,?)`).run(actorId ?? null, action, targetType ?? null, targetId ?? null,
    details == null ? null : (typeof details === 'string' ? details : JSON.stringify(details)), ip ?? null, now());
}

// ===== الإشعارات =====
function notify(userId, type, title, body, link) {
  const key = 'notify_' + type;
  if (getSetting(key) !== undefined && !settingBool(key)) return;
  const r = db.prepare(`INSERT INTO notifications(user_id, type, title, body, link, created_at) VALUES (?,?,?,?,?,?)`)
    .run(userId, type, title, body ?? null, link ?? null, now());
  const id = Number(r.lastInsertRowid);
  push.enqueue(id, id); // يُرسل لجوال العضو بعد حفظ العملية
}
function notifyAllMembers(type, title, body, link) {
  const key = 'notify_' + type;
  if (getSetting(key) !== undefined && !settingBool(key)) return 0;
  const r = db.prepare(`INSERT INTO notifications(user_id, type, title, body, link, created_at)
     SELECT id, ?, ?, ?, ?, ? FROM users WHERE deleted = 0 AND status = 'active'`).run(type, title, body ?? null, link ?? null, now());
  const n = Number(r.changes), last = Number(r.lastInsertRowid);
  if (n) push.enqueue(last - n + 1, last);
  return n;
}

// ===== المستويات =====
function levelFor(totalEarned) {
  return db.prepare(`SELECT * FROM levels WHERE min_points <= ? ORDER BY min_points DESC, sort_order DESC LIMIT 1`).get(totalEarned) || null;
}
function refreshLevel(userId, silent = false) {
  if (!settingBool('levels_enabled')) return;
  const u = db.prepare('SELECT id, level_id, total_earned FROM users WHERE id = ?').get(userId);
  if (!u) return;
  const lvl = levelFor(u.total_earned);
  const newId = lvl ? lvl.id : null;
  if (newId !== u.level_id) {
    const old = u.level_id ? db.prepare('SELECT * FROM levels WHERE id = ?').get(u.level_id) : null;
    db.prepare('UPDATE users SET level_id = ? WHERE id = ?').run(newId, userId);
    if (!silent) {
      const up = !old || (lvl && lvl.min_points > old.min_points);
      notify(userId, 'level_change', up ? 'ترقية مستوى! 🎖️' : 'تغيّر مستواك',
        `مستواك الآن: ${lvl ? lvl.name : 'بدون مستوى'}${old ? ` (كان: ${old.name})` : ''}`, '#/profile');
      log(null, 'level_change', 'user', userId, { from: old?.name ?? null, to: lvl?.name ?? null });
    }
  }
}
function refreshAllLevels() {
  const ids = db.prepare('SELECT id FROM users WHERE deleted = 0').all();
  for (const r of ids) refreshLevel(r.id, true);
}

// ===== النقاط (القلب) =====
/**
 * تنفيذ عملية نقاط ذرّية: تحديث الرصيد + قيد في السجل + المستوى + إشعار + نشاط
 * type: 'add' | 'deduct'
 */
function applyPoints({ userId, type, amount, reason, actor, source = 'manual', refId = null, ip = null, bypassLimits = false }) {
  amount = Number(amount);
  if (!Number.isInteger(amount) || amount <= 0) fail(400, 'عدد النقاط يجب أن يكون رقماً صحيحاً أكبر من صفر');
  if (!['add', 'deduct'].includes(type)) fail(400, 'نوع العملية غير صالح');
  reason = String(reason || '').trim();
  if (reason.length < 3) fail(400, 'يجب كتابة سبب واضح للعملية (3 أحرف على الأقل)');
  if (reason.length > 500) fail(400, 'السبب طويل جداً');
  const maxOp = settingInt('max_points_per_operation');
  if (!bypassLimits && maxOp > 0 && amount > maxOp) fail(400, `الحد الأقصى للعملية الواحدة ${maxOp} نقطة`);

  return tx(() => {
    const u = db.prepare('SELECT * FROM users WHERE id = ? AND deleted = 0').get(userId);
    if (!u) fail(404, 'العضو غير موجود');
    if (source === 'manual') {
      if (u.id === actor.id && actor.role !== 'OWNER' && !settingBool('staff_can_award_self'))
        fail(403, 'لا يمكنك تعديل نقاط حسابك بنفسك');
      if (u.role === 'OWNER' && actor.role !== 'OWNER') fail(403, 'لا يمكن تعديل نقاط المالك');
    }
    const delta = type === 'add' ? amount : -amount;
    const after = u.balance + delta;
    if (after < 0 && !settingBool('allow_negative_balance'))
      fail(400, `لا يمكن الخصم: الرصيد الحالي ${u.balance} نقطة فقط`);

    db.prepare(`UPDATE users SET balance = ?, total_earned = total_earned + ?, total_deducted = total_deducted + ? WHERE id = ?`)
      .run(after, type === 'add' ? amount : 0, type === 'deduct' ? amount : 0, u.id);
    const r = db.prepare(`INSERT INTO point_transactions(user_id, type, amount, delta, balance_before, balance_after, reason, source, ref_id, actor_id, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(u.id, type, amount, delta, u.balance, after, reason, source, refId, actor.id, now());
    const txId = Number(r.lastInsertRowid);

    log(actor.id, type === 'add' ? 'points_add' : 'points_deduct', 'user', u.id,
      { amount, before: u.balance, after, reason, source, tx: txId }, ip);
    if (type === 'add') notify(u.id, 'points_added', `+${amount} نقطة`, `${reason} — رصيدك الآن ${after}`, '#/my-points');
    else notify(u.id, 'points_deducted', `-${amount} نقطة`, `${reason} — رصيدك الآن ${after}`, '#/my-points');
    refreshLevel(u.id);
    return db.prepare('SELECT * FROM point_transactions WHERE id = ?').get(txId);
  });
}

/** تصحيح خطأ بعملية عكسية موثّقة (العملية الأصلية تبقى كما هي) */
function reverseTransaction({ txId, reason, actor, ip }) {
  reason = String(reason || '').trim();
  if (reason.length < 3) fail(400, 'يجب كتابة سبب التصحيح');
  return tx(() => {
    const t = db.prepare('SELECT * FROM point_transactions WHERE id = ?').get(txId);
    if (!t) fail(404, 'العملية غير موجودة');
    if (t.type === 'reversal') fail(400, 'لا يمكن عكس عملية تصحيح — أنشئ عملية جديدة بدلاً من ذلك');
    if (db.prepare('SELECT 1 FROM point_transactions WHERE reverses_id = ?').get(t.id)) fail(409, 'هذه العملية تم تصحيحها مسبقاً');
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(t.user_id);
    if (u.role === 'OWNER' && actor.role !== 'OWNER') fail(403, 'لا يمكن تعديل نقاط المالك');
    const delta = -t.delta;
    const after = u.balance + delta;
    if (after < 0 && !settingBool('allow_negative_balance'))
      fail(400, `لا يمكن التصحيح: سيصبح الرصيد سالباً (${after})`);
    // التصحيح يُلغي أثر العملية الأصلية على الإجماليات
    db.prepare(`UPDATE users SET balance = ?, total_earned = total_earned - ?, total_deducted = total_deducted - ? WHERE id = ?`)
      .run(after, t.type === 'add' ? t.amount : 0, t.type === 'deduct' ? t.amount : 0, u.id);
    const r = db.prepare(`INSERT INTO point_transactions(user_id, type, amount, delta, balance_before, balance_after, reason, source, ref_id, reverses_id, actor_id, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(u.id, 'reversal', t.amount, delta, u.balance, after,
      `تصحيح العملية #${t.id}: ${reason}`, 'reversal', null, t.id, actor.id, now());
    const newId = Number(r.lastInsertRowid);
    log(actor.id, 'points_reverse', 'user', u.id, { reversed_tx: t.id, delta, before: u.balance, after, reason, tx: newId }, ip);
    notify(u.id, delta > 0 ? 'points_added' : 'points_deducted', `تصحيح نقاط: ${delta > 0 ? '+' : ''}${delta}`,
      `${reason} — رصيدك الآن ${after}`, '#/my-points');
    refreshLevel(u.id);
    return db.prepare('SELECT * FROM point_transactions WHERE id = ?').get(newId);
  });
}

// ===== الفترات الزمنية (يومي / أسبوعي / شهري) حسب المنطقة الزمنية في الإعدادات =====
function periodStart(kind, ref = new Date()) {
  if (kind === 'all') return null;
  const off = settingInt('timezone_offset_minutes') * 60000;
  const local = new Date(ref.getTime() + off); // نتعامل مع حقول UTC كأنها محلية
  local.setUTCHours(0, 0, 0, 0);
  if (kind === 'week') {
    const ws = settingInt('week_start_day');
    const diff = (local.getUTCDay() - ws + 7) % 7;
    local.setUTCDate(local.getUTCDate() - diff);
  } else if (kind === 'month') {
    local.setUTCDate(1);
  } else if (kind !== 'day') {
    fail(400, 'فترة غير صالحة');
  }
  return new Date(local.getTime() - off).toISOString();
}

// ===== الترتيب =====
const rankRoles = () => (settingBool('leaderboard_include_staff') ? `role != 'OWNER'` : `role = 'MEMBER'`);
function leaderboard(kind = 'all', limit = 100) {
  const base = `FROM users u LEFT JOIN levels l ON l.id = u.level_id WHERE u.deleted = 0 AND u.status != 'banned' AND u.${rankRoles()}`;
  if (kind === 'all') {
    return db.prepare(`SELECT u.id, u.membership_no, u.username, u.display_name, u.avatar, u.balance AS points, u.balance,
        l.name AS level_name, l.color AS level_color ${base} ORDER BY u.balance DESC, u.total_earned DESC, u.id ASC LIMIT ?`).all(limit)
      .map((r, i) => ({ ...r, rank: i + 1 }));
  }
  const since = periodStart(kind);
  return db.prepare(`SELECT u.id, u.membership_no, u.username, u.display_name, u.avatar, u.balance,
        l.name AS level_name, l.color AS level_color,
        COALESCE((SELECT SUM(t.delta) FROM point_transactions t WHERE t.user_id = u.id AND t.created_at >= ?), 0) AS points
      ${base} AND EXISTS (SELECT 1 FROM point_transactions t WHERE t.user_id = u.id AND t.created_at >= ?)
      ORDER BY points DESC, u.balance DESC, u.id ASC LIMIT ?`).all(since, since, limit)
    .map((r, i) => ({ ...r, rank: i + 1 }));
}
function rankOf(userId) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!u || u.deleted || u.status === 'banned') return null;
  if (u.role === 'OWNER' || (u.role !== 'MEMBER' && !settingBool('leaderboard_include_staff'))) return null;
  const r = db.prepare(`SELECT COUNT(*) AS c FROM users WHERE deleted = 0 AND status != 'banned' AND ${rankRoles()}
     AND (balance > ? OR (balance = ? AND total_earned > ?) OR (balance = ? AND total_earned = ? AND id < ?))`)
    .get(u.balance, u.balance, u.total_earned, u.balance, u.total_earned, u.id);
  const total = db.prepare(`SELECT COUNT(*) AS c FROM users WHERE deleted = 0 AND status != 'banned' AND ${rankRoles()}`).get().c;
  return { rank: r.c + 1, total };
}

// ===== المكافآت =====
function periodPoints(userId, start, end) {
  return db.prepare(`SELECT COALESCE(SUM(delta),0) AS s FROM point_transactions WHERE user_id = ? AND created_at >= ? AND created_at < ?`)
    .get(userId, start, end).s;
}
function eligibleForPeriod(p) {
  return db.prepare(`SELECT u.id, u.membership_no, u.username, u.display_name, u.avatar, u.balance,
      COALESCE((SELECT SUM(t.delta) FROM point_transactions t WHERE t.user_id = u.id AND t.created_at >= ? AND t.created_at < ?),0) AS period_points
    FROM users u WHERE u.deleted = 0 AND u.status = 'active' AND u.role = 'MEMBER'
    AND u.created_at < ?
    GROUP BY u.id HAVING period_points >= ? AND period_points > 0
    ORDER BY period_points DESC, u.balance DESC`).all(p.start_at, p.end_at, p.end_at, p.min_points);
}
function createNextRewardPeriod(actorId, opts = {}) {
  const type = opts.period_type || getSetting('reward_period_type');
  const days = type === 'weekly' ? 7 : 14;
  const last = db.prepare(`SELECT * FROM reward_periods WHERE status != 'cancelled' AND period_type = ? ORDER BY end_at DESC LIMIT 1`).get(type);
  let start;
  if (opts.start_at) start = new Date(opts.start_at);
  else if (last && new Date(last.end_at) > new Date(Date.now() - days * 864e5)) start = new Date(last.end_at);
  else start = new Date(periodStart('day'));
  const end = new Date(start.getTime() + days * 864e5);
  const fmt = (d) => new Date(d.getTime() + settingInt('timezone_offset_minutes') * 60000).toISOString().slice(0, 10);
  const r = db.prepare(`INSERT INTO reward_periods(title, period_type, start_at, end_at, amount, currency, winners_count, min_points, conditions, status, created_by, created_at)
    VALUES (?,?,?,?,?,?,?,?,?, 'open', ?, ?)`).run(
    opts.title || `مكافأة ${type === 'weekly' ? 'الأسبوع' : 'الأسبوعين'} ${fmt(start)} ← ${fmt(new Date(end.getTime() - 1))}`,
    type, start.toISOString(), end.toISOString(),
    Number(opts.amount ?? getSetting('reward_amount')), opts.currency || getSetting('reward_currency'),
    Number(opts.winners_count ?? getSetting('reward_winners_count')), Number(opts.min_points ?? getSetting('reward_min_points')),
    opts.conditions ?? getSetting('reward_conditions'), actorId ?? null, now());
  const id = Number(r.lastInsertRowid);
  log(actorId ?? null, 'reward_period_create', 'reward_period', id, { type, start: start.toISOString(), end: end.toISOString() });
  return db.prepare('SELECT * FROM reward_periods WHERE id = ?').get(id);
}

// ===== مهام مجدولة: نشر الإعلانات المجدولة، بدء المسابقات، إنشاء فترات المكافآت =====
function runScheduler() {
  const t = now();
  const anns = db.prepare(`SELECT * FROM announcements WHERE notified = 0 AND publish_at <= ? AND (expires_at IS NULL OR expires_at > ?)`).all(t, t);
  for (const a of anns) {
    tx(() => {
      db.prepare('UPDATE announcements SET notified = 1 WHERE id = ?').run(a.id);
      notifyAllMembers('announcement', `📢 إعلان جديد: ${a.title}`, a.body.slice(0, 140), `#/announcement/${a.id}`);
    });
  }
  const cs = db.prepare(`SELECT * FROM contests WHERE notified = 0 AND status = 'open' AND start_at <= ?`).all(t);
  for (const c of cs) {
    tx(() => {
      db.prepare('UPDATE contests SET notified = 1 WHERE id = ?').run(c.id);
      notifyAllMembers('contest_start', `🏆 بدأت مسابقة جديدة: ${c.title}`, c.description.slice(0, 140), `#/contest/${c.id}`);
    });
  }
  if (settingBool('reward_auto_create')) {
    const type = getSetting('reward_period_type');
    const cur = db.prepare(`SELECT 1 FROM reward_periods WHERE status != 'cancelled' AND period_type = ? AND start_at <= ? AND end_at > ?`).get(type, t, t);
    const any = db.prepare(`SELECT 1 FROM users WHERE role = 'OWNER'`).get();
    if (!cur && any) tx(() => createNextRewardPeriod(null, { period_type: type }));
  }
}

module.exports = {
  PERMISSIONS, OWNER_ONLY, ROLE_DEFAULTS, ROLE_LABELS, ROLE_RANK, permissionsOf, can, AppError, fail,
  assertCanManageUser, log, notify, notifyAllMembers, levelFor, refreshLevel, refreshAllLevels,
  applyPoints, reverseTransaction, periodStart, leaderboard, rankOf, periodPoints, eligibleForPeriod,
  createNextRewardPeriod, runScheduler,
};
