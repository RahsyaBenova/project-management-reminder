import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const template = JSON.parse(readFileSync(new URL('./event-sop.json', import.meta.url), 'utf8'));
export const divisions = ['PM & VPM','EO','LO','Logistic','Design','Social Media','Marketing','Multimedia','Documentation','MC','Admin','IT'];
const statuses = ['Not Yet', 'In Progress', 'Done'];
const timeZone = process.env.EVENT_TIME_ZONE || 'Asia/Bangkok';
const businessDate = new Intl.DateTimeFormat('sv-SE', {timeZone, year:'numeric', month:'2-digit', day:'2-digit'});
const now = () => new Date().toISOString();
const fail = (status, message) => { throw Object.assign(new Error(message), {status}); };
export { fail };
const requireAccess = allowed => { if (!allowed) fail(403,'You don’t have permission for this action.'); };
export const support = person => ['admin','it'].includes(person.access);
const lead = (event, person) => [event.pm,event.vpm].includes(person.id);
export const canOpen = (event, person) => support(person) || event.team.includes(person.id);
export const canAssign = (event, person) => support(person) || lead(event,person);
const participants = task => [...new Set([task.assignee,...task.members].filter(Boolean))];
const canWork = (event, task, person) => lead(event,person) || participants(task).includes(person.id);
const clean = (value, max, required = false) => {
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) fail(400,'Check the required fields and their length.');
  return value.trim();
};
const pick = (value, allowed) => { if (!allowed.includes(value)) fail(400,'Select a valid option.'); return value; };
const textList = (value, maxCount, maxLength) => {
  if (!Array.isArray(value) || value.length > maxCount) fail(400,'There are too many entries.');
  return value.map(item => clean(item,maxLength,true));
};
const date = (value, required = false) => {
  if (value === '' && !required) return '';
  const parsed = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + 'T00:00:00Z') : null;
  if (!parsed || Number.isNaN(+parsed) || parsed.toISOString().slice(0,10) !== value) fail(400,'Enter a valid date.');
  return value;
};
const dateOffset = (day,days) => new Date(Date.parse(day + 'T00:00:00Z') + days*86400000).toISOString().slice(0,10);
const schedule = ({start,due}) => {
  const dates = {start:date(start),due:date(due)};
  if (dates.start && dates.due && dates.start > dates.due) fail(400,'The due date must be on or after the start date.');
  return dates;
};
const webLink = (value = '') => {
  const text = clean(value,2048);
  if (!text) return '';
  try {const url = new URL(text); if (['http:','https:'].includes(url.protocol)) return url.href;} catch {}
  fail(400,'Enter a valid HTTP or HTTPS link.');
};
const integer = (value,min) => {
  if (!Number.isSafeInteger(value) || value < min || value > 1e12) fail(400,'Enter a valid quantity or price.');
  return value;
};
const flag = value => { if (typeof value !== 'boolean') fail(400,'Enter a valid selection.'); return value; };
const find = (items,id) => {
  const item = items.find(item => item.id === id);
  if (!item) fail(404,'That record is unavailable.');
  return item;
};
const steps = lines => lines.map(text => ({id:randomUUID(),text,done:false}));
const notify = (state,user,task,kind,text,extra = {}) => {
  if (user) state.notifications.push({id:randomUUID(),user,task:task.id,kind,text,read:false,at:now(),...extra});
};
function recordUpdate(state, task, actor, text, link = '', kind = 'Update') {
  task.updates.push({id:randomUUID(),author:actor.id,at:now(),text,link});
  const people = new Set([state.event.pm,state.event.vpm,task.assigner,...participants(task)]);
  people.delete(actor.id);
  for (const id of people) notify(state,id,task,kind,`${actor.name} ${kind === 'Done' ? 'marked' : 'updated'} ${task.title}${kind === 'Done' ? ' done' : ''}.`);
}
function assign(state, task, actor, pic, members) {
  if (pic && !state.event.team.includes(pic)) fail(400,'Choose a PIC on this event team.');
  const selected = [...new Set(textList(members,200,80))].filter(id => id !== pic);
  if (selected.some(id => !state.event.team.includes(id))) fail(400,'Choose members on this event team.');
  const previous = participants(task);
  const oldPic = task.assignee;
  if (oldPic === pic && JSON.stringify(task.members) === JSON.stringify(selected)) return;
  Object.assign(task,{assignee:pic,members:selected,assigner:actor.id});
  for (const id of previous.filter(id => !participants(task).includes(id))) {
    notify(state,id,task,'Reassigned',`You are no longer assigned to ${task.title}.`);
  }
  for (const id of participants(task).filter(id => previous.includes(id) && id !== oldPic && id !== pic)) {
    notify(state,id,task,'Reassigned',`The team for ${task.title} changed.`);
  }
  if (pic && oldPic !== pic) notify(state,pic,task,'Assignment',`You are the PIC for ${task.title}.`);
  for (const id of selected.filter(id => !previous.includes(id) || id === oldPic)) {
    notify(state,id,task,'Assignment',`You are assigned as a member to ${task.title}.`);
  }
}
function createTask(state, actor, data) {
  const task = {
    id:randomUUID(),title:clean(data.title,150,true),division:pick(data.division,divisions),
    assignee:'',members:[],assigner:actor.id,...schedule(data),status:pick(data.status,statuses),
    note:clean(data.note,500),steps:steps(textList(data.steps,75,500)),updates:[]
  };
  assign(state,task,actor,clean(data.assignee,80),[]);
  state.tasks.push(task);
  return task;
}
export function eventDetails(data, people) {
  const pm = clean(data.pm,80,true), vpm = clean(data.vpm,80,true);
  if (pm === vpm) fail(400,'Choose two different people as PM and VPM.');
  const team = [...new Set([pm,vpm,...textList(data.members,200,80)])];
  if (team.some(id => !people.some(person => person.id === id))) fail(400,'Select people from the account directory.');
  return {name:clean(data.name,150,true),date:date(data.date,true),pm,vpm,team};
}
export function newEvent(event) {
  return {revision:randomUUID(),event,tasks:template.map(([sop,title,instruction]) => ({
    id:randomUUID(),sop,title,division:'EO',assignee:'',members:[],assigner:'',start:'',due:'',status:'Not Yet',note:'',
    steps:steps([instruction]),updates:[]
  })),notifications:[],rundown:[],items:[],budget:[],rules:{dos:[],donts:[]},chats:{}};
}
const normalize = value => value.toLowerCase().trim().replace(/\s+/g,' ');
function match(records, query, fields) {
  const text = normalize(query);
  if (!text) return;
  const exact = records.filter(item => fields.some(field => normalize(item[field]) === text));
  if (exact.length === 1) return exact[0];
  const matches = records.filter(item => fields.some(field => normalize(item[field]).includes(text)));
  if (matches.length === 1) return matches[0];
}
function reminder(state, task, actor, recipient) {
  notify(state,recipient,task,'Reminder',`${actor.name} sent a reminder about ${task.title}.`);
}
function focus(state, actor, people, text) {
  const mayAssign = canAssign(state.event,actor);
  const team = people.filter(person => state.event.team.includes(person.id));
  const help = ['“What should I do today?”','“Update [task]: [message]”','“Remind [name] about [task]”',...(mayAssign ? ['“Assign [task] to [name] due [YYYY-MM-DD]”'] : [])].join('\n');
  const today = businessDate.format(new Date());
  if (/^(help|show example commands)\??$/i.test(text)) return help;
  if (/what should i (do|work on)|^today\??$|^next( task)?\??$/i.test(text)) {
    const tasks = state.tasks.filter(task => participants(task).includes(actor.id) && task.status !== 'Done')
      .sort((a,b) => (a.due || '9999').localeCompare(b.due || '9999')).slice(0,3);
    return tasks.map((task,index) => `${index+1}. ${task.title} · ${task.due && task.due < today ? 'Overdue' : task.due || 'No deadline'}`).join('\n') || 'You have no pending assigned tasks.';
  }
  const update = /^update\s+([^:]+):\s*([\s\S]+)$/i.exec(text);
  if (update) {
    const task = match(state.tasks.filter(task => canWork(state.event,task,actor)),update[1],['title']);
    if (!task) return 'I couldn’t match that to one of your editable tasks.';
    recordUpdate(state,task,actor,clean(update[2],1500,true));
    return `Posted your update on ${task.title}.`;
  }
  const remind = /^remind\s+(.+?)\s+about\s+(.+)$/i.exec(text);
  if (remind) {
    const person = match(team,remind[1],['name','email','division']);
    const task = match(state.tasks,remind[2],['title']);
    if (!person || !task || !participants(task).includes(person.id)) return 'Choose a task and someone assigned to it.';
    reminder(state,task,actor,person.id);
    return `Sent ${person.name} a reminder about ${task.title}.`;
  }
  const assignment = /^assign\s+(.+?)\s+to\s+(.+?)\s+due\s+(.+)$/i.exec(text);
  if (!assignment) return help;
  // Use the same permission and assignment rules as the assignment form.
  requireAccess(mayAssign);
  const person = match(team,assignment[2],['name','email','division']);
  if (!person) return 'Choose an unambiguous name or email from this event’s team.';
  const word = normalize(assignment[3]);
  const due = date(word === 'today' ? today : word === 'tomorrow' ? dateOffset(today,1) : word,true);
  const existing = state.tasks.find(task => normalize(task.title) === normalize(assignment[1]));
  if (existing) {
    Object.assign(existing,schedule({start:existing.start,due}));
    assign(state,existing,actor,person.id,existing.members);
  } else {
    createTask(state,actor,{title:assignment[1],division:person.division,assignee:person.id,start:'',due,status:'Not Yet',note:'',steps:[]});
  }
  return `Assigned ${assignment[1]} to ${person.name}, due ${due}.`;
}
const clockTime = value => { if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) fail(400,'Enter a valid time.'); return value; };
function saveRecord(collection,id,values) {
  if (id) Object.assign(find(collection,id),values);
  else collection.push({id:randomUUID(),...values});
}
export const pushDefaults = {
  enabled:true, Assignment:true, Reassigned:true, Update:true, Done:true, Reminder:true,
  deadlines:true, overdue:true, eventReminder:true, summary:false,
  days:[7,3,1,0], eventDays:[3,1,0], time:'09:00', repeat:1,
  quietStart:'', quietEnd:'', deadlineAudience:'participants', overdueAudience:'both',
  eventAudience:'team', updateAudience:'both'
};
export function pushSettings(input,personal = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400,'Check notification settings.');
  const result = {};
  for (const [key,defaultValue] of Object.entries(pushDefaults)) {
    if (personal && key.endsWith('Audience')) continue;
    const value = input[key];
    if (value === undefined) continue;
    if (typeof defaultValue === 'boolean') result[key] = flag(value);
    else if (Array.isArray(defaultValue)) {
      if (!Array.isArray(value) || !value.length || value.length > 31 ||
          value.some(day => !Number.isInteger(day) || day < 0 || day > 365)) fail(400,'Enter 1–31 day offsets between 0 and 365.');
      result[key] = [...new Set(value)];
    } else if (key === 'repeat') {
      if (!Number.isInteger(value) || value < 1 || value > 30) fail(400,'Choose a repeat interval of 1–30 days.');
      result[key] = value;
    } else if (key.endsWith('Audience')) {
      result[key] = pick(value,key === 'eventAudience' ? ['team','leads'] : ['participants','leads','both']);
    } else result[key] = key !== 'time' && value === '' ? '' : clockTime(value);
  }
  if (Boolean(result.quietStart) !== Boolean(result.quietEnd) ||
      (result.quietStart && result.quietStart === result.quietEnd)) fail(400,'Enter two different quiet hour times.');
  return result;
}
function bulkCommand(state, actor, people, data) {
  const action = pick(data.operation,['assignment','remind','status']);
  if (action !== 'status') requireAccess(canAssign(state.event,actor));
  const ids = [...new Set(textList(data.ids,100,80))];
  if (!ids.length) fail(400,'Select at least one task.');
  const tasks = ids.map(id => find(state.tasks,id));
  if (action === 'status') requireAccess(tasks.every(task => canWork(state.event,task,actor)));
  if (action === 'remind' && tasks.some(task => !participants(task).length)) {
    fail(400,'Each task needs a PIC or a member to receive a reminder.');
  }
  if (action === 'assignment') clean(data.assignee,80,true);
  for (const task of tasks) {
    const values = {id:task.id,status:data.status};
    if (action === 'assignment') {
      Object.assign(values,{
        assignee:data.assignee, members:data.members ?? task.members,
        start:task.start, due:task.due
      });
    }
    command(state,actor,people,action,values);
  }
  const label = {assignment:'Assignment saved',remind:'Reminders sent',status:'Status saved'}[action];
  return `${label} for ${tasks.length} task${tasks.length === 1 ? '' : 's'}.`;
}
export function command(state, actor, people, action, data) {
  const isLead = lead(state.event,actor);
  const mayAssign = canAssign(state.event,actor);
  const task = () => find(state.tasks,data.id);
  const writableTask = () => {const entry = task(); requireAccess(canWork(state.event,entry,actor)); return entry;};
  switch (action) {
    case 'push-rules':
      requireAccess(mayAssign);
      state.pushRules = pushSettings(data);
      return 'Event notification settings saved.';
    case 'bulk': return bulkCommand(state,actor,people,data);
    case 'assignment': {
      requireAccess(mayAssign);
      const entry = task();
      const dates = schedule(data);
      if (entry.start !== dates.start || entry.due !== dates.due) {
        for (const id of participants(entry)) notify(state,id,entry,'Reassigned',`Dates changed for ${entry.title}.`);
      }
      Object.assign(entry,dates);
      assign(state,entry,actor,clean(data.assignee,80),data.members);
      return 'Assignment saved.';
    }
    case 'task-new':
      requireAccess(mayAssign); createTask(state,actor,data); return 'Task added.';
    case 'team-save': {
      requireAccess(mayAssign);
      const event = eventDetails(data,people);
      if (state.tasks.some(entry => participants(entry).some(id => !event.team.includes(id)))) fail(400,'Reassign open responsibilities before removing assigned people from the team.');
      state.event = event;
      return 'Event and team saved.';
    }
    case 'status': {
      const entry = writableTask();
      const status = pick(data.status,statuses);
      if (entry.status !== status) {
        entry.status = status;
        recordUpdate(state,entry,actor,`Status changed to ${status}.`,'',status === 'Done' ? 'Done' : 'Update');
      }
      return 'Status saved.';
    }
    case 'step': {
      const step = find(writableTask().steps,data.step);
      const done = flag(data.done);
      if (step.done !== done) {
        step.done = done;
        for (const id of [state.event.pm,state.event.vpm]) {
          if (id !== actor.id) notify(state,id,task(),'Update',`${actor.name} updated the checklist for ${task().title}.`);
        }
      }
      return step.done ? 'SOP step checked.' : 'SOP step reopened.';
    }
    case 'update':
      recordUpdate(state,writableTask(),actor,clean(data.message,1500,true),webLink(data.link)); return 'Update posted.';
    case 'notify-pm':
      recordUpdate(state,writableTask(),actor,'Requested a progress review from the PM and VPM.'); return 'PM and VPM notified.';
    case 'remind':
      requireAccess(mayAssign);
      for (const id of participants(task())) reminder(state,task(),actor,id);
      return 'Reminder sent.';
    case 'read-notices':
      state.notifications.filter(notice => notice.user === actor.id && (!data.id || notice.task === data.id))
        .forEach(notice => notice.read = true);
      return '';
    case 'focus': {
      const text = clean(data.message,1500,true);
      const answer = focus(state,actor,people,text);
      const history = state.chats[actor.id] || [];
      state.chats[actor.id] = [...history,{text,me:true},{text:answer,me:false}].slice(-80);
      return '';
    }
    case 'slot-save': {
      requireAccess(isLead);
      const start = clockTime(data.start), end = clockTime(data.end);
      if (start === end) fail(400,'Start and end times must differ.');
      const done = data.id ? find(state.rundown,data.id).done : false;
      saveRecord(state.rundown,data.id,{start,end,done,name:clean(data.name,150,true),task:clean(data.task,500),division:pick(data.division,divisions),needs:clean(data.needs,1000)});
      return 'Rundown slot saved.';
    }
    case 'slot-toggle':
      find(state.rundown,data.id).done = flag(data.done); return 'Session checklist updated.';
    case 'item-save':
      requireAccess(isLead);
      saveRecord(state.items,data.id,{name:clean(data.name,150,true),division:pick(data.division,divisions),qty:integer(data.qty,1),unit:clean(data.unit,60,true),borrowed:flag(data.borrowed),details:clean(data.details,1000)});
      return 'Item saved.';
    case 'budget-save':
      requireAccess(isLead);
      saveRecord(state.budget,data.id,{name:clean(data.name,150,true),qty:integer(data.qty,1),price:integer(data.price,0),paid:flag(data.paid),purchase:webLink(data.purchase),receipt:webLink(data.receipt)});
      return 'Budget item saved.';
    case 'borrow':
      requireAccess(isLead); find(state.items,data.id).borrowed = flag(data.borrowed); return 'Borrowed status updated.';
    case 'rule-list':
      requireAccess(isLead); state.rules[pick(data.id,['dos','donts'])] = textList(data.lines,100,500); return 'Rules saved.';
    default: fail(400,'Unknown action.');
  }
}
export function deadlineNotices(state) {
  const today = businessDate.format(new Date());
  const tomorrow = dateOffset(today,1);
  const existing = new Set(state.notifications.map(notice => notice.deadlineKey));
  const start = state.notifications.length;
  for (const task of state.tasks) {
    if (task.status === 'Done' || !task.due || task.due > tomorrow) continue;
    const label = task.due < today ? 'Overdue' : task.due === today ? 'Due today' : 'Due within one day';
    for (const id of participants(task)) {
      const key = `${task.id}:${id}:${task.due}:${label}`;
      if (!existing.has(key)) notify(state,id,task,label,`${task.title} · ${label}`,{deadlineKey:key});
    }
  }
  return start !== state.notifications.length;
}

