import { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_LOGIN_EMAIL } from './config.js';

const $ = id => document.getElementById(id);
const cats = ['Job application', 'Studying', 'Course', 'Work programme', 'Other application', 'Other work'];

let db, user, role, records = [], started = null, interval, channel;
let presence = { is_working: false, mode: 'Not working', started_at: null, updated_at: null };

const fmt = d => new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/London'
}).format(new Date(d));

const localInput = d => {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(d);
  const v = k => p.find(x => x.type === k).value;
  return `${v('year')}-${v('month')}-${v('day')}T${v('hour')}:${v('minute')}`;
};

function londonISO(s) {
  let t = new Date(s + 'Z');
  for (let i = 0; i < 3; i++) {
    const delta = Date.parse(s + 'Z') - Date.parse(localInput(t) + 'Z');
    t = new Date(+t + delta);
  }
  if (localInput(t) !== s) throw Error('Invalid UK local time');
  return t.toISOString();
}

function el(tag, text, cls) {
  const e = document.createElement(tag);
  e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function msg(t) { $('msg').textContent = t; }
function authmsg(t) { $('authmsg').textContent = t; }

function showAuth(message = '') {
  $('auth').hidden = false;
  $('app').hidden = true;
  $('loginSubmit').disabled = !db;
  authmsg(message);
}

function updateAccess() {
  const canEdit = role === 'owner' && !!user;
  $('editor').hidden = !canEdit;
  document.querySelectorAll('.owner-only').forEach(node => node.hidden = !canEdit);
  $('signOut').hidden = !canEdit;
}

async function subscribe() {
  if (!db) return;
  if (channel) {
    await db.removeChannel(channel);
    channel = null;
  }
  channel = db.channel('progress-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'activities' }, () => load())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'presence_status' }, () => loadPresence())
    .subscribe();
}

async function init() {
  for (const c of cats) {
    const o = el('option', c);
    o.value = c;
    $('filter').append(o);
  }
  $('today').textContent = fmt(new Date()) + ' · UK time';
  updateAccess();

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_LOGIN_EMAIL) {
    showAuth('Sign-in is not configured. Add the Supabase settings in config.js.');
    return;
  }

  try {
    const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
    db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    const { data, error } = await db.auth.getSession();
    if (error) throw error;
    if (!data.session) {
      showAuth();
    } else if (await enter(data.session.user)) {
      await load();
      await subscribe();
    }
  } catch (e) {
    showAuth(`Could not connect to shared storage: ${e.message}`);
  }
}

$('login').onsubmit = async e => {
  e.preventDefault();
  if (!db) return authmsg('Shared sync is not configured.');

  const form = e.target;
  const password = new FormData(form).get('password');
  if (typeof password !== 'string') {
    authmsg('Enter the shared password.');
    return;
  }
  $('loginSubmit').disabled = true;
  authmsg('Signing in...');

  try {
    const { data, error } = await db.auth.signInWithPassword({
      email: SUPABASE_LOGIN_EMAIL,
      password
    });
    if (error) throw error;
    if (!data.user) throw Error('Sign-in returned no user.');
    if (await enter(data.user)) {
      form.reset();
      await load();
      await subscribe();
    }
  } catch (e) {
    authmsg(e.message);
  } finally {
    $('loginSubmit').disabled = false;
  }
};

$('signOut').onclick = async () => {
  if (channel) {
    await db.removeChannel(channel);
    channel = null;
  }
  const { error } = await db.auth.signOut();
  if (error) return msg(error.message);
  user = null;
  role = null;
  updateAccess();
  showAuth('You have signed out.');
};

async function enter(u) {
  const { data, error } = await db.from('members').select('role').eq('id', u.id).single();
  if (error || !data || data.role !== 'owner') {
    const { error: signOutError } = await db.auth.signOut();
    if (signOutError) throw signOutError;
    user = null;
    role = null;
    updateAccess();
    showAuth(error ? `Access check failed: ${error.message}` : 'This account does not have editor access.');
    return false;
  }
  user = u;
  role = data.role;
  updateAccess();
  $('auth').hidden = true;
  $('app').hidden = false;
  authmsg('');
  $('entry').occurred.value = localInput(new Date());
  return true;
}

async function load() {
  await Promise.all([loadActivities(), loadPresence()]);
  render();
  renderPresence();
}

async function loadActivities() {
  let all = [], from = 0;
  while (true) {
    const { data, error } = await db.from('activities')
      .select('*')
      .order('occurred_at', { ascending: false })
      .order('id')
      .range(from, from + 499);
    if (error) {
      msg(error.message);
      return;
    }
    all.push(...data);
    if (data.length < 500) break;
    from += 500;
  }
  records = all;
}

async function loadPresence() {
  if (!db) return;

  let query = db.from('presence_status').select('*').limit(1);
  if (role === 'owner' && user) query = query.eq('owner_id', user.id);
  const { data, error } = await query.maybeSingle();
  if (error) {
    $('statusMsg').textContent = error.message;
    return;
  }
  presence = data || { is_working: false, mode: 'Not working', started_at: null, updated_at: null };
  renderPresence();
}

function selected() {
  const now = new Date(), d = localInput(now).slice(0, 10), p = $('period').value;
  let start = d;
  if (p === 'month') start = d.slice(0, 7) + '-01';
  if (p === 'week') {
    let t = new Date(d + 'T00:00Z');
    t.setUTCDate(t.getUTCDate() - (t.getUTCDay() + 6) % 7);
    start = t.toISOString().slice(0, 10);
  }
  return records.filter(r => p === 'all' || (
    localInput(new Date(r.occurred_at)).slice(0, 10) >= start &&
    localInput(new Date(r.occurred_at)).slice(0, 10) <= d
  ));
}

function render() {
  const rs = selected();
  $('stats').replaceChildren();

  const statRows = [
    ['Applications', rs.filter(r => ['Job application', 'Other application'].includes(r.category) && ['Submitted', 'Interview', 'Accepted', 'Rejected'].includes(r.status)).length],
    ['Study hours', (rs.filter(r => r.category === 'Studying').reduce((s, r) => s + r.minutes, 0) / 60).toFixed(1)],
    ['Courses', rs.filter(r => r.category === 'Course' && r.status === 'Completed').length],
    ['Work programmes', rs.filter(r => r.category === 'Work programme').length],
    ['Total hours', (rs.reduce((s, r) => s + r.minutes, 0) / 60).toFixed(1)],
    ['Activities', rs.length]
  ];

  for (const [name, value] of statRows) {
    const d = el('div', '', 'stat');
    d.append(el('small', name), el('strong', value));
    $('stats').append(d);
  }

  $('history').replaceChildren();
  const shown = rs
    .filter(r => !$('filter').value || r.category === $('filter').value)
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));

  if (!shown.length) $('history').append(el('p', 'No activities in this period.'));

  for (const r of shown) {
    const d = el('article', '', 'record');
    d.append(
      el('div', r.category + ' · ' + r.status, 'tag'),
      el('h3', r.title),
      el('p', fmt(r.occurred_at) + ' · ' + r.minutes + ' min'),
      el('p', r.notes || ''),
      el('small', 'Logged ' + fmt(r.created_at))
    );
    if (role === 'owner') {
      const b = el('button', 'Delete', 'secondary');
      b.type = 'button';
      b.onclick = () => remove(r.id);
      d.append(document.createElement('br'), b);
    }
    $('history').append(d);
  }
}

