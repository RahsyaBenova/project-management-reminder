import { createHash, randomBytes } from 'node:crypto';
import { createWorker, resolvePerson } from './sites-worker.mjs';
import { fail } from './event-service.mjs';
import { dispatchPush, pushRequest } from './push-service.mjs';

const prefix = '/events/api/';
const sessionAge = 8*3600;
const headers = {'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const hash = token => createHash('sha256').update(token).digest('hex');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json = (value,status = 200,cookie = null) =>
  Response.json(value,{status,headers:{...headers,...(cookie ? {'Set-Cookie':cookie} : {})}});
const first = (db,sql,...values) => db.prepare(sql).bind(...values).first();
const run = (db,sql,...values) => db.prepare(sql).bind(...values).run();
const emailValue = value => {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400,'Enter a valid email address.');
  return email;
};

async function authBody(request) {
  if (request.headers.get('Origin') !== new URL(request.url).origin ||
    request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') fail(403,'Use the app to submit this request.');
  const reader = request.body?.getReader();
  if (!reader) fail(400,'Invalid sign-in request.');
  const decoder = new TextDecoder();
  let size = 0, input = '';
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 4096) {await reader.cancel(); fail(413,'Request is too large.');}
    input += decoder.decode(value,{stream:true});
  }
  let body;
  try {body = JSON.parse(input + decoder.decode());} catch {fail(400,'Invalid sign-in request.');}
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400,'Invalid sign-in request.');
  return body;
}

