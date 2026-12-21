import { createPool, postgresStore } from '../postgres-store.mjs';
import { emailAuth } from '../supabase-auth.mjs';
import { createVercelHandler } from '../vercel-handler.mjs';

let handler;

export default {async fetch(request) {
  if (!handler) {
    const {EVENTS_DATABASE_URL,SUPABASE_DB_CA,SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY,FOCUS_OWNER_EMAIL} = process.env;
    if (!EVENTS_DATABASE_URL || !SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || !FOCUS_OWNER_EMAIL) {
      return Response.json({error:'Configure the event service in Vercel before signing in.'},
        {status:503,headers:{'Cache-Control':'no-store'}});
    }
    handler = createVercelHandler({
      vapid:process.env.EVENTS_VAPID ? JSON.parse(process.env.EVENTS_VAPID) : null,
      db:postgresStore(createPool(EVENTS_DATABASE_URL,SUPABASE_DB_CA)),
      auth:emailAuth(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY),
      ownerEmail:FOCUS_OWNER_EMAIL,
      secure:new URL(request.url).protocol === 'https:' || process.env.VERCEL_ENV === 'production'
    });
  }
  return handler.fetch(request);
}};