function renderPresence() {
  const active = !!presence?.is_working;
  $('statusPanel').classList.toggle('active', active);

  $('workingHeadline').textContent = active ? 'Working right now' : 'Currently resting';
  $('workingPill').textContent = active ? 'Live now' : 'Offline';
  $('workingMode').textContent = active ? (presence.mode || 'Focused work') : 'Not working';

  if (active) {
    const startedAt = presence.started_at ? fmt(presence.started_at) : 'just now';
    $('workingText').textContent = `Work mode is on${presence.mode ? ' for ' + presence.mode.toLowerCase() : ''}. Started ${startedAt}. Your dad can see that you are active.`;
  } else {
    const lastSeen = presence.updated_at ? ` Last updated ${fmt(presence.updated_at)}.` : '';
    $('workingText').textContent = `No active work session at the moment.${lastSeen}`;
  }

  if (role === 'owner') {
    $('focusStart').disabled = active;
    $('focusStop').disabled = !active;
  }
}

async function updatePresence(isWorking, mode = 'Focused work') {
  if (role !== 'owner' || !user) {
    $('statusMsg').textContent = 'Sign in to edit the dashboard.';
    return;
  }

  const payload = {
    is_working: !!isWorking,
    mode: isWorking ? mode : 'Not working',
    started_at: isWorking ? new Date().toISOString() : null,
    updated_at: new Date().toISOString()
  };

  $('focusStart').disabled = true;
  $('focusStop').disabled = true;
  try {
    const { error } = await db.from('presence_status').upsert({ owner_id: user.id, ...payload }, { onConflict: 'owner_id' });
    if (error) throw error;
    presence = payload;
    $('statusMsg').textContent = 'Working status updated.';
  } catch (e) {
    $('statusMsg').textContent = `Could not update working status: ${e.message}`;
  } finally {
    renderPresence();
  }
}

