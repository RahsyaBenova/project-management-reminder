import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { postgresStore } from './postgres-store.mjs';
import { emailAuth } from './supabase-auth.mjs';
import { createVercelHandler } from './vercel-handler.mjs';

const base = 'https://main.example.test';
const otp = '123456';

test('Vercel /events uses Supabase identity, PostgreSQL, and server-side assignment rules', async t => {
  const sql = new PGlite();
  t.after(() => sql.close());
  await sql.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key);
  `);
  await sql.exec(await readFile(new URL('./supabase/migrations/20261218134251_focus_event_kit.sql',import.meta.url),'utf8'));
  const pool = {connect:async () => ({query:async (statement,values) => {
    const result = await sql.query(statement,values);
    return {...result,rowCount:result.affectedRows || 0};
  },release(){}})};
  const db = postgresStore(pool);
  const people = new Map();
  const mail = [];
  const challenges = new Map();
  const ownerEmail = 'owner@example.test';
  const auth = emailAuth('https://test-project.supabase.co','publishable-test-key',async (url,options) => {
    const values = JSON.parse(options.body);
    assert.equal(options.headers.apikey,'publishable-test-key');
    if (url.pathname.endsWith('/otp')) {
      mail.push(values.email);
      assert.equal(values.code_challenge_method,'s256');
      assert.equal(url.searchParams.get('redirect_to'),base+'/events/api/email-callback');
      challenges.set(values.email,values.code_challenge);
      if (!people.has(values.email)) {
        const id = randomUUID();
        await sql.query('insert into auth.users(id) values($1)',[id]);
        people.set(values.email,id);
      }
      return Response.json({});
    }
    let email = values.email;
    if (url.searchParams.get('grant_type') === 'password') {
      if (values.password !== 'test-only-password') return Response.json({}, {status:403});
    } else if (url.searchParams.get('grant_type') === 'pkce') {
      email = 'link-user@example.test';
      const challenge = createHash('sha256').update(values.code_verifier).digest('base64url');
      if (values.auth_code !== linkCode || challenge !== challenges.get(email)) return Response.json({}, {status:403});
    } else {
      assert.equal(values.type,'email');
      if (values.token !== otp) return Response.json({}, {status:403});
    }
    const id = people.get(email);
    if (!id) return Response.json({}, {status:403});
    return Response.json({
      user:{id,email,email_confirmed_at:new Date().toISOString()},
      access_token:'this-token-must-not-be-exposed'
    });
  });
  const handler = createVercelHandler({db,auth,ownerEmail});
  const linkCode = randomUUID();

  function session() {
    let cookie = '';
    return async (path,data,status = 200,extra = {},rewritten = false) => {
      const url = new URL(rewritten ? '/api/event-kit' : '/events/api/' + path,base);
      if (rewritten) url.searchParams.set('kit_route',path);
      const headers = {cookie,...extra};
      if (data !== undefined) {
        headers.Origin ??= base;
        headers['Content-Type'] = 'application/json';
      }
      const response = await handler.fetch(new Request(url,{method:data === undefined ? 'GET' : 'POST',headers,body:JSON.stringify(data)}));
      const content = response.status === 304 ? null : await response.json();
      assert.equal(response.status,status,JSON.stringify(content));
      const newCookie = response.headers.get('Set-Cookie');
      if (newCookie) {
        assert.match(newCookie,/HttpOnly; SameSite=Lax; Secure/);
        cookie = newCookie.split(';')[0];
      }
      return {body:content,etag:response.headers.get('ETag')};
    };
  }

  const outsider = session();
  await outsider('otp-request',{email:'outside@example.test'});
  assert.deepEqual(mail,[]);
  await outsider('state',undefined,401,{
    'oai-authenticated-user-id':randomUUID(),'oai-authenticated-user-email':ownerEmail
  },true);
  await outsider('otp-request',{email:ownerEmail},403,{Origin:'https://other.example.test'});
  await outsider('otp-verify',{email:ownerEmail,code:otp},401);

  const signIn = async email => {
    const client = session();
    await client('otp-request',{email},200,{},true);
    assert.deepEqual((await client('otp-verify',{email,code:otp})).body,{emailOtp:true,signedIn:true});
    return client;
  };
  const admin = await signIn(ownerEmail);
  const account = (await admin('state',undefined,200,{},true)).body.user;
  assert.equal(account.access,'admin');
  const byPassword = session();
  await byPassword('email-password',{email:'outsider@example.test',password:'test-only-password'},401);
  await byPassword('email-password',{email:ownerEmail,password:'incorrect'},401);
  await byPassword('email-password',{email:ownerEmail,password:'test-only-password'});
  assert.equal((await byPassword('state')).body.user.id,account.id);
  await admin('people',{name:'Link member',email:'link-user@example.test',division:'EO'},201);
  const linkRequest = await handler.fetch(new Request(base+'/events/api/otp-request',{
    method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({email:'link-user@example.test'})
  }));
  const verifier = linkRequest.headers.get('Set-Cookie').split(';')[0];
  const invalidLink = await handler.fetch(new Request(base+'/events/api/email-callback?code='+linkCode));
  assert.equal(invalidLink.headers.get('Location'),'/events?login_error=1');
  assert.equal(invalidLink.headers.has('Set-Cookie'),false);
  const callback = await handler.fetch(new Request(base+'/events/api/email-callback?code='+linkCode,{headers:{Cookie:verifier}}));
  assert.equal(callback.status,303);
  assert.equal(callback.headers.get('Location'),'/events');
  const linkSession = callback.headers.getSetCookie().find(cookie => cookie.startsWith('__Host-focus_kit='));
  const sessionResponse = await handler.fetch(new Request(base+'/events/api/session',{headers:{Cookie:linkSession.split(';')[0]}}));
  assert.equal((await sessionResponse.json()).signedIn,true);
  const clients = {}, ids = {};
  for (const [name,division] of [['pm','EO'],['vpm','EO'],['pic','EO'],['member','LO'],['it','IT'],['outsider','Design']]) {
    const email = name+'@example.test';
    await admin('people',{name,email,division},201);
    clients[name] = await signIn(email);
    ids[name] = (await clients[name]('state')).body.user.id;
  }

  const {body:created} = await admin('events',{
    name:'Forum',date:'2027-03-01',pm:ids.pm,vpm:ids.vpm,members:[ids.pic,ids.member]
  },201);
  assert.equal(created.state.tasks.length,18);
  assert.equal((await clients.outsider('state')).body.state,null);
  const task = created.state.tasks[0];
  const action = 'events/' + created.activeEventId + '/command';
  const assignment = {
    action:'assignment',revision:created.state.revision,
    data:{id:task.id,assignee:ids.pic,members:[ids.member],start:'',due:''}
  };
  await clients.outsider(action,assignment,404);
  await clients.member(action,assignment,403);
  await clients.pm('people',{name:'Extra IT',email:'new-it@example.test',division:'IT'},403);
  await clients.pm(action,{...assignment,data:{...assignment.data,members:[ids.outsider]}},400);
  await clients.pm(action,{...assignment,data:{...assignment.data,assignee:ids.outsider}},400);
  await clients.pm(action,{...assignment,data:{...assignment.data,start:'2027-02-15',due:'2027-02-10'}},400);
  await clients.pic(action,{action:'focus',data:{message:'Assign Lead event operations to pic due tomorrow'}},403);
  for (const [index,client] of [clients.pm,clients.vpm,clients.it,admin].entries()) {
    const {body:before} = await client('state');
    const data = {...assignment.data,id:created.state.tasks[index].id};
    const {body:after} = await client(action,{...assignment,data,revision:before.state.revision});
    assert.equal(after.state.tasks[index].assigner,before.user.id);
  }
  const member = await clients.member('state');
  assert.equal(member.body.state.tasks[0].assignee,ids.pic);
  assert.ok(member.body.state.tasks[0].members.includes(ids.member));
  assert.ok(member.body.state.notifications.some(notice => notice.kind === 'Assignment'));
  assert.ok(member.body.state.notifications.every(notice => notice.user === ids.member));
  await clients.member('state',undefined,304,{'If-None-Match':member.etag});
  await clients.pic(action,{...assignment,revision:member.body.state.revision},403);
  await clients.member(action,{action:'status',data:{id:created.state.tasks[4].id,status:'Done'}},403);
  await clients.member(action,{action:'update',data:{id:task.id,message:'Venue confirmed',link:''}});
  await clients.pm(action,{action:'remind',data:{id:task.id}});
  assert.ok((await clients.pic('state')).body.state.notifications.some(item => item.kind === 'Reminder'));
  await clients.member(action,{action:'step',data:{id:task.id,step:task.steps[0].id,done:true}});
  assert.equal((await clients.vpm('state')).body.state.tasks[0].steps[0].done,true);
  await clients.pic(action,{action:'status',data:{id:task.id,status:'Done'}});
  assert.equal((await clients.pm('state')).body.state.tasks[0].status,'Done');
  await admin(action,assignment,409);
  const team = {name:'Forum',date:'2027-03-01',pm:ids.pic,vpm:ids.vpm,members:[ids.pm,ids.member]};
  const revision = (await admin('state')).body.state.revision;
  await clients.member(action,{action:'team-save',data:team,revision},403);
  await admin(action,{action:'team-save',data:{...team,vpm:ids.pic},revision},400);
  const {body:changed} = await admin(action,{action:'team-save',data:team,revision});
  const reassignment = {...assignment,revision:changed.state.revision,data:{...assignment.data,assignee:ids.pm}};
  await clients.pm(action,reassignment,403);
  await clients.pic(action,reassignment);
  const updated = (await clients.member('state')).body.state.tasks[0];
  assert.equal(updated.assignee,ids.pm);
  assert.equal(updated.status,'Done');
  assert.ok(updated.updates.some(item => item.text === 'Venue confirmed'));
  const bulkIds = created.state.tasks.slice(4,6).map(task => task.id);
  const bulk = async (client,operation,options = {},expected = 200) => {
    const revision = (await client('state')).body.state.revision;
    const {body} = await client(action,{action:'bulk',revision,data:{ids:bulkIds,operation,...options}},expected);
    return body.state;
  };
  const batch = {assignee:ids.pm,members:[ids.member]};
  await bulk(clients.member,'assignment',batch,403);
  await bulk(clients.pm,'assignment',batch,403);
  await bulk(clients.member,'remind',{},403);
  await bulk(admin,'team-save',{},400);
  await bulk(admin,'assignment',{...batch,ids:[]},400);
  await bulk(admin,'assignment',{...batch,ids:[bulkIds[0],randomUUID()]},404);
  await bulk(admin,'assignment',{...batch,members:[ids.outsider]},400);
  assert.equal((await admin('state')).body.state.tasks[4].assignee,'');
  for (const [client,assignee] of [[admin,ids.pm],[clients.it,ids.pic],[clients.pic,ids.member],[clients.vpm,ids.pm]]) {
    const saved = await bulk(client,'assignment',{...batch,assignee});
    assert.ok(saved.tasks.slice(4,6).every(task => task.assignee === assignee));
  }
  const beforeBulk = (await admin('state')).body.state;
  const changedPic = await bulk(admin,'assignment',{assignee:ids.vpm});
  assert.ok(changedPic.tasks.slice(4,6).every(task => task.members.includes(ids.member)));
  await admin(action,{action:'bulk',revision:beforeBulk.revision,data:{operation:'remind',ids:bulkIds}},409);
  await admin(action,{action:'undo',data:{}});
  assert.deepEqual((await admin('state')).body.state.tasks,beforeBulk.tasks);
  await bulk(clients.member,'status',{ids:[bulkIds[0],created.state.tasks[6].id],status:'Done'},403);
  assert.equal((await admin('state')).body.state.tasks[4].status,'Not Yet');
  await bulk(clients.member,'status',{status:'In Progress'});
  assert.ok((await clients.vpm('state')).body.state.tasks.slice(4,6).every(task => task.status === 'In Progress'));
  await bulk(admin,'remind',{ids:[...bulkIds,bulkIds[0]]});
  const notices = (await clients.member('state')).body.state.notifications;
  assert.equal(notices.filter(item => item.kind === 'Reminder' && bulkIds.includes(item.task)).length,2);
  await clients.member('logout',{});
  await clients.member('state',undefined,401);
  await sql.query('delete from auth.users where id=$1',[people.get('pic@example.test')]);
  await clients.pic('state',undefined,401);
  assert.equal((await sql.query("select has_schema_privilege('anon','focus_event_kit','usage') as can_read")).rows[0].can_read,false);
});
