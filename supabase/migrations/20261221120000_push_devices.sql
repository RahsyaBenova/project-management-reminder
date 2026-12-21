create table focus_event_kit.push_devices (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references focus_event_kit.people(id) on delete cascade,
  subject uuid not null references auth.users(id) on delete cascade,
  endpoint text unique not null,
  keys jsonb not null,
  enabled_at timestamptz not null default now(),
  test_at timestamptz
);
create table focus_event_kit.push_preferences (
  person_id uuid not null references focus_event_kit.people(id) on delete cascade,
  event_id uuid not null references focus_event_kit.events(id) on delete cascade,
  settings jsonb not null,
  primary key (person_id,event_id)
);
create table focus_event_kit.push_receipts (
  device_id uuid not null references focus_event_kit.push_devices(id) on delete cascade,
  message_id text not null,
  retry_at timestamptz,
  created_at timestamptz not null default now(),
  primary key(device_id,message_id)
);
create table focus_event_kit.push_ticks (
  token uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now()
);
do $$
declare relation text;
begin
  foreach relation in array array['push_devices','push_preferences','push_receipts','push_ticks'] loop
    execute format('alter table focus_event_kit.%I enable row level security',relation);
    execute format('revoke all on focus_event_kit.%I from public, anon, authenticated, service_role',relation);
    if exists(select 1 from pg_roles where rolname='focus_event_kit_backend') then
      execute format('create policy backend_push on focus_event_kit.%I to focus_event_kit_backend using (true) with check (true)',relation);
      execute format('grant select, delete on focus_event_kit.%I to focus_event_kit_backend',relation);
      if relation <> 'push_ticks' then
        execute format('grant insert, update on focus_event_kit.%I to focus_event_kit_backend',relation);
      end if;
    end if;
  end loop;
end $$;
