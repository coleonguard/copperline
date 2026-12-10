-- Copperline workspace directory on Postgres (Supabase). Not used yet: the studio runs the file driver
-- (<home>/workspace.json). A "postgres" WorkspaceStore driver will read and write these tables and must pass
-- packages/workspace/test/contract.ts, so the studio behaves the same whichever driver holds the directory.
--
-- What lives here: the directory (which projects a person has, their names, sources, what they opened). What
-- does not: design files (they stay in each project's git repository), check evidence and history (they stay in
-- the repository's copperline/ folder and cache). Alarm or safety decisions never depend on this database.
--
-- Owner: auth.uid() of the signed-in Supabase user. (A local studio's owner, 'local', stays in its file driver.)
-- Checked on PostgreSQL 17 with a stub auth schema: re-runnable; owners see only their rows; RLS refuses rows
-- for another owner; a duplicate source and a malformed id are refused.

create table if not exists public.projects (
  owner        uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id           text        not null check (id ~ '^[a-z0-9-]{1,64}$'),           -- slug, unique per owner (ProjectRecord.id)
  name         text        not null check (length(btrim(name)) between 1 and 80),
  description  text        check (description is null or length(description) <= 500),
  -- ProjectSource: {"kind":"local","dir":"/abs/path"} or {"kind":"git","url":"https://...","branch":"main"}.
  source       jsonb       not null check (source->>'kind' in ('local', 'git')),
  pinned       boolean     not null default false,
  created_ms   bigint      not null,
  updated_ms   bigint      not null,
  opened_ms    bigint,
  primary key (owner, id)
);

-- The same files can be one project per owner (FileWorkspaceStore refuses a duplicate source).
create unique index if not exists projects_owner_source on public.projects (owner, source);
-- list(owner) sorts by most recently opened, then updated.
create index if not exists projects_owner_recent on public.projects (owner, coalesce(opened_ms, updated_ms) desc);

-- ProjectRecord.boards_opened: when each board of a project was last opened.
create table if not exists public.board_visits (
  owner       uuid   not null default auth.uid(),
  project_id  text   not null,
  board_id    text   not null check (board_id ~ '^[a-z0-9-]{1,64}$'),
  opened_ms   bigint not null,
  primary key (owner, project_id, board_id),
  foreign key (owner, project_id) references public.projects (owner, id) on delete cascade on update cascade
);

-- Row-level security: a person sees and changes only their own rows. The service role (the studio's server
-- when it acts for a user) bypasses RLS and must filter by owner itself, as the WorkspaceStore interface does.
alter table public.projects enable row level security;
alter table public.board_visits enable row level security;

drop policy if exists projects_own on public.projects;
create policy projects_own on public.projects
  for all using (owner = auth.uid()) with check (owner = auth.uid());

drop policy if exists board_visits_own on public.board_visits;
create policy board_visits_own on public.board_visits
  for all using (owner = auth.uid()) with check (owner = auth.uid());

-- opened(owner, id, board, at_ms) is one statement pair; the driver runs it in a transaction:
--   update public.projects set opened_ms = $4 where owner = $1 and id = $2;
--   insert into public.board_visits (owner, project_id, board_id, opened_ms) values ($1, $2, $3, $4)
--     on conflict (owner, project_id, board_id) do update set opened_ms = excluded.opened_ms;
