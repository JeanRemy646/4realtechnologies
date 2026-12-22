-- Apply once in the Supabase SQL Editor, then add the admin user's UUID.
create extension if not exists pg_cron;

create table if not exists public.chat_admin_users (
    user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.chat_admin_users enable row level security;
revoke all on public.chat_admin_users from public, anon, authenticated;

create or replace function public.is_chat_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.chat_admin_users
        where user_id = (select auth.uid())
    );
$$;
grant execute on function public.is_chat_admin() to anon, authenticated;

create table if not exists public.chat_conversations (
    id uuid primary key default gen_random_uuid(),
    visitor_id uuid not null references auth.users(id) on delete cascade,
    visitor_name text not null default 'Visitor' check (char_length(visitor_name) <= 60),
    created_at timestamptz not null default now(),
    last_activity timestamptz not null default now()
);

create table if not exists public.chat_messages (
    id uuid primary key default gen_random_uuid(),
    conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
    sender_id uuid not null references auth.users(id) on delete cascade,
    body text not null check (char_length(body) between 1 and 2000),
    created_at timestamptz not null default now()
);

create index if not exists chat_conversations_last_activity_idx
    on public.chat_conversations (last_activity desc);
create index if not exists chat_messages_conversation_created_idx
    on public.chat_messages (conversation_id, created_at);

create table if not exists public.chat_admin_presence (
    id boolean primary key default true check (id),
    last_seen timestamptz not null default now()
);

create or replace function public.touch_chat_conversation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    update public.chat_conversations
    set last_activity = now()
    where id = new.conversation_id;
    return new;
end;
$$;

drop trigger if exists chat_message_touches_conversation on public.chat_messages;
create trigger chat_message_touches_conversation
after insert on public.chat_messages
for each row execute function public.touch_chat_conversation();

alter table public.chat_conversations enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_admin_presence enable row level security;

drop policy if exists "chat conversations visible to owner and admin" on public.chat_conversations;
create policy "chat conversations visible to owner and admin"
on public.chat_conversations for select to authenticated
using (public.is_chat_admin() or visitor_id = (select auth.uid()));

drop policy if exists "visitors can start conversations" on public.chat_conversations;
create policy "visitors can start conversations"
on public.chat_conversations for insert to authenticated
with check (not public.is_chat_admin() and visitor_id = (select auth.uid()));

drop policy if exists "admin can update conversations" on public.chat_conversations;
create policy "admin can update conversations"
on public.chat_conversations for update to authenticated
using (public.is_chat_admin())
with check (public.is_chat_admin());

drop policy if exists "chat messages visible to owner and admin" on public.chat_messages;
create policy "chat messages visible to owner and admin"
on public.chat_messages for select to authenticated
using (
    public.is_chat_admin()
    or exists (
        select 1
        from public.chat_conversations conversation
        where conversation.id = chat_messages.conversation_id
          and conversation.visitor_id = (select auth.uid())
    )
);

drop policy if exists "chat participants can send messages" on public.chat_messages;
create policy "chat participants can send messages"
on public.chat_messages for insert to authenticated
with check (
    sender_id = (select auth.uid())
    and (
        public.is_chat_admin()
        or exists (
            select 1
            from public.chat_conversations conversation
            where conversation.id = chat_messages.conversation_id
              and conversation.visitor_id = (select auth.uid())
        )
    )
);

drop policy if exists "visitors can view admin presence" on public.chat_admin_presence;
create policy "visitors can view admin presence"
on public.chat_admin_presence for select to authenticated
using (true);

drop policy if exists "admin can publish presence" on public.chat_admin_presence;
create policy "admin can publish presence"
on public.chat_admin_presence for insert to authenticated
with check (public.is_chat_admin());

drop policy if exists "admin can update presence" on public.chat_admin_presence;
create policy "admin can update presence"
on public.chat_admin_presence for update to authenticated
using (public.is_chat_admin())
with check (public.is_chat_admin());

grant select, insert, update on public.chat_conversations to authenticated;
grant select, insert on public.chat_messages to authenticated;
grant select, insert, update on public.chat_admin_presence to authenticated;

do $$
begin
    if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'chat_messages'
    ) then
        alter publication supabase_realtime add table public.chat_messages;
    end if;
    if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'chat_conversations'
    ) then
        alter publication supabase_realtime add table public.chat_conversations;
    end if;
end;
$$;

select cron.unschedule(jobid)
from cron.job
where jobname = 'portfolio-chat-cleanup';

select cron.schedule(
    'portfolio-chat-cleanup',
    '15 3 * * *',
    $job$delete from public.chat_conversations
         where last_activity < now() - interval '30 days';$job$
);