export function createVercelHandler({db,auth,ownerEmail,secure = true,vapid = null}) {
  const owner = ownerEmail ? emailValue(ownerEmail) : '';
  const cookieName = secure ? '__Host-focus_kit' : 'focus_kit';
  const verifierName = cookieName + '_pkce';
  const makeCookie = (name,value,age) => `${name}=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  const cookie = (value,age) => makeCookie(cookieName,value,age);
  const readCookie = (request,name) =>
    request.headers.get('Cookie')?.split(/;\s*/).find(part => part.startsWith(name+'='))?.slice(name.length+1);
  const session = token => token
    ? first(db,`select people.* from sessions join people on people.id=sessions.person_id
        where token_hash=? and expires_at>now() and people.subject=sessions.auth_subject`,hash(token))
    : null;
  const dropSession = token => token && run(db,'delete from sessions where token_hash=?',hash(token));
  const isRegistered = async email => email === owner || Boolean(await first(db,'select id from people where email=?',email));
  async function createSession(visitor,oldToken) {
    const person = await resolvePerson(db,visitor,owner);
    if (!person) fail(403,'Ask an Admin to check your team access.');
    const token = randomBytes(32).toString('hex');
    await dropSession(oldToken);
    await db.batch([
      db.prepare('delete from sessions where expires_at<=now()').bind(),
      db.prepare('insert into sessions(token_hash,person_id,auth_subject,expires_at) values(?,?,?,?)')
        .bind(hash(token),person.id,visitor.subject,new Date(Date.now()+sessionAge*1000).toISOString())
    ]);
    return cookie(token,sessionAge);
  }

  return {async fetch(request) {
    try {
      const url = new URL(request.url);
      const path = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : url.searchParams.get('kit_route') || '';
      if (request.method === 'POST' && path === 'push-dispatch') {
        const ticket = request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9-]+)$/i)?.[1];
        return json(await dispatchPush(db,ticket,vapid));
      }
      const previous = readCookie(request,cookieName);
      const token = /^[0-9a-f]{64}$/.test(previous || '') ? previous : null;
      if (request.method === 'POST' && path === 'email-password') {
        const {email:input,password} = await authBody(request);
        const email = emailValue(input);
        if (typeof password !== 'string' || password.length < 1 || password.length > 256 || !await isRegistered(email)) {
          fail(401,'Email or password is incorrect.');
        }
        const visitor = await auth.verifyPassword(email,password);
        if (!visitor || visitor.email !== email || !uuid.test(visitor.subject)) fail(401,'Email or password is incorrect.');
        const response = json({emailOtp:true,signedIn:true},200,await createSession(visitor,token));
        response.headers.append('Set-Cookie',makeCookie(verifierName,'',0));
        return response;
      }
      if (request.method === 'POST' && path === 'otp-request') {
        const {email:input} = await authBody(request);
        const email = emailValue(input);
        const verifier = randomBytes(32).toString('base64url');
        if (await isRegistered(email)) {
          const challenge = createHash('sha256').update(verifier).digest('base64url');
          const redirectTo = new URL(prefix + 'email-callback',url.origin).href;
          await auth.requestCode(email,{challenge,redirectTo});
        }
        return json({otpSent:true},200,makeCookie(verifierName,verifier,15*60));
      }
      if (request.method === 'GET' && path === 'email-callback') {
        const code = url.searchParams.get('code') || '';
        const verifier = readCookie(request,verifierName) || '';
        const redirect = new Headers({...headers,Location:'/events?login_error=1','Referrer-Policy':'no-referrer'});
        if (!uuid.test(code) || !/^[A-Za-z0-9_-]{43}$/.test(verifier)) return new Response(null,{status:303,headers:redirect});
        const visitor = await auth.exchangeLink(code,verifier);
        if (!visitor || !uuid.test(visitor.subject) || !await isRegistered(visitor.email)) return new Response(null,{status:303,headers:redirect});
        redirect.append('Set-Cookie',makeCookie(verifierName,'',0));
        redirect.append('Set-Cookie',await createSession(visitor,token));
        redirect.set('Location','/events');
        return new Response(null,{status:303,headers:redirect});
      }
      if (request.method === 'POST' && path === 'otp-verify') {
        const {email:input,code} = await authBody(request);
        const email = emailValue(input);
        if (!await isRegistered(email) || typeof code !== 'string' || !/^\d{6,10}$/.test(code)) fail(401,'The code is invalid or expired.');
        const visitor = await auth.verifyCode(email,code);
        if (!visitor || visitor.email !== email || !uuid.test(visitor.subject)) fail(401,'The code is invalid or expired.');
        const response = json({emailOtp:true,signedIn:true},200,await createSession(visitor,token));
        response.headers.append('Set-Cookie',makeCookie(verifierName,'',0));
        return response;
      }
      if (request.method === 'POST' && path === 'logout') {
        const input = await authBody(request);
        if (input.endpoint && token) {
          const owner = await session(token);
          if (owner) await pushRequest(db,owner,{action:'disable',endpoint:input.endpoint});
        }
        await dropSession(token);
        return json({emailOtp:true,signedIn:false},200,cookie('',0));
      }
      const actor = await session(token);
      if (request.method === 'GET' && path === 'session') return json({emailOtp:true,signedIn:Boolean(actor)});
      if (!actor) fail(401,'Sign in to continue.');
      if (request.method === 'POST' && path === 'push') {
        return json(await pushRequest(db,actor,await authBody(request),vapid?.publicKey));
      }
      if (!/^(?:state|events|people|import|events\/[0-9a-f-]+\/command)$/.test(path)) fail(404,'Page unavailable.');
      if (path.endsWith('/command') && !uuid.test(path.split('/')[1])) fail(404,'Event unavailable.');
      const event = url.searchParams.get('event');
      if (event && !uuid.test(event)) url.searchParams.delete('event');
      url.pathname = '/api/' + path;
      url.searchParams.delete('kit_route');
      // This host only accepts identities from its own opaque session cookie.
      const worker = createWorker({}, {authenticate:() => actor});
      return await worker.fetch(new Request(url,request),{DB:db});
    } catch (error) {
      if (!error.status) console.error(error.code || error.name);
      return json({error:error.status ? error.message : 'The event service is unavailable.'},error.status || 500);
    }
  }};
}
