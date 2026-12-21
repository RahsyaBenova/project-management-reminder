import webpush from 'web-push';
import { createHash } from 'node:crypto';
import { canAssign, canOpen, fail, pushDefaults, pushSettings } from './event-service.mjs';

const statement = (db,sql,...args) => db.prepare(sql).bind(...args);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const dayMs = 86400000;
const digest = text => createHash('sha256').update(text).digest('hex');

function subscription(input) {
  const {endpoint,keys} = input || {};
  let url;
  try { url = new URL(endpoint); } catch { fail(400,'Invalid push endpoint.'); }
  const provider = /^(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)+notify\.windows\.com)$/;
  if (typeof endpoint !== 'string' || endpoint.length > 2048 || url.protocol !== 'https:' ||
      url.port || url.username || url.password || !provider.test(url.hostname) ||
      !/^[\w-]{87}$/.test(keys?.p256dh) || !/^[\w-]{22}$/.test(keys?.auth)) {
    fail(400,'This push subscription is unsupported.');
  }
  return {endpoint,keys:{p256dh:keys.p256dh,auth:keys.auth}};
}

export async function pushRequest(db,actor,input,publicKey) {
  const {action,eventId} = input;
  if (action === 'disable') {
    await statement(db,'delete from push_devices where person_id=? and endpoint=?',actor.id,input.endpoint).run();
    return {enabled:false};
  }
  if (!publicKey) fail(503,'Push is not configured.');
  let event;
  if (eventId) {
    if (!uuid.test(eventId)) fail(400,'Select an event.');
    const row = await statement(db,'select state from events where id=?',eventId).first();
    event = row && JSON.parse(row.state).event;
    if (!event || !canOpen(event,actor)) fail(404,'Event unavailable.');
  }
  if (action === 'settings') {
    const prefs = event && await statement(db,'select settings from push_preferences where person_id=? and event_id=?',actor.id,eventId).first();
    const device = await statement(db,'select id from push_devices where person_id=? and subject=? and endpoint=?',actor.id,actor.subject,input.endpoint || '').first();
    const templates = [];
    if (event && canAssign(event,actor)) {
      const sources = await statement(db,`select id,state::jsonb->'event' as event,state::jsonb->'pushRules' as rules
        from events where id<>? and state::jsonb->'pushRules' is not null`,eventId).all();
      for (const source of sources.results) {
        if (canAssign(source.event,actor)) templates.push({id:source.id,name:source.event.name,rules:source.rules});
      }
    }
    return {publicKey,enabled:Boolean(device),settings:prefs?.settings || {},defaults:pushDefaults,templates};
  }
  if (action === 'preferences') {
    if (!event) fail(400,'Select an event.');
    const settings = pushSettings(input.settings,true);
    await statement(db,`insert into push_preferences(person_id,event_id,settings) values(?,?,?::jsonb)
      on conflict(person_id,event_id) do update set settings=excluded.settings`,actor.id,eventId,JSON.stringify(settings)).run();
    return {settings};
  }
  if (action === 'enable') {
    const {endpoint,keys} = subscription(input.subscription);
    const result = await statement(db,`insert into push_devices(person_id,subject,endpoint,keys) values(?,?,?,?::jsonb)
      on conflict(endpoint) do update set person_id=excluded.person_id,subject=excluded.subject,
      enabled_at=now(),test_at=null where push_devices.keys=excluded.keys returning id`,
      actor.id,actor.subject,endpoint,JSON.stringify(keys)).first();
    if (!result) fail(409,'Reset notification permission and try again.');
    return {enabled:true};
  }
  if (action === 'test') {
    const result = await statement(db,`update push_devices set test_at=now()+interval '1 minute'
      where person_id=? and subject=? and endpoint=? returning id`,actor.id,actor.subject,input.endpoint).first();
    if (!result) fail(404,'Enable push on this device first.');
    return {queued:true};
  }
  fail(400,'Unknown push action.');
}

function quiet(time,{quietStart:start,quietEnd:end}) {
  if (!start || !end) return false;
  return start < end ? time >= start && time < end : time >= start || time < end;
}

export function messagesFor(device,eventId,state,preferences,now) {
  const rules = {...pushDefaults,...state.pushRules};
  const settings = {...rules,...preferences};
  const enabled = key => rules[key] && settings[key];
  const local = new Date(now.getTime()+7*3600000).toISOString();
  const today = local.slice(0,10);
  const time = local.slice(11,16);
  const {event,tasks} = state;
  const person = device.person_id;
  const lead = event.pm === person || event.vpm === person;
  if (!event.team.includes(person) || !enabled('enabled') || quiet(time,rules) || quiet(time,settings)) return [];
  const messages = [];
  const add = (key,body,task) => {
    const tag = digest(eventId+':'+key);
    messages.push({tag,event:eventId,task:task?.id,title:event.name.slice(0,100),body:body.slice(0,360)});
  };
  const assigned = task => task.assignee === person || task.members.includes(person);
  const receives = (audience,task) => (lead && audience !== 'participants') || (assigned(task) && audience !== 'leads');
  const since = Math.max(+new Date(device.enabled_at),now.getTime()-dayMs);
  const byId = new Map(tasks.map(task => [task.id,task]));
  for (const notice of state.notifications) {
    if (notice.user !== person || notice.deadlineKey || Date.parse(notice.at) < since ||
        !['Assignment','Reassigned','Update','Done','Reminder'].includes(notice.kind) || !enabled(notice.kind)) continue;
    const task = byId.get(notice.task);
    if (!task) continue;
    if (['Update','Done'].includes(notice.kind) && !receives(rules.updateAudience,task)) continue;
    if (['Assignment','Reminder'].includes(notice.kind) && !assigned(task)) continue;
    add(notice.id,notice.text,task);
  }
  if (time < settings.time) return messages;
  const offset = date => (Date.parse(date)-Date.parse(today))/dayMs;
  const eventDays = offset(event.date);
  if (enabled('eventReminder') && (lead || rules.eventAudience === 'team') && settings.eventDays.includes(eventDays)) {
    add('event:'+event.date+':'+today,eventDays ? 'Event in '+eventDays+' days · '+event.date : 'Event today');
  }
  let pending = 0;
  for (const task of tasks) {
    if (task.status === 'Done') continue;
    if (assigned(task)) pending++;
    if (!task.due) continue;
    const days = offset(task.due);
    const key = task.id+':'+task.due+':'+today;
    if (enabled('deadlines') && receives(rules.deadlineAudience,task) && settings.days.includes(days)) {
      add(key,(days ? 'H−'+days : 'Due today')+' · '+task.title,task);
    }
    if (enabled('overdue') && days < 0 && (-days-1)%settings.repeat === 0 && receives(rules.overdueAudience,task)) {
      add(key,'Overdue · '+task.title+' · '+task.due,task);
    }
  }
  if (enabled('summary')) add('summary:'+today,pending+' pending tasks assigned to you.');
  return messages;
}

