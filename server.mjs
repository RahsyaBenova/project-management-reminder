import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { promisify } from 'node:util';
import { canAssign, canOpen, command, deadlineNotices, divisions, eventDetails, fail, importEvent, newEvent, support, template } from './event-service.mjs';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 4173);
const secure = process.env.COOKIE_SECURE === '1';
const dbPath = process.env.DB_PATH || resolve('data','focus-event-kit.sqlite');
if (dbPath !== ':memory:') mkdirSync(dirname(dbPath),{recursive:true});
const db = new DatabaseSync(dbPath);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, division TEXT NOT NULL,
    access TEXT NOT NULL CHECK(access IN ('admin','it','member')), password TEXT NOT NULL, must_change INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, state TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS imports (source TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id));
  CREATE TABLE IF NOT EXISTS undo (
    token_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE, event_id TEXT NOT NULL REFERENCES events(id),
    after_revision TEXT NOT NULL, before_state TEXT NOT NULL,
    PRIMARY KEY(token_hash,event_id)
  );
`);
const userByEmail = db.prepare('SELECT * FROM users WHERE email = ?');
const users = db.prepare('SELECT id,name,email,division,access FROM users ORDER BY name');
const insertUser = db.prepare('INSERT INTO users(id,name,email,division,access,password,must_change) VALUES (?,?,?,?,?,?,?)');
const usersExist = db.prepare('SELECT EXISTS(SELECT 1 FROM users) AS ready');
const sessions = db.prepare('SELECT users.*, sessions.token_hash, sessions.expires FROM sessions JOIN users ON users.id = sessions.user_id WHERE token_hash = ? AND expires > ?');
const deleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
const deleteUserSessions = db.prepare('DELETE FROM sessions WHERE user_id = ?');
const allEvents = db.prepare('SELECT id,state FROM events');
const eventById = db.prepare('SELECT state FROM events WHERE id = ?');
const writeEvent = db.prepare('INSERT INTO events(id,state) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state');
const saveUndo = db.prepare('INSERT INTO undo VALUES(?,?,?,?) ON CONFLICT(token_hash,event_id) DO UPDATE SET after_revision=excluded.after_revision,before_state=excluded.before_state');
const scrypt = promisify(scryptCallback);
const hash = value => createHash('sha256').update(value).digest('hex');
const streams = new Set();
const loginAttempts = new Map();
const cookieName = secure ? '__Host-focus_event_session' : 'focus_event_session';
const week = 7*86400;
const temporaryFallbackHash = `${randomBytes(16).toString('hex')}:${randomBytes(64).toString('hex')}`;
const changeNeedsRevision = new Set(['push-rules','bulk','assignment','team-save','slot-save','item-save','budget-save','rule-list']);

const publicPerson = ({id,name,email,division,access}) => ({id,name,email,division,access,role:division,color:'green'});
const listEvents = () => allEvents.all().map(row => ({id:row.id,state:JSON.parse(row.state)}));
function getEvent(id,actor) {
  const row = eventById.get(id);
  if (!row) fail(404,'Event unavailable.');
  const state = JSON.parse(row.state);
  if (!canOpen(state.event,actor)) fail(404,'Event unavailable.');
  return state;
}
function sync(event = null) {
  for (const client of streams) {
    if (client.actor.expires <= Date.now()) client.response.end();
    else if (!event) client.response.write('event: sync\ndata: {}\n\n');
    else {
      const before = client.visible.delete(event.id);
      const after = canOpen(event,client.actor);
      if (after) client.visible.add(event.id);
      if (before || after) client.response.write('event: sync\ndata: {}\n\n');
    }
  }
}
function revokeStreams(userId,sessionHash = null) {
  for (const client of streams) {
    if (client.actor.id !== userId || (sessionHash && client.actor.token_hash !== sessionHash)) continue;
    client.response.write('event: sync\ndata: {}\n\n');
    client.response.end();
  }
}
function sparseState(snapshot,actor) {
  return {...snapshot,
    notifications:snapshot.notifications.filter(notice => notice.user === actor.id),
    chats:{[actor.id]:snapshot.chats[actor.id] || []},settings:{}
  };
}
function appState(actor,requestedId) {
  const entries = listEvents().filter(({state}) => canOpen(state.event,actor))
    .sort((a,b) => b.state.event.date.localeCompare(a.state.event.date));
  const selected = entries.find(entry => entry.id === requestedId) || entries[0];
  const canManage = support(actor) || entries.some(({state}) => canAssign(state.event,actor));
  const eventPeople = new Set([actor.id]);
  for (const {state} of entries) {
    state.event.team.forEach(id => eventPeople.add(id));
    state.tasks.forEach(task => task.updates.forEach(update => eventPeople.add(update.author)));
  }
  return {
    user:publicPerson(actor),people:users.all().filter(person => canManage || eventPeople.has(person.id)).map(publicPerson),
    events:entries.map(({id,state}) => ({id,...state.event,unread:state.notifications.filter(n => n.user === actor.id && !n.read).length})),
    activeEventId:selected?.id || '',state:selected ? sparseState(selected.state,actor) : null,template
  };
}
function checkPasswordInput(value) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 256) fail(400,'Use a password with 12 to 256 characters.');
  return value;
}
async function passwordHash(password) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await scrypt(password,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024})).toString('hex');
}
async function passwordMatches(password,stored) {
  if (typeof password !== 'string' || password.length > 256) return false;
  const [salt,key] = stored.split(':');
  const compare = await scrypt(password,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024});
  return timingSafeEqual(compare,Buffer.from(key,'hex'));
}
function authenticate(request) {
  const token = request.headers.cookie?.split(/;\s*/).find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length+1);
  return token && /^[a-f0-9]{64}$/.test(token) ? sessions.get(hash(token),Date.now()) : null;
}
function sessionCookie(value,maxAge) {
  return `${cookieName}=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}
