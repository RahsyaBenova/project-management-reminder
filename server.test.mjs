import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { test } from 'node:test';

test('independent accounts receive live SOP updates and only authorized roles can assign', {timeout:30000}, async t => {
  const process = spawn(globalThis.process.execPath,['server.mjs'],{
    cwd:new URL('.',import.meta.url),
    env:{...globalThis.process.env,HOST:'127.0.0.1',PORT:'0',DB_PATH:':memory:',COOKIE_SECURE:'0'},
    stdio:['ignore','pipe','inherit']
  });
  t.after(() => process.kill());
  const [output] = await once(process.stdout,'data');
  const origin = 'http://' + /listening on (\S+)/.exec(String(output))[1];
  const credentials = {temporary:'Test-only temporary password',permanent:'Test-only replacement password'};
  const session = () => {
    let cookie;
    return async (path,data,status = 200) => {
      const headers = cookie ? {cookie} : {};
      if (data !== undefined) Object.assign(headers,{origin,'Content-Type':'application/json'});
      const response = await fetch(origin + path,{headers,method:data === undefined ? 'GET' : 'POST',body:JSON.stringify(data)});
      const newCookie = response.headers.get('set-cookie');
      if (newCookie) cookie = newCookie.split(';')[0];
      if (path === '/api/stream') {
        assert.equal(response.status,status);
        return response.body.getReader();
      }
      const json = await response.json();
      assert.equal(response.status,status,JSON.stringify(json));
      return json;
    };
  };
  const admin = session();
  const anonymous = session();
  await anonymous('/api/state',undefined,401);
  assert.equal((await admin('/api/session')).setup,true);
  await admin('/api/setup',{name:'Test Admin',email:'admin@example.test',password:credentials.permanent},201);
  const accounts = {};
  const ids = {};
  for (const [name,division] of [['pm','EO'],['vpm','EO'],['pic','EO'],['member','LO'],['outsider','LO'],['it','IT']]) {
    await admin('/api/people',{name,email:name+'@example.test',division,password:credentials.temporary},201);
    const client = accounts[name] = session();
    assert.equal((await client('/api/login',{email:name+'@example.test',password:credentials.temporary})).mustChange,true);
    await client('/api/state',undefined,403);
    await client('/api/password',{currentPassword:credentials.temporary,password:credentials.permanent});
    ids[name] = (await client('/api/state')).user.id;
  }
  const created = await admin('/api/events',{
    name:'Conference',date:'2027-02-01',pm:ids.pm,vpm:ids.vpm,members:[ids.pic,ids.member]
  },201);
  const eventId = created.activeEventId;
  const eventPath = '/api/state?event=' + eventId;
  const actionPath = '/api/events/' + eventId + '/command';
  const task = created.state.tasks[0];
  const assign = {id:task.id,assignee:ids.pic,members:[ids.member],start:'',due:''};
  assert.equal(created.state.tasks.length,18);
  assert.equal('password' in created.people[0],false);
  assert.equal((await accounts.outsider(eventPath)).state,null);
  await accounts.outsider(actionPath,{action:'step',data:{id:task.id}},404);
  const changes = await accounts.member('/api/stream');
  t.after(() => changes.cancel());
  assert.match(Buffer.from((await changes.read()).value).toString(),/event: sync/);
  for (const role of ['pm','vpm','it','admin']) {
    const send = role === 'admin' ? admin : accounts[role];
    const state = (await send(eventPath)).state;
    await send(actionPath,{action:'assignment',revision:state.revision,data:assign});
  }
  assert.match(Buffer.from((await changes.read()).value).toString(),/event: sync/);
  const memberState = (await accounts.member(eventPath)).state;
  assert.equal(memberState.tasks[0].assignee,ids.pic);
  assert.ok(memberState.tasks[0].members.includes(ids.member));
  assert.ok(memberState.notifications.some(notice => notice.kind === 'Assignment'));
  assert.ok(memberState.notifications.every(notice => notice.user === ids.member));
  await accounts.pic(actionPath,{action:'assignment',revision:memberState.revision,data:{...assign,assignee:ids.member}},403);
  await accounts.member(actionPath,{action:'focus',data:{message:'Assign Lead event operations to member due tomorrow'}},403);
  const managerChanges = await accounts.pm('/api/stream');
  t.after(() => managerChanges.cancel());
  await managerChanges.read();
  await accounts.member(actionPath,{action:'step',data:{id:task.id,step:task.steps[0].id,done:true}});
  assert.match(Buffer.from((await managerChanges.read()).value).toString(),/event: sync/);
  await accounts.pic(actionPath,{action:'status',data:{id:task.id,status:'Done'}});
  const current = (await accounts.pm(eventPath)).state;
  assert.equal(current.tasks[0].steps[0].done,true);
  assert.equal(current.tasks[0].status,'Done');
  assert.ok(current.notifications.some(notice => notice.kind === 'Done'));
  await admin(actionPath,{action:'assignment',revision:memberState.revision,data:assign},409);
  const second = await admin('/api/events',{
    name:'Another event',date:'2027-03-01',pm:ids.pm,vpm:ids.vpm,members:[ids.member]
  },201);
  assert.equal(second.state.tasks[0].steps[0].done,false);
  assert.equal(second.state.tasks[0].assignee,'');
  assert.equal((await accounts.pm(eventPath)).state.tasks[0].status,'Done');

  const local = {
    people:['pm','vpm','pic','member'].map(id => ({id,name:id,email:id+'@example.test'})),
    state:{
      event:{name:'Imported workshop',date:'2026-11-25',pm:'pm',vpm:'vpm',team:['pic','member']},
      tasks:[{
        sop:'A',title:'Lead operations',division:'EO',assignee:'pic',members:['member'],assigner:'pm',status:'Done',
        steps:[{text:'Lead operations',done:true}],updates:[{author:'member',at:'2026-11-25T12:00:00Z',text:'Finished',link:''}]
      }]
    }
  };
  await accounts.member('/api/import',local,403);
  const imported = await admin('/api/import',local,201);
  const importedTask = imported.state.tasks.find(entry => entry.sop === 'A');
  assert.equal(imported.state.tasks.length,18);
  assert.equal(importedTask.assignee,ids.pic);
  assert.equal(importedTask.members[0],ids.member);
  assert.equal(importedTask.status,'Done');
  assert.equal(importedTask.steps[0].done,true);
  assert.equal(importedTask.updates[0].author,ids.member);
  assert.equal((await admin('/api/import',local)).activeEventId,imported.activeEventId);
  await changes.cancel();
  await managerChanges.cancel();
});
