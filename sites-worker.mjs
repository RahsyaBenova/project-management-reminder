// The Sites build inlines the shared event service, template, and browser assets.
import { canAssign, canOpen, command, deadlineNotices, divisions, eventDetails, fail, importEvent, newEvent, support, template } from './event-service.mjs';

const changeNeedsRevision = new Set(['push-rules','bulk','assignment','team-save','slot-save','item-save','budget-save','rule-list']);
const contentHeaders = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const json = (data,status = 200) => Response.json(data,{status,headers:contentHeaders});
const personView = ({id,name,email,division,access}) => ({id,name,email,division,access,role:division,color:'green'});
const statements = (db,sql,...args) => db.prepare(sql).bind(...args);
const first = (db,sql,...args) => statements(db,sql,...args).first();
const run = (db,sql,...args) => statements(db,sql,...args).run();
const rows = async (db,sql,...args) => (await statements(db,sql,...args).all()).results;
const peopleList = db => rows(db,'SELECT id,name,email,division,access FROM people ORDER BY name');
const eventList = async db => (await rows(db,'SELECT id,state FROM events')).map(({id,state}) => ({id,state:JSON.parse(state)}));
const uuid = () => crypto.randomUUID();
const today = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());

function identity(request) {
  // The Sites dispatch service supplies these headers after platform sign-in.
  const subject = request.headers.get('oai-authenticated-user-id');
  const email = request.headers.get('oai-authenticated-user-email')?.trim().toLowerCase();
  if (!subject || !email) return null;
  let name = request.headers.get('oai-authenticated-user-full-name') || email;
  if (request.headers.get('oai-authenticated-user-full-name-encoding') === 'percent-encoded-utf-8') {
    try {name = decodeURIComponent(name);} catch {name = email;}
  }
  return {subject,email,name:name.slice(0,100)};
}
export async function resolvePerson(db,visitor,ownerEmail) {
  if (!visitor) return null;
  const account = await first(db,'SELECT * FROM people WHERE subject=?',visitor.subject);
  if (account) return account;
  if (ownerEmail && visitor.email === ownerEmail.trim().toLowerCase()) {
    await run(db,`INSERT INTO people(id,name,email,division,access,subject) VALUES(?,?,?,'Admin','admin',?)
      ON CONFLICT(email) DO NOTHING`,uuid(),visitor.name,visitor.email,visitor.subject);
  }
  const invited = await first(db,'SELECT id FROM people WHERE email=? AND subject IS NULL',visitor.email);
  if (invited) await run(db,'UPDATE people SET subject=? WHERE id=? AND subject IS NULL',visitor.subject,invited.id);
  return first(db,'SELECT * FROM people WHERE subject=?',visitor.subject);
}
function mayCreate(actor,entries) {
  return support(actor) || entries.some(({state}) => canAssign(state.event,actor));
}
async function getEvent(db,id,actor) {
  const row = await first(db,'SELECT state FROM events WHERE id=?',id);
  const state = row && JSON.parse(row.state);
  if (!state || !canOpen(state.event,actor)) fail(404,'Event unavailable.');
  return state;
}
async function snapshot(db,actor,wanted) {
  const [all,people] = await Promise.all([eventList(db),peopleList(db)]);
  const entries = all.filter(({state}) => canOpen(state.event,actor)).sort((a,b) => b.state.event.date.localeCompare(a.state.event.date));
  const selected = entries.find(entry => entry.id === wanted) || entries[0];
  const ids = new Set([actor.id]);
  entries.forEach(({state}) => {
    state.event.team.forEach(id => ids.add(id));
    state.tasks.forEach(task => task.updates.forEach(update => ids.add(update.author)));
  });
  const state = selected?.state || null;
  if (state) {
    state.notifications = state.notifications.filter(notice => notice.user === actor.id);
    state.chats = {[actor.id]:state.chats[actor.id] || []};
  }
  return {
    user:personView(actor),people:people.filter(person => mayCreate(actor,entries) || ids.has(person.id)).map(personView),
    events:entries.map(({id,state}) => ({id,...state.event,unread:state.notifications.filter(notice => notice.user === actor.id && !notice.read).length})),
    activeEventId:selected?.id || '',state,template
  };
}
async function snapshotResponse(request,db,actor,id) {
  // Generate the day's reminder transitions once per selected event, without
  // overwriting any command that was saved concurrently.
  if (id) {
    const row = await first(db,'SELECT state, reminder_date FROM events WHERE id=?',id);
    const day = today();
    if (row && row.reminder_date !== day) {
      const state = JSON.parse(row.state);
      if (canOpen(state.event,actor)) {
        const previous = state.revision;
        if (deadlineNotices(state)) state.revision = uuid();
        await run(db,'UPDATE events SET revision=?,state=?,reminder_date=? WHERE id=? AND revision=?',
          state.revision,JSON.stringify(state),day,id,previous);
      }
    }
  }
  const state = await snapshot(db,actor,id);
  const serialized = JSON.stringify(state);
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(serialized));
  const etag = '"' + [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2,'0')).join('') + '"';
  const headers = {...contentHeaders,ETag:etag,'Content-Type':'application/json; charset=utf-8'};
  if (request.headers.get('If-None-Match') === etag) return new Response(null,{status:304,headers});
  return new Response(serialized,{headers});
}
async function requestBody(request,max = 65536) {
  if (request.headers.get('Origin') !== new URL(request.url).origin ||
    request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') fail(403,'Use the app to submit this request.');
  const reader = request.body?.getReader();
  if (!reader) fail(400,'Invalid request.');
  let size = 0, text = '';
  const decoder = new TextDecoder();
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {await reader.cancel(); fail(413,'Request is too large.');}
    text += decoder.decode(value,{stream:true});
  }
  let data;
  try {data = JSON.parse(text + decoder.decode());} catch {fail(400,'Invalid request.');}
  if (data === null || typeof data !== 'object' || Array.isArray(data)) fail(400,'Invalid request.');
  return data;
}
async function eventCommand(db,id,actor,input) {
  if (!input.data || typeof input.data !== 'object' || Array.isArray(input.data)) fail(400,'Invalid action details.');
  const people = await peopleList(db);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const entry = await getEvent(db,id,actor);
    const previousRevision = entry.revision;
    let notice, undoable = false;
    if (input.action === 'undo') {
      const previous = await first(db,'SELECT revision,before_state FROM undo WHERE person_id=? AND event_id=?',actor.id,id);
      if (!previous || previousRevision !== previous.revision) fail(409,'A newer change was saved. This change can no longer be undone.');
      const restored = JSON.parse(previous.before_state);
      restored.revision = uuid();
      const result = await run(db,'UPDATE events SET revision=?,state=? WHERE id=? AND revision=?',
        restored.revision,JSON.stringify(restored),id,previousRevision);
      if (!result.meta.changes) fail(409,'A newer change was saved. This change can no longer be undone.');
      return json({...await snapshot(db,actor,id),notice:'Change undone.',undoable:false});
    }
    if (changeNeedsRevision.has(input.action) && input.revision !== previousRevision) fail(409,'This event changed while you were editing. Reopen the editor to review the latest changes.');
    const before = JSON.stringify(entry);
    notice = command(entry,actor,people,input.action,input.data);
    if (before === JSON.stringify(entry)) return json({...await snapshot(db,actor,id),notice,undoable});
    if (input.action === 'assignment' || input.action === 'task-new' || input.action === 'focus' ||
        (input.action === 'bulk' && input.data.operation === 'assignment')) deadlineNotices(entry);
    entry.revision = uuid();
    const update = statements(db,'UPDATE events SET revision=?,state=? WHERE id=? AND revision=?',
      entry.revision,JSON.stringify(entry),id,previousRevision);
    const operations = [update];
    if (notice) operations.push(statements(db,`INSERT INTO undo(person_id,event_id,revision,before_state)
      SELECT ?,?,?,? FROM events WHERE id=? AND revision=?
      ON CONFLICT(person_id,event_id) DO UPDATE SET revision=excluded.revision,before_state=excluded.before_state`,
      actor.id,id,entry.revision,before,id,entry.revision));
    const [result] = await db.batch(operations);
    if (result.meta.changes) return json({...await snapshot(db,actor,id),notice,undoable:Boolean(notice)});
  }
  fail(409,'Another change was saved at the same time. Please try again.');
}
async function addPerson(db,actor,data) {
  if (!mayCreate(actor,await eventList(db))) fail(403,'You don’t have permission to add people.');
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
  const division = data.division;
  if (!name || name.length > 100 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !divisions.includes(division)) fail(400,'Enter a valid name, email, and division.');
  const access = division === 'Admin' ? 'admin' : division === 'IT' ? 'it' : 'member';
  if (access !== 'member' && actor.access !== 'admin') fail(403,'Only Admin can create Admin or IT accounts.');
  const result = await run(db,'INSERT INTO people(id,name,email,division,access) VALUES(?,?,?,?,?) ON CONFLICT(email) DO NOTHING',uuid(),name,email,division,access);
  if (!result.meta.changes) fail(409,'An account already uses this email address.');
  return json({...await snapshot(db,actor,data.eventId),notice:'Person added to the directory.'},201);
}

