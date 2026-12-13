'use strict';
/* MAFIA UNITED POINTS — الواجهة (كل البيانات تأتي من الخادم) */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (n) => Number(n || 0).toLocaleString('en-US');
const fmtDate = (iso, withTime = true) => iso ? new Date(iso).toLocaleString('ar-IQ-u-nu-latn', withTime ? { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' } : { year: 'numeric', month: 'short', day: 'numeric' }) : '—';
const ago = (iso, seen = false) => {
  if (!iso) return 'لم يظهر بعد';
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 90) return seen ? 'متصل الآن' : 'الآن';
  if (s < 3600) return `منذ ${Math.round(s / 60)} دقيقة`;
  if (s < 86400) return `منذ ${Math.round(s / 3600)} ساعة`;
  if (s < 30 * 86400) return `منذ ${Math.round(s / 86400)} يوم`;
  return fmtDate(iso, false);
};
const toLocalInput = (iso) => { if (!iso) return ''; const d = new Date(iso); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const fromLocalInput = (v) => (v ? new Date(v).toISOString() : '');

let ME = null;
const can = (p) => ME && ME.permissions.includes(p);
const isOwner = () => ME && ME.user.role === 'OWNER';
const RQ = () => !!(ME && ME.requests_feature);

// ===== API =====
async function api(method, url, body) {
  const opt = { method, headers: { 'X-MUP': '1' }, credentials: 'same-origin' };
  if (body instanceof FormData) opt.body = body;
  else if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(url, opt); } catch (_) { throw new Error('تعذّر الاتصال بالخادم — تحقق من الاتصال'); }
  const data = (r.headers.get('content-type') || '').includes('json') ? await r.json() : {};
  if (r.status === 401 && !url.startsWith('/api/auth') && !url.startsWith('/api/setup')) { ME = null; if (!location.hash.startsWith('#/login')) go('#/login'); throw new Error(data.error || 'انتهت الجلسة'); }
  if (!r.ok) throw new Error(data.error || `خطأ (${r.status})`);
  return data;
}
const GET = (u) => api('GET', u), POST = (u, b) => api('POST', u, b ?? {}), PUT = (u, b) => api('PUT', u, b), DEL = (u, b) => api('DELETE', u, b ?? {});

// ===== UI helpers =====
function toast(msg, err = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (err ? ' err' : '');
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), err ? 6000 : 3500);
}
function go(h) { if (location.hash === h) route(); else location.hash = h; }
function avatar(u, cls = '') {
  if (u && u.avatar) return `<img class="av ${cls}" src="${esc(u.avatar)}" alt="">`;
  return `<span class="av ${cls}">${esc((u?.display_name || '?').trim().charAt(0))}</span>`;
}
function who(u, sub) {
  return `<div class="who">${avatar(u)}<div style="min-width:0"><div class="n">${esc(u.display_name)}</div><div class="u">${sub ?? `@${esc(u.username)} · <span class="mono">${esc(u.membership_no || '')}</span>`}</div></div></div>`;
}
const STATUS = { active: ['نشط', 'b-green'], banned: ['محظور', 'b-red'], suspended: ['موقوف', 'b-yellow'],
  pending: ['قيد المراجعة', 'b-yellow'], approved: ['مقبول', 'b-green'], rejected: ['مرفوض', 'b-red'], accepted: ['مقبولة', 'b-green'],
  draft: ['مسودة', 'b-gray'], open: ['مفتوحة', 'b-green'], closed: ['مغلقة', 'b-yellow'], finished: ['منتهية', 'b-blue'], cancelled: ['ملغاة', 'b-red'] };
const badge = (s, map = STATUS) => { const [t, c] = map[s] || [s, 'b-gray']; return `<span class="badge ${c}">${esc(t)}</span>`; };
const ROLE = { OWNER: ['المالك', 'b-gold'], ADMIN: ['مدير', 'b-red'], MODERATOR: ['مشرف', 'b-blue'], POINTS_MANAGER: ['مدير النقاط', 'b-green'], MEMBER: ['عضو', 'b-gray'] };
const roleBadge = (r) => badge(r, ROLE);
const TXTYPE = { add: ['إضافة', 'b-green'], deduct: ['خصم', 'b-red'], reversal: ['تصحيح', 'b-blue'] };
const SOURCE = { manual: 'يدوي', request: 'طلب نقاط', contest: 'مسابقة', reward: 'مكافأة', reversal: 'تصحيح' };
const levelBadge = (l) => l ? `<span class="badge" style="background:${esc(l.color)}22;color:${esc(l.color)};border-color:${esc(l.color)}66">${esc(l.name)}</span>` : '<span class="muted small">بدون مستوى</span>';
const ACTIONS = {
  login: 'تسجيل دخول', logout: 'تسجيل خروج', login_failed: 'محاولة دخول فاشلة', register: 'تسجيل حساب', setup_owner: 'إعداد المالك',
  profile_update: 'تعديل الملف الشخصي', password_change: 'تغيير كلمة المرور', member_create: 'إضافة عضو', member_update: 'تعديل عضو',
  member_ban: 'حظر حساب', member_suspend: 'إيقاف حساب', member_activate: 'تفعيل حساب', member_delete: 'حذف حساب', member_reset_password: 'إعادة تعيين كلمة مرور',
  points_add: 'إضافة نقاط', points_deduct: 'خصم نقاط', points_reverse: 'تصحيح عملية نقاط', request_create: 'تقديم طلب نقاط', request_approve: 'قبول طلب',
  request_reject: 'رفض طلب', contest_create: 'إنشاء مسابقة', contest_update: 'تعديل مسابقة', contest_delete: 'حذف مسابقة', contest_join: 'مشاركة في مسابقة',
  contest_entry_accept: 'قبول مشاركة', contest_entry_reject: 'رفض مشاركة', contest_winner_select: 'اختيار فائز مسابقة', contest_prize_deliver: 'تسليم جائزة مسابقة',
  contest_finish: 'إنهاء مسابقة', reward_period_create: 'إنشاء فترة مكافأة', reward_period_update: 'تعديل فترة مكافأة', reward_winner_select: 'اختيار فائز المكافأة',
  reward_winner_cancel: 'إلغاء اختيار فائز', reward_deliver: 'تأكيد تسليم مكافأة', announcement_create: 'إنشاء إعلان', announcement_update: 'تعديل إعلان',
  announcement_delete: 'حذف إعلان', announcement_pin: 'تثبيت إعلان', announcement_unpin: 'إلغاء تثبيت إعلان', level_create: 'إنشاء مستوى', level_update: 'تعديل مستوى',
  level_delete: 'حذف مستوى', level_change: 'تغيّر مستوى عضو', staff_create: 'إنشاء مشرف', staff_permissions_update: 'تعديل صلاحيات مشرف', settings_update: 'تعديل الإعدادات', export: 'تصدير بيانات',
  notification_send: 'إرسال إشعار', notification_delete: 'حذف إشعار مرسل', push_subscribe: 'تفعيل إشعارات الجوال',
};
function fmtDetails(d) {
  if (!d) return '';
  let o; try { o = JSON.parse(d); } catch (_) { return esc(d); }
  if (typeof o !== 'object' || !o) return esc(String(o));
  return Object.entries(o).map(([k, v]) => `<span class="muted">${esc(k)}:</span> ${esc(typeof v === 'object' ? JSON.stringify(v) : v)}`).join(' · ');
}
function pager(p, onPage) {
  const pages = Math.max(1, Math.ceil((p.total || 0) / p.size));
  if (pages <= 1) return '';
  const id = 'pg' + Math.random().toString(36).slice(2);
  setTimeout(() => { const el = document.getElementById(id); if (!el) return; el.onclick = (e) => { const b = e.target.closest('[data-p]'); if (b) onPage(+b.dataset.p); }; });
  return `<div class="pager" id="${id}"><button class="btn sm" data-p="${p.page - 1}" ${p.page <= 1 ? 'disabled' : ''}>السابق</button>
    <span class="muted small">صفحة ${p.page} من ${pages} · ${nf(p.total)} سجل</span>
    <button class="btn sm" data-p="${p.page + 1}" ${p.page >= pages ? 'disabled' : ''}>التالي</button></div>`;
}

// ===== Modal =====
function modal({ title, body, okText = 'حفظ', okClass = 'primary', wide = false, onOk, cancelText = 'إلغاء', noOk = false }) {
  return new Promise((resolve) => {
    const root = $('#modal-root');
    const wrap = document.createElement('div');
    wrap.className = 'modal-bg';
    wrap.innerHTML = `<div class="modal ${wide ? 'wide' : ''}"><h2>${esc(title)}</h2><form class="m-form">${body}
      <div class="foot">${noOk ? '' : `<button class="btn ${okClass}" type="submit">${esc(okText)}</button>`}<button class="btn ghost" type="button" data-x>${esc(cancelText)}</button></div></form></div>`;
    root.appendChild(wrap);
    const close = (v) => { wrap.remove(); resolve(v); };
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(null); });
    $('[data-x]', wrap).onclick = () => close(null);
    const form = $('.m-form', wrap);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('button[type=submit]', form);
      if (btn) btn.disabled = true;
      try { const r = onOk ? await onOk(form) : true; if (r !== false) close(r ?? true); }
      catch (err) { toast(err.message, true); }
      finally { if (btn) btn.disabled = false; }
    };
    const first = $('input:not([type=hidden]),textarea,select', form); if (first) first.focus();
  });
}
const confirmBox = (title, html, okText = 'تأكيد', okClass = 'primary') => modal({ title, body: `<div>${html}</div>`, okText, okClass });
const fd = (form) => Object.fromEntries(new FormData(form).entries());

