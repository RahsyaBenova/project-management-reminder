create schema if not exists focus_event_kit;
revoke all on schema focus_event_kit from public, anon, authenticated, service_role;

create table if not exists focus_event_kit.people (
  id uuid primary key,
  name text not null,
  email text not null unique,
  division text not null,
  access text not null check (access in ('admin', 'it', 'member')),
  subject uuid unique references auth.users(id) on delete set null
);

create table if not exists focus_event_kit.events (
  id uuid primary key,
  revision uuid not null,
  state text not null,
  reminder_date text,
  import_id text unique
);

create table if not exists focus_event_kit.undo (
  person_id uuid not null references focus_event_kit.people(id) on delete cascade,
  event_id uuid not null references focus_event_kit.events(id) on delete cascade,
  revision uuid not null,
  before_state text not null,
  primary key (person_id, event_id)
);

create table if not exists focus_event_kit.sessions (
  token_hash text primary key,
  person_id uuid not null references focus_event_kit.people(id) on delete cascade,
  auth_subject uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null
);

create index if not exists focus_kit_sessions_expiry on focus_event_kit.sessions(expires_at);

alter table focus_event_kit.people enable row level security;
alter table focus_event_kit.events enable row level security;
alter table focus_event_kit.undo enable row level security;
alter table focus_event_kit.sessions enable row level security;

revoke all on all tables in schema focus_event_kit from public, anon, authenticated, service_role;