export async function dispatchPush(db,token,keys,send = webpush.sendNotification,now = new Date()) {
  if (!uuid.test(token)) fail(403,'Invalid scheduler request.');
  const tick = await statement(db,`delete from push_ticks where token=? and created_at>now()-interval '5 minutes' returning token`,token).first();
  if (!tick) fail(403,'Invalid scheduler request.');
  if (!keys?.privateKey || !keys?.publicKey) fail(503,'Push is not configured.');
  const rows = async sql => (await statement(db,sql).all()).results;
  const devices = await rows('select d.*,d.test_at::text as test_stamp,d.enabled_at::text as enabled_stamp from push_devices d join people p on p.id=d.person_id and p.subject=d.subject');
  const report = {devices:devices.length,sent:0,expired:0,failed:0};
  if (!devices.length) return report;
  const events = await rows('select id,state from events');
  const preferences = await rows('select * from push_preferences');
  const rules = new Map(preferences.map(row => [row.person_id+row.event_id,row.settings]));
  const pending = [];
  const add = (device,message) => pending.push({device_id:device.id,message_id:message.tag,message});
  for (const device of devices) {
    if (device.test_at && +new Date(device.test_at) <= +now) {
      add(device,{tag:'test:'+new Date(device.test_at).toISOString(),title:'Focus Event Kit',body:'Background push is working on this device.'});
    }
  }
  for (const event of events) {
    const state = JSON.parse(event.state);
    for (const device of devices) {
      for (const message of messagesFor(device,event.id,state,rules.get(device.person_id+event.id),now)) add(device,message);
    }
  }
  if (!pending.length) return report;
  // A short lease allows retries after a stopped invocation, even with overlapping cron runs.
  const candidates = pending.map(({device_id,message_id}) => ({device_id,message_id}));
  const claimed = await statement(db,`with candidates as (
    select * from jsonb_to_recordset(?::jsonb) as c(device_id uuid,message_id text)
  )
  insert into push_receipts(device_id,message_id,retry_at)
    select c.device_id,c.message_id,now()+interval '3 minutes' from candidates c
    join push_devices d on d.id=c.device_id
    left join push_receipts r using(device_id,message_id)
    where r.device_id is null or r.retry_at<=now() limit 32
    on conflict(device_id,message_id) do update set retry_at=excluded.retry_at
    where push_receipts.retry_at<=now() returning device_id,message_id`,JSON.stringify(candidates)).all();
  const claimedKeys = new Set(claimed.results.map(row => row.device_id+row.message_id));
  const work = pending.filter(row => claimedKeys.has(row.device_id+row.message_id));
  const deviceMap = new Map(devices.map(device => [device.id,device]));
  const options = {TTL:3600,urgency:'high',timeout:7000,
    vapidDetails:{subject:'https://project-management-reminder.vercel.app/events',...keys}};
  const completed = [];
  const expired = new Set();
  const deliver = async () => {
    while (work.length) {
      const job = work.shift();
      const device = deviceMap.get(job.device_id);
      if (expired.has(device.id)) continue;
      try {
        await send({endpoint:device.endpoint,keys:device.keys},JSON.stringify(job.message),options);
        completed.push({device_id:device.id,message_id:job.message_id});
        report.sent++;
      } catch (error) {
        if ([404,410].includes(error.statusCode)) expired.add(device.id);
        else report.failed++;
      }
    }
  };
  await Promise.all(Array.from({length:8},deliver));
  const operations = [];
  if (completed.length) operations.push(statement(db,`update push_receipts r set retry_at=null
    from jsonb_to_recordset(?::jsonb) as c(device_id uuid,message_id text)
    where r.device_id=c.device_id and r.message_id=c.message_id`,JSON.stringify(completed)));
  for (const device of devices) {
    if (expired.has(device.id)) operations.push(statement(db,'delete from push_devices where id=? and enabled_at=?',device.id,device.enabled_stamp));
    else if (device.test_at && completed.some(row => row.device_id===device.id && row.message_id.startsWith('test:'))) {
      operations.push(statement(db,'update push_devices set test_at=null where id=? and test_at=?',device.id,device.test_stamp));
    }
  }
  if (operations.length) await db.batch(operations);
  report.expired=expired.size;
  return report;
}