export function createWorker(assets,{authenticate} = {}) {
  return {async fetch(request,env) {
    try {
      const db = env.DB;
      const url = new URL(request.url);
      const path = url.pathname;
      if (request.method === 'GET' && ['/', '/index.html'].includes(path)) return new Response(assets.html,{headers:{
        ...contentHeaders,'Content-Type':'text/html; charset=utf-8',
        'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'"
      }});
      if (request.method === 'GET' && path === '/app.js') return new Response(assets.js,{headers:{...contentHeaders,'Content-Type':'text/javascript; charset=utf-8'}});
      if (!path.startsWith('/api/')) fail(404,'Page unavailable.');
      const visitor = authenticate ? null : identity(request);
      const actor = authenticate ? await authenticate(request) : await resolvePerson(db,visitor,env.FOCUS_OWNER_EMAIL);
      if (request.method === 'GET' && path === '/api/session') return json({siteAuth:true,signedIn:Boolean(actor),invitationRequired:Boolean(visitor && !actor)});
      if (!actor) fail(visitor ? 403 : 401,visitor ? 'Ask the Admin to add your ChatGPT account email to the team directory.' : 'Sign in to continue.');
      if (request.method === 'GET' && path === '/api/state') return await snapshotResponse(request,db,actor,url.searchParams.get('event'));
      if (request.method === 'POST' && path === '/api/events') {
        if (!mayCreate(actor,await eventList(db))) fail(403,'You don’t have permission to create an event.');
        const event = eventDetails(await requestBody(request),await peopleList(db));
        const created = newEvent(event);
        const id = uuid();
        await run(db,'INSERT INTO events(id,revision,state) VALUES(?,?,?)',id,created.revision,JSON.stringify(created));
        return json({...await snapshot(db,actor,id),created:canOpen(event,actor),notice:'Event created with 18 SOPs.'},201);
      }
      if (request.method === 'POST' && path === '/api/people') return await addPerson(db,actor,await requestBody(request));
      if (request.method === 'POST' && path === '/api/import') {
        if (actor.access !== 'admin') fail(403,'Only Admin can import a local event.');
        const data = await requestBody(request,2*1024*1024);
        const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(data)));
        const source = [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2,'0')).join('');
        const previous = await first(db,'SELECT id FROM events WHERE import_id=?',source);
        if (previous) return json({...await snapshot(db,actor,previous.id),notice:'This copy has already been imported.'});
        const imported = importEvent(data,await peopleList(db));
        const id = uuid();
        await run(db,'INSERT INTO events(id,revision,state,import_id) VALUES(?,?,?,?) ON CONFLICT(import_id) DO NOTHING',id,imported.revision,JSON.stringify(imported),source);
        const entry = await first(db,'SELECT id FROM events WHERE import_id=?',source);
        return json({...await snapshot(db,actor,entry.id),notice:'The local event has been imported.'},201);
      }
      const commandPath = /^\/api\/events\/([a-f0-9-]{36})\/command$/.exec(path);
      if (request.method === 'POST' && commandPath) return await eventCommand(db,commandPath[1],actor,await requestBody(request));
      fail(404,'Page unavailable.');
    } catch (error) {
      if (!error.status) console.error(error.message);
      return json({error:error.status ? error.message : 'The server could not complete the request.'},error.status || 500);
    }
  }};
}
