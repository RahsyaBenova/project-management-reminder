'use strict';
const icons = {
  sparkle:'<path d="M9.5 2 11 7l5 1.5-5 1.5L9.5 15 8 10 3 8.5 8 7l1.5-5ZM18 11l1 3 3 1-3 1-1 3-1-3-3-1 3-1 1-3ZM6 15l.8 2.2L9 18l-2.2.8L6 21l-.8-2.2L3 18l2.2-.8L6 15Z"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19"/>',
  list:'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3h6v3H9zm-1 8 1 1 2-2m2 1h3m-8 5 1 1 2-2m2 1h3"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  box:'<path d="m12 3 9 5v8l-9 5-9-5V8l9-5Zm0 9 9-4m-9 4L3 8m9 4v9m-5-15 9 5"/>',
  bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0"/>',
  down:'<path d="m6 9 6 6 6-6"/>', arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>', close:'<path d="m6 6 12 12M18 6 6 18"/>', plus:'<path d="M12 5v14M5 12h14"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4m8-4v4"/>', check:'<path d="m5 12 4 4L19 6"/>', alert:'<circle cx="12" cy="12" r="9"/><path d="M12 8v5m0 3h.01"/>',
  mic:'<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-3 0h6"/>', send:'<path d="m22 2-7 20-4-9-9-4 20-7ZM11 13 22 2"/>',
  download:'<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>', link:'<path d="M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2m2 6a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2"/>', edit:'<path d="m15 5 4 4M4 20l4-.8L20 7a2.8 2.8 0 0 0-4-4L4.8 15 4 20Z"/>',
  logOut:'<path d="M10 4H4v16h6m-1-8h12m-4-4 4 4-4 4"/>', target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>'
};
const icon = (name, size = 18) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[name] || ''}</svg>`;
const html = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const statusOptions = ['Not Yet','In Progress','Done'];
const divisions = ['PM & VPM','EO','LO','Logistic','Design','Social Media','Marketing','Multimedia','Documentation','MC','Admin','IT'];
let eventSop = [];
let people = [], events = [], state = null, viewer = null;
const launchQuery = new URLSearchParams(location.search);
let activeEventId = launchQuery.get('event') || sessionStorage.getItem('focus-event-kit.active-event') || '';
let currentId = '';
let authMode = 'loading', stream = null, syncRequested = false, posting = false;
let siteAuth = false, emailOtp = false, otpEmail = '', syncTimer = null, syncTag = '';
let refreshing = false;
const apiRoot = document.documentElement.dataset.apiRoot || '/api';
const apiPath = path => apiRoot + path.slice('/api'.length);
const usePolling = () => siteAuth || emailOtp;
let tab = 'Today', divisionFilter = 'All', todayFilter = '', kitTab = 'Items', sopOnly = false, modal = null, sequence = null, toastTimer;
let selectionVersion = 0, stateRequest = 0;
let bulkSelection = null;
const dateKey = (offset = 0) => {
  const d = new Date(); d.setDate(d.getDate() + offset);
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
};
const dateText = (key, options = {month:'short',day:'numeric'}) => key ? new Date(`${key}T12:00:00`).toLocaleDateString('en-US',options) : 'No date';
const timeText = value => new Date(value).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const idr = amount => new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(amount);
const app = document.getElementById('app');
const dialog = document.getElementById('drawer');
const toast = document.getElementById('toast');
const user = id => people.find(person => person.id === id);
const current = () => viewer;
const isEventLead = () => Boolean(state && [state.event.pm,state.event.vpm].includes(currentId));
const isSupport = person => ['admin','it'].includes(person?.access);
const canAssign = () => isEventLead() || isSupport(current());
const canCreate = () => isSupport(current()) || events.some(event => [event.pm,event.vpm].includes(currentId));
const teamPeople = () => people.filter(person => state.event.team.includes(person.id));
const roleLabel = person => person.id === state?.event.pm ? 'PM' : person.id === state?.event.vpm ? 'VPM' : person.role;
const taskBy = id => state?.tasks.find(task => task.id === id);
const participants = task => [...new Set([task.assignee,...(task.members || [])].filter(Boolean))];
const canWork = task => isEventLead() || participants(task).includes(currentId);
const assigned = () => state ? state.tasks.filter(task => participants(task).includes(currentId)) : [];
const completion = task => task.steps.filter(step => step.done).length;
const dueBucket = task => task.status === 'Done' ? 'Done' : !task.due ? '' : task.due < dateKey() ? 'Overdue' : task.due <= dateKey(1) ? 'Due Soon' : '';
const dueLabel = task => task.due === dateKey() ? 'Today' : task.due === dateKey(1) ? 'Tomorrow' : dateText(task.due);
const urgentFirst = (a,b) => Number(a.status === 'Done') - Number(b.status === 'Done') || (a.due || '9999').localeCompare(b.due || '9999');
const unread = () => state?.notifications.filter(n => !n.read) || [];
const noticesFor = () => [...(state?.notifications || [])].sort((a,b) => b.at.localeCompare(a.at));
function message(text, reversible = false) {
  clearTimeout(toastTimer);
  toast.innerHTML = `<span>${html(text)}</span>${reversible ? '<button type="button" data-action="undo">Undo</button>' : ''}`;
  toastTimer = setTimeout(() => { toast.replaceChildren(); },6500);
}
async function api(path, data) {
  const options = data === undefined ? {} : {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)
  };
  const response = await fetch(apiPath(path),options);
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || 'The request failed.'),{status:response.status});
  return result;
}
function applyState(snapshot) {
  viewer = snapshot.user;
  currentId = viewer.id;
  people = snapshot.people;
  events = snapshot.events;
  eventSop = snapshot.template;
  const changedEvent = activeEventId !== snapshot.activeEventId;
  activeEventId = snapshot.activeEventId;
  state = snapshot.state;
  sessionStorage.setItem('focus-event-kit.active-event',activeEventId);
  if (changedEvent) {bulkSelection = null; closeModal();}
  if (!emailOtp) deliverBrowserReminders();
}
async function refreshLive() {
  if (posting) {syncRequested = true; return;}
  if (!current() || refreshing) return;
  refreshing = true;
  const request = ++stateRequest;
  const version = selectionVersion;
  try {
    const path = '/api/state?event=' + encodeURIComponent(activeEventId);
    let latest;
    if (usePolling()) {
      const response = await fetch(apiPath(path),{headers:syncTag ? {'If-None-Match':syncTag} : {}});
      if (response.status === 304) return;
      if (!response.ok) throw Object.assign(new Error('Unable to sync'),{status:response.status});
      latest = await response.json();
      if (version !== selectionVersion || request !== stateRequest || posting) return;
      syncTag = response.headers.get('ETag') || '';
    } else latest = await api(path);
    if (version !== selectionVersion || request !== stateRequest || posting) return;
    const previous = state?.revision;
    const previousEvents = JSON.stringify(events);
    const previousPeople = JSON.stringify(people);
    applyState(latest);
    if (previous !== state?.revision || previousEvents !== JSON.stringify(events) || previousPeople !== JSON.stringify(people)) redrawLive();
  } catch (error) {
    if (version === selectionVersion && [401,403].includes(error.status)) await loadSession();
  } finally {refreshing = false;}
}
function listenForSync() {
  stream?.close();
  if (usePolling()) {
    syncTimer = setInterval(() => {if (!document.hidden) refreshLive();},2500);
    return;
  }
  stream = new EventSource('/api/stream');
  stream.addEventListener('sync',refreshLive);
  stream.onerror = refreshLive;
}
async function sendChange(path,data,after,onError = message) {
  if (posting) {onError('Wait for the current change to finish saving.'); return;}
  posting = true;
  ++stateRequest;
  try {
    const result = await api(path,data);
    syncTag = '';
    applyState(result);
    after?.(result);
    if (result.notice) message(result.notice,result.undoable);
  } catch (error) {
    if (error.status === 401) await loadSession();
    else onError(error.message || 'Could not reach the server.');
    if (error.status === 409) syncRequested = true;
  } finally {
    posting = false;
    if (syncRequested) {syncRequested = false; refreshLive();}
  }
}
function change(action,data = {},after = redrawLive,onError = message,revision = state?.revision) {
  if (!activeEventId) return;
  return sendChange('/api/events/' + activeEventId + '/command',{action,data,revision},after,onError);
}
function deliverBrowserReminders() {
  if (!state || localStorage.getItem('focus-event-kit.browser-enabled.' + currentId) !== 'yes' || globalThis.Notification?.permission !== 'granted') return;
  const eventId = activeEventId;
  const deliveryKey = `${eventId}.browser.${currentId}`;
  const delivered = new Set(JSON.parse(localStorage.getItem(deliveryKey) || '[]'));
  unread().filter(n => n.deadlineKey && !delivered.has(n.id)).forEach(n => {
    const task = taskBy(n.task);
    const bucket = task && dueBucket(task);
    const currentLabel = bucket === 'Overdue' ? 'Overdue' : bucket === 'Due Soon' ? task.due === dateKey() ? 'Due today' : 'Due within one day' : '';
    if (!task || !participants(task).includes(currentId) || n.deadlineKey !== `${task.id}:${currentId}:${task.due}:${currentLabel}`) return;
    try {
      const alert = new Notification('Focus Event Kit',{body:n.text,tag:n.id});
      alert.onclick = async () => {
        if (currentId !== n.user) return;
        window.focus();
        if (activeEventId !== eventId) await switchEvent(eventId);
        if (activeEventId === eventId) openTask(n.task);
      };
      delivered.add(n.id);
    } catch { /* The in-app reminder remains available. */ }
  });
  localStorage.setItem(deliveryKey,JSON.stringify([...delivered]));
}
const avatar = id => {
  const person = user(id);
  return `<span class="avatar ${html(person?.color)}" aria-hidden="true">${html(person?.name.split(' ').slice(0,2).map(word => word[0]).join('') || '–')}</span>`;
};
const button = (label,action,options = {}) => `<button type="button" class="${options.className || 'btn'}" data-action="${action}"${options.id != null ? ` data-id="${html(options.id)}"` : ''}${options.label ? ` aria-label="${html(options.label)}" title="${html(options.label)}"` : ''}${options.disabled ? ' disabled' : ''}>${options.icon ? icon(options.icon,options.size || 15) : ''}${label}</button>`;
const tag = (label,color = '') => `<span class="tag ${color}">${html(label)}</span>`;
const progress = (done,total) => `<div class="progress" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${total ? Math.round(100*done/total) : 0}"><span style="width:${total ? 100*done/total : 0}%"></span></div>`;
const safeUrl = value => { try {const url = new URL(value); return ['http:','https:'].includes(url.protocol) ? url.href : ''; } catch { return ''; } };
const external = (url,label) => safeUrl(url) ? `<a href="${html(safeUrl(url))}" target="_blank" rel="noopener noreferrer">${html(label)}</a>` : '';
const empty = label => `<p class="empty">${html(label)}</p>`;
const navItems = [['Today','sun'],['Tasks','list'],['Rundown','clock'],['Kit','box'],['Focus','sparkle']];
function shell(content) {
  const person = current();
  const pending = assigned().filter(task => task.status !== 'Done').length;
  return `<a class="skip" href="#main">Skip to content</a><header class="top"><div class="top-inner"><div class="row"><div class="brand row"><span class="brandmark">${icon('sparkle',21)}</span>Focus Event Kit</div>${button(`<span>${html(state?.event.name || 'Events')}<small>${html(state?.event.date || '')}</small></span>${icon('down',14)}`,'events',{className:'top-event event-trigger',label:'Events' + (state ? ' · ' + state.event.name : '')})}</div><div class="row">${button(`${unread().length ? '<span class="dot"></span>' : ''}`,'notifications',{className:'icon-button bell',icon:'bell',size:19,label:`Notifications${unread().length ? `, ${unread().length} unread` : ''}`})}${button(`${avatar(person.id)}<span class="profile-label"><strong>${html(person.name)}</strong><small>${html(roleLabel(person))}</small></span>${icon('down',13)}`,'profile',{className:'profile row',label:`Account menu for ${person.name}`})}</div></div></header><main id="main" class="main" tabindex="-1">${content}</main><nav class="nav" aria-label="Main navigation"><div class="nav-inner">${navItems.map(([name,glyph]) => `<button type="button" class="nav-btn ${tab === name ? 'active' : ''}" data-action="nav" data-id="${name}"${tab === name ? ' aria-current="page"' : ''}><span class="nav-symbol">${icon(glyph,18)}${name === 'Today' && pending ? `<span class="nav-count" aria-label="${pending} pending">${pending}</span>` : ''}</span>${name}</button>`).join('')}</div></nav>`;
}
function loginPage() {
  if (authMode === 'loading') return '<main class="card login"><h1>Connecting to Focus Event Kit…</h1></main>';
  if (authMode === 'unavailable') return '<main class="card login stack"><h1>Can’t connect</h1><p>Open Focus Event Kit at your team server address.</p><button class="btn" data-action="retry-auth">Try again</button></main>';
  if (authMode === 'setup-pending') return '<main class="card login stack"><h1>Setup required</h1><p>Create the first Admin account from the browser on the server computer.</p><button class="btn" data-action="retry-auth">Try again</button></main>';
  if (emailOtp) {
    const verifying = authMode === 'otp-verify';
    const useEmailLink = authMode === 'otp-request';
    const emailField = input('Email','email',otpEmail,'email','required autocomplete="email"');
    return `<main class="card login stack"><span class="brandmark">${icon('sparkle',22)}</span><h1>${verifying ? 'Check your email' : 'Sign in to Focus Event Kit'}</h1>
      ${new URLSearchParams(location.search).has('login_error') ? '<p class="small" role="alert">The sign-in link could not be used. Request a fresh link and open it in the same browser.</p>' : ''}
      ${verifying ? `<p class="small">Check ${html(otpEmail)}. Open the sign-in link in this browser or enter a code if the email contains one.</p>` : '<p class="small">Use the email address registered by your event team.</p>'}
      ${modalForm(verifying ? 'otp-verify' : useEmailLink ? 'otp-request' : 'email-password',verifying
        ? input('Sign-in code','code','','text','required inputmode="numeric" autocomplete="one-time-code" maxlength="10"')
          + saveButton('Sign in')
        : useEmailLink ? emailField + saveButton('Send sign-in email')
        : emailField + input('Events account password','password','','password','required maxlength="256" autocomplete="current-password"') + saveButton('Sign in'))}
      ${useEmailLink || verifying ? button('Use password instead','email-password-mode') : button('Send me a sign-in link','otp-request-mode')}
      ${verifying ? button('Use a different email','otp-reset') : ''}</main>`;
  }
  if (siteAuth) {
    return `<main class="card login stack"><span class="brandmark">${icon('sparkle',22)}</span><h1>Focus Event Kit</h1>
      ${authMode === 'invitation-required'
        ? '<p>Ask your Admin to add the email address on your ChatGPT account to the team directory.</p><button class="btn" data-action="retry-auth">Check access</button><a class="btn" href="/signout-with-chatgpt?return_to=/" target="_top">Switch account</a>'
        : '<p>Sign in with the ChatGPT account email registered for your event team.</p><a class="btn primary" href="/signin-with-chatgpt?return_to=/" target="_top">Sign in with ChatGPT</a>'}</main>`;
  }
  const setup = authMode === 'setup', password = authMode === 'password';
  const title = setup ? 'Create the first Admin' : password ? 'Change temporary password' : 'Sign in to Focus Event Kit';
  const fields = password ? input('Temporary password','currentPassword','','password','required autocomplete="current-password"')
    : (setup ? input('Full name','name','','text','required maxlength="100" autocomplete="name"') : '') + input('Email','email','','email','required autocomplete="username"');
  return `<main class="card login stack"><span class="brandmark">${icon('sparkle',22)}</span><h1>${title}</h1>
    ${modalForm(authMode,fields + input(password ? 'New password' : 'Password','password','','password',setup || password ? 'required minlength="12" maxlength="256" autocomplete="new-password"' : 'required maxlength="256" autocomplete="current-password"') + saveButton(setup ? 'Create Admin' : password ? 'Save password' : 'Sign in'))}
    ${password ? button('Sign out','logout') : ''}</main>`;
}
const taskTone = division => ({'PM & VPM':'green','Logistic':'amber','LO':'lilac','Design':'lilac','Multimedia':'blue'}[division] || 'green');
function taskRow(task, today = false) {
  const tone = taskTone(task.division);
  const hasUnread = unread().some(n => n.task === task.id && ['Update','Done'].includes(n.kind));
  const who = user(task.assignee);
  const memberCount = (task.members || []).length;
  const overdue = dueBucket(task) === 'Overdue';
  const statusTone = {'Done':'green','In Progress':'amber'}[task.status] || '';
  const selector = !today && bulkSelection && (canAssign() || canWork(task))
    ? `<label class="task-symbol check-row"><input type="checkbox" data-change="bulk-task" data-id="${html(task.id)}" aria-label="Select ${html(task.title)}" ${bulkSelection.has(task.id) ? 'checked' : ''}></label>`
    : `<span class="task-symbol avatar ${tone}">${icon(task.status === 'Done' ? 'check' : task.division === 'Logistic' ? 'box' : task.division === 'LO' ? 'target' : 'list',17)}</span>`;
  return `<article class="task">${selector}<div>${button(`${html(task.title)}${hasUnread ? ' <span class="flag" aria-label="Unread update"></span>' : ''}`,'task',{className:'task-title',id:task.id})}<div class="meta">${task.sop ? tag('SOP ' + task.sop,'green') : ''}${tag(task.division)}${today ? '' : `<span>${who ? 'PIC · ' + html(who.name) : 'No PIC'}${memberCount ? ' · ' + memberCount + ' member' + (memberCount === 1 ? '' : 's') : ''}</span>`}<span class="row ${overdue ? 'danger' : ''}">${icon('calendar',12)} ${html(overdue ? `${dateText(task.due)} · Overdue` : dueLabel(task))}</span>${tag(task.status,statusTone)}${task.steps.length ? `<span>${completion(task)}/${task.steps.length} steps</span>` : ''}</div></div><div class="task-actions row wrap">${button(today || task.sop ? 'Open SOP' : 'Open task','task',{id:task.id}) + (!today && canAssign() && task.sop ? button('Assign','assignment',{id:task.id,label:'Assign SOP ' + task.sop}) : '')}${today ? button('Post Update','task-update',{id:task.id,className:'btn soft'}) : ''}</div></article>`;
}
function recentActivity() {
  const list = state.tasks.filter(canWork).flatMap(task => task.updates.map(update => ({task,update}))).sort((a,b) => b.update.at.localeCompare(a.update.at)).slice(0,3);
  return list.length ? list.map(({task,update}) => `<div class="activity row">${avatar(update.author)}<div class="grow"><p><strong>${html(user(update.author)?.name || update.authorName || 'Former member')}</strong> · ${html(task.title)}</p><p class="muted">${html(update.text)}</p><time datetime="${html(update.at)}">${html(timeText(update.at))}</time></div></div>`).join('') : '<p class="fine">Progress updates from your tasks will appear here.</p>';
}
const sendQuick = (kind, placeholder, manual = false) => `<form class="card quick" data-form="${kind}"><input name="message" aria-label="${html(placeholder)}" placeholder="${html(placeholder)}" required autocomplete="off">${button('','voice',{className:'icon-button',icon:'mic',size:17,label:'Dictate message'})}${manual ? button('<span>Manual task</span>','add-task',{className:'btn manual',icon:'plus',label:'Add manual task'}) : ''}<button class="icon-button quick-send" aria-label="Send message">${icon('send',16)}</button></form>`;
function todayPage() {
  const mine = assigned();
  const visible = mine.filter(task => !todayFilter || dueBucket(task) === todayFilter);
  const hours = new Date().getHours();
  const greeting = hours < 12 ? 'Good morning' : hours < 18 ? 'Good afternoon' : 'Good evening';
  const listed = mine.filter(task => task.status !== 'Done');
  const eventDone = state.tasks.filter(task => task.status === 'Done').length;
  return `<div class="layout"><div class="left"><section class="hero" aria-labelledby="greeting"><div class="hero-content"><p class="eyebrow">${icon('calendar',13)}${html(dateText(dateKey(),{weekday:'long',month:'long',day:'numeric'}))}</p><h1 id="greeting">${greeting}, ${html(current().name.split(' ')[0])}.</h1><p>${listed.length ? `${listed.length} ${listed.length === 1 ? 'task needs' : 'tasks need'} your attention today.` : 'You’re all caught up on assigned tasks.'}</p>${button(`One by one ${icon('arrow',14)}`,'sequence',{className:'btn primary',disabled:!listed.length})}</div><div class="hero-art" aria-hidden="true"><span class="orbit"></span><span class="orbit two"></span><span class="orbit three"></span><span class="art-core">${icon('sparkle',37)}</span><span class="art-star a">${icon('sparkle',23)}</span><span class="art-star b">${icon('sparkle',16)}</span><span class="art-dot"></span></div></section><div class="summary" aria-label="My task summary">${[['Due Soon','clock','amber'],['Overdue','alert','red'],['Done','check','green']].map(([name,glyph,tone]) => `<button type="button" class="card stat ${todayFilter === name ? 'selected' : ''}" data-action="today-filter" data-id="${name}" aria-pressed="${todayFilter === name}"><span class="stat-icon ${tone}">${icon(glyph,17)}</span><span><strong>${mine.filter(task => dueBucket(task) === name).length}</strong><span>${name}</span></span></button>`).join('')}</div><section class="stack" aria-labelledby="my-tasks"><div class="section-head"><div><h2 id="my-tasks">${todayFilter ? html(todayFilter) : 'My tasks'}</h2><p>${todayFilter ? `${visible.length} matching ${visible.length === 1 ? 'task' : 'tasks'}` : 'Your assigned work and next steps'}</p></div>${todayFilter ? button('Clear filter','today-filter',{id:todayFilter,className:'text-button'}) : button(`View all tasks ${icon('arrow',13)}`,'nav',{id:'Tasks',className:'text-button row'})}</div><div class="card task-list">${visible.length ? visible.map(task => taskRow(task,true)).join('') : empty('No tasks to show here.')}</div></section><div class="quick-anchor">${sendQuick('quick','Type a quick update or task…',canAssign())}</div></div><aside class="right" aria-label="Event overview"><section class="card event-card"><div class="section-head"><h2 class="panel-title">Event overview</h2>${canAssign() ? button('','team',{className:'icon-button',icon:'edit',label:'Edit event team'}) : ''}</div><div><p class="event-title">${html(state.event.name)}</p><p class="subline row" style="margin-top:7px">${icon('calendar',14)} ${html(dateText(state.event.date,{month:'long',day:'numeric',year:'numeric'}))}</p><p class="fine" style="margin-top:7px">PM · ${html(user(state.event.pm)?.name)} &nbsp; VPM · ${html(user(state.event.vpm)?.name)}</p></div><div class="rule stack" style="gap:8px"><div class="row between small"><span class="strong">Team progress</span><span class="muted">${eventDone}/${state.tasks.length} done</span></div>${progress(eventDone,state.tasks.length)}</div></section><section class="card"><h2 class="panel-title">Recent activity</h2><div class="activity-list">${recentActivity()}</div></section><section class="card focus-tip"><div class="row">${icon('sparkle',18)} <h2 class="panel-title">Ask Focus</h2></div><p>Find your next task or share an update with the team.</p>${button(`Open Focus ${icon('arrow',13)}`,'nav',{id:'Focus',className:'text-button row'})}</section></aside></div>`;
}
const intro = (title,detail,actions = '') => `<div class="section-head page-intro"><div><h1>${title}</h1><p>${detail}</p></div>${actions ? `<div class="row wrap">${actions}</div>` : ''}</div>`;
function visibleTasks() {
  return state.tasks.filter(task => sopOnly ? task.sop : divisionFilter === 'All' || task.division === divisionFilter);
}
function bulkTasks() {
  return visibleTasks().filter(task => canAssign() || canWork(task));
}
function bulkToolbar() {
  const eligible = bulkTasks();
  const selected = eligible.filter(task => bulkSelection.has(task.id));
  const count = selected.length;
  const all = count > 0 && count === eligible.length;
  const actions = [];
  if (canAssign()) {
    actions.push(button('Assign','bulk',{id:'assignment',disabled:!count,className:'btn primary'}));
    actions.push(button('Remind','bulk',{id:'remind',disabled:!count || selected.some(task => !participants(task).length)}));
  }
  if (eligible.some(canWork)) actions.push(button('Set status','bulk',{id:'status',disabled:!count || !selected.every(canWork)}));
  return `<div class="row between wrap">
    <div class="row wrap"><strong aria-live="polite">${count} selected</strong>
    ${button(all ? 'Clear selection' : 'Select all','bulk-all',{className:'text-button',disabled:!eligible.length || eligible.length > 100})}</div>
    <div class="row wrap">${actions.join('')}${button('Cancel','bulk-cancel')}</div>
  </div>${eligible.length > 100 ? '<p class="fine">Select up to 100 tasks at a time.</p>' : ''}`;
}
function tasksPage() {
  const sopTasks = state.tasks.filter(task => task.sop);
  const tasks = visibleTasks()
    .sort((a,b) => sopOnly ? a.sop.localeCompare(b.sop) : Number(b.division === current().division) - Number(a.division === current().division) || urgentFirst(a,b));
  const manage = canAssign() ? button('Export CSV','export',{icon:'download'}) + button('Add task','add-task',{icon:'plus',className:'btn primary'}) : '';
  const selectTasks = canAssign() || tasks.some(canWork) ? button('Bulk actions','bulk-start',{icon:'list'}) : '';
  const actions = bulkSelection ? '' : selectTasks + manage;
  const divisionFilters = sopOnly ? '' : `<div class="pills" aria-label="Filter tasks by division">${['All',...divisions].map(name => `<button type="button" class="pill ${divisionFilter === name ? 'active' : ''} ${current().division === name ? 'mine' : ''}" data-action="division" data-id="${html(name)}" aria-pressed="${divisionFilter === name}">${html(name)}</button>`).join('')}</div>`;
  return `<section class="page">${intro('Tasks','Track assignments and SOP progress for this event.',actions)}
    <section class="card pad sop-summary row between wrap"><div><h2 class="panel-title">Event Organizer SOP</h2><p class="fine">${sopTasks.filter(task => task.assignee).length}/${sopTasks.length} have a PIC · ${sopTasks.filter(task => task.status === 'Done').length} done</p></div>
    <div class="row wrap"><button type="button" class="btn ${sopOnly ? 'primary' : 'soft'}" data-action="sop-filter" aria-pressed="${sopOnly}">${sopOnly ? 'Show all tasks' : 'Show event SOP'}</button>${button('View template','sop-template')}</div></section>
    ${divisionFilters}${bulkSelection ? `<section class="card pad" id="bulk-toolbar">${bulkToolbar()}</section>` : ''}
    <div class="card task-list">${tasks.length ? tasks.map(task => taskRow(task)).join('') : empty('No tasks in this division yet.')}</div></section>`;
}
function duration(start,end) {
  if (!start || !end) return 0;
  const toMinutes = time => {const [h,m] = time.split(':').map(Number); return h*60+m;};
  return (toMinutes(end) - toMinutes(start) + 1440) % 1440;
}
function rundownPage() {
  return `<section class="page">${intro('Rundown','The shared event timeline and live session checklist.',isEventLead() ? button('Add slot','edit-slot',{icon:'plus',className:'btn primary'}) : '')}<div class="card">${state.rundown.length ? [...state.rundown].sort((a,b) => a.start.localeCompare(b.start)).map(slot => `<article class="line-item time-row"><div class="time-info"><p class="strong small">${html(slot.start)} – ${html(slot.end)}</p><div class="meta">${tag(`${duration(slot.start,slot.end)} min`)}</div></div><div><h3>${html(slot.name)}</h3><p class="small muted">${html(slot.task)}</p><div class="meta">${tag(slot.division)}${slot.needs.split(',').map(s => s.trim()).filter(Boolean).map(need => tag(need)).join('')}</div></div><div class="row wrap">${button(slot.done ? 'Complete' : 'Check off','slot-toggle',{id:slot.id,icon:slot.done ? 'check' : '',className:slot.done ? 'btn soft' : 'btn'})}${isEventLead() ? button('','edit-slot',{id:slot.id,icon:'edit',className:'icon-button',label:`Edit ${slot.name}`}) : ''}</div></article>`).join('') : empty('No rundown slots yet.')}</div></section>`;
}
function kitPage() {
  const actions = isEventLead() ? {Items:['Add item','edit-item'],Budget:['Add budget item','edit-budget'],Rules:['Edit rules','rules']}[kitTab] : null;
  const body = kitTab === 'Items' ? itemsView() : kitTab === 'Budget' ? budgetView() : rulesView();
  return `<section class="page">${intro('Event kit','Shared items, budget, and crew rules.',actions ? button(actions[0],actions[1],{icon:kitTab === 'Rules' ? 'edit' : 'plus',className:'btn primary'}) : '')}<div class="pills" aria-label="Kit sections">${['Items','Budget','Rules'].map(name => `<button type="button" class="pill ${name === kitTab ? 'active' : ''}" data-action="kit" data-id="${name}" aria-pressed="${name === kitTab}">${name}</button>`).join('')}</div>${body}</section>`;
}
function itemsView() {
  return divisions.filter(division => state.items.some(item => item.division === division)).map(division => `<section class="kit-group"><h2>${html(division)}</h2><div class="card">${state.items.filter(item => item.division === division).map(item => `<article class="line-item row between wrap"><div class="grow"><h3>${html(item.name)}</h3><p class="small muted">${html(item.qty)} ${html(item.unit)}${item.details ? ` · ${html(item.details)}` : ''}</p></div>${isEventLead() ? button(`Borrowed: ${item.borrowed ? 'Yes' : 'No'}`,'borrow',{id:item.id,className:item.borrowed ? 'btn soft' : 'btn'}) + button('','edit-item',{id:item.id,icon:'edit',className:'icon-button',label:`Edit ${item.name}`}) : tag(`Borrowed: ${item.borrowed ? 'Yes' : 'No'}`)}</article>`).join('')}</div></section>`).join('') || `<div class="card">${empty('No items have been added yet.')}</div>`;
}
function budgetView() {
  const total = state.budget.reduce((sum,item) => sum + item.qty*item.price,0);
  return `<section class="card pad budget-total"><p class="small strong">Total estimated budget</p><strong>${html(idr(total))}</strong></section><div class="card">${state.budget.length ? state.budget.map(item => `<article class="line-item row between wrap"><div class="grow"><h3>${html(item.name)}</h3><p class="small muted">${html(item.qty)} × ${html(idr(item.price))} = <strong>${html(idr(item.qty*item.price))}</strong></p><div class="meta">${external(item.purchase,'Purchase link')}${external(item.receipt,'Receipt')}${tag(item.paid ? 'Paid' : 'Pending receipt',item.paid ? 'green' : 'amber')}</div></div>${isEventLead() ? button('','edit-budget',{id:item.id,icon:'edit',className:'icon-button',label:`Edit ${item.name}`}) : ''}</article>`).join('') : empty('No budget items yet.')}</div>`;
}
function rulesView() {
  return `<div class="rules-grid">${[['dos','Things to do','check','green'],['donts','Things not to do','close','red']].map(([key,title,glyph,tone]) => `<section class="card pad"><h2 class="panel-title row"><span class="stat-icon ${tone}">${icon(glyph,16)}</span>${title}</h2>${isEventLead() ? `<form class="stack" style="margin-top:12px" data-form="rule-list" data-id="${key}" data-revision="${html(state.revision)}"><label class="field">One rule per line<textarea name="lines" rows="${key === 'dos' ? 9 : 7}">${html(state.rules[key].join('\n'))}</textarea></label><div>${'<button class="btn">Save rules</button>'}</div></form>` : `<ul>${state.rules[key].map(rule => `<li>${html(rule)}</li>`).join('')}</ul>`}</section>`).join('')}</div><div>${button('Copy for WhatsApp','copy-rules',{icon:'link'})}</div>`;
}
function focusPage() {
  const chat = state.chats[currentId] || [];
  return `<section class="page chat">${intro('Focus','A quick way to find work, share updates, and send reminders.')}<div class="card pad chat-thread" role="log" aria-label="Focus conversation"><p class="bubble">Hi ${html(current().name.split(' ')[0])}. What would you like to work on?</p>${chat.map(entry => `<p class="bubble ${entry.me ? 'me' : ''}"><span class="fine">${entry.me ? '' : 'Focus'}</span>${entry.me ? '' : '<br>'}${html(entry.text)}</p>`).join('')}</div><div class="pills">${button('What should I do today?','ask-today',{className:'pill'})}${button('Show example commands','ask-help',{className:'pill'})}</div>${sendQuick('chat','Message Focus…')}</section>`;
}
function welcomePage() {
  return `<section class="page card pad"><h1>No event selected</h1><p class="muted">${canCreate() ? 'Create an event to start assigning the Event Organizer SOP.' : 'Ask your PM or VPM to add you to an event.'}</p><div>${canCreate() ? button('Create event','new-event',{icon:'plus',className:'btn primary'}) : button('Events','events')}</div></section>`;
}
const pages = {Today:todayPage,Tasks:tasksPage,Rundown:rundownPage,Kit:kitPage,Focus:focusPage};
function render() {
  app.innerHTML = current() ? shell(state ? pages[tab]() : welcomePage()) : loginPage();
  const thread = app.querySelector('.chat-thread');
  if (thread) thread.scrollTop = thread.scrollHeight;
}
const optionList = (entries,selected) => entries.map(entry => {
  const [value,label] = Array.isArray(entry) ? entry : [entry,entry];
  return `<option value="${html(value)}"${value === selected ? ' selected' : ''}>${html(label)}</option>`;
}).join('');
const accountOptions = id => optionList([['','Unassigned'],...teamPeople().map(person => [person.id,`${person.name} · ${person.division}`])],id || '');
const input = (label,name,value = '',type = 'text',attributes = '') => `<label class="field">${label}<input type="${type}" name="${name}" value="${html(value)}" ${attributes}></label>`;
const select = (label,name,options,attributes = '') => `<label class="field">${label}<select name="${name}" ${attributes}>${options}</select></label>`;
const textarea = (label,name,value = '',attributes = '') => `<label class="field">${label}<textarea name="${name}" ${attributes}>${html(value)}</textarea></label>`;
const saveButton = label => `<p class="error" role="alert" hidden></p><div class="row"><button class="btn primary">${label}</button></div>`;
const modalForm = (name,body,id = '') => `<form class="stack" data-form="${name}" data-id="${html(id)}">${body}</form>`;
const editor = (name,title,content,id) => [title,modalForm(name,content + saveButton('Save'),id)];
const check = (label,name,checked) => `<label class="check-row"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}><span>${label}</span></label>`;
function openModal(type,id = '',focus = '',draft = '') {
  modal = {type,id,focus,draft,revision:state?.revision};
  if (!dialog.open) {
    dialog.showModal();
    toast.classList.add('over-drawer');
  }
  renderModal(true);
}
function closeModal() {
  modal = null; sequence = null;
  if (dialog.open) dialog.close();
  toast.classList.remove('over-drawer');
  document.body.append(toast);
}
dialog.addEventListener('cancel', event => {event.preventDefault(); closeModal();});
dialog.addEventListener('click', event => {if (event.target === dialog && event.offsetY < 0) closeModal();});
function openTask(id,focus = '') {
  if (!taskBy(id)) { message('This task is unavailable.'); return; }
  openModal('task',id,focus);
  if (unread().some(notice => notice.task === id)) change('read-notices',{id},redrawLive);
}
function renderModal(reset = false) {
  if (!modal) return;
  const scroll = dialog.scrollTop;
  const drafts = !reset && modal.type === 'task' ? Object.fromEntries(new FormData(dialog.querySelector('[data-form="update"]') || document.createElement('form'))) : {};
  const renderers = {
    task:taskDrawer,notifications:notificationsDrawer,profile:profileDrawer,'add-task':taskEditor,
    'edit-slot':slotEditor,'edit-item':itemEditor,'edit-budget':budgetEditor,'task-picker':taskPicker,
    'copy-text':copyText,events:eventsDrawer,'new-event':() => eventEditor(true),
    team:() => eventEditor(false),assignment:assignmentEditor,'sop-template':templateDrawer,people:personEditor,'import-event':importEditor,
    'setsail-draft':ticketDraft,bulk:bulkEditor,'push-settings':() => pushDrawer()
  };
  const [title,body] = renderers[modal.type](modal.id);
  dialog.innerHTML = `<header class="dialog-head"><h2 id="drawer-title">${html(title)}</h2>${button('','close',{className:'icon-button',icon:'close',size:20,label:'Close drawer'})}</header><div class="dialog-body">${body}</div>`;
  dialog.append(toast);
  Object.entries(drafts).forEach(([name,value]) => {const field = dialog.querySelector(`[data-form="update"] [name="${name}"]`); if (field) field.value = value;});
  const target = reset ? dialog.querySelector(modal.focus || '[data-action="close"]') : null;
  target?.focus({preventScroll:true});
  dialog.scrollTop = reset ? 0 : scroll;
  if (reset && modal.focus) target?.scrollIntoView({block:'nearest'});
}
function taskDrawer(id) {
  const task = taskBy(id);
  if (!task) return ['Task unavailable',''];
  const editable = canWork(task), done = completion(task);
  const index = sequence?.indexOf(id) ?? -1;
  const sequenceControls = index < 0 ? '' : `<div class="row between"><p class="small muted">Task ${index+1} of ${sequence.length}</p><div class="row">${button('Previous','sequence-step',{id:index-1,disabled:index === 0})}${button(index === sequence.length-1 ? 'Finish' : 'Next task','sequence-step',{id:index+1,icon:'arrow',className:'btn primary'})}</div></div>`;
  const steps = task.steps.length ? `<section class="stack" aria-labelledby="checklist-title" style="gap:8px"><div class="row between wrap"><h3 class="panel-title" id="checklist-title">SOP checklist</h3><span class="small muted">${done} / ${task.steps.length} completed</span></div>${progress(done,task.steps.length)}<div>${task.steps.map(step => `<label class="check-row ${step.done ? 'done' : ''}"><input type="checkbox" data-change="step" data-id="${html(step.id)}" ${step.done ? 'checked' : ''} ${editable ? '' : 'disabled'}><span>${html(step.text)}</span></label>`).join('')}</div>${editable && done === task.steps.length && task.status !== 'Done' ? `<div class="objective row between wrap"><strong>All steps are complete.</strong>${button('Mark done','done',{className:'btn primary',icon:'check',id:task.id})}</div>` : ''}</section>` : '<p class="fine">No SOP steps have been added to this task.</p>';
  const updateList = task.updates.length ? task.updates.map(update => `<div class="activity row">${avatar(update.author)}<div class="grow"><p><strong>${html(user(update.author)?.name || update.authorName || 'Former member')}</strong></p><time datetime="${html(update.at)}">${html(timeText(update.at))}</time><p style="margin-top:4px">${html(update.text)}</p>${external(update.link,'Open attached link')}</div></div>`).join('') : '<p class="fine">No updates yet.</p>';
  const assignmentActions = canAssign() ? `<div class="row wrap">
    ${button('Edit assignment','assignment',{id,icon:'edit'})}
    ${button('SetSail ticket draft','setsail-draft',{id})}
  </div>` : '';
  const assigneeField = `<div class="stack" style="gap:5px"><p class="small"><strong>PIC</strong> · ${html(user(task.assignee)?.name || 'Unassigned')}</p><p class="small"><strong>Members</strong> · ${html((task.members || []).map(id => user(id)?.name).filter(Boolean).join(', ') || 'None')}</p>${assignmentActions}</div>`;
  const statusField = select('Status','status',optionList(statusOptions,task.status),`data-change="status" data-id="${html(id)}" ${editable ? '' : 'disabled'}`);
  const reminder = `Reminder from ${current().name}: ${task.title}${task.due ? ' is due ' + dateText(task.due) : ''}.`;
  const managerActions = participants(task).length ? `<div class="row wrap">${button('Send reminder','remind',{id,className:'btn soft',icon:'bell'})}${external('https://wa.me/?text=' + encodeURIComponent(reminder),'Share via WhatsApp')}</div>` : '';
  return [task.title,`${sequenceControls}<div class="meta">${task.sop ? tag('SOP ' + task.sop,'green') : ''}${tag(task.division)}${task.start ? `<span>Starts ${html(dateText(task.start))}</span>` : ''}<span class="${dueBucket(task) === 'Overdue' ? 'danger' : ''}">${task.due ? 'Due ' + html(dateText(task.due)) : 'No deadline'}</span></div><div class="form-grid">${assigneeField}${statusField}</div>${task.note ? `<p class="objective"><strong>Objective</strong><br>${html(task.note)}</p>` : ''}${steps}<section class="stack rule" aria-labelledby="updates-heading"><h3 class="panel-title" id="updates-heading">Updates &amp; activity</h3><div>${updateList}</div>${editable ? modalForm('update',textarea('Post a progress update','message','','required rows="2"') + input('Link (optional)','link','','url','placeholder="https://"') + saveButton('Post update'),id) : ''}</section>${canAssign() ? managerActions : editable ? `<div class="row wrap">${button('Notify PM / VPM','notify-pm',{id,icon:'bell'})}${task.status !== 'Done' ? button('Mark done','done',{id,icon:'check',className:'btn soft'}) : ''}</div>` : ''}`];
}
function ticketDraft(id) {
  const task = taskBy(id);
  if (!canAssign() || !task) return ['Draft unavailable',''];
  const names = ids => ids.map(personId => user(personId)?.name).filter(Boolean).join(', ');
  const description = [
    state.event.name,
    task.note,
    'PIC: ' + (user(task.assignee)?.name || 'Unassigned'),
    'Members: ' + (names(task.members) || 'None'),
    ...task.steps.map(step => (step.done ? '[x] ' : '[ ] ') + step.text)
  ].filter(Boolean).join('\n');
  const title = task.sop ? '[SOP ' + task.sop + '] ' + task.title : task.title;
  const fields = [
    ['Ticket Name',title],
    ['Description',description],
    ['Assigned to',names(participants(task))],
    ['Start Date',task.start],
    ['Due Date',task.due],
    ['Status',task.status === 'Not Yet' ? 'Backlog' : task.status]
  ];
  return ['SetSail ticket draft',`<p class="small muted">Copy these fields into Create Ticket. Select the matching project, check its members and confirm the suggested status in SetSail.</p>
    ${fields.filter(([,value]) => value).map(([label,value]) => `<div class="stack" style="gap:5px">
      <div class="row between"><strong>${label}</strong>${button('Copy','copy-ticket-field',{className:'text-button',label:'Copy ' + label})}</div>
      <textarea readonly aria-label="${label}" rows="${label === 'Description' ? 7 : 2}">${html(value)}</textarea>
    </div>`).join('')}
    <div class="row wrap">${external('https://setsail.president.ac.id/admin','Open SetSail Admin')}${button('Back to task','task',{id})}</div>`];
}
function notificationsDrawer() {
  const list = noticesFor(currentId);
  return ['Notifications',`${emailOtp ? button('Push settings','push-settings',{icon:'bell'}) : ''}<div class="row between"><p class="small muted">${unread().length} unread</p>${button('Mark all as read','read-all',{className:'text-button',disabled:!unread().length})}</div><div>${list.length ? list.map(n => button(`<span class="stat-icon ${n.kind === 'Overdue' ? 'red' : 'green'}">${icon(n.kind === 'Overdue' ? 'alert' : 'bell',15)}</span><span><span class="tiny strong">${html(n.kind)}</span><span class="notice-copy">${html(n.text)}</span><span class="fine">${html(timeText(n.at))}</span></span>`,'notification',{className:`notification ${n.read ? '' : 'unread'}`,id:n.id})).join('') : empty('No notifications yet.')}</div>${emailOtp ? '' : `<div class="rule"><label class="check-row"><input type="checkbox" data-change="browser" ${localStorage.getItem('focus-event-kit.browser-enabled.' + currentId) === 'yes' ? 'checked' : ''}><span>Enable browser reminders</span></label><p class="fine">Browser reminders can appear while Focus Event Kit is open and your browser allows notifications.</p></div>`}`];
}
function profileDrawer() {
  const logout = siteAuth ? '<a class="btn" href="/signout-with-chatgpt?return_to=/" target="_top">Sign out</a>' : button('Log out','logout',{icon:'logOut'});
  return ['Account',`<div class="row">${avatar(currentId)}<div><p class="strong">${html(current().name)}</p><p class="small muted">${html(current().email)} · ${html(roleLabel(current()))}</p></div></div><div>${logout}</div>`];
}
function taskEditor() {
  return ['Add task',modalForm('task-new',input('Task title','title','','text','required maxlength="150"') + `<div class="form-grid">${select('Division','division',optionList(divisions,divisionFilter === 'All' ? current().division : divisionFilter))}${select('Assigned PIC','assignee',accountOptions(''))}${input('Start date','start',dateKey(),'date','required')}${input('Due date','due',dateKey(1),'date','required')}</div>` + select('Status','status',optionList(statusOptions,'Not Yet')) + textarea('Objective or note','note','','maxlength="500" rows="2"') + textarea('SOP steps (one per line)','steps','','rows="3"') + saveButton('Add task'))];
}
function slotEditor(id) {
  const s = state.rundown.find(slot => slot.id === id) || {};
  return editor('slot-save',id ? 'Edit slot' : 'Add slot',`<div class="form-grid">${input('Start time','start',s.start || '09:00','time','required')}${input('End time','end',s.end || '09:30','time','required')}</div><p class="small muted" data-duration>${duration(s.start || '09:00',s.end || '09:30')} min</p>` + input('Activity','name',s.name,'text','required maxlength="150"') + input('Task','task',s.task) + select('Division PIC','division',optionList(divisions,s.division || 'EO')) + input('Needed items (comma separated)','needs',s.needs),id);
}
function itemEditor(id) {
  const item = state.items.find(entry => entry.id === id) || {};
  return editor('item-save',id ? 'Edit item' : 'Add item',input('Item name','name',item.name,'text','required maxlength="150"') + select('Division','division',optionList(divisions,item.division || 'Logistic')) + `<div class="form-grid">${input('Quantity','qty',item.qty ?? 1,'number','min="1" step="1" required')}${input('Unit','unit',item.unit,'text','required')}</div>` + check('Borrowed','borrowed',item.borrowed) + textarea('Details','details',item.details),id);
}
function budgetEditor(id) {
  const item = state.budget.find(entry => entry.id === id) || {};
  return editor('budget-save',id ? 'Edit budget item' : 'Add budget item',input('Item name','name',item.name,'text','required maxlength="150"') + `<div class="form-grid">${input('Quantity','qty',item.qty ?? 1,'number','min="1" step="1" required')}${input('Unit price (IDR)','price',item.price,'number','min="0" step="1" required')}</div>` + input('Purchase link (Link Pembelian)','purchase',item.purchase,'url') + input('Receipt link (Bukti Transaksi)','receipt',item.receipt,'url') + check('Paid','paid',item.paid),id);
}
function roster(candidates,selected,label) {
  const rows = candidates.map(person => `<label class="check-row"><input type="checkbox" name="members" value="${html(person.id)}" ${selected.includes(person.id) ? 'checked' : ''}><span>${html(person.name)} <small class="muted">· ${html(person.division)}</small></span></label>`).join('');
  return `<fieldset class="roster"><legend>${label}</legend><div>${rows || '<p class="fine">No members available.</p>'}</div></fieldset>`;
}
function eventsDrawer() {
  return ['Events',`<div class="row wrap">${canCreate() ? button('Create event','new-event',{icon:'plus',className:'btn primary'}) + button('Add person','people',{icon:'plus'}) : ''}${button('Event SOP template','sop-template',{icon:'list'})}
    ${current().access === 'admin' && legacyEvents().length ? button('Import local event','import-event',{icon:'download'}) : ''}</div>
    <div class="card task-list">${events.length ? events.map(event => `<article class="line-item row between wrap"><div class="grow"><h3>${html(event.name)}</h3><p class="fine">${html(dateText(event.date))} · PM ${html(user(event.pm)?.name)} · VPM ${html(user(event.vpm)?.name)}${event.unread ? ' · ' + event.unread + ' unread' : ''}</p></div>${event.id === activeEventId ? tag('Current event','green') : button('Open','open-event',{id:event.id,label:'Open ' + event.name})}</article>`).join('') : empty('No events available yet.')}</div>
    ${state && canAssign() ? `<div>${button('Edit current event and team','team',{icon:'edit'})}</div>` : ''}`];
}
function eventEditor(creating) {
  const event = creating ? {name:'',date:dateKey(),pm:'',vpm:'',team:[]} : state.event;
  const leads = [['','Select a person'],...people.map(person => [person.id,`${person.name} · ${person.division}`])];
  return [creating ? 'Create event' : 'Edit event and team',modalForm(creating ? 'event-new' : 'team-save',
    `${creating ? '<p class="objective">Choose a PM and VPM first. The 18 Event Organizer SOPs will be added automatically.</p>' : ''}
    ${input('Event name','name',event.name,'text','required maxlength="150"')}${input('Event date','date',event.date,'date','required')}
    <div class="form-grid">${select('Project Manager (PM)','pm',optionList(leads,event.pm),'required')}${select('Vice Project Manager (VPM)','vpm',optionList(leads,event.vpm),'required')}</div>
    ${roster(people,event.team,'Event team')}${saveButton(creating ? 'Create event' : 'Save event')}`)];
}
function bulkEditor(operation) {
  const tasks = bulkTasks().filter(task => bulkSelection.has(task.id));
  const label = {assignment:'Assign',status:'Set status for',remind:'Send reminders for'}[operation];
  const title = `${label} ${tasks.length} task${tasks.length === 1 ? '' : 's'}`;
  const summary = `<details><summary>Review selection</summary><ul>${tasks.map(task => `<li>${html(task.title)}</li>`).join('')}</ul></details>`;
  let fields;
  if (operation === 'assignment') {
    fields = select('New PIC','assignee',accountOptions(''),'required') +
      '<p class="fine">Each task keeps its dates and members unless you replace the member list.</p>' +
      check('Replace members on every selected task','replace',false) +
      `<div hidden data-bulk-members>${roster(teamPeople(),[],'New members (leave empty to clear)')}</div>`;
  } else if (operation === 'status') {
    fields = select('New status','status',optionList([['','Choose a status'],...statusOptions],''),'required');
  } else {
    fields = '<p class="small">Each PIC and assigned member receives one in-app reminder per selected task.</p>';
  }
  const ids = tasks.map(task => `<input type="hidden" name="ids" value="${html(task.id)}">`).join('');
  return [title,modalForm('bulk',summary + fields + ids + saveButton(title),operation)];
}
function assignmentEditor(id) {
  const task = taskBy(id);
  if (!task || !canAssign()) return ['Assignment unavailable',''];
  return [task.sop ? 'Assign SOP ' + task.sop : 'Edit assignment',modalForm('assignment-save',
    `<p class="strong">${html(task.title)}</p>
    ${select('PIC (person in charge)','assignee',accountOptions(task.assignee))}
    ${roster(teamPeople(),task.members || [],'Assigned members')}
    <div class="form-grid">${input('Start date','start',task.start,'date')}${input('Due date','due',task.due,'date')}</div>
    ${saveButton('Save assignment')}`,id)];
}
function templateDrawer() {
  return ['Event Organizer SOP',`<p class="small muted">EVENT SOP.pdf · 18 reusable responsibilities</p><ol class="template-list" type="A">${eventSop.map(([,title,text]) => `<li><strong>${html(title)}</strong><p>${html(text)}</p></li>`).join('')}</ol>`];
}
function personEditor() {
  const allowed = current()?.access === 'admin' ? divisions : divisions.filter(division => !['Admin','IT'].includes(division));
  return ['Add person',modalForm('person-new',input('Full name','name','','text','required maxlength="100"')
    + input('Email','email','','email','required') + select('Division','division',optionList(allowed,'EO'))
    + (siteAuth || emailOtp
      ? `<p class="fine">${emailOtp ? 'The person can sign in using a code sent to this email address.' : 'Use the email address this person uses to sign in to ChatGPT.'}</p>`
      : input('Temporary password','password','','password','required minlength="12" maxlength="256" autocomplete="new-password"')
        + '<p class="fine">Share the temporary password privately. The person will choose a new password on first sign-in.</p>')
    + saveButton('Add to directory'))];
}
function legacyEvents() {
  const prefix = 'focus-event-kit.event.';
  const keys = ['focus-event-kit.v1',...Array.from({length:localStorage.length},(_,index) => localStorage.key(index))
    .filter(key => key?.startsWith(prefix) && !key.includes('.browser.'))];
  return keys.flatMap(key => {
    try {
      const snapshot = JSON.parse(localStorage.getItem(key));
      return snapshot?.event && Array.isArray(snapshot.tasks) ? [{key,snapshot}] : [];
    } catch {return [];}
  });
}
function importEditor() {
  const saved = legacyEvents();
  return ['Import local event',modalForm('import-event',`
    <p class="objective">Create server accounts with matching emails for the original PM, VPM, and assigned people before importing. The local copy will be kept.</p>
    ${select('Local event','key',optionList(saved.map(({key,snapshot}) => [key,snapshot.event.name]),saved[0]?.key),'required')}
    ${saveButton('Import to shared server')}`)];
}
async function switchEvent(id) {
  if (posting) return;
  posting = true;
  const version = ++selectionVersion;
  ++stateRequest;
  try {
    const next = await api('/api/state?event=' + encodeURIComponent(id));
    if (version !== selectionVersion) return;
    syncTag = '';
    applyState(next);
    showPage('Today');
  } catch (error) {message(error.message);}
  finally {
    posting = false;
    if (syncRequested) {syncRequested = false; refreshLive();}
  }
}
function showPage(destination) {
  bulkSelection = null;
  closeModal();
  tab = destination; divisionFilter = 'All'; todayFilter = ''; kitTab = 'Items'; sopOnly = destination === 'Tasks';
  render(); window.scrollTo(0,0);
}
async function loadSession(session) {
  bulkSelection = null;
  stream?.close();
  stream = null;
  clearInterval(syncTimer);
  syncTag = '';
  viewer = null; currentId = ''; state = null; people = []; events = [];
  ++selectionVersion;
  closeModal();
  try {
    const next = session || await api('/api/session');
    siteAuth = Boolean(next.siteAuth);
    emailOtp = Boolean(next.emailOtp);
    authMode = next.invitationRequired ? 'invitation-required' : next.setup ? 'setup' : next.setupPending ? 'setup-pending' : next.mustChange ? 'password' : 'login';
    if (next.signedIn && !next.mustChange) {
      applyState(await api('/api/state?event=' + encodeURIComponent(activeEventId)));
      listenForSync();
      if (emailOtp) restorePushDevice().catch(() => {});
    }
  } catch { authMode = 'unavailable'; }
  render();
  if (viewer && launchQuery.has('event')) {
    const target = launchQuery.get('task');
    if (launchQuery.get('event') === activeEventId && taskBy(target)) openTask(target);
    launchQuery.delete('event');
    launchQuery.delete('task');
    history.replaceState(null,'',location.pathname);
  }
}
function taskPicker() {
  return ['Post a quick update',modalForm('quick-update',select('Task','task',optionList([['','Choose a task'],...state.tasks.filter(canWork).sort(urgentFirst).map(task => [task.id,task.title])],''),'required') + textarea('Progress update','message',modal.draft,'required rows="3"') + input('Link (optional)','link','','url','placeholder="https://"') + saveButton('Post update'))];
}
function copyText() {
  return ['Copy rules',textarea('WhatsApp message','copy',modal.draft,'readonly rows="12"')];
}
function setStatus(id,status) {
  if (!taskBy(id) || !canWork(taskBy(id))) return;
  change('status',{id,status});
}
const lines = text => text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
function submitChat(text,fromToday = false) {
  if (!text.trim()) return;
  const implicit = fromToday && !/^(update\s|assign\s|remind\s|what |today\b|next\b|help\b)/i.test(text);
  if (implicit) {
    if (!state.tasks.some(canWork)) {message('You have no assigned tasks to update.'); return;}
    openModal('task-picker','','[name="task"]',text);
    return;
  }
  change('focus',{message:text},() => {
    if (fromToday) tab = 'Focus';
    render();
    app.querySelector('[data-form="chat"] input')?.focus({preventScroll:true});
  });
}
function exportTasks() {
  const columns = ['Event','SOP code','Task','Division','Assigned PIC','Members','Start date','Due date','Status','Completed SOP steps','Total SOP steps','Objective'];
  const values = state.tasks.map(task => [state.event.name,task.sop,task.title,task.division,user(task.assignee)?.name,(task.members || []).map(id => user(id)?.name).join(', '),task.start,task.due,task.status,completion(task),task.steps.length,task.note]);
  const quote = value => {
    let text = String(value ?? '');
    if (/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"','""')}"`;
  };
  const csv = '\uFEFF' + [columns,...values].map(row => row.map(quote).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  const a = document.createElement('a');
  a.href = url; a.download = 'focus-event-kit-tasks.csv'; a.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
  message('Task CSV exported.');
}
async function copyRules() {
  const text = [`*${state.event.name}*`,'','*Things to do*',...state.rules.dos.map(rule => `✓ ${rule}`),'','*Things not to do*',...state.rules.donts.map(rule => `✕ ${rule}`)].join('\n');
  try { await navigator.clipboard.writeText(text); message('Rules copied for WhatsApp.'); }
  catch {
    openModal('copy-text','','textarea',text);
    const field = dialog.querySelector('textarea'); field.focus(); field.select();
    try { if (document.execCommand('copy')) { closeModal(); message('Rules copied for WhatsApp.'); } } catch { /* Keep the text selected for copying. */ }
  }
}
function dictate(button) {
  const Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  if (!Recognition) { message('Voice input is unavailable in this browser.'); return; }
  const field = button.closest('form').querySelector('input[name="message"]');
  try {
    const recognition = new Recognition();
    recognition.lang = navigator.language || 'en-US';
    recognition.onresult = event => { field.value = `${field.value.trim()} ${event.results[0][0].transcript}`.trim(); field.focus(); };
    recognition.onerror = () => message('Voice input could not start. Check microphone access.');
    recognition.onend = () => button.removeAttribute('aria-pressed');
    recognition.start(); button.setAttribute('aria-pressed','true');
  } catch { message('Voice input could not start.'); }
}
const showError = (form,text) => { const node = form.querySelector('.error'); if (node) {node.hidden = false; node.textContent = text;} else message(text); };

async function submitAuth(form,kind,values) {
  if (posting) return;
  posting = true;
  try {
    if (kind === 'logout' && emailOtp) values.endpoint = await disconnectPush();
    const result = await api('/api/' + kind,kind === 'otp-verify' ? {...values,email:otpEmail} : values);
    if (kind === 'otp-request') {
      otpEmail = values.email.trim();
      authMode = 'otp-verify';
      render();
    } else {
      otpEmail = '';
      await loadSession(result);
    }
  } catch (error) {showError(form,error.message);}
  finally {
    posting = false;
    if (syncRequested) {syncRequested = false; refreshLive();}
  }
}
function handleSubmit(event) {
  const form = event.target.closest('[data-form]');
  if (!form) return;
  event.preventDefault();
  const data = new FormData(form);
  const members = data.getAll('members');
  data.delete('members');
  const values = Object.fromEntries(data);
  const {id,form:kind} = form.dataset;
  if (['setup','login','password','otp-request','otp-verify','email-password'].includes(kind)) {submitAuth(form,kind,values); return;}
  if (!current()) return;
  if (['chat','quick'].includes(kind)) {submitChat(values.message,kind === 'quick'); return;}
  const error = text => showError(form,text);
  if (kind === 'push-personal' || kind === 'push-event') {
    savePushForm(form,kind,data,error).catch(err => error(err.message));
    return;
  }
  if (kind === 'event-new') {
    sendChange('/api/events',{...values,members},result => showPage(result.created ? 'Tasks' : 'Today'),error);
    return;
  }
  if (kind === 'person-new') {
    sendChange('/api/people',{...values,eventId:activeEventId},() => {render(); openModal('events');},error);
    return;
  }
  if (kind === 'import-event' && current().access === 'admin') {
    const saved = legacyEvents();
    const selected = saved.find(({key}) => key === values.key)?.snapshot;
    if (!selected) {error('Local event unavailable.'); return;}
    const localUsers = saved.find(({key}) => key === 'focus-event-kit.v1')?.snapshot.users || [];
    const customUsers = JSON.parse(localStorage.getItem('focus-event-kit.people') || '[]');
    const people = [...localUsers,{id:'vpm',name:'Rizky Hartono',email:'vpm@event.app'},{id:'it',name:'Fajar Pratama',email:'it@event.app'},...customUsers]
      .map(({id,name,email}) => ({id,name,email}));
    const {event,tasks,rundown,items,budget,rules} = selected;
    sendChange('/api/import',{people,state:{event,tasks,rundown,items,budget,rules}},() => showPage('Tasks'),error);
    return;
  }
  const finish = () => {closeModal(); render();};
  const revision = modal?.revision ?? state?.revision;
  switch (kind) {
    case 'bulk': {
      const payload = {operation:id,ids:data.getAll('ids'),assignee:values.assignee,status:values.status};
      if (values.replace) payload.members = members;
      change('bulk',payload,() => {bulkSelection = null; finish();},error,revision);
      break;
    }
    case 'update':
    case 'quick-update':
      change('update',{...values,id:id || values.task},() => {
        form.reset();
        if (kind === 'quick-update') finish();
        else redrawLive();
      },error);
      break;
    case 'assignment-save':
      change('assignment',{...values,id,members},() => {render(); if (taskBy(id)) openModal('task',id);},error,revision);
      break;
    case 'team-save':
      change(kind,{...values,members},finish,error,revision);
      break;
    case 'task-new':
      change(kind,{...values,steps:lines(values.steps)},() => {sopOnly = false; divisionFilter = 'All'; finish();},error);
      break;
    case 'slot-save':
      change(kind,{...values,id},finish,error,revision);
      break;
    case 'item-save':
      change(kind,{...values,id,qty:Number(values.qty),borrowed:values.borrowed === 'on'},finish,error,revision);
      break;
    case 'budget-save':
      change(kind,{...values,id,qty:Number(values.qty),price:Number(values.price),paid:values.paid === 'on'},finish,error,revision);
      break;
    case 'rule-list':
      change(kind,{id,lines:lines(values.lines)},() => render(),error,form.dataset.revision);
      break;
  }
}
function goTo(name) {
  if (!Object.hasOwn(pages,name)) return;
  bulkSelection = null;
  tab = name; closeModal(); render(); window.scrollTo(0,0);
  app.querySelector('#main')?.focus({preventScroll:true});
}
function handleClick(event) {
  const target = event.target.closest('button[data-action]');
  if (!target) return;
  const {action,id} = target.dataset;
  if (action === 'retry-auth') {loadSession(); return;}
  if (['otp-reset','otp-request-mode','email-password-mode'].includes(action)) {
    if (action === 'otp-reset') otpEmail = '';
    authMode = action === 'email-password-mode' ? 'login' : 'otp-request';
    render();
    return;
  }
  if (action === 'logout') {submitAuth(app,'logout',{}); return;}
  if (!current()) return;
  switch (action) {
    case 'push-settings': case 'push-enable': case 'push-disable': case 'push-test': case 'push-reset':
      if (emailOtp) pushAction(action,target).catch(err => message(err.message));
      break;
    case 'nav': goTo(id); break;
    case 'events': case 'sop-template': openModal(action); break;
    case 'new-event': case 'people':
      if (canCreate()) openModal(action); break;
    case 'import-event':
      if (current().access === 'admin') openModal(action); break;
    case 'copy-ticket-field': {
      const field = target.parentElement.nextElementSibling;
      field.select();
      if (!navigator.clipboard) message('Copy the selected text.');
      else navigator.clipboard.writeText(field.value).then(() => message('Copied.')).catch(() => message('Copy the selected text.'));
      break;
    }
    case 'team': case 'assignment': case 'add-task': case 'setsail-draft':
      if (state && canAssign()) openModal(action,id); break;
    case 'open-event': switchEvent(id); break;
    case 'bulk-start': bulkSelection = new Set(); render(); break;
    case 'bulk-cancel': bulkSelection = null; render(); break;
    case 'bulk-all': {
      const eligible = bulkTasks();
      bulkSelection = eligible.every(task => bulkSelection.has(task.id)) ? new Set() : new Set(eligible.map(task => task.id));
      render();
      break;
    }
    case 'bulk': if (bulkSelection?.size) openModal('bulk',id); break;
    case 'sop-filter': bulkSelection?.clear(); sopOnly = !sopOnly; divisionFilter = 'All'; render(); break;
    case 'today-filter': todayFilter = todayFilter === id ? '' : id; render(); break;
    case 'division': bulkSelection?.clear(); divisionFilter = id; render(); break;
    case 'kit': kitTab = id; render(); break;
    case 'task': case 'task-update': sequence = null; openTask(id,action === 'task-update' ? 'textarea[name="message"]' : ''); break;
    case 'sequence': sequence = assigned().filter(task => task.status !== 'Done').sort(urgentFirst).map(task => task.id); if (sequence.length) openTask(sequence[0]); break;
    case 'sequence-step': if (Number(id) === sequence?.length) closeModal(); else if (sequence?.[id]) openTask(sequence[id]); break;
    case 'notifications': openModal(state || emailOtp ? 'notifications' : 'events'); break;
    case 'profile': openModal('profile'); break;
    case 'close': closeModal(); break;
    case 'undo': change('undo'); break;
    case 'notification': {
      const n = noticesFor().find(notice => notice.id === id);
      if (n) { sequence = null; openTask(n.task); }
      break;
    }
    case 'read-all': change('read-notices'); break;
    case 'done': setStatus(id,'Done'); break;
    case 'remind': change('remind',{id}); break;
    case 'notify-pm': change('notify-pm',{id}); break;
    case 'edit-slot': case 'edit-item': case 'edit-budget':
      if (isEventLead()) openModal(action,id); break;
    case 'slot-toggle': {
      const slot = state.rundown.find(entry => entry.id === id);
      if (slot) change('slot-toggle',{id,done:!slot.done});
      break;
    }
    case 'borrow': {
      const item = state.items.find(entry => entry.id === id);
      if (item && isEventLead()) change('borrow',{id,borrowed:!item.borrowed});
      break;
    }
    case 'rules': app.querySelector('[data-form="rule-list"] textarea')?.focus(); break;
    case 'copy-rules': copyRules(); break;
    case 'voice': dictate(target); break;
    case 'ask-today': submitChat('What should I do today?'); break;
    case 'ask-help': submitChat('Show example commands'); break;
    case 'export': if (canAssign()) exportTasks(); break;
  }
}
async function browserSetting(enabled) {
  if (enabled) {
    let permission;
    try {permission = await globalThis.Notification?.requestPermission();} catch {}
    if (permission !== 'granted') {renderModal(); message('Browser notifications are unavailable or blocked.'); return;}
  }
  localStorage.setItem('focus-event-kit.browser-enabled.' + currentId,enabled ? 'yes' : 'no');
  if (enabled) deliverBrowserReminders();
  renderModal();
}
function handleChange(event) {
  const field = event.target;
  if (field.name === 'replace' && field.form?.dataset.form === 'bulk') {
    field.form.querySelector('[data-bulk-members]').hidden = !field.checked;
    return;
  }
  const {change:kind,id} = field.dataset;
  if (!current() || !kind) return;
  if (kind === 'bulk-task' && bulkSelection) {
    if (field.checked && bulkSelection.size >= 100) {
      field.checked = false;
      message('Select up to 100 tasks at a time.');
      return;
    }
    if (field.checked) bulkSelection.add(id);
    else bulkSelection.delete(id);
    document.getElementById('bulk-toolbar').innerHTML = bulkToolbar();
    return;
  }
  if (kind === 'browser') {browserSetting(field.checked); return;}
  if (kind === 'status') {setStatus(id,field.value); return;}
  if (kind === 'step' && modal?.type === 'task' && taskBy(modal.id) && canWork(taskBy(modal.id))) {
    const completed = field.checked;
    field.disabled = true;
    change('step',{id:modal.id,step:id,done:completed},() => {
      redrawLive();
      [...dialog.querySelectorAll('[data-change="step"]')].find(node => node.dataset.id === id)?.focus({preventScroll:true});
    },text => {renderModal(); message(text);});
  }
}
document.addEventListener('click',handleClick);
document.addEventListener('submit',handleSubmit);
document.addEventListener('change',handleChange);
document.addEventListener('input',event => {
  const form = event.target.closest('[data-form="slot-save"]');
  if (form) form.querySelector('[data-duration]').textContent = duration(form.elements.start.value,form.elements.end.value) + ' min';
});
document.addEventListener('keydown',event => {
  const form = event.target.closest('[data-form="update"], [data-form="quick-update"]');
  if (form && event.target.tagName === 'TEXTAREA' && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {event.preventDefault(); form.requestSubmit();}
});
function redrawLive() {
  const quick = app.querySelector('.quick input');
  const draft = quick?.value;
  const focused = quick && quick === document.activeElement;
  const activeRule = document.activeElement?.closest('[data-form="rule-list"]');
  if (!activeRule || !state) {
    render();
    const replacement = app.querySelector('.quick input');
    if (replacement) {replacement.value = draft || ''; if (focused) replacement.focus({preventScroll:true});}
  }
  if (['task','notifications','events','setsail-draft'].includes(modal?.type)) renderModal();
}
window.addEventListener('online',refreshLive);
document.addEventListener('visibilitychange',() => {if (!document.hidden && current()) refreshLive();});
setInterval(() => {if (!usePolling()) refreshLive();},15000);
render();
loadSession();
