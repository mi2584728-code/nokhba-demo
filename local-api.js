'use strict';
/* Static, offline stand-in for the النخبة server.
   Every call the pages make to /api/* is answered here from the browser's own
   storage, so the demo opens instantly, never sleeps and needs no database. */
(function () {
  const KEY = 'nokhba-demo-state-v1';
  const SESSION = 'nokhba-demo-session';
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const iso = d => d.toISOString().slice(0, 10);
  const pad = n => String(n).padStart(2, '0');
  const fail = (message, status) => Object.assign(new Error(message), { status: status || 400 });

  function cairoToday() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
  }
  function cairoClock() {
    return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Cairo' }).format(new Date());
  }
  function shift(dateStr, days) {
    const d = new Date(dateStr + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + days);
    return iso(d);
  }

  let state = null;
  const ready = (async () => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (saved && saved.version === 1) { state = saved; return; }
    } catch (e) { /* fall through to the seed */ }
    const seed = await fetch('seed.json', { cache: 'no-store' }).then(r => r.json());
    const today = cairoToday();
    const delta = Math.round((new Date(today + 'T12:00:00Z') - new Date(seed.today + 'T12:00:00Z')) / 86400000);
    state = {
      version: 1,
      groups: seed.groups.map(g => ({ ...g })),
      slots: seed.slots.map(s => ({ ...s, date: shift(s.date, delta) })),
      bookings: seed.bookings.map(b => ({ ...b })),
      seq: 1
    };
    persist();
  })();

  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* private mode */ }
  }
  function groupOf(id) { return state.groups.find(g => g.id === id); }
  function slotOf(id) { return state.slots.find(s => s.id === id); }
  function confirmed(slotId) { return state.bookings.filter(b => b.slotId === slotId && b.status === 'confirmed').length; }
  function leftOf(s) { return Math.max(0, Number(s.capacity || 0) - confirmed(s.id)); }
  function code() {
    let out = '';
    for (let i = 0; i < 6; i++) out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    return out;
  }

  function catalog() {
    const today = cairoToday(), clock = cairoClock();
    const horizon = shift(today, 21);
    const groups = state.groups.filter(g => g.active);
    const slots = state.slots
      .filter(s => s.active && groupOf(s.groupId) && groupOf(s.groupId).active)
      .filter(s => s.date > today || (s.date === today && s.time > clock))
      .filter(s => s.date <= horizon)
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
      .map(s => ({ id: s.id, groupId: s.groupId, date: s.date, time: s.time, active: true, capacity: s.capacity, duration: s.duration || 60, left: leftOf(s) }));
    return {
      demo: true,
      today,
      groups: groups.map(g => ({ id: g.id, name: g.name, room: g.room, grade: g.grade, active: true, subject: g.subject, teacher: g.teacher, capacity: g.capacity })),
      slots
    };
  }

  function book(payload) {
    const s = slotOf(payload.slotId);
    if (!s) throw fail('المعاد مش موجود. حدّث الصفحة وجرّب تاني.', 404);
    const g = groupOf(s.groupId);
    if (!s.active || !g || !g.active) throw fail('المعاد ده مش متاح للحجز.', 409);
    if (leftOf(s) <= 0) throw fail('المعاد اتملى. اختار معاد تاني.', 409);
    const name = String(payload.name || '').trim();
    if (name.length < 3) throw fail('اكتب اسم الطالب (٣ حروف على الأقل).', 400);
    const row = { id: 'local-' + (state.seq++), slotId: s.id, name, phone: String(payload.phone || ''), code: code(), status: 'confirmed', attendance: 'pending', sample: true };
    state.bookings.push(row);
    persist();
    return { code: row.code, group: g.name, date: s.date, time: s.time, room: g.room };
  }

  function adminState() {
    return { demo: true, today: cairoToday(), week: cairoToday(), clock: cairoClock(), groups: state.groups, slots: state.slots, bookings: state.bookings };
  }

  function adminAction(action, payload) {
    if (action === 'booking') {
      const b = state.bookings.find(x => x.id === payload.id);
      if (!b) throw fail('الحجز مش موجود.', 404);
      if (payload.action === 'cancel') b.status = 'cancelled';
      else if (payload.action === 'attendance') b.attendance = payload.value;
      else if (payload.action === 'move') {
        const target = slotOf(payload.slotId);
        if (!target) throw fail('المعاد مش موجود.', 404);
        if (leftOf(target) <= 0) throw fail('المعاد اتملى.', 409);
        b.slotId = target.id;
      } else throw fail('إجراء غير معروف.', 400);
      persist();
      return { ok: true };
    }
    if (action === 'group') {
      const id = payload.id || 'g-local-' + (state.seq++);
      const row = { id, name: String(payload.name || '').trim(), subject: String(payload.subject || '').trim(), teacher: String(payload.teacher || '').trim(), grade: String(payload.grade || '').trim(), room: String(payload.room || '').trim(), capacity: Number(String(payload.capacity).replace(/\D/g, '')) || 12, active: !!payload.active };
      const i = state.groups.findIndex(g => g.id === id);
      if (i === -1) state.groups.push(row); else state.groups[i] = row;
      persist();
      return { ok: true };
    }
    if (action === 'slot') {
      const weeks = Math.max(1, Math.min(12, Number(String(payload.weeks || '1').replace(/\D/g, '')) || 1));
      const capacity = Number(String(payload.capacity).replace(/\D/g, '')) || 12;
      const duration = Number(String(payload.duration).replace(/\D/g, '')) || 60;
      if (payload.id) {
        const s = slotOf(payload.id);
        if (!s) throw fail('المعاد مش موجود.', 404);
        Object.assign(s, { groupId: payload.groupId, date: payload.date, time: payload.time, capacity, duration, active: !!payload.active });
        persist();
        return { ok: true, created: 1 };
      }
      let created = 0;
      for (let i = 0; i < weeks; i++) {
        state.slots.push({ id: 's-local-' + (state.seq++), groupId: payload.groupId, date: shift(payload.date, 7 * i), time: payload.time, capacity, duration, active: !!payload.active });
        created++;
      }
      persist();
      return { ok: true, created };
    }
    throw fail('إجراء غير معروف.', 404);
  }

  function loggedIn() { try { return localStorage.getItem(SESSION) === '1'; } catch (e) { return false; } }
  function setSession(on) { try { on ? localStorage.setItem(SESSION, '1') : localStorage.removeItem(SESSION); } catch (e) {} }

  function csv(period) {
    const today = cairoToday();
    const weekEnd = shift(today, 6);
    const rows = state.bookings
      .filter(b => b.status === 'confirmed')
      .map(b => ({ b, s: slotOf(b.slotId) }))
      .filter(({ s }) => s && (period === 'day' ? s.date === today : s.date >= today && s.date <= weekEnd))
      .sort((a, b) => (a.s.date + a.s.time).localeCompare(b.s.date + b.s.time));
    const head = ['الاسم', 'الموبايل', 'المجموعة', 'التاريخ', 'الوقت', 'كود الحجز', 'الحضور'];
    const lines = [head.join(',')].concat(rows.map(({ b, s }) => [b.name, b.sample ? 'رقم تجريبي' : b.phone, groupOf(s.groupId).name, s.date, s.time, b.code, b.attendance].map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')));
    return '\uFEFF' + lines.join('\r\n');
  }

  async function request(path, data) {
    await ready;
    const clean = String(path).split('?')[0];
    if (clean === '/api/mode') return { demo: true };
    if (clean === '/api/catalog') return catalog();
    if (clean === '/api/book') return book(data || {});
    if (clean === '/api/login') {
      if (data && data.demo) { setSession(true); return { ok: true }; }
      throw fail('كلمة المرور غلط.', 401);
    }
    if (clean === '/api/logout') { setSession(false); return { ok: true }; }
    if (clean === '/api/admin') {
      if (!loggedIn()) throw fail('محتاج تسجيل دخول.', 401);
      return adminState();
    }
    if (clean.indexOf('/api/admin/') === 0) {
      if (!loggedIn()) throw fail('محتاج تسجيل دخول.', 401);
      return adminAction(clean.slice('/api/admin/'.length), data || {});
    }
    throw fail('الطلب ده مش موجود في النسخة الثابتة.', 404);
  }

  window.LocalAPI = { request, csv, reset: () => { try { localStorage.removeItem(KEY); localStorage.removeItem(SESSION); } catch (e) {} location.reload(); } };

  document.addEventListener('DOMContentLoaded', () => {
    const wire = (id, period) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('click', async () => {
        await ready;
        const blob = new Blob([csv(period)], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'nokhba-bookings-' + period + '.csv';
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      });
    };
    wire('export-day', 'day');
    wire('export-week', 'week');
  });
})();