// ===== Layout =====
function navItems() {
  const items = [
    ['', 'الحساب', null],
    ['#/home', '🏠 الرئيسية'], ['#/profile', '👤 ملفي الشخصي'], ['#/my-points', '💎 نقاطي وعملياتي'],
    ...(RQ() ? [['#/requests', '📝 طلب نقاط', null, !ME.requests_enabled ? 'متوقف' : null]] : []),
    ['#/notifications', '🔔 الإشعارات', ME.unread_notifications],
    ['', 'المجتمع', null],
    ['#/leaderboard', '🏆 الترتيب'], ['#/contests', '🎯 المسابقات والفعاليات'], ['#/rewards', '💰 المكافآت'],
    ['#/announcements', '📢 الإعلانات', ME.new_announcements],
  ];
  const admin = [
    ['stats.view', '#/admin/stats', '📊 الإحصائيات'],
    ['members.view', '#/admin/members', '👥 إدارة الأعضاء'],
    ['points.manage', '#/admin/points', '➕ إضافة / خصم نقاط'],
    ['points.log', '#/admin/transactions', '📒 سجل النقاط'],
    ...(RQ() ? [['requests.review', '#/admin/requests', '📥 طلبات النقاط', ME.pending_requests]] : []),
    [['contests.manage', 'contests.entries', 'contests.winners'], '#/admin/contests', '🎯 إدارة المسابقات'],
    [['rewards.manage', 'rewards.winners'], '#/admin/rewards', '💰 إدارة المكافآت'],
    ['announcements.manage', '#/admin/announcements', '📢 إدارة الإعلانات'],
    ['notifications.send', '#/admin/notify', '📲 إرسال إشعار'],
    ['levels.manage', '#/admin/levels', '🎖️ المستويات'],
    ['staff.manage', '#/admin/staff', '🛡️ المشرفون والصلاحيات'],
    ['activity.view', '#/admin/activity', '🧾 سجل النشاطات'],
    ['settings.manage', '#/admin/settings', '⚙️ إعدادات الموقع'],
  ].filter(([p]) => (Array.isArray(p) ? p.some(can) : can(p)));
  if (admin.length) { items.push(['', 'الإدارة', null]); for (const [, h, t, c] of admin) items.push([h, t, c]); }
  return items;
}
const ICONS = {
  home: '<svg viewBox="0 0 24 24"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>',
  trophy: '<svg viewBox="0 0 24 24"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 2l2.9 6.9L22 10l-5.5 4.8L18 22l-6-3.6L6 22l1.5-7.2L2 10l7.1-1.1z"/></svg>',
  gift: '<svg viewBox="0 0 24 24"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v9H5v-9M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/></svg>',
  bell: '<svg viewBox="0 0 24 24"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>',
};
const bellHtml = () => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>${ME.unread_notifications ? `<span class="dot">${ME.unread_notifications}</span>` : ''}`;
function renderShell(title) {
  const h = location.hash.split('?')[0];
  document.body.classList.remove('menu-open');
  $('#app').innerHTML = `<div class="side-bd" id="sidebd"></div><div class="shell">
    <aside class="side" id="side">
      <div class="brand"><div class="logo">M</div><div style="flex:1;min-width:0"><b>${esc(ME.site_name)}</b></div><button class="btn sm ghost side-x" id="sidex" aria-label="إغلاق القائمة">✕</button></div>
      <a href="#/profile" class="side-me">${avatar(ME.user)}<div style="min-width:0"><div class="n">${esc(ME.user.display_name)}</div>
        ${isOwner() ? '<span class="owner-badge">👑 مالك الموقع</span>' : `<div class="small muted">${esc(ME.user.role_label)} · <span class="mono">${esc(ME.user.membership_no)}</span></div>`}</div></a>
      ${ME.owner && !isOwner() ? `<div class="side-owner"><span class="av-ring">${avatar(ME.owner)}</span><div style="min-width:0"><div class="small muted">مالك الموقع</div><div class="n">👑 ${esc(ME.owner.display_name)}</div></div></div>` : ''}
      <nav class="nav">${navItems().map(([href, t, c, note]) => href ? `<a href="${href}" class="${h === href || (href !== '#/home' && h.startsWith(href.replace(/s$/, ''))) ? 'active' : ''}">${t}${c ? `<span class="count">${c}</span>` : ''}${note ? `<span class="badge b-gray" style="margin-right:auto">${note}</span>` : ''}</a>` : `<div class="nav-group">${t}</div>`).join('')}</nav>
      <div style="padding:14px 10px"><button class="btn ghost" style="width:100%" id="logout">🚪 تسجيل الخروج</button></div>
    </aside>
    <div class="main">
      <div class="top"><button class="btn sm menu-btn" id="menu">☰</button><div class="title">${esc(title)}</div><div class="spacer"></div>
        <a class="btn sm ghost bell" href="#/notifications" aria-label="الإشعارات">${bellHtml()}</a>
        <a href="#/profile" class="who" style="color:inherit">${avatar(ME.user)}<div class="n" style="font-size:13px">${esc(ME.user.display_name)}</div></a>
      </div>
      <div class="content" id="view"><div class="empty">جاري التحميل…</div></div>
    </div></div>
    <nav class="bnav">${[['#/home', 'الرئيسية', 'home'], ['#/leaderboard', 'الترتيب', 'trophy'], (can('points.manage') ? ['#/admin/points', '', 'plus', 'fab'] : ['#/rewards', '', 'gift', 'fab']), ['#/contests', 'المسابقات', 'star'], ['#/notifications', 'الإشعارات', 'bell']]
      .map(([href, t, ic, cls]) => `<a href="${href}" class="${cls || ''} ${h === href || (href !== '#/home' && h.startsWith(href.replace(/s$/, ''))) ? 'on' : ''}" ${cls ? `aria-label="${can('points.manage') ? 'إضافة / خصم نقاط' : 'المكافآت'}"` : ''}>${ICONS[ic]}${t}${ic === 'bell' && ME.unread_notifications ? `<span class="cnt">${ME.unread_notifications}</span>` : ''}</a>`).join('')}</nav>`;
  const setMenu = (open) => { $('#side').classList.toggle('open', open); document.body.classList.toggle('menu-open', open); };
  $('#menu').onclick = () => setMenu(!$('#side').classList.contains('open'));
  $('#sidex').onclick = () => setMenu(false);
  $('#sidebd').onclick = () => setMenu(false);
  $('#side').addEventListener('click', (e) => { if (e.target.closest('a')) setMenu(false); });
  $('#logout').onclick = async () => {
    let endpoint = null; try { const sub = await PUSH.current(); if (sub) { endpoint = sub.endpoint; await sub.unsubscribe(); } } catch (_) { /* */ }
    await POST('/api/auth/logout', { endpoint }).catch(() => {}); ME = null; go('#/login');
  };
  return $('#view');
}
async function refreshMe() { ME = await GET('/api/me'); document.title = ME.site_name; return ME; }


// =====================================================================
// إشعارات الجوال (Web Push)
// =====================================================================
const PUSH = {
  supported: () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
  isIOS: () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
  standalone: () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true,
  reg: null,
  async register() {
    if (!('serviceWorker' in navigator)) return null;
    try { this.reg = await navigator.serviceWorker.register('/sw.js'); } catch (_) { this.reg = null; }
    return this.reg;
  },
  async current() {
    if (!this.supported()) return null;
    const reg = this.reg || await this.register();
    return reg ? reg.pushManager.getSubscription() : null;
  },
  // الحالة: unsupported | ios-install | denied | on | off
  async state() {
    if (this.isIOS() && !this.standalone()) return 'ios-install';
    if (!this.supported()) return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    const sub = await this.current();
    return sub && Notification.permission === 'granted' ? 'on' : 'off';
  },
  async enable() {
    if (this.isIOS() && !this.standalone()) throw new Error('على الآيفون: أضف الموقع للشاشة الرئيسية أولاً ثم افتحه منها');
    if (!this.supported()) throw new Error('متصفحك لا يدعم إشعارات الجوال — استخدم Chrome أو Safari الحديث');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error(perm === 'denied' ? 'رفضت الإذن — فعّله من إعدادات المتصفح للموقع' : 'لم يتم منح الإذن');
    const reg = this.reg || await this.register();
    if (!reg) throw new Error('تعذّر تشغيل خدمة الإشعارات');
    await navigator.serviceWorker.ready;
    const { key } = await GET('/api/push/key');
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const raw = atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - key.length % 4) % 4));
      const appKey = Uint8Array.from(raw, c => c.charCodeAt(0));
      try { sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey }); }
      catch (e) { throw new Error('تعذّر الاشتراك في الإشعارات: ' + (e.message || e)); }
    }
    await POST('/api/push/subscribe', sub.toJSON());
    return sub;
  },
  async disable() {
    const sub = await this.current();
    if (sub) { await POST('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
  },
  // يحدّث الاشتراك بصمت إذا كان الإذن ممنوحاً (مثلاً بعد تسجيل دخول جديد على نفس الجهاز)
  async sync() {
    try { if (this.supported() && Notification.permission === 'granted') { const sub = await this.current(); if (sub) await POST('/api/push/subscribe', sub.toJSON()); } } catch (_) { /* */ }
  },
};

function pushInstructions(state) {
  if (state === 'ios-install') return `<div class="confirm-box small"><b>📱 على الآيفون:</b><ol style="margin:6px 0 0;padding-right:18px;line-height:1.9">
    <li>افتح الموقع من <b>Safari</b></li><li>اضغط زر المشاركة <b>⬆️</b> تحت الشاشة</li><li>اختر <b>«إضافة إلى الشاشة الرئيسية»</b></li>
    <li>افتح الموقع من الأيقونة الجديدة وارجع لهذا الزر</li></ol><div class="muted" style="margin-top:4px">يحتاج iOS 16.4 أو أحدث.</div></div>`;
  if (state === 'denied') return `<div class="confirm-box small">⛔ الإشعارات محظورة لهذا الموقع. افتح إعدادات المتصفح ← إعدادات المواقع ← الإشعارات، واسمح لهذا الموقع، ثم ارجع هنا.</div>`;
  if (state === 'unsupported') return `<div class="confirm-box small">متصفحك الحالي لا يدعم إشعارات الجوال. جرّب Google Chrome على أندرويد، أو Safari على آيفون بعد إضافة الموقع للشاشة الرئيسية.</div>`;
  return '';
}
async function pushCard(where) {
  const st = await PUSH.state();
  if (st === 'on') return where === 'home' ? '' : `<div class="card push-card"><div class="card-h"><h3>🔔 إشعارات الجوال</h3><span class="badge b-green">مفعّلة على هذا الجهاز</span></div>
    <div class="btns"><button class="btn" id="pushtest">إرسال إشعار تجريبي لي</button><button class="btn ghost" id="pushoff">إيقاف على هذا الجهاز</button></div></div>`;
  if (where === 'home') { try { if (localStorage.getItem('mup_push_dismiss') === '1') return ''; } catch (_) { /* */ } }
  return `<div class="card push-card"><div class="card-h"><h3>🔔 فعّل إشعارات الجوال</h3>${where === 'home' ? '<div class="spacer"></div><button class="btn sm ghost" id="pushx" aria-label="إخفاء">✕</button>' : ''}</div>
    <p class="small muted" style="margin:0 0 10px">توصلك الإعلانات والنقاط والمسابقات والمكافآت على جوالك حتى لو الموقع مسكّر.</p>
    ${pushInstructions(st)}${st === 'off' ? '<button class="btn primary" id="pushon" style="width:100%">تفعيل الإشعارات</button>' : ''}</div>`;
}
function bindPushCard(root) {
  const on = $('#pushon', root), off = $('#pushoff', root), test = $('#pushtest', root), x = $('#pushx', root);
  if (on) on.onclick = async () => { on.disabled = true; try { await PUSH.enable(); toast('✅ تم تفعيل إشعارات الجوال'); reload(); } catch (e) { toast(e.message, true); on.disabled = false; } };
  if (off) off.onclick = async () => { await PUSH.disable(); toast('تم إيقاف الإشعارات على هذا الجهاز'); reload(); };
  if (test) test.onclick = async () => { try { await POST('/api/push/test'); toast('أُرسل — سيصلك خلال ثوانٍ'); } catch (e) { toast(e.message, true); } };
  if (x) x.onclick = () => { try { localStorage.setItem('mup_push_dismiss', '1'); } catch (_) { /* */ } x.closest('.push-card').remove(); };
}

// ===== Router =====
const routes = [];
const R = (pattern, title, fn, guard) => routes.push({ re: new RegExp('^' + pattern.replace(/:\w+/g, '([^/]+)') + '$'), title, fn, guard });

async function route() {
  const hash = location.hash || '#/home';
  const [p, qs] = hash.slice(1).split('?');
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  if (['/login', '/register', '/setup'].includes(p)) return authPage(p.slice(1));
  try { await refreshMe(); } catch (e) { return; }
  if (ME.user.must_change_password && p !== '/profile') { toast('يجب تغيير كلمة المرور المؤقتة أولاً', true); return go('#/profile'); }
  for (const r of routes) {
    const m = p.match(r.re);
    if (!m) continue;
    if (r.guard && !(Array.isArray(r.guard) ? r.guard.some(can) : can(r.guard))) { renderShell('غير مصرح').innerHTML = `<div class="card empty">⛔ ليست لديك صلاحية للوصول لهذه الصفحة</div>`; return; }
    const view = renderShell(r.title);
    try { await r.fn(view, ...m.slice(1).map(decodeURIComponent), query); }
    catch (e) { view.innerHTML = `<div class="card empty">⚠️ ${esc(e.message)}</div>`; }
    window.scrollTo(0, 0);
    return;
  }
  go('#/home');
}
window.addEventListener('hashchange', route);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#side.open')) { $('#side').classList.remove('open'); document.body.classList.remove('menu-open'); } });
const reload = () => route();

// ===== Auth pages =====
async function authPage(kind) {
  let info;
  try { info = await GET('/api/public/info'); } catch (e) { $('#app').innerHTML = `<div class="auth"><div class="box empty">⚠️ ${esc(e.message)}</div></div>`; return; }
  if (info.needs_setup && kind !== 'setup') return go('#/setup');
  if (!info.needs_setup && kind === 'setup') return go('#/login');
  document.title = info.site_name;
  const titles = { login: 'تسجيل الدخول', register: 'إنشاء حساب جديد', setup: 'إعداد الموقع — إنشاء حساب المالك' };
  $('#app').innerHTML = `<div class="auth"><form class="box" id="af">
    <div class="logo"><span>M</span></div><h1 class="goldtxt">${esc(info.site_name)}</h1><p class="muted" style="text-align:center;margin-top:-6px">${titles[kind]}</p>
    ${kind === 'setup' ? `<div class="confirm-box small">هذا أول تشغيل للموقع. الحساب الذي ستنشئه الآن هو حساب <b class="gold">OWNER</b> الرئيسي بكل الصلاحيات، ولا يمكن لأي مشرف حذفه أو تغيير صلاحياته.</div>
      <div class="field"><label>اسم الموقع</label><input class="input" name="site_name" value="${esc(info.site_name)}"></div>` : ''}
    <div class="field"><label>اسم المستخدم</label><input class="input" name="username" autocomplete="username" required dir="ltr" placeholder="english_name"></div>
    ${kind !== 'login' ? `<div class="field"><label>الاسم الظاهر</label><input class="input" name="display_name" required></div>` : ''}
    <div class="field"><label>كلمة المرور</label><input class="input" type="password" name="password" autocomplete="${kind === 'login' ? 'current-password' : 'new-password'}" required ${kind === 'login' ? '' : 'minlength="6"'}></div>
    ${kind !== 'login' ? `<div class="field"><label>تأكيد كلمة المرور</label><input class="input" type="password" name="password2" required></div>` : ''}
    <button class="btn primary" style="width:100%;padding:11px">${kind === 'login' ? 'دخول' : kind === 'setup' ? 'إنشاء حساب المالك' : 'إنشاء الحساب'}</button>
    ${kind === 'login' && info.registration_enabled ? `<p style="text-align:center" class="small">ليس لديك حساب؟ <a href="#/register">سجّل الآن</a></p>` : ''}
    ${kind === 'register' ? `<p style="text-align:center" class="small">لديك حساب؟ <a href="#/login">ادخل</a></p>` : ''}
    ${kind === 'login' && !info.registration_enabled ? `<p style="text-align:center" class="small muted">التسجيل يتم عن طريق الإدارة</p>` : ''}
  </form></div>`;
  $('#af').onsubmit = async (e) => {
    e.preventDefault();
    const b = fd(e.target);
    if (kind !== 'login' && b.password !== b.password2) return toast('كلمتا المرور غير متطابقتين', true);
    const btn = $('button', e.target); btn.disabled = true;
    try {
      await POST(kind === 'login' ? '/api/auth/login' : kind === 'setup' ? '/api/setup' : '/api/auth/register', b);
      PUSH.sync();
      go('#/home');
    } catch (err) { toast(err.message, true); } finally { btn.disabled = false; }
  };
}

// =====================================================================
// صفحات العضو
// =====================================================================
R('/home', 'الرئيسية', async (v) => {
  const [anns, contests, notifs, lb] = await Promise.all([GET('/api/announcements'), GET('/api/contests'), GET('/api/notifications?size=5'), GET('/api/leaderboard?period=all')]);
  const u = ME.user, lvl = ME.level, next = ME.next_level;
  const base = lvl?.min_points || 0;
  const prog = next ? Math.max(0, Math.min(100, Math.round(((u.total_earned - base) / (next.min_points - base)) * 100))) : (lvl ? 100 : 0);
  const t = new Date().toISOString();
  const open = contests.rows.filter(c => c.status === 'open' && c.end_at > t).sort((x, y) => x.end_at.localeCompare(y.end_at));
  const hero = open[0];
  const [p1, p2, p3] = lb.rows;
  const mine = lb.rows.find(r => r.id === u.id);
  const gap = mine && mine.rank > 1 ? lb.rows[0].points - mine.points + 1 : 0;
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'صباح الخير يا' : hour < 18 ? 'نهارك سعيد يا' : 'مساء الخير يا';
  const pod = (x, cls, n) => x ? `<div class="pod ${cls}"><span class="av-wrap">${avatar(x, cls === 'p1' ? 'md' : '')}</span><div class="nm">${esc(x.display_name)}</div><div class="pts">${nf(x.points)}</div><div class="base">${n}</div></div>`
    : `<div class="pod ${cls}"><div class="av" style="margin:0 auto 8px">—</div><div class="nm muted">فارغ</div><div class="base">${n}</div></div>`;
  const C = 2 * Math.PI * 31;
  v.innerHTML = `
    <div style="display:flex;align-items:center;gap:12px;margin-bottom:18px;animation:up .5s both">
      <span class="av-ring">${avatar(u, 'md')}</span>
      <div style="min-width:0"><div class="small muted">${greet}</div><div style="font-size:20px;font-weight:900;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(u.display_name)}</div>${isOwner() ? '<span class="owner-badge">👑 مالك الموقع</span>' : ''}</div>
    </div>
    ${ME.owner ? `<div class="boss-card">
      <div class="boss-glow"></div>
      <span class="boss-av">${ME.owner.avatar ? `<img src="${esc(ME.owner.avatar)}" alt="">` : `<span>${esc(ME.owner.display_name.trim().charAt(0))}</span>`}</span>
      <div style="min-width:0;position:relative"><div class="boss-crown">👑 مالك الموقع</div><div class="boss-name goldtxt">${esc(ME.owner.display_name)}</div>
        <div class="small muted">${ME.owner.bio ? esc(ME.owner.bio) : `زعيم ${esc(ME.site_name)}`}</div></div>
    </div>` : ''}
    <div class="grid g2" style="align-items:start">
      <div>
        <div class="mstage"><div class="mcard" id="mcard">
          <div class="holo"></div><div class="crest">M</div>
          <div class="c-top"><div class="mbrand goldtxt">${esc(ME.site_name)}</div><div class="chip"></div></div>
          <div class="c-bal"><small>رصيد النقاط</small><div><span class="num goldtxt" id="bal" data-to="${u.balance}">0</span></div></div>
          <div class="c-bot"><div><div class="mno">${esc(u.membership_no)}</div>${lvl ? `<div class="lvlb" style="color:${esc(lvl.color)}">${esc(lvl.name)}</div>` : ''}</div>
            ${isOwner() ? '<div class="rank">الصفة<b>👑 مالك الموقع</b></div>' : `<div class="rank">الترتيب<b>${ME.rank ? `#${ME.rank.rank} من ${nf(ME.rank.total)}` : '—'}</b></div>`}</div>
        </div></div>
        <div class="card lvlcard">
          <div class="ring"><svg width="76" height="76"><defs><linearGradient id="gg" x1="0" x2="1"><stop offset="0" stop-color="#f7e39a"/><stop offset="1" stop-color="#8a6414"/></linearGradient></defs>
            <circle cx="38" cy="38" r="31" stroke="rgba(255,255,255,.08)" stroke-width="7" fill="none"/>
            <circle class="arc" id="arc" cx="38" cy="38" r="31" stroke="url(#gg)" stroke-width="7" fill="none" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C}" data-p="${prog}"/></svg><div class="v">${prog}%</div></div>
          <div style="min-width:0"><h3 style="margin:0;color:${esc(lvl?.color || 'var(--gold2)')}">${esc(lvl?.name || 'بدون مستوى')}</h3><div class="small muted">مستواك الحالي</div>
            <div class="small" style="margin-top:6px">${next ? `باقي <b>${nf(next.min_points - u.total_earned)} نقطة</b> لتصير <b class="gold">${esc(next.name)}</b>` : lvl ? '<span class="gold">وصلت لأعلى مستوى 👑</span>' : 'لا توجد مستويات بعد'}</div></div>
        </div>
        <div class="grid g3 keep2" style="grid-template-columns:repeat(3,minmax(0,1fr))">
          <div class="stat" style="text-align:center"><div class="v plus" style="font-size:22px">${nf(u.total_earned)}</div><div class="k">إجمالي المكتسب</div></div>
          <div class="stat" style="text-align:center"><div class="v" style="font-size:22px">${isOwner() ? '👑' : ME.rank ? '#' + ME.rank.rank : '—'}</div><div class="k">${isOwner() ? 'مالك الموقع' : ME.rank ? `من ${nf(ME.rank.total)} عضو` : 'خارج الترتيب'}</div></div>
          <div class="stat" style="text-align:center"><div class="v minus" style="font-size:22px">${nf(u.total_deducted)}</div><div class="k">إجمالي المخصوم</div></div>
        </div>
      </div>
      <div>
        ${hero ? `<div class="hero-contest"><span class="live"><i></i>مفتوحة الآن</span>
          <h2 style="margin:10px 0 2px;font-size:22px">${esc(hero.title)}</h2>
          <div class="small" style="color:#e8c9b5">${hero.prize_value || hero.bonus_points ? `الجائزة: ${esc(hero.prize_type)} ${esc(hero.prize_value)}${hero.bonus_points ? ` + ${nf(hero.bonus_points)} نقطة` : ''}` : esc(hero.description.slice(0, 80))}</div>
          <div class="cdown" data-end="${hero.end_at}"><div><b>00</b><small>يوم</small></div><div><b>00</b><small>ساعة</small></div><div><b>00</b><small>دقيقة</small></div><div><b>00</b><small>ثانية</small></div></div>
          <a class="btn primary" style="width:100%;margin-top:14px;padding:12px" href="#/contest/${hero.id}">${hero.my_entry ? `مشاركتك: ${STATUS[hero.my_entry][0]}` : 'شارك الآن'}</a></div>`
          : `<div class="card empty" style="margin-bottom:16px">🎯 لا توجد مسابقة مفتوحة حالياً</div>`}
        <div class="sec" style="margin-top:6px"><h2>كبار العائلة</h2><a href="#/leaderboard" class="small">الترتيب الكامل ←</a></div>
        ${lb.rows.length ? `<div class="podium">${pod(p2, 'p2', 2)}${pod(p1, 'p1', 1)}${pod(p3, 'p3', 3)}</div>` : '<div class="card empty">لا يوجد ترتيب بعد</div>'}
        ${gap ? `<div class="gapline">⚡ <span>باقي <b class="gold">${nf(gap)} نقطة</b> وتاخذ المركز الأول</span></div>` : mine && mine.rank === 1 ? `<div class="gapline">👑 <span>أنت <b class="gold">الأول</b> في العائلة — حافظ على مركزك</span></div>` : ''}
      </div>
    </div>
    <div class="grid g2">
      <div class="card tight"><div class="card-h" style="padding:16px 16px 0"><h3>📢 آخر الإعلانات</h3><div class="spacer"></div><a href="#/announcements" class="small">الكل</a></div>
        ${anns.rows.slice(0, 4).map(a => `<a class="list-item ${a.is_read ? '' : 'unread'}" href="#/announcement/${a.id}" style="color:inherit"><div class="grow"><b>${a.pinned ? '📌 ' : ''}${esc(a.title)}</b> ${a.is_read ? '' : '<span class="badge b-gold">جديد</span>'}<div class="small muted">${fmtDate(a.publish_at)}</div></div></a>`).join('') || '<div class="empty">لا توجد إعلانات</div>'}
      </div>
      <div class="card tight"><div class="card-h" style="padding:16px 16px 0"><h3>🔔 آخر الإشعارات</h3><div class="spacer"></div><a href="#/notifications" class="small">الكل</a></div>
        ${notifs.rows.map(n => `<div class="list-item ${n.is_read ? '' : 'unread'}"><div class="grow"><b>${esc(n.title)}</b><div class="small muted">${esc(n.body || '')}</div><div class="small muted">${ago(n.created_at)}</div></div></div>`).join('') || '<div class="empty">لا توجد إشعارات</div>'}
      </div>
    </div>`;
  animateHome(v);
  const pc = await pushCard('home');
  if (pc && v.isConnected) { v.insertAdjacentHTML('afterbegin', pc); bindPushCard(v); }
});

let homeTimers = [];
function animateHome(v) {
  homeTimers.forEach(clearInterval); homeTimers = [];
  const bal = $('#bal', v);
  if (bal) {
    const to = +bal.dataset.to; let t0 = null;
    const step = (t) => { if (!bal.isConnected) return; t0 ??= t; const p = Math.min(1, (t - t0) / 1600); bal.textContent = nf(Math.round(to * (1 - Math.pow(1 - p, 4)))); if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  const arc = $('#arc', v);
  if (arc) setTimeout(() => { const C = +arc.getAttribute('stroke-dasharray'); arc.style.strokeDashoffset = C * (1 - (+arc.dataset.p) / 100); }, 250);
  const card = $('#mcard', v);
  if (card) {
    let hover = false, a = 0;
    const tilt = (x, y) => { card.style.transform = `rotateY(${x * 14}deg) rotateX(${-y * 12}deg)`; };
    card.addEventListener('pointermove', (e) => { hover = true; const r = card.getBoundingClientRect(); tilt((e.clientX - r.left) / r.width - 0.5, (e.clientY - r.top) / r.height - 0.5); });
    card.addEventListener('pointerleave', () => { hover = false; });
    const idle = () => { if (!card.isConnected) return; if (!hover) { a += 0.012; tilt(Math.sin(a) * 0.25, Math.cos(a * 0.8) * 0.15); } requestAnimationFrame(idle); };
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) requestAnimationFrame(idle);
  }
  $$('[data-end]', v).forEach(el => {
    const b = $$('b', el);
    const upd = () => { let s = Math.max(0, Math.floor((new Date(el.dataset.end) - Date.now()) / 1000)); [Math.floor(s / 86400), Math.floor(s % 86400 / 3600), Math.floor(s % 3600 / 60), s % 60].forEach((n, i) => { b[i].textContent = String(n).padStart(2, '0'); }); };
    upd(); homeTimers.push(setInterval(upd, 1000));
  });
}

R('/profile', 'ملفي الشخصي', async (v) => {
  const u = ME.user;
  const act = await GET('/api/me/activity?size=15');
  v.innerHTML = `
    ${u.must_change_password ? '<div class="card" style="border-color:var(--red)">⚠️ <b>يجب تغيير كلمة المرور المؤقتة</b> قبل استخدام الموقع.</div>' : ''}
    <div class="grid g2">
      <div class="card"><h2>المعلومات</h2>
        <div style="display:flex;gap:14px;align-items:center;margin-bottom:14px">${avatar(u, 'lg')}<div><h2 style="margin:0">${esc(u.display_name)}</h2><div class="muted">@${esc(u.username)}</div><div style="margin-top:4px">${roleBadge(u.role)} ${levelBadge(ME.level)}</div></div></div>
        <div class="kv">
          <div>رقم العضوية</div><div class="mono gold">${esc(u.membership_no)}</div>
          <div>تاريخ التسجيل</div><div>${fmtDate(u.created_at)}</div>
          <div>حالة الحساب</div><div>${badge(u.status)}</div>
          <div>رصيد النقاط</div><div class="gold"><b>${nf(u.balance)}</b></div>
          <div>إجمالي المكتسب</div><div class="plus">${nf(u.total_earned)}</div>
          <div>إجمالي المخصوم</div><div class="minus">${nf(u.total_deducted)}</div>
          <div>الترتيب</div><div>${ME.rank ? `#${ME.rank.rank} من ${ME.rank.total}` : '—'}</div>
          <div>آخر ظهور</div><div>${ago(u.last_seen, true)}</div>
        </div>
      </div>
      <div>
        <form class="card" id="pf"><h2>تعديل معلوماتي</h2>
          <div class="field"><label>الاسم الظاهر</label><input class="input" name="display_name" value="${esc(u.display_name)}" required></div>
          <div class="field"><label>نبذة</label><textarea class="input" name="bio" maxlength="300">${esc(u.bio || '')}</textarea></div>
          <div class="field"><label>الصورة الشخصية</label><input class="input" type="file" name="avatar" accept="image/*">${u.avatar ? '<label class="check"><input type="checkbox" name="remove_avatar" value="1"> إزالة الصورة الحالية</label>' : ''}</div>
          <p class="hint">اسم المستخدم ورقم العضوية والنقاط لا يمكن تعديلها إلا من الإدارة.</p>
          <button class="btn primary">حفظ</button>
        </form>
        <form class="card" id="pw"><h2>تغيير كلمة المرور</h2>
          <div class="field"><label>كلمة المرور الحالية</label><input class="input" type="password" name="current" required autocomplete="current-password"></div>
          <div class="field"><label>كلمة المرور الجديدة</label><input class="input" type="password" name="new_password" required minlength="6" autocomplete="new-password"></div>
          <div class="field"><label>تأكيد كلمة المرور الجديدة</label><input class="input" type="password" name="new2" required></div>
          <button class="btn primary">تغيير</button>
        </form>
      </div>
    </div>
    <div class="card tight"><div style="padding:14px"><h3>سجل نشاطاتي</h3></div>${activityTable(act.rows, false)}</div>`;
  $('#pf').onsubmit = async (e) => {
    e.preventDefault();
    try { await PUT('/api/me', new FormData(e.target)); toast('تم حفظ معلوماتك'); reload(); } catch (err) { toast(err.message, true); }
  };
  $('#pw').onsubmit = async (e) => {
    e.preventDefault(); const b = fd(e.target);
    if (b.new_password !== b.new2) return toast('كلمتا المرور غير متطابقتين', true);
    try { await PUT('/api/me/password', b); toast('تم تغيير كلمة المرور'); e.target.reset(); reload(); } catch (err) { toast(err.message, true); }
  };
});

function txTable(rows, { showUser = false, canReverse = false } = {}) {
  if (!rows.length) return '<div class="empty">لا توجد عمليات</div>';
  return `<div class="scroll"><table class="t"><thead><tr><th>#</th>${showUser ? '<th>العضو</th>' : ''}<th>النوع</th><th>النقاط</th><th>قبل</th><th>بعد</th><th>السبب</th><th>المصدر</th><th>المسؤول</th><th>التاريخ</th>${canReverse ? '<th></th>' : ''}</tr></thead><tbody>
    ${rows.map(t => `<tr><td class="mono small">${t.id}</td>
      ${showUser ? `<td><a href="#/admin/member/${t.user_id}">${esc(t.display_name)}</a><div class="small muted mono">${esc(t.membership_no)}</div></td>` : ''}
      <td>${badge(t.type, TXTYPE)}${t.reversed_by ? ` <span class="badge b-gray" title="تم تصحيحها بالعملية #${t.reversed_by}">مُصحّحة #${t.reversed_by}</span>` : ''}</td>
      <td class="${t.delta > 0 ? 'plus' : 'minus'}">${t.delta > 0 ? '+' : ''}${nf(t.delta)}</td>
      <td class="muted">${nf(t.balance_before)}</td><td><b>${nf(t.balance_after)}</b></td>
      <td style="max-width:280px">${esc(t.reason)}</td><td class="small">${SOURCE[t.source] || t.source}</td>
      <td class="small">${esc(t.actor_name)}</td><td class="small muted">${fmtDate(t.created_at)}</td>
      ${canReverse ? `<td>${t.type !== 'reversal' && !t.reversed_by ? `<button class="btn sm" data-rev="${t.id}" data-info="${esc(`${t.display_name || ''}: ${t.delta > 0 ? '+' : ''}${t.delta} — ${t.reason}`)}">↩️ تصحيح</button>` : ''}</td>` : ''}
    </tr>`).join('')}</tbody></table></div>`;
}
function bindReverse(root, after) {
  $$('[data-rev]', root).forEach(b => b.onclick = () => modal({
    title: `تصحيح العملية #${b.dataset.rev}`, okText: 'تنفيذ التصحيح', okClass: 'danger',
    body: `<div class="confirm-box">${esc(b.dataset.info)}</div><p class="small muted">سيتم إنشاء عملية عكسية موثقة تُلغي أثر هذه العملية على الرصيد. العملية الأصلية تبقى في السجل ولا تُحذف.</p>
      <div class="field"><label>سبب التصحيح</label><input class="input" name="reason" required minlength="3"></div>`,
    onOk: async (f) => { await POST(`/api/admin/points/${b.dataset.rev}/reverse`, fd(f)); toast('تم التصحيح بعملية عكسية'); after(); },
  }));
}

R('/my-points', 'نقاطي وعملياتي', async (v, q) => {
  const load = async (pg = 1) => {
    const r = await GET(`/api/me/transactions?page=${pg}&size=30`);
    v.innerHTML = `<div class="grid g3" style="margin-bottom:16px">
        <div class="stat goldb"><div class="k">الرصيد الحالي</div><div class="v gold">${nf(ME.user.balance)}</div></div>
        <div class="stat"><div class="k">إجمالي المكتسب</div><div class="v plus">${nf(ME.user.total_earned)}</div></div>
        <div class="stat"><div class="k">إجمالي المخصوم</div><div class="v minus">${nf(ME.user.total_deducted)}</div></div></div>
      <div class="card tight"><div style="padding:14px"><h3>جميع عمليات النقاط الخاصة بي (${nf(r.total)})</h3></div>${txTable(r.rows)}${pager(r, load)}</div>`;
  };
  await load();
});

R('/requests', 'طلب نقاط', async (v) => {
  if (!RQ()) return go('#/home');
  const r = await GET('/api/requests/mine');
  v.innerHTML = `
    ${r.enabled ? `<form class="card" id="rf"><h2>📝 تقديم طلب نقاط جديد</h2>
      <p class="muted small">قدّم طلباً مقابل نشاط قمت به. ستراجعه الإدارة وتقرر عدد النقاط الممنوحة. الحد الأقصى للطلب: ${nf(r.max_points)} نقطة${r.daily_limit ? ` · ${r.daily_limit} طلبات يومياً` : ''}.</p>
      <div class="row"><div class="field"><label>نوع النشاط</label><input class="input" name="activity_type" required list="acts" placeholder="مثال: تنظيم فعالية">
        <datalist id="acts"><option>تنظيم فعالية</option><option>دعوة أعضاء جدد</option><option>مساعدة الأعضاء</option><option>محتوى مميز</option><option>مشاركة في حدث</option></datalist></div>
        <div class="field" style="max-width:180px"><label>النقاط المطلوبة</label><input class="input" type="number" name="requested_points" min="1" max="${r.max_points}" required></div></div>
      <div class="field"><label>وصف النشاط</label><textarea class="input" name="description" required minlength="5"></textarea></div>
      <div class="field"><label>صورة أو إثبات (اختياري)</label><input class="input" type="file" name="proof" accept="image/*"></div>
      <button class="btn primary">إرسال الطلب</button></form>` : '<div class="card empty">⏸️ طلبات النقاط متوقفة حالياً من قبل الإدارة</div>'}
    <div class="card tight"><div style="padding:14px"><h3>طلباتي</h3></div>
      ${r.rows.length ? `<div class="scroll"><table class="t"><thead><tr><th>#</th><th>النشاط</th><th>المطلوب</th><th>الحالة</th><th>الممنوح</th><th>ملاحظة</th><th>التاريخ</th></tr></thead><tbody>
      ${r.rows.map(x => `<tr><td class="mono small">${x.id}</td><td><b>${esc(x.activity_type)}</b><div class="small muted">${esc(x.description)}</div>${x.proof ? `<a class="small" href="${esc(x.proof)}" target="_blank">📎 الإثبات</a>` : ''}</td>
        <td>${nf(x.requested_points)}</td><td>${badge(x.status)}</td><td class="plus">${x.awarded_points ? '+' + nf(x.awarded_points) : '—'}</td>
        <td class="small">${x.status === 'rejected' ? `<span class="minus">السبب:</span> ${esc(x.reject_reason)}` : x.reviewer_name ? `راجعه: ${esc(x.reviewer_name)}` : ''}</td>
        <td class="small muted">${fmtDate(x.created_at)}${x.reviewed_at ? `<br>روجع: ${fmtDate(x.reviewed_at)}` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لم تقدم أي طلب بعد</div>'}
    </div>`;
  const f = $('#rf');
  if (f) f.onsubmit = async (e) => {
    e.preventDefault(); const b = $('button', f); b.disabled = true;
    try { await POST('/api/requests', new FormData(f)); toast('تم إرسال طلبك — حالته الآن: قيد المراجعة'); reload(); } catch (err) { toast(err.message, true); } finally { b.disabled = false; }
  };
});

R('/notifications', 'الإشعارات', async (v) => {
  const pc = await pushCard('page');
  const load = async (pg = 1) => {
    const r = await GET(`/api/notifications?page=${pg}&size=30`);
    v.innerHTML = pc + `<div class="card tight"><div class="card-h" style="padding:14px 14px 0"><h3>الإشعارات (${r.unread} غير مقروء)</h3><div class="spacer"></div>
        ${r.unread ? '<button class="btn sm" id="ra">✔️ تحديد الكل كمقروء</button>' : ''}${r.total ? '<button class="btn sm danger" id="da">🗑️ حذف الإشعارات</button>' : ''}</div>
      ${r.rows.map(n => `<div class="list-item ${n.is_read ? '' : 'unread'}"><div class="grow"><b>${esc(n.title)}</b><div>${esc(n.body || '')}</div><div class="small muted">${fmtDate(n.created_at)}</div></div>
        <div class="btns">${n.link ? `<a class="btn sm" href="${esc(n.link)}" data-open="${n.id}">فتح</a>` : ''}${n.is_read ? '' : `<button class="btn sm" data-read="${n.id}">مقروء</button>`}<button class="btn sm danger" data-del="${n.id}" aria-label="حذف الإشعار">🗑️</button></div></div>`).join('') || '<div class="empty">لا توجد إشعارات</div>'}
      ${pager(r, load)}</div>`;
    bindPushCard(v);
    const ra = $('#ra'); if (ra) ra.onclick = async () => { await POST('/api/notifications/read-all'); reload(); };
    const da = $('#da'); if (da) da.onclick = () => modal({ title: 'حذف الإشعارات', okText: 'حذف', okClass: 'danger',
      body: `<label class="check"><input type="radio" name="which" value="read" checked> حذف المقروءة فقط</label><label class="check"><input type="radio" name="which" value="all"> حذف كل الإشعارات (${r.total})</label><p class="small muted">الحذف نهائي.</p>`,
      onOk: async (f) => { const x = await DEL('/api/notifications' + (fd(f).which === 'read' ? '?read=1' : '')); toast(x.deleted ? `تم حذف ${x.deleted} إشعار` : 'لا توجد إشعارات مقروءة للحذف'); reload(); } });
    $$('[data-del]', v).forEach(b => b.onclick = async () => { try { await DEL(`/api/notifications/${b.dataset.del}`); b.closest('.list-item').remove(); toast('تم حذف الإشعار'); } catch (e) { toast(e.message, true); } });
    $$('[data-read]', v).forEach(b => b.onclick = async () => { await POST(`/api/notifications/${b.dataset.read}/read`); reload(); });
    $$('[data-open]', v).forEach(b => b.addEventListener('click', () => POST(`/api/notifications/${b.dataset.open}/read`).catch(() => {})));
  };
  await load();
});

R('/leaderboard', 'لوحة الترتيب', async (v, q) => {
  const period = ['reward', 'day', 'week', 'month', 'all'].includes(q?.period) ? q.period : 'all';
  const r = await GET(`/api/leaderboard?period=${period}`);
  const lbl = { reward: '💰 المكافأة', day: 'اليوم', week: 'هذا الأسبوع', month: 'هذا الشهر', all: 'الإجمالي' };
  const [a, b, c] = r.rows;
  const pod = (x, cls, n) => x ? `<div class="pod ${cls}"><span class="av-wrap">${avatar(x, 'md')}</span><div class="nm">${esc(x.display_name)}</div><div class="pts">${nf(x.points)}</div><div class="base">${n}</div></div>` : `<div class="pod ${cls}"><div class="av" style="margin:0 auto 8px">—</div><div class="nm muted">فارغ</div><div class="base">${n}</div></div>`;
  const tabs = `<div class="tabs">${Object.entries(lbl).map(([k, t]) => `<a class="tab ${k === period ? 'on' : ''}" href="#/leaderboard?period=${k}">${t}</a>`).join('')}</div>`;
  if (period === 'reward') {
    const p = r.reward;
    if (!p) { v.innerHTML = tabs + '<div class="card empty">لا توجد فترة مكافأة حالية</div>'; return; }
    const isMember = ME.user.role === 'MEMBER';
    const me = r.mine;
    const leader = r.rows[0];
    const need = Math.max(0, p.min_points - (r.my_points || 0));
    const gap = me && me.rank > 1 ? leader.points - me.points + 1 : 0;
    v.innerHTML = tabs + `
      <div class="hero-contest reward-hero">
        <span class="live"><i></i>فترة المكافأة الحالية</span>
        <h2 style="margin:10px 0 2px;font-size:22px">${p.period_type === 'weekly' ? 'مكافأة الأسبوع' : 'مكافأة الأسبوعين'}</h2>
        <div class="small" style="color:#f3e2b0">الجائزة: <b class="gold" style="font-size:18px" dir="ltr">${p.currency === 'USD' ? '$' + nf(p.amount) : `${nf(p.amount)} ${esc(p.currency)}`}</b> ${p.winners_count > 1 ? `لكل فائز (${p.winners_count} فائزين)` : 'للفائز'} · الحد الأدنى ${nf(p.min_points)} نقطة</div>
        <div class="small muted" style="margin-top:4px">من ${fmtDate(p.start_at, false)} إلى ${fmtDate(new Date(new Date(p.end_at) - 1000).toISOString(), false)}</div>
        <div class="cdown" data-end="${p.end_at}"><div><b>00</b><small>يوم</small></div><div><b>00</b><small>ساعة</small></div><div><b>00</b><small>دقيقة</small></div><div><b>00</b><small>ثانية</small></div></div>
      </div>
      ${isMember ? `<div class="gapline">${me
        ? (me.rank === 1 ? `👑 <span>أنت <b class="gold">الأول</b> بنقاط هالفترة — <b class="gold">${nf(me.points)}</b> نقطة. حافظ على مركزك!</span>`
          : `⚡ <span>مركزك <b class="gold">#${me.rank}</b> بـ ${nf(me.points)} نقطة — باقي <b class="gold">${nf(gap)} نقطة</b> وتصير الأول</span>`)
        : `🎯 <span>ما كسبت نقاط بهالفترة بعد${need ? ` — تحتاج <b class="gold">${nf(need)} نقطة</b> حتى تتأهل` : ''}</span>`}</div>` : ''}
      ${r.rows.length ? `<div class="podium">${pod(b, 'p2', 2)}${pod(a, 'p1', 1)}${pod(c, 'p3', 3)}</div>` : ''}
      <div class="card tight"><div style="padding:14px"><h3>ترتيب المكافأة</h3><div class="small muted">النقاط المكتسبة خلال هالفترة بس — الرصيد الكلي ما يتأثر. اختيار الفائز يكون من الإدارة بعد نهاية الفترة.</div></div>
        ${r.rows.length ? `<div class="scroll"><table class="t"><thead><tr><th>المركز</th><th>العضو</th><th>نقاط الفترة</th><th>الأهلية</th></tr></thead><tbody>
        ${r.rows.map(x => `<tr class="${x.id === ME.user.id ? 'lb-me' : ''}"><td><b>${x.rank <= 3 ? ['🥇', '🥈', '🥉'][x.rank - 1] : '#' + x.rank}</b></td><td>${who(x)}</td>
          <td class="gold"><b>${nf(x.points)}</b></td><td>${p.winners.includes(x.id) ? '<span class="badge b-gold">🏆 الفائز</span>' : x.eligible ? '<span class="badge b-green">مؤهل</span>' : `<span class="badge b-gray">باقي ${nf(p.min_points - x.points)}</span>`}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="empty">ما أحد كسب نقاط بهالفترة بعد — كن الأول!</div>'}
      </div>`;
    animateHome(v);
    return;
  }
  v.innerHTML = tabs + `
    ${r.rows.length ? `<div class="podium">${pod(b, 'p2', 2)}${pod(a, 'p1', 1)}${pod(c, 'p3', 3)}</div>` : ''}
    <div class="card tight"><div style="padding:14px"><h3>الترتيب ${lbl[period]}</h3>${period !== 'all' ? `<div class="small muted">النقاط المكتسبة منذ ${fmtDate(r.since)} (صافي الإضافة والخصم)</div>` : '<div class="small muted">حسب رصيد النقاط الحالي</div>'}</div>
      ${r.rows.length ? `<div class="scroll"><table class="t"><thead><tr><th>المركز</th><th>العضو</th><th>المستوى</th><th>${period === 'all' ? 'الرصيد' : 'نقاط الفترة'}</th>${period !== 'all' ? '<th>الرصيد</th>' : ''}</tr></thead><tbody>
      ${r.rows.map(x => `<tr class="${x.id === ME.user.id ? 'lb-me' : ''}"><td><b>${x.rank <= 3 ? ['🥇', '🥈', '🥉'][x.rank - 1] : '#' + x.rank}</b></td><td>${who(x)}</td>
        <td>${x.level_name ? levelBadge({ name: x.level_name, color: x.level_color }) : '—'}</td><td class="gold"><b>${nf(x.points)}</b></td>${period !== 'all' ? `<td class="muted">${nf(x.balance)}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد نقاط في هذه الفترة بعد</div>'}
    </div>`;
});

function contestCard(c) {
  return `<a class="contest-card" href="#/contest/${c.id}" style="color:inherit">
    <div class="img" style="${c.image ? `background-image:url('${esc(c.image)}')` : ''}">${c.image ? '' : '🏆'}</div>
    <div class="body"><div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">${badge(c.status)} ${c.my_entry ? `<span class="badge b-blue">مشاركتي: ${STATUS[c.my_entry][0]}</span>` : ''}</div>
      <h3 style="margin:4px 0 0">${esc(c.title)}</h3><div class="small muted">${fmtDate(c.start_at, false)} ← ${fmtDate(c.end_at, false)}</div>
      <div class="small">🎁 ${esc(c.prize_type || '—')} ${esc(c.prize_value || '')}${c.bonus_points ? ` · +${nf(c.bonus_points)} نقطة` : ''}</div>
      <div class="small muted">👥 ${c.entries_count} مشارك · 🏅 ${c.winners_count} فائز</div></div></a>`;
}
R('/contests', 'المسابقات والفعاليات', async (v) => {
  const r = await GET('/api/contests');
  const groups = [['open', 'مفتوحة الآن'], ['closed', 'مغلقة — بانتظار النتائج'], ['finished', 'منتهية']];
  v.innerHTML = (!r.enabled ? '<div class="card">⏸️ المسابقات متوقفة حالياً</div>' : '') + (r.rows.length ? groups.map(([s, t]) => {
    const list = r.rows.filter(c => c.status === s);
    return list.length ? `<h2>${t}</h2><div class="grid g3" style="margin-bottom:20px">${list.map(contestCard).join('')}</div>` : '';
  }).join('') : '<div class="card empty">لا توجد مسابقات بعد</div>');
});

R('/contest/:id', 'تفاصيل المسابقة', async (v, id) => {
  const { contest: c, my_entry: e, winners } = await GET(`/api/contests/${id}`);
  const t = new Date().toISOString();
  const canJoin = c.status === 'open' && c.start_at <= t && c.end_at > t && !e;
  v.innerHTML = `<div class="card tight"><div class="contest-card" style="border:0"><div class="img" style="height:200px;${c.image ? `background-image:url('${esc(c.image)}')` : ''}">${c.image ? '' : '🏆'}</div></div>
    <div style="padding:16px"><div class="btns">${badge(c.status)}</div><h1 style="margin-top:8px">${esc(c.title)}</h1><div class="ann-body">${esc(c.description)}</div></div></div>
    <div class="grid g2">
      <div class="card"><h3>التفاصيل</h3><div class="kv">
        <div>تاريخ البداية</div><div>${fmtDate(c.start_at)}</div><div>تاريخ النهاية</div><div>${fmtDate(c.end_at)}</div>
        <div>عدد الفائزين</div><div>${c.winners_count}</div><div>نوع الجائزة</div><div>${esc(c.prize_type || '—')}</div>
        <div>قيمة الجائزة</div><div class="gold">${esc(c.prize_value || '—')}</div><div>نقاط إضافية للفائز</div><div class="plus">${c.bonus_points ? '+' + nf(c.bonus_points) : '—'}</div>
        <div>المشاركون</div><div>${c.entries_count}</div></div></div>
      <div class="card"><h3>📜 شروط المشاركة</h3><div class="ann-body">${esc(c.terms || 'لا توجد شروط خاصة')}</div>
        <hr style="border-color:var(--line)">
        ${e ? `<h3>مشاركتي</h3><div>${badge(e.status)} <span class="small muted">${fmtDate(e.created_at)}</span></div>${e.review_note ? `<div class="small" style="margin-top:6px">ملاحظة الإدارة: ${esc(e.review_note)}</div>` : ''}`
        : canJoin ? `<form id="jf"><div class="field"><label>ملاحظة (اختياري)</label><textarea class="input" name="note" style="min-height:60px"></textarea></div>
          <div class="field"><label>إثبات / صورة (اختياري)</label><input class="input" type="file" name="proof" accept="image/*"></div>
          <label class="check"><input type="checkbox" name="accept_terms" value="1" required> قرأت الشروط وأوافق عليها</label><button class="btn primary">🎯 المشاركة</button></form>`
        : `<div class="muted">${c.status !== 'open' ? 'المشاركة غير متاحة — المسابقة ليست مفتوحة' : c.start_at > t ? 'لم تبدأ المسابقة بعد' : 'انتهى وقت المشاركة'}</div>`}
      </div></div>
    <div class="card"><h3>🏅 الفائزون</h3>${winners.length ? winners.map(w => `<div class="list-item"><b style="font-size:20px">${['🥇', '🥈', '🥉'][w.rank - 1] || '#' + w.rank}</b><div class="grow">${who(w)}</div>${w.prize_delivered ? '<span class="badge b-green">تم تسليم الجائزة</span>' : '<span class="badge b-yellow">بانتظار التسليم</span>'}</div>`).join('') : '<div class="empty">لم يتم تحديد الفائزين بعد</div>'}</div>`;
  const f = $('#jf');
  if (f) f.onsubmit = async (ev) => { ev.preventDefault(); try { const r = await POST(`/api/contests/${c.id}/join`, new FormData(f)); toast(r.status === 'accepted' ? 'تم تسجيل مشاركتك' : 'تم تسجيل مشاركتك — بانتظار موافقة الإدارة'); reload(); } catch (err) { toast(err.message, true); } };
});

R('/rewards', 'المكافآت', async (v) => {
  const r = await GET('/api/rewards');
  v.innerHTML = `<div class="grid g3" style="margin-bottom:16px">
      <div class="stat goldb"><div class="k">إجمالي المكافآت الممنوحة</div><div class="v gold">$${nf(r.totals.amount)}</div></div>
      <div class="stat"><div class="k">تم تسليمه</div><div class="v plus">$${nf(r.totals.delivered)}</div></div>
      <div class="stat"><div class="k">عدد الفائزين</div><div class="v">${nf(r.totals.winners)}</div></div></div>
    ${r.current.map(p => `<div class="card" style="border-color:rgba(201,162,39,.5)">
      <div class="card-h"><h2>💰 ${esc(p.title)}</h2><div class="spacer"></div>${badge(p.status)}</div>
      <div class="grid g4 keep2" style="margin-bottom:12px">
        <div class="stat"><div class="k">قيمة المكافأة</div><div class="v gold">${p.amount} ${esc(p.currency)}</div><div class="s">${p.winners_count} فائز · ${p.period_type === 'weekly' ? 'أسبوعية' : 'كل أسبوعين'}</div></div>
        <div class="stat"><div class="k">بداية الفترة</div><div style="font-weight:700;margin-top:6px">${fmtDate(p.start_at)}</div></div>
        <div class="stat"><div class="k">نهاية الفترة</div><div style="font-weight:700;margin-top:6px">${fmtDate(p.end_at)}</div><div class="s" data-cd="${p.end_at}"></div></div>
        <div class="stat"><div class="k">نقاطي في الفترة</div><div class="v ${p.me_eligible ? 'plus' : ''}">${nf(p.my_points)}</div><div class="s">${p.me_eligible ? '✅ أنت مؤهل' : ME.user.role !== 'MEMBER' ? 'المشرفون غير مؤهلين' : `❌ غير مؤهل بعد (الحد الأدنى ${p.min_points})`}</div></div></div>
      <div class="confirm-box"><b>شروط الاستحقاق:</b> ${esc(p.conditions)}<br><span class="small muted">الحد الأدنى من النقاط المكتسبة خلال الفترة: ${nf(p.min_points)} · الحساب يجب أن يكون نشطاً · اختيار الفائز وتأكيده يتم من الإدارة بعد انتهاء الفترة.</span></div>
      ${p.winners.length ? `<h3>الفائز</h3>${p.winners.map(rewardWinnerRow).join('')}` : ''}
      <div style="display:flex;align-items:center;justify-content:space-between;margin-top:12px"><h3 style="margin:0">الأعضاء المؤهلون (${p.eligible_count})</h3><a class="small" href="#/leaderboard?period=reward">ترتيب المكافأة ←</a></div>
      ${p.eligible.length ? `<div class="scroll"><table class="t"><thead><tr><th>#</th><th>العضو</th><th>نقاط الفترة</th></tr></thead><tbody>${p.eligible.map((e, i) => `<tr class="${e.id === ME.user.id ? 'lb-me' : ''}"><td>${i + 1}</td><td>${who(e)}</td><td class="gold"><b>${nf(e.period_points)}</b></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا يوجد أعضاء مؤهلون بعد في هذه الفترة</div>'}
    </div>`).join('') || '<div class="card empty">لا توجد فترة مكافآت حالية</div>'}
    <div class="card tight"><div style="padding:14px"><h3>📜 سجل الفترات والفائزين السابقين</h3></div>
      ${r.history.length ? `<div class="scroll"><table class="t"><thead><tr><th>الفترة</th><th>التاريخ</th><th>القيمة</th><th>الفائز</th><th>حالة التسليم</th></tr></thead><tbody>
      ${r.history.map(p => `<tr><td><b>${esc(p.title)}</b><div>${badge(p.status)}</div></td><td class="small muted">${fmtDate(p.start_at, false)} ← ${fmtDate(p.end_at, false)}</td><td class="gold">${p.amount} ${esc(p.currency)}</td>
        <td>${p.winners.map(w => who(w, `${nf(w.period_points)} نقطة`)).join('') || '<span class="muted">—</span>'}</td>
        <td>${p.winners.map(w => w.delivered ? `<span class="badge b-green">مسلّمة</span><div class="small muted">${fmtDate(w.delivered_at, false)}</div>` : '<span class="badge b-yellow">بانتظار التسليم</span>').join('') || '—'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا يوجد سجل سابق بعد</div>'}
    </div>`;
  countdowns(v);
});
function rewardWinnerRow(w) {
  return `<div class="list-item">${avatar(w)}<div class="grow"><b>${esc(w.display_name)}</b> <span class="small muted">— ${nf(w.period_points)} نقطة في الفترة · ${w.amount}$</span>
    <div class="small muted">اختاره: ${esc(w.selected_by_name)} · ${fmtDate(w.selected_at)}${w.selection_note ? ' · ' + esc(w.selection_note) : ''}</div>
    ${w.delivered ? `<div class="small plus">✅ تم التسليم — أكده: ${esc(w.delivered_by_name)} · ${fmtDate(w.delivered_at)}${w.delivery_note ? ' · ' + esc(w.delivery_note) : ''}</div>` : '<div class="small" style="color:#f3d77a">⏳ الجائزة لم تُسلّم بعد</div>'}</div></div>`;
}
function countdowns(root) {
  const tick = () => $$('[data-cd]', root).forEach(el => {
    const s = (new Date(el.dataset.cd) - Date.now()) / 1000;
    if (s <= 0) { el.textContent = 'انتهت الفترة'; return; }
    el.textContent = `متبقي ${Math.floor(s / 86400)} يوم ${Math.floor(s % 86400 / 3600)} ساعة`;
  });
  tick();
}

R('/announcements', 'الإعلانات', async (v) => {
  const r = await GET('/api/announcements');
  v.innerHTML = `<div class="card tight">${r.rows.map(a => `<a class="list-item ${a.is_read ? '' : 'unread'}" href="#/announcement/${a.id}" style="color:inherit">
    <div class="grow"><div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><b>${a.pinned ? '📌 ' : ''}${esc(a.title)}</b>${a.is_read ? '' : '<span class="badge b-gold">جديد</span>'}${a.pinned ? '<span class="badge b-blue">مثبّت</span>' : ''}</div>
    <div class="small muted" style="margin-top:4px">${esc(a.body.slice(0, 160))}${a.body.length > 160 ? '…' : ''}</div><div class="small muted">${fmtDate(a.publish_at)} · ${esc(a.author || '')}</div></div></a>`).join('') || '<div class="empty">لا توجد إعلانات</div>'}</div>`;
});
R('/announcement/:id', 'الإعلان', async (v, id) => {
  const { announcement: a } = await GET(`/api/announcements/${id}`);
  v.innerHTML = `<div class="card"><a href="#/announcements" class="small">← كل الإعلانات</a><h1 style="margin-top:10px">${a.pinned ? '📌 ' : ''}${esc(a.title)}</h1>
    <div class="small muted" style="margin-bottom:14px">نُشر ${fmtDate(a.publish_at)} · بواسطة ${esc(a.author || '—')}${a.expires_at ? ` · ينتهي ${fmtDate(a.expires_at)}` : ''}</div><div class="ann-body">${esc(a.body)}</div></div>`;
});

// =====================================================================
// الإدارة
// =====================================================================
function barChart(days, keys) {
  const W = 600, H = 170, pad = 18;
  const max = Math.max(1, ...days.flatMap(d => keys.map(k => d[k[0]])));
  const bw = (W - pad * 2) / days.length;
  const bars = days.map((d, i) => keys.map(([k, color], j) => {
    const h = (d[k] / max) * (H - 30);
    return `<rect x="${pad + i * bw + j * (bw / keys.length) + 1}" y="${H - 14 - h}" width="${bw / keys.length - 2}" height="${h}" fill="${color}" rx="2"><title>${d.d}: ${d[k]}</title></rect>`;
  }).join('')).join('');
  const labels = days.filter((_, i) => i % 5 === 0 || i === days.length - 1).map(d => { const i = days.indexOf(d); return `<text x="${pad + i * bw + bw / 2}" y="${H - 2}" font-size="9" fill="#9a98a0" text-anchor="middle">${d.d.slice(5)}</text>`; }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${bars}${labels}<text x="${W - 4}" y="10" font-size="9" fill="#9a98a0" text-anchor="end">${nf(max)}</text></svg>`;
}
R('/admin/stats', 'الإحصائيات', async (v, q) => {
  const period = ['day', 'week', 'month', 'all'].includes(q?.period) ? q.period : 'all';
  const s = await GET(`/api/admin/stats?period=${period}`);
  const lbl = { day: 'اليوم', week: 'هذا الأسبوع', month: 'هذا الشهر', all: 'الكل' };
  const st = (k, val, sub, cls = '') => `<div class="stat ${cls}"><div class="k">${k}</div><div class="v">${val}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
  v.innerHTML = `<div class="tabs">${Object.entries(lbl).map(([k, t]) => `<a class="tab ${k === period ? 'on' : ''}" href="#/admin/stats?period=${k}">${t}</a>`).join('')}</div>
    ${period !== 'all' ? `<p class="small muted">الأرقام أدناه منذ ${fmtDate(s.since)}. أعداد الأعضاء دائماً للحالة الحالية.</p>` : ''}
    <h3>👥 الأعضاء</h3><div class="grid g4 keep2" style="margin-bottom:16px">
      ${st('إجمالي الأعضاء', nf(s.members.total), `${nf(s.members.staff)} من الإدارة`, 'goldb')}${st('الأعضاء النشطون', `<span class="plus">${nf(s.members.active)}</span>`, `ظهر في الفترة: ${nf(s.members.seen_in_period)}`)}
      ${st('الموقوفون', `<span style="color:#f3d77a">${nf(s.members.suspended)}</span>`, `المحظورون: ${nf(s.members.banned)}`)}${st('أعضاء جدد', nf(s.members.new_in_period), lbl[period])}</div>
    <h3>💎 النقاط</h3><div class="grid g4 keep2" style="margin-bottom:16px">
      ${st('النقاط المكتسبة', `<span class="plus">${nf(s.points.earned)}</span>`, lbl[period], 'goldb')}${st('النقاط المخصومة', `<span class="minus">${nf(s.points.deducted)}</span>`, lbl[period])}
      ${st('عدد العمليات', nf(s.points.operations), `منها ${nf(s.points.reversals || 0)} تصحيح`)}${st('النقاط المتداولة', nf(s.balances.circulating), 'مجموع أرصدة الأعضاء الآن')}</div>
    <h3>${RQ() ? '📥 الطلبات والمسابقات والمكافآت' : '🎯 المسابقات والمكافآت'}</h3><div class="grid g4 keep2" style="margin-bottom:16px">
      ${RQ() ? st('طلبات النقاط', nf(s.requests.total), `مقبول ${nf(s.requests.approved)} · مرفوض ${nf(s.requests.rejected)}`) + st('الطلبات المعلقة', `<span style="color:#f3d77a">${nf(s.requests.pending)}</span>`, `<a href="#/admin/requests?status=pending">مراجعة</a>`) : ''}
      ${st('المسابقات', nf(s.contests.total), `مفتوحة ${nf(s.contests.open)} · منتهية ${nf(s.contests.finished)}`)}${st('الفائزون', nf(s.winners.total), `مسابقات ${s.winners.contests} · مكافآت ${s.winners.rewards}`)}
      ${st('إجمالي المكافآت', `<span class="gold">$${nf(s.rewards.amount)}</span>`, `تم تسليم $${nf(s.rewards.delivered_amount)}`)}</div>
    <div class="grid g2">
      <div class="card"><h3>النقاط آخر 30 يوماً</h3><div class="small"><span class="plus">■ إضافة</span> · <span class="minus">■ خصم</span></div>${barChart(s.days, [['plus', '#5fd18b'], ['minus', '#e5534b']])}</div>
      <div class="card"><h3>التسجيلات آخر 30 يوماً</h3>${barChart(s.days, [['registrations', '#c9a227']])}</div></div>
    <div class="grid g2">
      <div class="card tight"><div style="padding:14px"><h3>🏆 الأفضل (${lbl[period]})</h3></div>${s.top.map(x => `<div class="list-item"><b>#${x.rank}</b><div class="grow">${who(x)}</div><b class="gold">${nf(x.points)}</b></div>`).join('') || '<div class="empty">لا بيانات</div>'}</div>
      <div class="card tight"><div style="padding:14px"><h3>🛡️ نشاط المشرفين (${lbl[period]})</h3></div>${s.staff_activity.map(x => `<div class="list-item"><div class="grow"><b>${esc(x.display_name)}</b> ${roleBadge(x.role)}</div><span>${nf(x.c)} عملية</span></div>`).join('') || '<div class="empty">لا نشاط</div>'}</div></div>`;
}, 'stats.view');

// ---- الأعضاء
R('/admin/members', 'إدارة الأعضاء', async (v, q) => {
  q = q || {};
  const qs = new URLSearchParams({ page: q.page || 1, size: 50, q: q.q || '', status: q.status || '', role: q.role || '', min: q.min || '', max: q.max || '', sort: q.sort || 'newest' });
  const r = await GET('/api/admin/members?' + qs);
  v.innerHTML = `<div class="card"><form id="mf" class="row">
      <div class="field" style="flex:2"><label>بحث بالاسم أو اسم المستخدم أو رقم العضوية</label><input class="input" name="q" value="${esc(q.q || '')}" placeholder="مثال: علي أو MU-00012"></div>
      <div class="field"><label>الحالة</label><select class="input" name="status"><option value="">الكل</option>${['active', 'suspended', 'banned'].map(s => `<option value="${s}" ${q.status === s ? 'selected' : ''}>${STATUS[s][0]}</option>`).join('')}</select></div>
      <div class="field"><label>الدور</label><select class="input" name="role"><option value="">الكل</option>${Object.entries(ROLE).map(([k, [t]]) => `<option value="${k}" ${q.role === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="field" style="max-width:110px"><label>نقاط من</label><input class="input" type="number" name="min" value="${esc(q.min || '')}"></div>
      <div class="field" style="max-width:110px"><label>إلى</label><input class="input" type="number" name="max" value="${esc(q.max || '')}"></div>
      <div class="field"><label>الترتيب</label><select class="input" name="sort">${[['newest', 'الأحدث تسجيلاً'], ['oldest', 'الأقدم'], ['points', 'الأكثر نقاطاً'], ['points_asc', 'الأقل نقاطاً'], ['name', 'الاسم'], ['seen', 'آخر ظهور']].map(([k, t]) => `<option value="${k}" ${(q.sort || 'newest') === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="field" style="flex:0"><button class="btn primary">بحث</button></div></form></div>
    <div class="card tight"><div class="card-h" style="padding:14px 14px 0"><h3>الأعضاء (${nf(r.total)})</h3><div class="spacer"></div>
      ${can('export.data') ? '<a class="btn sm" href="/api/admin/export/members" download>⬇️ تصدير CSV</a>' : ''}${can('members.create') ? '<button class="btn sm primary" id="add">➕ إضافة عضو</button>' : ''}</div>
      ${r.rows.length ? `<div class="scroll"><table class="t"><thead><tr><th>العضو</th><th>الدور</th><th>الحالة</th><th>الرصيد</th><th>المستوى</th><th>التسجيل</th><th>آخر ظهور</th></tr></thead><tbody>
      ${r.rows.map(u => `<tr class="click" data-u="${u.id}"><td>${who(u)}</td><td>${roleBadge(u.role)}</td><td>${badge(u.status)}</td><td class="gold"><b>${nf(u.balance)}</b></td>
        <td>${u.level_name ? levelBadge({ name: u.level_name, color: u.level_color }) : '—'}</td><td class="small muted">${fmtDate(u.created_at, false)}</td><td class="small muted">${ago(u.last_seen, true)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا يوجد أعضاء مطابقون</div>'}
      ${pager(r, (p) => go('#/admin/members?' + new URLSearchParams({ ...q, page: p })))}</div>`;
  $('#mf').onsubmit = (e) => { e.preventDefault(); go('#/admin/members?' + new URLSearchParams(Object.fromEntries(Object.entries(fd(e.target)).filter(([, x]) => x)))); };
  $$('[data-u]', v).forEach(tr => tr.onclick = () => go(`#/admin/member/${tr.dataset.u}`));
  const add = $('#add');
  if (add) add.onclick = () => modal({
    title: 'إضافة عضو جديد', okText: 'إضافة',
    body: `<div class="field"><label>اسم المستخدم (إنجليزي)</label><input class="input" name="username" required dir="ltr"></div>
      <div class="field"><label>الاسم الظاهر</label><input class="input" name="display_name" required></div>
      <div class="field"><label>كلمة المرور</label><input class="input" name="password" required minlength="6"></div>
      <div class="field"><label>الصورة الشخصية (اختياري)</label><input class="input" type="file" name="avatar" accept="image/*"></div>
      <label class="check"><input type="checkbox" name="must_change_password" value="1" checked> إجبار العضو على تغيير كلمة المرور عند أول دخول</label>`,
    onOk: async (f) => { const r = await POST('/api/admin/members', new FormData(f)); toast(`تمت إضافة ${r.user.display_name} — رقم العضوية ${r.user.membership_no}`); go(`#/admin/member/${r.user.id}`); },
  });
}, 'members.view');

function activityTable(rows, showActor = true) {
  if (!rows.length) return '<div class="empty">لا توجد نشاطات</div>';
  return `<div class="scroll"><table class="t"><thead><tr><th>العملية</th>${showActor ? '<th>المنفّذ</th><th>الهدف</th>' : ''}<th>التفاصيل</th><th>التاريخ</th></tr></thead><tbody>
    ${rows.map(l => `<tr><td><b>${esc(ACTIONS[l.action] || l.action)}</b></td>${showActor ? `<td>${l.actor_name ? `<a href="#/admin/member/${l.actor_id}">${esc(l.actor_name)}</a> ${l.actor_role ? roleBadge(l.actor_role) : ''}` : '<span class="muted">النظام</span>'}</td>
      <td class="small">${l.target_name ? `<a href="#/admin/member/${l.target_id}">${esc(l.target_name)}</a>` : l.target_type ? `${esc(l.target_type)} #${l.target_id ?? ''}` : ''}</td>` : ''}
      <td class="small" style="max-width:420px;word-break:break-word">${fmtDetails(l.details)}</td><td class="small muted" style="white-space:nowrap">${fmtDate(l.created_at)}${l.ip ? `<div class="mono">${esc(l.ip)}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
}

R('/admin/member/:id', 'تفاصيل العضو', async (v, id) => {
  const d = await GET(`/api/admin/members/${id}`);
  const u = d.user;
  const manageable = isOwner() ? u.role !== 'OWNER' || u.id === ME.user.id : u.role === 'MEMBER';
  const tab = (sessionStorage.getItem('mtab') || 'tx');
  v.innerHTML = `<a href="#/admin/members" class="small">← قائمة الأعضاء</a>
    <div class="card" style="margin-top:10px;display:flex;gap:16px;flex-wrap:wrap;align-items:center">${avatar(u, 'lg')}
      <div style="flex:1;min-width:220px"><h1 style="margin:0">${esc(u.display_name)}</h1><div class="muted">@${esc(u.username)} · <span class="mono gold">${esc(u.membership_no)}</span></div>
        <div style="margin-top:6px" class="btns">${roleBadge(u.role)} ${badge(u.status)} ${levelBadge(u.level)}</div>${u.status_reason ? `<div class="small minus" style="margin-top:4px">السبب: ${esc(u.status_reason)}</div>` : ''}${u.bio ? `<div class="small muted" style="margin-top:6px">${esc(u.bio)}</div>` : ''}</div>
      <div class="btns">
        ${can('points.manage') && u.role !== 'OWNER' && u.id !== ME.user.id ? `<a class="btn primary" href="#/admin/points?user=${u.id}">± نقاط</a>` : ''}
        ${manageable && can('members.edit') ? '<button class="btn" id="edit">✏️ تعديل</button>' : ''}
        ${manageable && can('members.status') && u.id !== ME.user.id ? (u.status === 'active' ? '<button class="btn" id="susp">⏸️ إيقاف</button><button class="btn danger" id="ban">⛔ حظر</button>' : '<button class="btn success" id="act">✅ تفعيل</button>') : ''}
        ${manageable && can('members.reset_password') && u.id !== ME.user.id ? '<button class="btn" id="rpw">🔑 إعادة تعيين كلمة المرور</button>' : ''}
        ${isOwner() && u.role !== 'OWNER' ? `<a class="btn" href="#/admin/staff?u=${u.id}">🛡️ الدور والصلاحيات</a>` : ''}
        ${manageable && can('members.delete') && u.role !== 'OWNER' && u.id !== ME.user.id ? '<button class="btn danger" id="delu">🗑️ حذف</button>' : ''}
      </div></div>
    <div class="grid g4 keep2" style="margin-bottom:16px">
      <div class="stat goldb"><div class="k">الرصيد</div><div class="v gold">${nf(u.balance)}</div></div>
      <div class="stat"><div class="k">المكتسب / المخصوم</div><div class="v"><span class="plus">${nf(u.total_earned)}</span> / <span class="minus">${nf(u.total_deducted)}</span></div></div>
      <div class="stat"><div class="k">الترتيب</div><div class="v">${d.rank ? '#' + d.rank.rank : '—'}</div><div class="s">${d.rank ? `من ${d.rank.total}` : ''}</div></div>
      <div class="stat"><div class="k">التسجيل / آخر ظهور</div><div style="font-weight:700;margin-top:4px">${fmtDate(u.created_at, false)}</div><div class="s">${ago(u.last_seen, true)} · ${d.sessions} جلسة</div></div></div>
    ${u.role !== 'MEMBER' ? `<div class="card"><h3>الصلاحيات الفعلية</h3><div class="btns">${d.permissions.map(p => `<span class="badge b-gray">${esc(p)}</span>`).join('') || '—'}</div></div>` : ''}
    <div class="tabs" id="mt">${[['tx', `عمليات النقاط (${d.transactions.length})`],  ...(RQ() ? [['req', `طلبات النقاط (${d.requests.length})`]] : []), ['con', `المسابقات (${d.contests.length})`], ['rew', `المكافآت والجوائز (${d.rewards.length + d.contest_wins.length})`], ['act', `النشاطات (${d.activity.length})`]].map(([k, t]) => `<button class="tab ${tab === k ? 'on' : ''}" data-t="${k}">${t}</button>`).join('')}</div>
    <div class="card tight" id="mtc"></div>`;
  const panes = {
    tx: () => txTable(d.transactions, { canReverse: can('points.reverse') }),
    req: () => d.requests.length ? `<div class="scroll"><table class="t"><thead><tr><th>#</th><th>النشاط</th><th>المطلوب</th><th>الحالة</th><th>الممنوح</th><th>المراجع</th><th>التاريخ</th></tr></thead><tbody>${d.requests.map(x => `<tr><td>${x.id}</td><td><b>${esc(x.activity_type)}</b><div class="small muted">${esc(x.description)}</div></td><td>${x.requested_points}</td><td>${badge(x.status)}${x.reject_reason ? `<div class="small">${esc(x.reject_reason)}</div>` : ''}</td><td class="plus">${x.awarded_points || '—'}</td><td class="small">${esc(x.reviewer_name || '—')}</td><td class="small muted">${fmtDate(x.created_at)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد طلبات</div>',
    con: () => d.contests.length ? `<div class="scroll"><table class="t"><thead><tr><th>المسابقة</th><th>حالة المسابقة</th><th>حالة المشاركة</th><th>النتيجة</th><th>التاريخ</th></tr></thead><tbody>${d.contests.map(x => `<tr><td><a href="#/admin/contest/${x.contest_id}">${esc(x.title)}</a></td><td>${badge(x.contest_status)}</td><td>${badge(x.status)}</td><td>${x.win_rank ? `🏆 المركز ${x.win_rank}` : '—'}</td><td class="small muted">${fmtDate(x.created_at)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لم يشارك في أي مسابقة</div>',
    rew: () => (d.contest_wins.length || d.rewards.length) ? `<div class="scroll"><table class="t"><thead><tr><th>النوع</th><th>العنوان</th><th>القيمة</th><th>التسليم</th><th>التاريخ</th></tr></thead><tbody>
      ${d.contest_wins.map(w => `<tr><td>🏆 فوز بمسابقة (المركز ${w.rank})</td><td>${esc(w.title)}</td><td>${esc(w.prize_type)} ${esc(w.prize_value)}</td><td>${w.prize_delivered ? '<span class="badge b-green">مسلّمة</span>' : '<span class="badge b-yellow">لم تُسلّم</span>'}</td><td class="small muted">${fmtDate(w.selected_at)}</td></tr>`).join('')}
      ${d.rewards.map(w => `<tr><td>💰 مكافأة فترة</td><td>${esc(w.title)}</td><td class="gold">${w.amount} ${esc(w.currency)}</td><td>${w.delivered ? `<span class="badge b-green">مسلّمة</span><div class="small muted">${esc(w.delivered_by_name)}</div>` : '<span class="badge b-yellow">لم تُسلّم</span>'}</td><td class="small muted">${fmtDate(w.selected_at)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد مكافآت</div>',
    act: () => activityTable(d.activity),
  };
  const show = (k) => { sessionStorage.setItem('mtab', k); $$('#mt .tab').forEach(b => b.classList.toggle('on', b.dataset.t === k)); $('#mtc').innerHTML = panes[k](); bindReverse($('#mtc'), reload); };
  $$('#mt .tab').forEach(b => b.onclick = () => show(b.dataset.t));
  show(panes[tab] ? tab : 'tx');
  const on = (sel, fn) => { const el = $(sel); if (el) el.onclick = fn; };
  on('#edit', () => modal({
    title: 'تعديل بيانات العضو',
    body: `<div class="field"><label>اسم المستخدم</label><input class="input" name="username" value="${esc(u.username)}" dir="ltr" required></div>
      <div class="field"><label>الاسم الظاهر</label><input class="input" name="display_name" value="${esc(u.display_name)}" required></div>
      <div class="field"><label>نبذة</label><textarea class="input" name="bio">${esc(u.bio || '')}</textarea></div>
      <div class="field"><label>الصورة الشخصية</label><input class="input" type="file" name="avatar" accept="image/*">${u.avatar ? '<label class="check"><input type="checkbox" name="remove_avatar" value="1"> إزالة الصورة</label>' : ''}</div>
      <p class="hint">النقاط لا تُعدّل من هنا — استخدم صفحة إضافة/خصم النقاط لضمان التوثيق.</p>`,
    onOk: async (f) => { await PUT(`/api/admin/members/${u.id}`, new FormData(f)); toast('تم حفظ التعديلات'); reload(); },
  }));
  const statusModal = (status, title, cls) => modal({
    title, okText: title, okClass: cls,
    body: `<p>${esc(u.display_name)} — سيتم تسجيل خروجه فوراً ولن يستطيع الدخول.</p><div class="field"><label>السبب (يظهر للعضو عند محاولة الدخول)</label><input class="input" name="reason" required minlength="3"></div>`,
    onOk: async (f) => { await POST(`/api/admin/members/${u.id}/status`, { status, reason: fd(f).reason }); toast('تم تحديث حالة الحساب'); reload(); },
  });
  on('#susp', () => statusModal('suspended', 'إيقاف الحساب', 'danger'));
  on('#ban', () => statusModal('banned', 'حظر الحساب', 'danger'));
  on('#act', async () => { if (await confirmBox('تفعيل الحساب', `إعادة تفعيل حساب <b>${esc(u.display_name)}</b>؟`, 'تفعيل', 'success')) { try { await POST(`/api/admin/members/${u.id}/status`, { status: 'active' }); toast('تم التفعيل'); reload(); } catch (e) { toast(e.message, true); } } });
  on('#rpw', () => modal({
    title: 'إعادة تعيين كلمة المرور', okText: 'إعادة التعيين', okClass: 'danger',
    body: `<p class="small muted">اترك الحقل فارغاً لتوليد كلمة مرور عشوائية. سيُطلب من العضو تغييرها عند الدخول، وستُنهى جلساته الحالية.</p><div class="field"><label>كلمة المرور الجديدة (اختياري)</label><input class="input" name="password" minlength="6"></div>`,
    onOk: async (f) => {
      const r = await POST(`/api/admin/members/${u.id}/reset-password`, fd(f).password ? fd(f) : {});
      setTimeout(() => modal({ title: 'كلمة المرور الجديدة', noOk: true, cancelText: 'إغلاق', body: `<p>أرسلها للعضو بشكل آمن:</p><div class="confirm-box mono" style="font-size:20px;text-align:center;user-select:all">${esc(r.password)}</div>` }), 50);
    },
  }));
  on('#delu', async () => {
    if (!await modal({ title: 'حذف الحساب', okText: 'حذف نهائي', okClass: 'danger', body: `<p>حذف حساب <b>${esc(u.display_name)}</b>؟</p><p class="small muted">سيُمنع الحساب من الدخول ويُخفى من القوائم والترتيب. سجل النقاط والعمليات يبقى محفوظاً للتدقيق ولا يُمحى.</p><label class="check"><input type="checkbox" required> أؤكد الحذف</label>`, onOk: async () => { await DEL(`/api/admin/members/${u.id}`); } })) return;
    toast('تم حذف الحساب'); go('#/admin/members');
  });
}, 'members.view');

// ---- إضافة/خصم النقاط
R('/admin/points', 'إضافة / خصم نقاط', async (v, q) => {
  let selected = q?.user ? (await GET(`/api/admin/members/lookup?q=`)).rows.find(x => x.id === +q.user) || null : null;
  if (q?.user && !selected) { try { const d = await GET(`/api/admin/members/${q.user}`); selected = d.user; } catch (_) { /* */ } }
  const recent = can('points.log') ? await GET('/api/admin/transactions?size=15') : null;
  v.innerHTML = `<div class="grid g2"><form class="card" id="ptf"><h2>عملية نقاط جديدة</h2>
      <div class="field"><label>1. اختيار العضو</label><input class="input" id="us" placeholder="ابحث بالاسم أو رقم العضوية…" autocomplete="off"><div id="usr"></div><div id="sel" style="margin-top:8px"></div></div>
      <div class="field"><label>2. نوع العملية</label><div class="tabs" style="margin:0"><label class="tab on" data-ty="add"><input type="radio" name="type" value="add" checked hidden>➕ إضافة</label><label class="tab" data-ty="deduct"><input type="radio" name="type" value="deduct" hidden>➖ خصم</label></div></div>
      <div class="field"><label>3. عدد النقاط</label><input class="input" type="number" name="amount" min="1" step="1" required></div>
      <div class="field"><label>4. سبب العملية</label><textarea class="input" name="reason" required minlength="3" style="min-height:70px" placeholder="سيظهر للعضو في سجل عملياته"></textarea></div>
      <button class="btn primary" style="width:100%">5. مراجعة وتأكيد العملية</button></form>
    <div class="card tight"><div style="padding:14px"><h3>آخر العمليات</h3></div>${recent ? txTable(recent.rows, { showUser: true }) : '<div class="empty">لا تملك صلاحية عرض السجل الكامل</div>'}</div></div>`;
  const drawSel = () => { $('#sel').innerHTML = selected ? `<div class="confirm-box" style="margin:0;display:flex;align-items:center;gap:10px">${who(selected)}<div class="spacer" style="flex:1"></div><div>الرصيد: <b class="gold">${nf(selected.balance)}</b></div></div>` : ''; };
  drawSel();
  let tmr;
  $('#us').oninput = (e) => {
    clearTimeout(tmr);
    tmr = setTimeout(async () => {
      const qv = e.target.value.trim();
      if (!qv) { $('#usr').innerHTML = ''; return; }
      const r = await GET('/api/admin/members/lookup?q=' + encodeURIComponent(qv));
      $('#usr').innerHTML = `<div class="card tight" style="margin:6px 0 0">${r.rows.map(x => `<div class="list-item click" style="cursor:pointer" data-pick="${x.id}">${who(x)}<div class="spacer" style="flex:1"></div>${badge(x.status)} <b class="gold">${nf(x.balance)}</b></div>`).join('') || '<div class="empty">لا نتائج</div>'}</div>`;
      $$('[data-pick]', $('#usr')).forEach(el => el.onclick = () => { selected = r.rows.find(x => x.id === +el.dataset.pick); $('#usr').innerHTML = ''; $('#us').value = ''; drawSel(); });
    }, 250);
  };
  $$('[data-ty]', v).forEach(l => l.onclick = () => { $$('[data-ty]', v).forEach(x => x.classList.remove('on')); l.classList.add('on'); $('input', l).checked = true; });
  $('#ptf').onsubmit = async (e) => {
    e.preventDefault();
    if (!selected) return toast('اختر العضو أولاً', true);
    const b = fd(e.target); const amt = parseInt(b.amount, 10);
    const after = b.type === 'add' ? selected.balance + amt : selected.balance - amt;
    const ok = await confirmBox('تأكيد العملية', `<div class="kv"><div>العضو</div><div><b>${esc(selected.display_name)}</b> <span class="mono small">${esc(selected.membership_no)}</span></div>
      <div>العملية</div><div class="${b.type === 'add' ? 'plus' : 'minus'}">${b.type === 'add' ? 'إضافة' : 'خصم'} ${nf(amt)} نقطة</div>
      <div>الرصيد قبل</div><div>${nf(selected.balance)}</div><div>الرصيد بعد</div><div><b class="${after < 0 ? 'minus' : 'gold'}">${nf(after)}</b></div>
      <div>السبب</div><div>${esc(b.reason)}</div><div>المسؤول</div><div>${esc(ME.user.display_name)}</div></div>`, 'تأكيد وتنفيذ', b.type === 'add' ? 'success' : 'danger');
    if (!ok) return;
    try {
      const r = await POST('/api/admin/points', { ...b, user_id: selected.id, confirm: true });
      toast(`تم — رصيد ${selected.display_name} الآن ${nf(r.tx.balance_after)}${r.rank ? ` (الترتيب #${r.rank.rank})` : ''}`);
      go(`#/admin/points?user=${selected.id}&t=${Date.now()}`);
    } catch (err) { toast(err.message, true); }
  };
}, 'points.manage');

// ---- سجل النقاط
R('/admin/transactions', 'سجل النقاط', async (v, q) => {
  q = q || {};
  const params = new URLSearchParams(Object.fromEntries(Object.entries({ page: q.page || 1, size: 50, q: q.q, type: q.type, source: q.source, from: q.from, to: q.to, user_id: q.user_id }).filter(([, x]) => x)));
  const r = await GET('/api/admin/transactions?' + params);
  const exp = new URLSearchParams(params); exp.delete('page'); exp.delete('size');
  v.innerHTML = `<div class="card"><form id="tf" class="row">
      <div class="field" style="flex:2"><label>بحث (عضو، رقم عضوية، سبب)</label><input class="input" name="q" value="${esc(q.q || '')}"></div>
      <div class="field"><label>النوع</label><select class="input" name="type"><option value="">الكل</option>${Object.entries(TXTYPE).map(([k, [t]]) => `<option value="${k}" ${q.type === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="field"><label>المصدر</label><select class="input" name="source"><option value="">الكل</option>${Object.entries(SOURCE).map(([k, t]) => `<option value="${k}" ${q.source === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="field"><label>من تاريخ</label><input class="input" type="date" name="from" value="${esc(q.from || '')}"></div>
      <div class="field"><label>إلى تاريخ</label><input class="input" type="date" name="to" value="${esc(q.to || '')}"></div>
      <div class="field" style="flex:0"><button class="btn primary">تصفية</button></div></form></div>
    <div class="card tight"><div class="card-h" style="padding:14px 14px 0"><h3>سجل معاملات النقاط (${nf(r.total)})</h3><div class="spacer"></div>${can('export.data') ? `<a class="btn sm" href="/api/admin/export/transactions?${exp}" download>⬇️ تصدير CSV</a>` : ''}</div>
      <p class="small muted" style="padding:0 14px">هذا السجل غير قابل للتعديل أو الحذف. لتصحيح خطأ استخدم زر "تصحيح" لإنشاء عملية عكسية موثقة.</p>
      ${txTable(r.rows, { showUser: true, canReverse: can('points.reverse') })}${pager(r, (p) => go('#/admin/transactions?' + new URLSearchParams({ ...q, page: p })))}</div>`;
  $('#tf').onsubmit = (e) => { e.preventDefault(); go('#/admin/transactions?' + new URLSearchParams(Object.fromEntries(Object.entries(fd(e.target)).filter(([, x]) => x)))); };
  bindReverse(v, reload);
}, 'points.log');

// ---- طلبات النقاط
R('/admin/requests', 'طلبات النقاط', async (v, q) => {
  if (!RQ()) return go('#/home');
  const st = q?.status ?? 'pending';
  const r = await GET(`/api/admin/requests?status=${st}&size=100`);
  const c = r.counts;
  v.innerHTML = `<div class="tabs">${[['pending', `قيد المراجعة (${c.pending || 0})`], ['approved', `مقبولة (${c.approved || 0})`], ['rejected', `مرفوضة (${c.rejected || 0})`], ['', 'الكل']].map(([k, t]) => `<a class="tab ${st === k ? 'on' : ''}" href="#/admin/requests?status=${k}">${t}</a>`).join('')}
    <span class="spacer" style="flex:1"></span>${can('export.data') ? '<a class="btn sm" href="/api/admin/export/requests" download>⬇️ تصدير CSV</a>' : ''}</div>
    <div class="card tight">${r.rows.length ? r.rows.map(x => `<div class="list-item"><div class="grow">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${who(x, `<span class="mono">${esc(x.membership_no)}</span> · الرصيد ${nf(x.balance)}`)} ${badge(x.status)} <span class="small muted">#${x.id} · ${fmtDate(x.created_at)}</span></div>
      <div style="margin-top:8px"><b>${esc(x.activity_type)}</b> — طلب <b class="gold">${nf(x.requested_points)}</b> نقطة</div><div class="ann-body small">${esc(x.description)}</div>
      ${x.proof ? `<a href="${esc(x.proof)}" target="_blank"><img src="${esc(x.proof)}" style="max-height:120px;border-radius:8px;margin-top:6px;border:1px solid var(--line)"></a>` : '<div class="small muted">بدون إثبات</div>'}
      ${x.status !== 'pending' ? `<div class="small" style="margin-top:6px">${x.status === 'approved' ? `<span class="plus">مُنح ${nf(x.awarded_points)} نقطة</span>` : `<span class="minus">السبب: ${esc(x.reject_reason)}</span>`} · بواسطة ${esc(x.reviewer_name)} · ${fmtDate(x.reviewed_at)}</div>` : ''}
    </div>${x.status === 'pending' && x.user_id !== ME.user.id ? `<div class="btns" style="flex-direction:column"><button class="btn success" data-ap="${x.id}" data-pts="${x.requested_points}" data-n="${esc(x.display_name)}">✅ قبول</button><button class="btn danger" data-rj="${x.id}" data-n="${esc(x.display_name)}">❌ رفض</button></div>` : ''}</div>`).join('') : '<div class="empty">لا توجد طلبات</div>'}</div>`;
  $$('[data-ap]', v).forEach(b => b.onclick = () => modal({
    title: 'قبول الطلب ومنح النقاط', okText: 'قبول ومنح النقاط', okClass: 'success',
    body: `<p>${esc(b.dataset.n)} طلب ${b.dataset.pts} نقطة.</p><div class="field"><label>النقاط التي ستُمنح فعلياً</label><input class="input" type="number" name="points" min="1" value="${b.dataset.pts}" required></div><p class="hint">ستُضاف النقاط تلقائياً وتُسجّل العملية. لا يمكن قبول الطلب مرتين.</p>`,
    onOk: async (f) => { await POST(`/api/admin/requests/${b.dataset.ap}/approve`, fd(f)); toast('تم قبول الطلب وإضافة النقاط'); reload(); },
  }));
  $$('[data-rj]', v).forEach(b => b.onclick = () => modal({
    title: 'رفض الطلب', okText: 'رفض', okClass: 'danger',
    body: `<p>رفض طلب ${esc(b.dataset.n)}</p><div class="field"><label>سبب الرفض (يظهر للعضو)</label><textarea class="input" name="reason" required minlength="3"></textarea></div>`,
    onOk: async (f) => { await POST(`/api/admin/requests/${b.dataset.rj}/reject`, fd(f)); toast('تم رفض الطلب'); reload(); },
  }));
}, 'requests.review');

// ---- المسابقات
function contestForm(c = {}) {
  return `<div class="field"><label>اسم المسابقة</label><input class="input" name="title" value="${esc(c.title || '')}" required></div>
    <div class="field"><label>الوصف</label><textarea class="input" name="description">${esc(c.description || '')}</textarea></div>
    <div class="field"><label>شروط المشاركة</label><textarea class="input" name="terms">${esc(c.terms || '')}</textarea></div>
    <div class="row"><div class="field"><label>تاريخ البداية</label><input class="input" type="datetime-local" name="start_at" value="${toLocalInput(c.start_at || new Date().toISOString())}" required></div>
      <div class="field"><label>تاريخ النهاية</label><input class="input" type="datetime-local" name="end_at" value="${toLocalInput(c.end_at || new Date(Date.now() + 7 * 864e5).toISOString())}" required></div></div>
    <div class="row"><div class="field"><label>عدد الفائزين</label><input class="input" type="number" name="winners_count" min="1" value="${c.winners_count || 1}" required></div>
      <div class="field"><label>نقاط إضافية للفائز</label><input class="input" type="number" name="bonus_points" min="0" value="${c.bonus_points || 0}"></div></div>
    <div class="row"><div class="field"><label>نوع الجائزة</label><input class="input" name="prize_type" value="${esc(c.prize_type || '')}" placeholder="نقدية / رتبة / هدية"></div>
      <div class="field"><label>قيمة الجائزة</label><input class="input" name="prize_value" value="${esc(c.prize_value || '')}" placeholder="مثال: 5$"></div></div>
    <div class="field"><label>حالة المسابقة</label><select class="input" name="status">${['draft', 'open', 'closed'].map(s => `<option value="${s}" ${(c.status || 'draft') === s ? 'selected' : ''}>${STATUS[s][0]}</option>`).join('')}</select><div class="hint">عند فتح المسابقة يصل إشعار لكل الأعضاء عند حلول تاريخ البداية.</div></div>
    <div class="field"><label>صورة المسابقة</label><input class="input" type="file" name="image" accept="image/*">${c.image ? '<label class="check"><input type="checkbox" name="remove_image" value="1"> إزالة الصورة الحالية</label>' : ''}</div>`;
}
function contestFormData(f) {
  const d = new FormData(f);
  d.set('start_at', fromLocalInput(d.get('start_at'))); d.set('end_at', fromLocalInput(d.get('end_at')));
  return d;
}
R('/admin/contests', 'إدارة المسابقات', async (v) => {
  const r = await GET('/api/admin/contests');
  v.innerHTML = `<div class="card tight"><div class="card-h" style="padding:14px 14px 0"><h3>المسابقات (${r.rows.length})</h3><div class="spacer"></div>${can('contests.manage') ? '<button class="btn primary sm" id="newc">➕ مسابقة جديدة</button>' : ''}</div>
    ${r.rows.length ? `<div class="scroll"><table class="t"><thead><tr><th>المسابقة</th><th>الحالة</th><th>الفترة</th><th>المشاركون</th><th>الفائزون</th><th>الجائزة</th></tr></thead><tbody>
    ${r.rows.map(c => `<tr class="click" data-c="${c.id}"><td><b>${esc(c.title)}</b><div class="small muted">أنشأها ${esc(c.creator_name || '')}</div></td><td>${badge(c.status)}</td><td class="small">${fmtDate(c.start_at, false)} ← ${fmtDate(c.end_at, false)}</td>
      <td>${c.entries_count} <span class="small muted">(${c.accepted_count} مقبول)</span></td><td>${c.winners_selected} / ${c.winners_count}</td><td class="small">${esc(c.prize_type)} ${esc(c.prize_value)}${c.bonus_points ? ` +${c.bonus_points}ن` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد مسابقات</div>'}</div>`;
  $$('[data-c]', v).forEach(tr => tr.onclick = () => go(`#/admin/contest/${tr.dataset.c}`));
  const n = $('#newc');
  if (n) n.onclick = () => modal({ title: 'إنشاء مسابقة', okText: 'إنشاء', wide: true, body: contestForm(),
    onOk: async (f) => { const r = await POST('/api/admin/contests', contestFormData(f)); toast('تم إنشاء المسابقة'); go(`#/admin/contest/${r.id}`); } });
}, ['contests.manage', 'contests.entries', 'contests.winners']);

R('/admin/contest/:id', 'إدارة المسابقة', async (v, id) => {
  const { contest: c, rows, winners } = await GET(`/api/admin/contests/${id}/entries`);
  const slotsLeft = c.winners_count - winners.length;
  v.innerHTML = `<a href="#/admin/contests" class="small">← المسابقات</a>
    <div class="card" style="margin-top:10px"><div class="card-h"><h2>${esc(c.title)}</h2>${badge(c.status)}<div class="spacer"></div>
      <a class="btn sm" href="#/contest/${c.id}">👁️ صفحة الأعضاء</a>
      ${can('contests.manage') && c.status !== 'finished' ? '<button class="btn sm" id="ec">✏️ تعديل</button>' : ''}
      ${can('contests.manage') && c.status === 'open' ? '<button class="btn sm" id="cl">🔒 إغلاق المشاركة</button>' : ''}
      ${can('contests.winners') && ['open', 'closed'].includes(c.status) ? '<button class="btn sm danger" id="fin">🏁 إنهاء المسابقة</button>' : ''}
      ${can('contests.manage') && !c.entries_count ? '<button class="btn sm danger" id="dc">🗑️ حذف</button>' : ''}</div>
      <div class="kv"><div>الفترة</div><div>${fmtDate(c.start_at)} ← ${fmtDate(c.end_at)}</div><div>الجائزة</div><div>${esc(c.prize_type)} ${esc(c.prize_value)} ${c.bonus_points ? `<span class="plus">+${c.bonus_points} نقطة</span>` : ''}</div>
        <div>الفائزون</div><div>${winners.length} من ${c.winners_count}</div>${c.finished_at ? `<div>أُنهيت</div><div>${fmtDate(c.finished_at)}</div>` : ''}</div></div>
    <div class="card tight"><div style="padding:14px"><h3>🏅 الفائزون وتسليم الجوائز</h3></div>
      ${winners.length ? winners.map(w => `<div class="list-item"><b style="font-size:20px">${['🥇', '🥈', '🥉'][w.rank - 1] || '#' + w.rank}</b><div class="grow">${who(w)}<div class="small muted">اختاره ${esc(w.selected_by_name)} · ${fmtDate(w.selected_at)}</div>
        ${w.prize_delivered ? `<div class="small plus">✅ سُلّمت — ${esc(w.delivered_by_name)} · ${fmtDate(w.delivered_at)}${w.delivery_note ? ' · ' + esc(w.delivery_note) : ''}</div>` : ''}</div>
        ${!w.prize_delivered && can('contests.winners') ? `<button class="btn sm success" data-dv="${w.id}">📦 تأكيد تسليم الجائزة</button>` : !w.prize_delivered ? '<span class="badge b-yellow">لم تُسلّم</span>' : ''}</div>`).join('') : '<div class="empty">لم يُحدد فائزون بعد</div>'}</div>
    <div class="card tight"><div class="card-h" style="padding:14px 14px 0"><h3>المشاركون (${rows.length})</h3><div class="spacer"></div>
      ${can('contests.winners') && slotsLeft > 0 && c.status !== 'finished' && c.status !== 'draft' ? `<button class="btn sm primary" id="pw" disabled>🏆 اعتماد المحددين كفائزين</button>` : ''}</div>
      ${rows.length ? `<div class="scroll"><table class="t"><thead><tr>${can('contests.winners') && slotsLeft > 0 ? '<th>فائز؟</th>' : ''}<th>العضو</th><th>الملاحظة / الإثبات</th><th>الحالة</th><th>التاريخ</th><th></th></tr></thead><tbody>
      ${rows.map(e => `<tr>${can('contests.winners') && slotsLeft > 0 ? `<td>${e.status === 'accepted' && !e.win_rank ? `<input type="checkbox" data-w="${e.user_id}" style="width:18px;height:18px;accent-color:var(--gold)">` : e.win_rank ? '🏆' : ''}</td>` : ''}
        <td>${who(e)}</td><td class="small">${esc(e.note || '')}${e.proof ? ` <a href="${esc(e.proof)}" target="_blank">📎</a>` : ''}</td>
        <td>${badge(e.status)}${e.review_note ? `<div class="small muted">${esc(e.review_note)}</div>` : ''}${e.reviewer_name ? `<div class="small muted">${esc(e.reviewer_name)}</div>` : ''}</td><td class="small muted">${fmtDate(e.created_at)}</td>
        <td>${can('contests.entries') && !e.win_rank ? `<div class="btns">${e.status !== 'accepted' ? `<button class="btn sm success" data-acc="${e.id}">قبول</button>` : ''}${e.status !== 'rejected' ? `<button class="btn sm danger" data-rej="${e.id}">رفض</button>` : ''}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا مشاركات بعد</div>'}
      ${can('contests.winners') && slotsLeft > 0 ? `<p class="small muted" style="padding:0 14px 12px">حدد الفائزين بترتيب الاختيار (الأول = المركز ${winners.length + 1}). المتبقي: ${slotsLeft}. فقط المشاركات المقبولة يمكن اختيارها.</p>` : ''}</div>`;
  const on = (sel, fn) => { const el = $(sel); if (el) el.onclick = fn; };
  on('#ec', () => modal({ title: 'تعديل المسابقة', wide: true, body: contestForm(c), onOk: async (f) => { await PUT(`/api/admin/contests/${c.id}`, contestFormData(f)); toast('تم الحفظ'); reload(); } }));
  on('#cl', async () => { if (await confirmBox('إغلاق المشاركة', 'لن يستطيع الأعضاء المشاركة بعد الآن. يمكنك بعدها اختيار الفائزين.')) { const d = new FormData(); Object.entries({ ...c, status: 'closed' }).forEach(([k, x]) => x != null && k !== 'image' && d.append(k, x)); try { await PUT(`/api/admin/contests/${c.id}`, d); toast('أُغلقت المشاركة'); reload(); } catch (e) { toast(e.message, true); } } });
  on('#fin', async () => { if (await confirmBox('إنهاء المسابقة', `${winners.length < c.winners_count ? `<p class="minus">تنبيه: تم اختيار ${winners.length} فائز فقط من ${c.winners_count}.</p>` : ''}بعد الإنهاء لا يمكن إضافة فائزين أو تعديل المسابقة.`, 'إنهاء', 'danger')) { try { await POST(`/api/admin/contests/${c.id}/finish`); toast('أُنهيت المسابقة'); reload(); } catch (e) { toast(e.message, true); } } });
  on('#dc', async () => { if (await confirmBox('حذف المسابقة', 'حذف نهائي؟', 'حذف', 'danger')) { try { await DEL(`/api/admin/contests/${c.id}`); toast('حُذفت'); go('#/admin/contests'); } catch (e) { toast(e.message, true); } } });
  $$('[data-acc]', v).forEach(b => b.onclick = async () => { try { await POST(`/api/admin/entries/${b.dataset.acc}/review`, { status: 'accepted' }); toast('قُبلت المشاركة'); reload(); } catch (e) { toast(e.message, true); } });
  $$('[data-rej]', v).forEach(b => b.onclick = () => modal({ title: 'رفض المشاركة', okText: 'رفض', okClass: 'danger', body: '<div class="field"><label>السبب</label><input class="input" name="note" required minlength="3"></div>',
    onOk: async (f) => { await POST(`/api/admin/entries/${b.dataset.rej}/review`, { status: 'rejected', note: fd(f).note }); toast('رُفضت المشاركة'); reload(); } }));
  $$('[data-dv]', v).forEach(b => b.onclick = () => modal({ title: 'تأكيد تسليم الجائزة', okText: 'تأكيد التسليم', okClass: 'success',
    body: '<p class="small muted">لا تُعتبر الجائزة مسلّمة إلا بعد هذا التأكيد. سيُسجل اسمك والتاريخ.</p><div class="field"><label>ملاحظة التسليم (طريقة الدفع، رقم العملية…)</label><input class="input" name="note"></div>',
    onOk: async (f) => { await POST(`/api/admin/contest-winners/${b.dataset.dv}/deliver`, fd(f)); toast('تم تأكيد التسليم'); reload(); } }));
  const picked = [];
  $$('[data-w]', v).forEach(cb => cb.onchange = () => {
    const id = +cb.dataset.w;
    if (cb.checked) { if (picked.length >= slotsLeft) { cb.checked = false; return toast(`يمكنك اختيار ${slotsLeft} فقط`, true); } picked.push(id); } else picked.splice(picked.indexOf(id), 1);
    $('#pw').disabled = !picked.length; $('#pw').textContent = `🏆 اعتماد ${picked.length} كفائزين`;
  });
  on('#pw', async () => {
    const names = picked.map((id, i) => `${winners.length + i + 1}. ${esc(rows.find(e => e.user_id === id).display_name)}`).join('<br>');
    if (!await confirmBox('اعتماد الفائزين', `${names}${c.bonus_points ? `<p class="plus">سيحصل كل فائز على +${c.bonus_points} نقطة تلقائياً.</p>` : ''}<p class="small muted">سيصل إشعار لكل فائز. لا يمكن التراجع.</p>`, 'اعتماد')) return;
    try { await POST(`/api/admin/contests/${c.id}/winners`, { user_ids: picked }); toast('تم اعتماد الفائزين'); reload(); } catch (e) { toast(e.message, true); }
  });
}, ['contests.manage', 'contests.entries', 'contests.winners']);

// ---- المكافآت
R('/admin/rewards', 'إدارة المكافآت', async (v) => {
  const r = await GET('/api/admin/rewards');
  const t = new Date().toISOString();
  v.innerHTML = `<div class="card tight"><div class="card-h" style="padding:14px 14px 0"><h3>فترات المكافآت</h3><div class="spacer"></div>
      ${can('export.data') ? '<a class="btn sm" href="/api/admin/export/rewards" download>⬇️ تصدير CSV</a>' : ''}${can('rewards.manage') ? '<button class="btn sm primary" id="np">➕ فترة جديدة</button>' : ''}</div>
    ${r.rows.length ? `<div class="scroll"><table class="t"><thead><tr><th>الفترة</th><th>التاريخ</th><th>القيمة</th><th>المؤهلون</th><th>الفائز</th><th>التسليم</th></tr></thead><tbody>
    ${r.rows.map(p => `<tr class="click" data-p="${p.id}"><td><b>${esc(p.title)}</b><div>${badge(p.status)} ${p.start_at <= t && p.end_at > t ? '<span class="badge b-gold">الحالية</span>' : p.end_at <= t && !p.winners.length && p.status === 'open' ? '<span class="badge b-red">بانتظار اختيار الفائز</span>' : ''} <span class="small muted">${p.period_type === 'weekly' ? 'أسبوعية' : 'أسبوعين'}</span></div></td>
      <td class="small">${fmtDate(p.start_at)} ←<br>${fmtDate(p.end_at)}</td><td class="gold">${p.amount} ${esc(p.currency)} <span class="small muted">× ${p.winners_count}</span></td><td>${p.eligible_count}</td>
      <td>${p.winners.map(w => esc(w.display_name)).join('، ') || '—'}</td><td>${p.winners.map(w => w.delivered ? '<span class="badge b-green">مسلّمة</span>' : '<span class="badge b-yellow">لم تُسلّم</span>').join(' ') || '—'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد فترات</div>'}</div>`;
  $$('[data-p]', v).forEach(tr => tr.onclick = () => go(`#/admin/reward/${tr.dataset.p}`));
  const np = $('#np');
  if (np) np.onclick = () => modal({ title: 'فترة مكافأة جديدة', okText: 'إنشاء',
    body: `<div class="field"><label>نوع الفترة</label><select class="input" name="period_type"><option value="biweekly">كل أسبوعين (14 يوماً)</option><option value="weekly">أسبوعية (7 أيام)</option></select></div>
      <div class="field"><label>تاريخ البداية</label><input class="input" type="datetime-local" name="start_at"><div class="hint">اتركه فارغاً لتبدأ بعد نهاية آخر فترة من نفس النوع تلقائياً.</div></div>
      <div class="row"><div class="field"><label>قيمة المكافأة ($)</label><input class="input" type="number" step="0.01" min="0" name="amount" placeholder="الافتراضي من الإعدادات"></div>
      <div class="field"><label>عدد الفائزين</label><input class="input" type="number" min="1" name="winners_count" placeholder="1"></div></div>
      <div class="field"><label>الحد الأدنى من نقاط الفترة للتأهل</label><input class="input" type="number" min="0" name="min_points" placeholder="الافتراضي من الإعدادات"></div>
      <div class="field"><label>شروط الاستحقاق</label><textarea class="input" name="conditions" placeholder="الافتراضي من الإعدادات"></textarea></div>`,
    onOk: async (f) => { const b = fd(f); b.start_at = fromLocalInput(b.start_at); const x = await POST('/api/admin/rewards', b); toast('تم إنشاء الفترة'); go(`#/admin/reward/${x.period.id}`); } });
}, ['rewards.manage', 'rewards.winners']);

R('/admin/reward/:id', 'فترة المكافأة', async (v, id) => {
  const { period: p, winners, rows } = await GET(`/api/admin/rewards/${id}/eligible`);
  const ended = new Date(p.end_at) <= new Date();
  const slots = p.winners_count - winners.length;
  v.innerHTML = `<a href="#/admin/rewards" class="small">← فترات المكافآت</a>
    <div class="card" style="margin-top:10px"><div class="card-h"><h2>${esc(p.title)}</h2>${badge(p.status)}<div class="spacer"></div>${can('rewards.manage') ? '<button class="btn sm" id="ep">✏️ تعديل</button>' : ''}</div>
      <div class="kv"><div>الفترة</div><div>${fmtDate(p.start_at)} ← ${fmtDate(p.end_at)} ${ended ? '<span class="badge b-gray">انتهت</span>' : `<span class="small muted" data-cd="${p.end_at}"></span>`}</div>
        <div>القيمة</div><div class="gold">${p.amount} ${esc(p.currency)} لكل فائز · ${p.winners_count} فائز</div><div>الحد الأدنى</div><div>${nf(p.min_points)} نقطة خلال الفترة</div><div>الشروط</div><div>${esc(p.conditions)}</div></div></div>
    <div class="card tight"><div style="padding:14px"><h3>الفائز</h3></div>${winners.length ? winners.map(w => `<div style="display:flex;align-items:center;gap:8px;padding-left:14px">${rewardWinnerRow(w)}
      ${can('rewards.winners') && !w.delivered ? `<div class="btns"><button class="btn sm success" data-dv="${w.id}">📦 تأكيد التسليم</button><button class="btn sm danger" data-cx="${w.id}">إلغاء الاختيار</button></div>` : ''}</div>`).join('') : '<div class="empty">لم يُختر الفائز بعد</div>'}</div>
    <div class="card tight"><div style="padding:14px"><h3>الأعضاء المؤهلون (${rows.length})</h3>${!ended ? '<div class="small" style="color:#f3d77a">الفترة لم تنتهِ بعد — القائمة تتغير مع كل عملية نقاط. يُفضّل الانتظار حتى نهاية الفترة.</div>' : ''}</div>
      ${rows.length ? `<div class="scroll"><table class="t"><thead><tr><th>#</th><th>العضو</th><th>نقاط الفترة</th><th>الرصيد</th><th></th></tr></thead><tbody>
      ${rows.map((e, i) => `<tr><td>${i + 1}</td><td>${who(e)}</td><td class="gold"><b>${nf(e.period_points)}</b></td><td class="muted">${nf(e.balance)}</td>
        <td>${e.is_winner ? '🏆 فائز' : can('rewards.winners') && slots > 0 && p.status !== 'cancelled' ? `<button class="btn sm primary" data-pick="${e.id}" data-n="${esc(e.display_name)}" data-pp="${e.period_points}">اختيار كفائز</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا يوجد مؤهلون</div>'}</div>`;
  countdowns(v);
  const on = (sel, fn) => { const el = $(sel); if (el) el.onclick = fn; };
  on('#ep', () => modal({ title: 'تعديل الفترة',
    body: `<div class="field"><label>العنوان</label><input class="input" name="title" value="${esc(p.title)}" required></div>
      <div class="row"><div class="field"><label>القيمة</label><input class="input" type="number" step="0.01" name="amount" value="${p.amount}" required></div><div class="field"><label>عدد الفائزين</label><input class="input" type="number" name="winners_count" min="1" value="${p.winners_count}" required></div></div>
      <div class="field"><label>الحد الأدنى للنقاط</label><input class="input" type="number" name="min_points" min="0" value="${p.min_points}" required></div>
      <div class="field"><label>الشروط</label><textarea class="input" name="conditions">${esc(p.conditions)}</textarea></div>
      <div class="field"><label>الحالة</label><select class="input" name="status">${['open', 'closed', 'cancelled'].map(s => `<option value="${s}" ${p.status === s ? 'selected' : ''}>${STATUS[s][0]}</option>`).join('')}</select></div>`,
    onOk: async (f) => { await PUT(`/api/admin/rewards/${p.id}`, fd(f)); toast('تم الحفظ'); reload(); } }));
  $$('[data-pick]', v).forEach(b => b.onclick = () => modal({ title: 'اختيار فائز المكافأة', okText: 'اعتماد الفائز',
    body: `<div class="confirm-box"><b>${esc(b.dataset.n)}</b> — ${nf(b.dataset.pp)} نقطة في الفترة<br>المكافأة: <b class="gold">${p.amount} ${esc(p.currency)}</b></div>
      ${!ended ? '<label class="check" style="color:#f3d77a"><input type="checkbox" name="force_early" value="1" required> الفترة لم تنتهِ — أؤكد الاختيار المبكر</label>' : ''}
      <div class="field"><label>ملاحظة الاختيار</label><input class="input" name="note"></div><p class="small muted">سيُحفظ اسمك كمن اختار الفائز، ويصل إشعار للفائز. الجائزة لا تُعتبر مسلّمة حتى تأكيد التسليم.</p>`,
    onOk: async (f) => { await POST(`/api/admin/rewards/${p.id}/winner`, { ...fd(f), user_id: +b.dataset.pick }); toast('تم اختيار الفائز'); reload(); } }));
  $$('[data-dv]', v).forEach(b => b.onclick = () => modal({ title: 'تأكيد تسليم المكافأة', okText: 'تأكيد التسليم', okClass: 'success',
    body: '<div class="field"><label>ملاحظة التسليم (طريقة الدفع، رقم العملية…)</label><input class="input" name="note"></div>',
    onOk: async (f) => { await POST(`/api/admin/reward-winners/${b.dataset.dv}/deliver`, fd(f)); toast('تم تأكيد التسليم'); reload(); } }));
  $$('[data-cx]', v).forEach(b => b.onclick = () => modal({ title: 'إلغاء اختيار الفائز', okText: 'إلغاء الاختيار', okClass: 'danger',
    body: '<div class="field"><label>السبب (يُسجل في سجل النشاطات)</label><input class="input" name="reason" required minlength="3"></div>',
    onOk: async (f) => { await DEL(`/api/admin/reward-winners/${b.dataset.cx}`, fd(f)); toast('أُلغي الاختيار'); reload(); } }));
}, ['rewards.manage', 'rewards.winners']);

// ---- الإعلانات
function annForm(a = {}) {
  return `<div class="field"><label>العنوان</label><input class="input" name="title" value="${esc(a.title || '')}" required></div>
    <div class="field"><label>نص الإعلان</label><textarea class="input" name="body" style="min-height:140px" required>${esc(a.body || '')}</textarea></div>
    <div class="row"><div class="field"><label>تاريخ النشر</label><input class="input" type="datetime-local" name="publish_at" value="${toLocalInput(a.publish_at || new Date().toISOString())}"></div>
      <div class="field"><label>تاريخ الانتهاء (اختياري)</label><input class="input" type="datetime-local" name="expires_at" value="${toLocalInput(a.expires_at)}"></div></div>
    <label class="check"><input type="checkbox" name="pinned" value="1" ${a.pinned ? 'checked' : ''}> 📌 تثبيت الإعلان في الأعلى</label>
    <p class="hint">يُنشر لجميع الأعضاء ويصلهم إشعار عند حلول تاريخ النشر.</p>`;
}
const annData = (f) => { const b = fd(f); b.publish_at = fromLocalInput(b.publish_at); b.expires_at = fromLocalInput(b.expires_at); b.pinned = !!b.pinned; return b; };
R('/admin/announcements', 'إدارة الإعلانات', async (v) => {
  const r = await GET('/api/admin/announcements');
  const t = new Date().toISOString();
  v.innerHTML = `<div class="card tight"><div class="card-h" style="padding:14px 14px 0"><h3>الإعلانات (${r.rows.length})</h3><div class="spacer"></div><button class="btn sm primary" id="na">➕ إعلان جديد</button></div>
    ${r.rows.map(a => { const st = a.publish_at > t ? ['مجدول', 'b-blue'] : a.expires_at && a.expires_at <= t ? ['منتهي', 'b-gray'] : ['منشور', 'b-green'];
      return `<div class="list-item"><div class="grow"><div class="btns" style="align-items:center"><b>${a.pinned ? '📌 ' : ''}${esc(a.title)}</b><span class="badge ${st[1]}">${st[0]}</span></div>
        <div class="small muted">${esc(a.body.slice(0, 140))}</div><div class="small muted">النشر: ${fmtDate(a.publish_at)}${a.expires_at ? ` · الانتهاء: ${fmtDate(a.expires_at)}` : ''} · ${esc(a.author || '')} · 👁️ ${a.reads} قراءة</div></div>
        <div class="btns"><button class="btn sm" data-pin="${a.id}">${a.pinned ? 'إلغاء التثبيت' : '📌 تثبيت'}</button><button class="btn sm" data-ed="${a.id}">✏️</button><button class="btn sm danger" data-del="${a.id}">🗑️</button></div></div>`; }).join('') || '<div class="empty">لا توجد إعلانات</div>'}</div>`;
  $('#na').onclick = () => modal({ title: 'إعلان جديد', okText: 'نشر', wide: true, body: annForm(), onOk: async (f) => { await POST('/api/admin/announcements', annData(f)); toast('تم نشر الإعلان'); reload(); } });
  $$('[data-ed]', v).forEach(b => b.onclick = () => { const a = r.rows.find(x => x.id === +b.dataset.ed); modal({ title: 'تعديل الإعلان', wide: true, body: annForm(a), onOk: async (f) => { await PUT(`/api/admin/announcements/${a.id}`, annData(f)); toast('تم الحفظ'); reload(); } }); });
  $$('[data-pin]', v).forEach(b => b.onclick = async () => { try { await POST(`/api/admin/announcements/${b.dataset.pin}/pin`); reload(); } catch (e) { toast(e.message, true); } });
  $$('[data-del]', v).forEach(b => b.onclick = async () => { if (await confirmBox('حذف الإعلان', 'حذف هذا الإعلان نهائياً؟ سيُحذف إشعاره أيضاً من عند كل الأعضاء.', 'حذف', 'danger')) { try { const x = await DEL(`/api/admin/announcements/${b.dataset.del}`); toast(`حُذف الإعلان${x.notifications_removed ? ` و${x.notifications_removed} إشعار` : ''}`); reload(); } catch (e) { toast(e.message, true); } } });
}, 'announcements.manage');

// ---- إرسال إشعار
R('/admin/notify', 'إرسال إشعار', async (v) => {
  const [r, anns, cons] = await Promise.all([GET('/api/admin/broadcasts'), GET('/api/announcements'), GET('/api/contests')]);
  let target = null;
  v.innerHTML = `<div class="grid g2" style="align-items:start">
    <form class="card" id="nf"><h2>📲 إشعار جديد</h2>
      <div class="confirm-box small">يصل لصفحة الإشعارات عند الأعضاء، وكإشعار على جوال كل عضو فعّل إشعارات الجوال
        (<b class="gold">${nf(r.reach.users)}</b> من ${nf(r.members)} عضو · ${nf(r.reach.devices)} جهاز).</div>
      <div class="field"><label>العنوان</label><input class="input" name="title" required minlength="2" maxlength="80" placeholder="اجتماع العائلة الليلة"></div>
      <div class="field"><label>النص</label><textarea class="input" name="body" maxlength="300" style="min-height:80px" placeholder="الساعة 9 مساءً، الحضور إلزامي"></textarea></div>
      <div class="field"><label>عند الضغط على الإشعار يفتح</label><select class="input" name="link">
        <option value="">الصفحة الرئيسية</option><option value="#/announcements">الإعلانات</option><option value="#/contests">المسابقات</option>
        <option value="#/leaderboard">الترتيب</option><option value="#/rewards">المكافآت</option><option value="#/my-points">نقاطي</option>
        ${anns.rows.slice(0, 10).map(a => `<option value="#/announcement/${a.id}">إعلان: ${esc(a.title)}</option>`).join('')}
        ${cons.rows.filter(c => c.status !== 'finished').slice(0, 10).map(c => `<option value="#/contest/${c.id}">مسابقة: ${esc(c.title)}</option>`).join('')}
      </select></div>
      <div class="field"><label>إلى</label><div class="tabs" style="margin:0"><label class="tab on" data-tg="all"><input type="radio" name="target" value="all" checked hidden>👥 كل الأعضاء</label><label class="tab" data-tg="user"><input type="radio" name="target" value="user" hidden>👤 عضو محدد</label></div></div>
      <div class="field" id="ubox" style="display:none"><input class="input" id="us" placeholder="ابحث بالاسم أو رقم العضوية…" autocomplete="off"><div id="usr"></div><div id="sel" style="margin-top:8px"></div></div>
      <button class="btn primary" style="width:100%">إرسال الإشعار</button>
    </form>
    <div class="card tight"><div style="padding:16px 16px 0"><h3>الإشعارات المرسلة</h3><p class="small muted">حذف إشعار مرسل يمسحه من عند كل الأعضاء اللي وصلهم.</p></div>
      ${r.rows.length ? r.rows.map(b => `<div class="list-item"><div class="grow"><b>${esc(b.title)}</b> ${b.deleted_at ? '<span class="badge b-gray">محذوف</span>' : ''}
        ${b.body ? `<div class="small">${esc(b.body)}</div>` : ''}<div class="small muted">${b.target_user_id ? `إلى ${esc(b.target_name)}` : 'إلى كل الأعضاء'} · ${nf(b.recipients)} مستلم · ${esc(b.sender_name)} · ${fmtDate(b.created_at)}</div>
        ${b.deleted_at ? `<div class="small muted">حذفه ${esc(b.deleted_by_name)} · ${fmtDate(b.deleted_at)}</div>` : ''}</div>
        ${b.deleted_at ? '' : `<button class="btn sm danger" data-bdel="${b.id}" aria-label="حذف">🗑️</button>`}</div>`).join('') : '<div class="empty">لم تُرسل أي إشعارات بعد</div>'}
    </div></div>`;
  $$('[data-tg]', v).forEach(l => l.onclick = () => { $$('[data-tg]', v).forEach(x => x.classList.remove('on')); l.classList.add('on'); $('input', l).checked = true; $('#ubox').style.display = l.dataset.tg === 'user' ? '' : 'none'; });
  let tmr;
  $('#us').oninput = (e) => { clearTimeout(tmr); tmr = setTimeout(async () => {
    const q = e.target.value.trim(); if (!q) { $('#usr').innerHTML = ''; return; }
    const x = await GET('/api/admin/members/lookup?q=' + encodeURIComponent(q));
    $('#usr').innerHTML = `<div class="card tight" style="margin:6px 0 0">${x.rows.filter(m => m.status === 'active').map(m => `<div class="list-item" style="cursor:pointer" data-pick="${m.id}">${who(m)}</div>`).join('') || '<div class="empty">لا نتائج</div>'}</div>`;
    $$('[data-pick]', $('#usr')).forEach(el => el.onclick = () => { target = x.rows.find(m => m.id === +el.dataset.pick); $('#usr').innerHTML = ''; $('#us').value = ''; $('#sel').innerHTML = `<div class="confirm-box" style="margin:0">${who(target)}</div>`; });
  }, 250); };
  $('#nf').onsubmit = async (e) => {
    e.preventDefault(); const b = fd(e.target);
    if (b.target === 'user' && !target) return toast('اختر العضو أولاً', true);
    const ok = await confirmBox('تأكيد الإرسال', `<div class="kv"><div>العنوان</div><div><b>${esc(b.title)}</b></div>${b.body ? `<div>النص</div><div>${esc(b.body)}</div>` : ''}
      <div>إلى</div><div>${b.target === 'user' ? esc(target.display_name) : `كل الأعضاء (${nf(r.members)})`}</div></div>`, 'إرسال');
    if (!ok) return;
    try { const x = await POST('/api/admin/broadcasts', { ...b, user_id: target?.id }); toast(`✅ أُرسل إلى ${nf(x.recipients)} عضو`); reload(); } catch (err) { toast(err.message, true); }
  };
  $$('[data-bdel]', v).forEach(btn => btn.onclick = async () => {
    if (!await confirmBox('حذف الإشعار', 'سيُحذف هذا الإشعار من صفحة الإشعارات عند كل الأعضاء. (الإشعار اللي ظهر على الجوال سابقاً لا يمكن سحبه.)', 'حذف', 'danger')) return;
    try { const x = await DEL(`/api/admin/broadcasts/${btn.dataset.bdel}`); toast(`حُذف من عند ${nf(x.removed)} عضو`); reload(); } catch (err) { toast(err.message, true); }
  });
}, 'notifications.send');

// ---- المستويات
R('/admin/levels', 'المستويات', async (v) => {
  const r = await GET('/api/levels');
  v.innerHTML = `<div class="card"><p class="muted small" style="margin:0">مستوى العضو يُحدد تلقائياً حسب <b>إجمالي النقاط المكتسبة</b> (وليس الرصيد الحالي)، ويتحدث فوراً بعد كل عملية نقاط ويصل للعضو إشعار عند تغيره.</p></div>
    <div class="card tight"><div class="card-h" style="padding:14px 14px 0"><h3>المستويات (${r.rows.length})</h3><div class="spacer"></div><button class="btn sm primary" id="nl">➕ مستوى جديد</button></div>
    ${r.rows.length ? `<div class="scroll"><table class="t"><thead><tr><th>المستوى</th><th>النقاط المطلوبة</th><th>الترتيب</th><th>عدد الأعضاء</th><th></th></tr></thead><tbody>
    ${r.rows.map(l => `<tr><td>${levelBadge(l)}</td><td>${nf(l.min_points)}+</td><td>${l.sort_order}</td><td>${l.members}</td><td><div class="btns"><button class="btn sm" data-ed="${l.id}">✏️</button><button class="btn sm danger" data-del="${l.id}">🗑️</button></div></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد مستويات بعد — أنشئ أول مستوى (مثلاً: مبتدئ من 0 نقطة)</div>'}</div>`;
  const form = (l = {}) => `<div class="field"><label>اسم المستوى</label><input class="input" name="name" value="${esc(l.name || '')}" required></div>
    <div class="row"><div class="field"><label>النقاط المطلوبة (إجمالي المكتسب)</label><input class="input" type="number" name="min_points" min="0" value="${l.min_points ?? ''}" required></div>
    <div class="field"><label>الترتيب</label><input class="input" type="number" name="sort_order" min="0" value="${l.sort_order ?? r.rows.length + 1}"></div>
    <div class="field" style="max-width:90px"><label>اللون</label><input class="input" type="color" name="color" value="${esc(l.color || '#c9a227')}" style="height:40px;padding:2px"></div></div>`;
  $('#nl').onclick = () => modal({ title: 'مستوى جديد', body: form(), onOk: async (f) => { await POST('/api/admin/levels', fd(f)); toast('تم إنشاء المستوى وتحديث مستويات الأعضاء'); reload(); } });
  $$('[data-ed]', v).forEach(b => b.onclick = () => { const l = r.rows.find(x => x.id === +b.dataset.ed); modal({ title: 'تعديل المستوى', body: form(l), onOk: async (f) => { await PUT(`/api/admin/levels/${l.id}`, fd(f)); toast('تم الحفظ'); reload(); } }); });
  $$('[data-del]', v).forEach(b => b.onclick = async () => { if (await confirmBox('حذف المستوى', 'سيُعاد حساب مستويات الأعضاء.', 'حذف', 'danger')) { try { await DEL(`/api/admin/levels/${b.dataset.del}`); toast('حُذف'); reload(); } catch (e) { toast(e.message, true); } } });
}, 'levels.manage');

// ---- المشرفون
R('/admin/staff', 'المشرفون والصلاحيات', async (v, q) => {
  const [r, cat] = await Promise.all([GET('/api/admin/staff'), GET('/api/admin/permissions')]);
  v.innerHTML = `<div class="card"><div class="grid g4 keep2">${[['ADMIN', 'إدارة الأعضاء والمحتوى والنقاط'], ['MODERATOR', 'متابعة الأعضاء والإعلانات والفعاليات'], ['POINTS_MANAGER', 'طلبات النقاط وإضافة وخصم النقاط'], ['MEMBER', 'حسابه ونقاطه والمسابقات والترتيب']].map(([k, t]) => `<div>${roleBadge(k)}<div class="small muted" style="margin-top:4px">${t}</div></div>`).join('')}</div>
    <p class="small muted" style="margin-bottom:0">كل عملية يتم التحقق من صلاحيتها في الخادم وليس فقط بإخفاء الأزرار. صلاحيات الإعدادات والمستويات وإدارة المشرفين للمالك فقط.</p></div>
    <div class="card tight"><div class="card-h" style="padding:14px 14px 0"><h3>فريق الإدارة (${r.rows.length})</h3><div class="spacer"></div><button class="btn sm" id="promote">⬆️ ترقية عضو موجود</button><button class="btn sm primary" id="ns">➕ مشرف جديد</button></div>
    <div class="scroll"><table class="t"><thead><tr><th>المشرف</th><th>الدور</th><th>الصلاحيات</th><th>العمليات</th><th>آخر ظهور</th><th></th></tr></thead><tbody>
    ${r.rows.map(s => `<tr><td>${who(s)}</td><td>${roleBadge(s.role)}${s.custom ? ' <span class="badge b-yellow">مخصصة</span>' : ''}</td><td class="small" style="max-width:340px">${s.role === 'OWNER' ? 'جميع الصلاحيات' : s.permissions.map(p => esc(cat.permissions[p])).join('، ') || '—'}</td>
      <td><a href="#/admin/activity?actor_id=${s.id}">${nf(s.actions)}</a></td><td class="small muted">${ago(s.last_seen, true)}</td><td>${s.role !== 'OWNER' ? `<button class="btn sm" data-ed="${s.id}">✏️ الصلاحيات</button>` : '<span class="small muted">محمي</span>'}</td></tr>`).join('')}</tbody></table></div></div>`;
  const permForm = (role, list) => `<div class="field"><label>الدور</label><select class="input" name="role" id="rl">${['ADMIN', 'MODERATOR', 'POINTS_MANAGER', 'MEMBER'].map(k => `<option value="${k}" ${role === k ? 'selected' : ''}>${ROLE[k][0]}</option>`).join('')}</select></div>
    <div class="field" id="pbox"><label>الصلاحيات <button type="button" class="btn sm ghost" id="dflt">استعادة افتراضيات الدور</button></label><div class="perm-grid">${Object.entries(cat.permissions).map(([k, t]) => `<label class="check"><input type="checkbox" name="p" value="${k}" ${list.includes(k) ? 'checked' : ''}> ${esc(t)}</label>`).join('')}</div></div>`;
  const bindPermForm = () => {
    const rl = $('#rl');
    const setDefaults = () => { const d = cat.defaults[rl.value] || []; $$('input[name=p]').forEach(cb => cb.checked = d.includes(cb.value)); $('#pbox').style.display = rl.value === 'MEMBER' ? 'none' : ''; };
    rl.onchange = setDefaults; $('#dflt').onclick = setDefaults; $('#pbox').style.display = rl.value === 'MEMBER' ? 'none' : '';
  };
  const editStaff = (s) => { setTimeout(bindPermForm); return modal({ title: `صلاحيات ${s.display_name}`, wide: true, body: permForm(s.role === 'MEMBER' ? 'MODERATOR' : s.role, s.role === 'MEMBER' ? cat.defaults.MODERATOR : s.permissions),
    onOk: async (f) => { await POST(`/api/admin/staff/${s.id}`, { role: $('#rl', f).value, permissions: $$('input[name=p]:checked', f).map(x => x.value) }); toast('تم حفظ الدور والصلاحيات'); go('#/admin/staff'); } }); };
  $$('[data-ed]', v).forEach(b => b.onclick = () => editStaff(r.rows.find(x => x.id === +b.dataset.ed)));
  $('#ns').onclick = () => { setTimeout(() => { bindPermForm(); $('#rl option[value=MEMBER]').remove(); }); modal({ title: 'إنشاء مشرف جديد', wide: true, okText: 'إنشاء',
    body: `<div class="row"><div class="field"><label>اسم المستخدم</label><input class="input" name="username" dir="ltr" required></div><div class="field"><label>الاسم الظاهر</label><input class="input" name="display_name" required></div><div class="field"><label>كلمة المرور المؤقتة</label><input class="input" name="password" required minlength="6"></div></div>${permForm('MODERATOR', cat.defaults.MODERATOR)}`,
    onOk: async (f) => { const b = fd(f); await POST('/api/admin/staff', { username: b.username, display_name: b.display_name, password: b.password, role: $('#rl', f).value, permissions: $$('input[name=p]:checked', f).map(x => x.value) }); toast('تم إنشاء المشرف'); reload(); } }); };
  $('#promote').onclick = () => modal({ title: 'ترقية عضو موجود', okText: 'متابعة', body: '<div class="field"><label>ابحث عن العضو</label><input class="input" id="ps" autocomplete="off"><div id="psr"></div></div>', noOk: true });
  setTimeout(() => {
    document.addEventListener('input', async function h(e) {
      if (e.target.id !== 'ps') return;
      const x = await GET('/api/admin/members/lookup?q=' + encodeURIComponent(e.target.value));
      const box = $('#psr'); if (!box) return;
      box.innerHTML = x.rows.filter(m => m.role === 'MEMBER').map(m => `<div class="list-item" style="cursor:pointer" data-pm="${m.id}">${who(m)}</div>`).join('') || '<div class="empty">لا نتائج</div>';
      $$('[data-pm]', box).forEach(el => el.onclick = () => { $('.modal-bg').remove(); editStaff({ ...x.rows.find(m => m.id === +el.dataset.pm), role: 'MEMBER', permissions: [] }); });
    });
  });
  if (q?.u) { const s = r.rows.find(x => x.id === +q.u); if (s) editStaff(s); else { try { const d = await GET(`/api/admin/members/${q.u}`); editStaff({ ...d.user, permissions: [] }); } catch (_) { /* */ } } }
}, 'staff.manage');

// ---- سجل النشاطات
R('/admin/activity', 'سجل النشاطات', async (v, q) => {
  q = q || {};
  const params = new URLSearchParams(Object.fromEntries(Object.entries({ page: q.page || 1, size: 50, action: q.action, actor_id: q.actor_id, staff_only: q.staff_only, q: q.q }).filter(([, x]) => x)));
  const r = await GET('/api/admin/activity?' + params);
  v.innerHTML = `<div class="card"><form id="af2" class="row">
      <div class="field" style="flex:2"><label>بحث</label><input class="input" name="q" value="${esc(q.q || '')}" placeholder="اسم المنفذ أو الهدف أو التفاصيل"></div>
      <div class="field"><label>نوع العملية</label><select class="input" name="action"><option value="">الكل</option>${r.actions.map(a => `<option value="${a}" ${q.action === a ? 'selected' : ''}>${esc(ACTIONS[a] || a)}</option>`).join('')}</select></div>
      <div class="field" style="flex:0;min-width:auto"><label class="check"><input type="checkbox" name="staff_only" value="1" ${q.staff_only ? 'checked' : ''}> المشرفون فقط</label></div>
      ${q.actor_id ? `<input type="hidden" name="actor_id" value="${esc(q.actor_id)}">` : ''}
      <div class="field" style="flex:0"><button class="btn primary">تصفية</button></div></form>${q.actor_id ? `<div class="small">مُصفّى حسب المنفّذ #${esc(q.actor_id)} · <a href="#/admin/activity">إزالة</a></div>` : ''}</div>
    <div class="card tight"><div class="card-h" style="padding:14px 14px 0"><h3>السجل (${nf(r.total)})</h3><div class="spacer"></div>${can('export.data') ? '<a class="btn sm" href="/api/admin/export/activity" download>⬇️ تصدير CSV</a>' : ''}</div>
      ${activityTable(r.rows)}${pager(r, (p) => go('#/admin/activity?' + new URLSearchParams({ ...q, page: p })))}</div>`;
  $('#af2').onsubmit = (e) => { e.preventDefault(); go('#/admin/activity?' + new URLSearchParams(Object.fromEntries(Object.entries(fd(e.target)).filter(([, x]) => x)))); };
}, 'activity.view');

// ---- الإعدادات
R('/admin/settings', 'إعدادات الموقع', async (v) => {
  const { settings: s } = await GET('/api/admin/settings');
  const chk = (k, t, h = '') => `<label class="check"><input type="checkbox" name="${k}" value="true" ${s[k] === 'true' ? 'checked' : ''}> ${t}</label>${h ? `<div class="hint" style="margin:-4px 26px 8px 0">${h}</div>` : ''}`;
  const num = (k, t, h = '', attrs = '') => `<div class="field"><label>${t}</label><input class="input" type="number" name="${k}" value="${esc(s[k])}" ${attrs}>${h ? `<div class="hint">${h}</div>` : ''}</div>`;
  const bools = Object.keys(s).filter(k => s[k] === 'true' || s[k] === 'false');
  v.innerHTML = `<form id="sf"><div class="grid g2">
    <div class="card"><h3>🌐 عام</h3><div class="field"><label>اسم الموقع</label><input class="input" name="site_name" value="${esc(s.site_name)}" required></div>
      ${num('timezone_offset_minutes', 'فرق التوقيت عن UTC بالدقائق', 'العراق = 180. يُستخدم لحساب الترتيب اليومي والأسبوعي والشهري.')}
      <div class="field"><label>بداية الأسبوع</label><select class="input" name="week_start_day">${['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'].map((d, i) => `<option value="${i}" ${+s.week_start_day === i ? 'selected' : ''}>${d}</option>`).join('')}</select></div></div>
    <div class="card"><h3>📝 التسجيل</h3>${chk('registration_enabled', 'السماح بالتسجيل العام', 'عند الإيقاف، الإدارة فقط تضيف الأعضاء.')}</div>
    <div class="card"><h3>💎 قواعد النقاط</h3>${num('max_points_per_operation', 'الحد الأقصى لعملية نقاط واحدة', '0 = بلا حد', 'min="0"')}
      ${chk('allow_negative_balance', 'السماح بأن يصبح الرصيد سالباً عند الخصم')}${chk('staff_can_award_self', 'السماح للمشرفين بتعديل نقاط حساباتهم', 'يُنصح بإبقائه متوقفاً لمنع التلاعب.')}</div>
    ${RQ() ? `<div class="card"><h3>📥 طلبات النقاط</h3>${chk('requests_enabled', 'تفعيل طلبات النقاط')}${num('request_max_points', 'الحد الأقصى للنقاط في الطلب', '', 'min="1"')}${num('request_daily_limit', 'عدد الطلبات اليومي لكل عضو', '0 = بلا حد', 'min="0"')}</div>` : ''}
    <div class="card"><h3>🏆 الترتيب</h3>${chk('leaderboard_include_staff', 'إظهار المشرفين في لوحة الترتيب', 'المالك لا يظهر في الترتيب أبداً. المشرفون غير مؤهلين للمكافآت في كل الأحوال.')}</div>
    <div class="card"><h3>🎖️ المستويات</h3>${chk('levels_enabled', 'تفعيل نظام المستويات')}<a href="#/admin/levels" class="small">إدارة المستويات ←</a></div>
    <div class="card"><h3>🎯 المسابقات</h3>${chk('contests_enabled', 'تفعيل المشاركة في المسابقات')}${chk('contest_require_entry_approval', 'المشاركات تتطلب موافقة الإدارة', 'عند الإيقاف تُقبل المشاركات تلقائياً.')}</div>
    <div class="card"><h3>💰 المكافآت</h3>
      <div class="row">${num('reward_amount', 'قيمة المكافأة الافتراضية', '', 'step="0.01" min="0"')}<div class="field"><label>العملة</label><input class="input" name="reward_currency" value="${esc(s.reward_currency)}"></div></div>
      <div class="field"><label>نوع الفترة الرئيسية</label><select class="input" name="reward_period_type"><option value="biweekly" ${s.reward_period_type === 'biweekly' ? 'selected' : ''}>كل أسبوعين</option><option value="weekly" ${s.reward_period_type === 'weekly' ? 'selected' : ''}>أسبوعية</option></select></div>
      <div class="row">${num('reward_winners_count', 'عدد الفائزين', '', 'min="1"')}${num('reward_min_points', 'الحد الأدنى من النقاط للتأهل', '', 'min="0"')}</div>
      <div class="field"><label>شروط الاستحقاق الافتراضية</label><textarea class="input" name="reward_conditions">${esc(s.reward_conditions)}</textarea></div>
      ${chk('reward_auto_create', 'إنشاء الفترة التالية تلقائياً عند انتهاء الحالية')}</div>
    <div class="card"><h3>🔔 الإشعارات</h3>
      ${chk('notify_points_added', 'إضافة نقاط')}${chk('notify_points_deducted', 'خصم نقاط')}${chk('notify_request_approved', 'قبول طلب النقاط')}${chk('notify_request_rejected', 'رفض طلب النقاط')}
      ${chk('notify_announcement', 'نشر إعلان جديد')}${chk('notify_contest_start', 'بدء مسابقة جديدة')}${chk('notify_contest_win', 'الفوز بمسابقة')}${chk('notify_reward', 'الحصول على مكافأة')}${chk('notify_level_change', 'تغيّر المستوى')}</div>
    <div class="card"><h3>🛡️ صلاحيات المشرفين</h3><p class="small muted">تُدار لكل مشرف بشكل مستقل.</p><a class="btn" href="#/admin/staff">إدارة المشرفين والصلاحيات ←</a>
      <h3 style="margin-top:16px">⬇️ التصدير</h3><div class="btns">${['members', 'transactions', ...(RQ() ? ['requests'] : []), 'rewards', 'activity'].map(w => `<a class="btn sm" href="/api/admin/export/${w}" download>${{ members: 'الأعضاء', transactions: 'العمليات', requests: 'الطلبات', rewards: 'المكافآت', activity: 'النشاطات' }[w]}</a>`).join('')}</div></div>
    </div><div class="card" style="position:sticky;bottom:10px;display:flex;gap:10px;align-items:center"><button class="btn primary">💾 حفظ الإعدادات</button><span class="small muted">كل تغيير يُسجل في سجل النشاطات.</span></div></form>`;
  $('#sf').onsubmit = async (e) => {
    e.preventDefault();
    const b = fd(e.target);
    for (const k of bools) b[k] = b[k] === 'true';
    try { const r = await PUT('/api/admin/settings', b); toast(r.changed.length ? `تم حفظ ${r.changed.length} إعداد` : 'لا توجد تغييرات'); reload(); } catch (err) { toast(err.message, true); }
  };
}, 'settings.manage');

// تحديث العدادات كل دقيقة
setInterval(async () => {
  if (!ME || document.hidden) return;
  try {
    const old = ME.unread_notifications;
    await refreshMe();
    if (ME.unread_notifications > old) toast(`🔔 لديك ${ME.unread_notifications - old} إشعار جديد`);
    const dot = $('.bell'); if (dot) dot.innerHTML = bellHtml();
  } catch (_) { /* */ }
}, 60000);

// غبار ذهبي في الخلفية
(function dust() {
  const cv = document.getElementById('dust'); if (!cv || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cx = cv.getContext('2d'); let W, H; const P = [];
  const rs = () => { W = cv.width = innerWidth * devicePixelRatio; H = cv.height = innerHeight * devicePixelRatio; };
  rs(); addEventListener('resize', rs);
  for (let i = 0; i < 55; i++) P.push({ x: Math.random(), y: Math.random(), r: Math.random() * 1.6 + 0.4, v: Math.random() * 0.00025 + 0.00008, o: Math.random() * 0.5 + 0.15, w: Math.random() * 6 });
  const draw = () => {
    if (!document.hidden) {
      cx.clearRect(0, 0, W, H);
      for (const p of P) {
        p.y -= p.v; p.w += 0.01; if (p.y < 0) { p.y = 1; p.x = Math.random(); }
        cx.beginPath(); cx.arc((p.x + Math.sin(p.w) * 0.01) * W, p.y * H, p.r * devicePixelRatio, 0, 7);
        cx.fillStyle = `rgba(240,205,120,${p.o * (0.5 + 0.5 * Math.sin(p.w * 2))})`; cx.fill();
      }
    }
    requestAnimationFrame(draw);
  };
  draw();
})();

PUSH.register();
route();