function createSession(response,userId) {
  const token = randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash(token),userId,Date.now()+week*1000);
  response.setHeader('Set-Cookie',sessionCookie(token,week));
}
function newPerson(data,adminSetup = false,actor = null) {
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
  const division = adminSetup ? 'Admin' : data.division;
  if (!name || name.length > 100 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !divisions.includes(division)) fail(400,'Enter a valid name, email, and division.');
  const access = division === 'Admin' ? 'admin' : division === 'IT' ? 'it' : 'member';
  if (!adminSetup && access !== 'member' && actor?.access !== 'admin') fail(403,'Only Admin can create Admin or IT accounts.');
  return {id:randomUUID(),name,email,division,access};
}
const loopback = value => ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(value);
function setupAllowed(request) {
  const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(request.headers.host || '');
  return !secure && loopback(host) && loopback(request.socket.remoteAddress) && isLocalHost && !request.headers.forwarded && !request.headers['x-forwarded-for'];
}
function rateLimit(key,limit = 12) {
  const timestamp = Date.now();
  const stats = loginAttempts.get(key);
  if (!stats || stats.until <= timestamp) {loginAttempts.set(key,{count:1,until:timestamp+15*60000}); return;}
  if (++stats.count > limit) fail(429,'Too many attempts. Try again in 15 minutes.');
}
function validateOrigin(request) {
  const protocol = secure ? 'https' : 'http';
  if (request.headers.origin !== `${protocol}://${request.headers.host}` || request.headers['content-type']?.split(';')[0].trim() !== 'application/json') fail(403,'Use the app to submit this request.');
}
async function body(request,limit = 65536) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) fail(413,'Request is too large.');
    chunks.push(chunk);
  }
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString()); } catch { fail(400,'Invalid request.'); }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) fail(400,'Invalid request.');
  return data;
}
function send(response,status,payload) {
  response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  response.end(JSON.stringify(payload));
}
function handleEventCommand(response, actor, eventId, input) {
  const entry = getEvent(eventId,actor);
  let notice, undoable = false;
  if (input.action === 'undo') {
    const previous = db.prepare('SELECT after_revision,before_state FROM undo WHERE token_hash=? AND event_id=?').get(actor.token_hash,eventId);
    if (!previous || entry.revision !== previous.after_revision) fail(409,'A newer change was saved. This change can no longer be undone.');
    const restored = JSON.parse(previous.before_state);
    restored.revision = randomUUID();
    writeEvent.run(eventId,JSON.stringify(restored));
    db.prepare('DELETE FROM undo WHERE token_hash=? AND event_id=?').run(actor.token_hash,eventId);
    notice = 'Change undone.';
    sync({...restored.event,id:eventId});
  } else {
    if (changeNeedsRevision.has(input.action) && input.revision !== entry.revision) fail(409,'This event changed while you were editing. Reopen the editor to review the latest changes.');
    if (!input.data || typeof input.data !== 'object' || Array.isArray(input.data)) fail(400,'Invalid action details.');
    const before = JSON.stringify(entry);
    notice = command(entry,actor,users.all(),input.action,input.data);
    if (before !== JSON.stringify(entry)) {
      entry.revision = randomUUID();
      writeEvent.run(eventId,JSON.stringify(entry));
      undoable = Boolean(notice);
      if (undoable) saveUndo.run(actor.token_hash,eventId,entry.revision,before);
      sync({...entry.event,id:eventId});
    }
  }
  send(response,200,{...appState(actor,eventId),notice,undoable});
}
async function handle(request,response) {
  response.setHeader('X-Content-Type-Options','nosniff');
  response.setHeader('Referrer-Policy','same-origin');
  response.setHeader('X-Frame-Options','DENY');
  const url = new URL(request.url,'http://local');
  const path = url.pathname;
  const actor = authenticate(request);
  if (request.method === 'GET' && ['/', '/index.html'].includes(path)) {
    response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"});
    response.end(readFileSync(new URL('./index.html',import.meta.url)));
    return;
  }
  if (request.method === 'GET' && path === '/app.js') {
    response.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'});
    response.end(readFileSync(new URL('./app.js',import.meta.url)));
    return;
  }
  if (request.method === 'GET' && path === '/api/session') {
    const ready = Boolean(usersExist.get().ready);
    return send(response,200,{signedIn:Boolean(actor),mustChange:Boolean(actor?.must_change),setup:!ready && setupAllowed(request),setupPending:!ready});
  }
  if (request.method === 'POST') validateOrigin(request);
  if (request.method === 'POST' && path === '/api/setup') {
    if (!setupAllowed(request) || usersExist.get().ready) fail(403,'Initial setup is only available on the server computer before the first account is created.');
    rateLimit('setup:' + request.socket.remoteAddress);
    const data = await body(request);
    const person = newPerson(data,true);
    const encoded = await passwordHash(checkPasswordInput(data.password));
    if (usersExist.get().ready) fail(409,'The initial Admin account already exists.');
    insertUser.run(person.id,person.name,person.email,person.division,person.access,encoded,0);
    createSession(response,person.id);
    return send(response,201,{signedIn:true,mustChange:false});
  }
  if (request.method === 'POST' && path === '/api/login') {
    rateLimit('address:' + request.socket.remoteAddress,120);
    const data = await body(request);
    const email = typeof data.email === 'string' ? data.email.trim().toLowerCase().slice(0,254) : '';
    rateLimit('account:' + email);
    const user = userByEmail.get(email);
    if (!await passwordMatches(data.password,user?.password || temporaryFallbackHash) || !user) fail(401,'Email or password is incorrect.');
    loginAttempts.delete('account:' + email);
    if (actor) {deleteSession.run(actor.token_hash); revokeStreams(actor.id,actor.token_hash);}
    createSession(response,user.id);
    return send(response,200,{signedIn:true,mustChange:Boolean(user.must_change)});
  }
  if (!actor) fail(401,'Sign in to continue.');
  if (request.method === 'POST' && path === '/api/logout') {
    deleteSession.run(actor.token_hash);
    revokeStreams(actor.id,actor.token_hash);
    response.setHeader('Set-Cookie',sessionCookie('',0));
    return send(response,200,{signedIn:false,mustChange:false});
  }
  if (request.method === 'POST' && path === '/api/password') {
    rateLimit('password:' + actor.id);
    const data = await body(request);
    const password = checkPasswordInput(data.password);
    if (!await passwordMatches(data.currentPassword,actor.password)) fail(400,'The current password is incorrect.');
    if (password === data.currentPassword) fail(400,'Choose a different password.');
    const encoded = await passwordHash(password);
    const updated = db.prepare('UPDATE users SET password=?,must_change=0 WHERE id=? AND password=?').run(encoded,actor.id,actor.password);
    if (!updated.changes) fail(409,'Your password already changed. Sign in again.');
    deleteUserSessions.run(actor.id); revokeStreams(actor.id); createSession(response,actor.id);
    return send(response,200,{signedIn:true,mustChange:false});
  }
  if (actor.must_change) fail(403,'Change your temporary password first.');
  if (request.method === 'GET' && path === '/api/state') return send(response,200,appState(actor,url.searchParams.get('event')));
  if (request.method === 'GET' && path === '/api/stream') {
    if ([...streams].filter(stream => stream.actor.id === actor.id).length >= 12) fail(429,'Too many open tabs.');
    response.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','X-Accel-Buffering':'no'});
    response.write('retry: 2500\nevent: sync\ndata: {}\n\n');
    const visible = new Set(listEvents().filter(({state}) => canOpen(state.event,actor)).map(entry => entry.id));
    const client = {actor,response,visible};
    streams.add(client);
    response.on('close',() => streams.delete(client));
    return;
  }
  if (request.method === 'POST' && path === '/api/events') {
    if (!support(actor) && !listEvents().some(({state}) => canAssign(state.event,actor))) fail(403,'You don’t have permission to create an event.');
    const data = await body(request);
    const id = randomUUID();
    const event = eventDetails(data,users.all());
    writeEvent.run(id,JSON.stringify(newEvent(event)));
    sync({...event,id});
    return send(response,201,{...appState(actor,id),created:canOpen(event,actor),notice:'Event created with 18 SOPs.'});
  }
  if (request.method === 'POST' && path === '/api/import') {
    if (actor.access !== 'admin') fail(403,'Only Admin can import a local event.');
    const data = await body(request,2*1024*1024);
    const source = hash(JSON.stringify(data.state) + JSON.stringify(data.people));
    const imported = db.prepare('SELECT event_id FROM imports WHERE source=?').get(source);
    if (imported) return send(response,200,{...appState(actor,imported.event_id),notice:'This copy has already been imported.'});
    const state = importEvent(data,users.all());
    const id = randomUUID();
    db.exec('BEGIN IMMEDIATE');
    try {
      writeEvent.run(id,JSON.stringify(state));
      db.prepare('INSERT INTO imports VALUES(?,?)').run(source,id);
      db.exec('COMMIT');
    } catch (error) {db.exec('ROLLBACK'); throw error;}
    sync({...state.event,id});
    return send(response,201,{...appState(actor,id),notice:'The local event has been imported.'});
  }
  if (request.method === 'POST' && path === '/api/people') {
    if (!support(actor) && !listEvents().some(({state}) => canAssign(state.event,actor))) fail(403,'You don’t have permission to add people.');
    const data = await body(request);
    const person = newPerson(data,false,actor);
    const password = await passwordHash(checkPasswordInput(data.password));
    if (userByEmail.get(person.email)) fail(409,'An account already uses this email address.');
    insertUser.run(person.id,person.name,person.email,person.division,person.access,password,1);
    sync();
    return send(response,201,{...appState(actor,data.eventId),notice:'Person added to the directory.'});
  }
  const action = /^\/api\/events\/([a-f0-9-]{36})\/command$/.exec(path);
  if (request.method === 'POST' && action) return handleEventCommand(response,actor,action[1],await body(request));
  fail(404,'Page unavailable.');
}
setInterval(() => {
  const cutoff = Date.now();
  db.prepare('DELETE FROM sessions WHERE expires <= ?').run(cutoff);
  for (const [key,value] of loginAttempts) if (value.until <= cutoff) loginAttempts.delete(key);
  for (const {id,state} of listEvents()) if (deadlineNotices(state)) {
    state.revision = randomUUID();
    writeEvent.run(id,JSON.stringify(state)); sync({...state.event,id});
  }
},60000).unref();
setInterval(() => {
  for (const client of streams) {
    if (client.actor.expires <= Date.now()) client.response.end();
    else client.response.write(': keep-alive\n\n');
  }
},20000).unref();

const server = createServer((request,response) => {
  handle(request,response).catch(error => {
    if (!error.status) console.error(error);
    if (response.headersSent) response.end();
    else send(response,error.status || 500,{error:error.status ? error.message : 'The server could not complete the request.'});
  });
});
server.listen(port,host,() => console.log(`Focus Event Kit listening on ${host}:${server.address().port}`));