export function importEvent(payload,people) {
  const list = (value,max) => {
    if (!Array.isArray(value) || value.length > max || value.some(item => !item || typeof item !== 'object')) fail(400,'The local event data is invalid or too large.');
    return value;
  };
  const localPeople = list(payload.people,500);
  const mapped = new Map(localPeople.map(person => [person.id,people.find(account => account.email === String(person.email).toLowerCase())?.id]));
  const required = id => {
    if (!id) return '';
    const account = mapped.get(id);
    if (!account) {
      const source = localPeople.find(person => person.id === id);
      fail(400,`Create a matching account for ${source?.email || source?.name || id} before importing.`);
    }
    return account;
  };
  const data = payload.state;
  const sourceEvent = data?.event;
  if (!sourceEvent) fail(400,'Choose a saved event to import.');
  const pm = required(sourceEvent.pm || 'pm');
  const vpm = required(sourceEvent.vpm || 'vpm');
  const team = new Set([pm,vpm,...(sourceEvent.team || []).map(id => mapped.get(id)).filter(Boolean)]);
  const state = newEvent(eventDetails({...sourceEvent,pm,vpm,members:[...team]},people));
  const seen = new Set();
  const imported = list(data.tasks,500).map(task => {
    const condition = template.find(([code]) => code === task.sop);
    if (condition && seen.has(task.sop)) fail(400,'The local event contains duplicate SOP codes.');
    if (condition) seen.add(task.sop);
    const assignee = required(task.assignee);
    const members = [...new Set(textList(task.members || [],200,80).map(required).filter(id => id && id !== assignee))];
    [assignee,...members].filter(Boolean).forEach(id => team.add(id));
    const checklist = list(task.steps,75).map(step => ({id:randomUUID(),text:clean(step.text,500,true),done:flag(step.done)}));
    const updates = list(task.updates,1000).map(update => {
      const timestamp = Date.parse(update.at);
      if (!Number.isFinite(timestamp)) fail(400,'The local event contains an invalid activity date.');
      const authorName = localPeople.find(person => person.id === update.author)?.name || 'Former member';
      return {id:randomUUID(),author:mapped.get(update.author) || '',authorName:clean(authorName,100,true),
        at:new Date(timestamp).toISOString(),text:clean(update.text,1500,true),link:webLink(update.link)};
    });
    return {
      id:randomUUID(),...(condition ? {sop:condition[0]} : {}),title:condition?.[1] || clean(task.title,150,true),
      division:pick(task.division,divisions),assignee,members,assigner:mapped.get(task.assigner) || state.event.pm,
      ...schedule({start:task.start || '',due:task.due || ''}),status:pick(task.status,statuses),note:clean(task.note || '',500),
      steps:condition ? [{id:randomUUID(),text:condition[2],done:checklist[0]?.done || false}] : checklist,updates
    };
  });
  state.event.team = [...team];
  state.tasks = [...imported,...state.tasks.filter(task => !seen.has(task.sop))];
  const actor = people.find(person => person.id === pm);
  for (const row of list(data.rundown || [],200)) {
    command(state,actor,people,'slot-save',{...row,id:''});
    state.rundown.at(-1).done = flag(row.done);
  }
  for (const row of list(data.items || [],500)) command(state,actor,people,'item-save',{...row,id:''});
  for (const row of list(data.budget || [],500)) command(state,actor,people,'budget-save',{...row,id:''});
  for (const id of ['dos','donts']) command(state,actor,people,'rule-list',{id,lines:data.rules?.[id] || []});
  return state;
}