async function remove(id) {
  if (role !== 'owner' || !user) return msg('Sign in to edit the dashboard.');
  if (!confirm('Delete this activity?')) return;
  const { error } = await db.from('activities').delete().eq('id', id);
  if (error) return msg(error.message);
  await load();
}

$('entry').onsubmit = async e => {
  e.preventDefault();
  if (role !== 'owner' || !user) return msg('Sign in to edit the dashboard.');
  const f = new FormData(e.target);
  try {
    const r = {
      category: f.get('category'),
      title: f.get('title').trim(),
      occurred_at: londonISO(f.get('occurred')),
      minutes: Number(f.get('minutes')),
      status: f.get('status'),
      notes: f.get('notes')
    };
    if (!r.title) throw Error('Enter a title');
    const { error } = await db.from('activities').insert({ ...r, owner_id: user.id });
    if (error) throw error;
    e.target.reset();
    e.target.occurred.value = localInput(new Date());
    msg('Activity saved.');
    await load();
  } catch (e) {
    msg(e.message);
  }
};

$('start').onclick = async () => {
  started = Date.now();
  $('start').disabled = true;
  $('stop').disabled = false;
  $('timer').textContent = '00:00:00';
  interval = setInterval(() => {
    $('timer').textContent = new Date(Date.now() - started).toISOString().slice(11, 19);
  }, 250);
  await updatePresence(true, 'Studying');
  msg('Study timer started.');
};

$('stop').onclick = async () => {
  clearInterval(interval);
  $('entry').category.value = 'Studying';
  $('entry').minutes.value = Math.max(1, Math.round((Date.now() - started) / 60000));
  $('entry').occurred.value = localInput(new Date(started));
  $('start').disabled = false;
  $('stop').disabled = true;
  started = null;
  await updatePresence(false, 'Not working');
  msg('Study session ready. Add a title and save it.');
};

$('focusStart').onclick = () => updatePresence(true, 'Focused work');
$('focusStop').onclick = () => updatePresence(false, 'Not working');
$('period').onchange = render;
$('filter').onchange = render;
$('refresh').onclick = load;
$('export').onclick = () => {
  const fields = ['category', 'title', 'occurred_at', 'minutes', 'status', 'notes', 'created_at'];
  const quote = v => '"' + String(v ?? '').replace(/^[=+\-@\t\r\n]/, "'$&").replaceAll('"', '""') + '"';
  const csv = [fields.join(','), ...selected().map(r => fields.map(k => quote(r[k])).join(','))].join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'progress.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

init();
