-- ============================================================================
-- Caseleaf AI — Fresh Supabase Database & Storage Setup (PostgreSQL + pgvector)
-- ============================================================================
-- Run this script once in the Supabase SQL Editor on a fresh project.
-- Idempotent: safe to re-run when updating an empty or matching schema.
-- After running:
--   1. In Authentication -> URL Configuration, set your Site URL and Redirect URLs.
--   2. Set the four environment variables in Vercel (exact order):
--        NEXT_PUBLIC_SUPABASE_URL
--        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
--        SUPABASE_SECRET_KEY
--        GEMINI_API_KEY
-- ============================================================================

-- 1. Required extensions
create extension if not exists "pgcrypto";
create extension if not exists "vector";

-- 2. User profiles (mirrors auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text not null default '',
  role text not null default 'researcher' check (role in ('lawyer', 'student', 'researcher', 'admin')),
  preferred_language text not null default 'English' check (preferred_language in ('English', 'Hindi', 'Hinglish')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Cases / Matters (strict tenant isolation boundary)
create table if not exists public.cases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  reference_code text not null default '',
  jurisdiction text not null default 'India — Central',
  court_or_forum text not null default '',
  case_type text not null default 'Commercial',
  description text not null default '',
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.case_members (
  case_id uuid not null references public.cases(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  member_role text not null default 'viewer' check (member_role in ('owner', 'editor', 'viewer')),
  added_at timestamptz not null default now(),
  primary key (case_id, user_id)
);

-- 4. Collections inside a case
create table if not exists public.collections (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  name text not null,
  description text not null default '',
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- 5. Knowledge base documents & version history
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  collection_id uuid references public.collections(id) on delete set null,
  uploaded_by uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  original_filename text not null,
  storage_path text not null,
  mime_type text not null,
  file_size_bytes bigint not null check (file_size_bytes >= 0 and file_size_bytes <= 26214400),
  content_hash text not null default '',
  doc_kind text not null default 'case_record' check (doc_kind in (
    'agreement', 'legislation', 'judgment', 'case_record',
    'correspondence', 'invoice', 'spreadsheet', 'web', 'media', 'note'
  )),
  jurisdiction text not null default 'India — Central',
  document_date date,
  tags text[] not null default '{}',
  current_version integer not null default 1,
  page_count integer not null default 0,
  status text not null default 'queued' check (status in (
    'queued', 'extracting', 'cleaning', 'indexing', 'ready', 'failed', 'disabled'
  )),
  progress_pct integer not null default 0 check (progress_pct between 0 and 100),
  last_error text,
  is_disabled boolean not null default false,
  is_selected boolean not null default true,
  has_uncertainty_flags boolean not null default false,
  uncertainty_notes text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_documents_case_status on public.documents (case_id, status, is_disabled);
create index if not exists idx_documents_hash on public.documents (case_id, content_hash);

create table if not exists public.document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  version_number integer not null,
  storage_path text not null,
  note text not null default '',
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (document_id, version_number)
);

-- 6. Page-level storage: raw OCR & cleaned text kept strictly separate
create table if not exists public.document_pages (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  version_number integer not null default 1,
  page_number integer not null,
  raw_text text not null default '',
  cleaned_text text not null default '',
  ocr_source text not null default 'native' check (ocr_source in ('native', 'gemini_vision', 'manual_correction', 'transcript')),
  quality_score numeric(4,3) not null default 1.000,
  has_precise_coords boolean not null default false,
  bounding_boxes jsonb not null default '[]'::jsonb,
  uncertainty_flags jsonb not null default '[]'::jsonb,
  suppressed_noise text[] not null default '{}',
  media_start_sec numeric(10,2),
  media_end_sec numeric(10,2),
  created_at timestamptz not null default now(),
  unique (document_id, version_number, page_number)
);

-- 7. Indexed chunks for hybrid semantic + keyword retrieval (pgvector + FTS)
create table if not exists public.document_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  version_number integer not null default 1,
  page_number integer not null default 1,
  chunk_index integer not null,
  doc_kind text not null default 'case_record',
  jurisdiction text not null default 'India — Central',
  document_date date,
  clause_ref text not null default '',
  is_proviso_or_exception boolean not null default false,
  has_negation boolean not null default false,
  start_offset integer not null default 0,
  end_offset integer not null default 0,
  media_timestamp text,
  content text not null,
  context_window text not null default '',
  embedding vector(768),
  fts tsvector generated always as (to_tsvector('english', coalesce(clause_ref, '') || ' ' || content)) stored,
  created_at timestamptz not null default now()
);

create index if not exists idx_chunks_case_doc on public.document_chunks (case_id, document_id, version_number);
create index if not exists idx_chunks_fts on public.document_chunks using gin (fts);
create index if not exists idx_chunks_embedding on public.document_chunks using hnsw (embedding vector_cosine_ops);

-- 8. Persistent, resumable ingestion job queue
create table if not exists public.ingestion_jobs (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  job_type text not null default 'ingest' check (job_type in ('ingest', 'reprocess', 'embed_batch', 'web_refresh')),
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed', 'cancelled')),
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  cursor_offset integer not null default 0,
  batch_size integer not null default 3,
  total_items integer not null default 0,
  processed_items integer not null default 0,
  last_error text,
  next_run_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_jobs_pending on public.ingestion_jobs (status, next_run_at);

-- 9. Research chat threads, messages, verified citations, saved answers
create table if not exists public.chat_threads (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null default 'New Research',
  mode text not null default 'research',
  language text not null default 'English' check (language in ('English', 'Hindi', 'Hinglish')),
  selected_document_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.chat_threads(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  summary_lead text not null default '',
  findings jsonb not null default '[]'::jsonb,
  gaps jsonb not null default '[]'::jsonb,
  contrary_notes jsonb not null default '[]'::jsonb,
  provider text not null default 'local' check (provider in ('gemini', 'local')),
  model_used text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.citations (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  chunk_id uuid references public.document_chunks(id) on delete set null,
  evidence_label text not null,
  version_number integer not null default 1,
  page_number integer not null default 1,
  start_offset integer not null default 0,
  end_offset integer not null default 0,
  media_timestamp text,
  quote text not null,
  claim_text text not null,
  claim_type text not null default 'fact',
  verified boolean not null default false,
  precision_note text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.saved_answers (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  message_id uuid references public.chat_messages(id) on delete set null,
  title text not null,
  content text not null,
  tags text[] not null default '{}',
  citations_json jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- 10. Authorised Website Sources & Snapshot Versioning
create table if not exists public.web_sources (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  url text not null,
  title text not null default '',
  source_kind text not null default 'page' check (source_kind in ('page', 'sitemap')),
  refresh_schedule text not null default 'manual' check (refresh_schedule in ('manual', 'daily', 'weekly', 'monthly')),
  approval_status text not null default 'approved' check (approval_status in ('pending', 'approved', 'rejected')),
  latest_version integer not null default 1,
  last_fetched_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);

create table if not exists public.web_snapshots (
  id uuid primary key default gen_random_uuid(),
  web_source_id uuid not null references public.web_sources(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  version_number integer not null,
  content_hash text not null,
  extracted_text text not null,
  approval_status text not null default 'pending' check (approval_status in ('pending', 'approved', 'rejected')),
  fetched_at timestamptz not null default now(),
  unique (web_source_id, version_number)
);

-- 11. Custom Research Templates & Reports
create table if not exists public.custom_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  description text not null default '',
  instructions text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.research_reports (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  report_type text not null,
  content_markdown text not null,
  citations_json jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- 12. User-scoped model & workspace settings (NEVER store secrets here)
create table if not exists public.app_settings (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  selected_gemini_model text not null default 'gemini-helium',
  use_local_search_only boolean not null default false,
  preferred_language text not null default 'English' check (preferred_language in ('English', 'Hindi', 'Hinglish')),
  updated_at timestamptz not null default now()
);

-- 13. Helper function for case membership checks in RLS
create or replace function public.is_case_member(target_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.case_members cm
    where cm.case_id = target_case_id
      and cm.user_id = auth.uid()
  );
$$;

-- 14. Auto-create profile & owner membership triggers
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, coalesce(new.email, ''), coalesce(new.raw_user_meta_data->>'full_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.handle_new_case()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.case_members (case_id, user_id, member_role)
  values (new.id, new.owner_id, 'owner')
  on conflict (case_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_case_created on public.cases;
create trigger on_case_created
  after insert on public.cases
  for each row execute function public.handle_new_case();

-- 15. Enable Row-Level Security (RLS) on ALL tables
alter table public.profiles enable row level security;
alter table public.cases enable row level security;
alter table public.case_members enable row level security;
alter table public.collections enable row level security;
alter table public.documents enable row level security;
alter table public.document_versions enable row level security;
alter table public.document_pages enable row level security;
alter table public.document_chunks enable row level security;
alter table public.ingestion_jobs enable row level security;
alter table public.chat_threads enable row level security;
alter table public.chat_messages enable row level security;
alter table public.citations enable row level security;
alter table public.saved_answers enable row level security;
alter table public.web_sources enable row level security;
alter table public.web_snapshots enable row level security;
alter table public.custom_templates enable row level security;
alter table public.research_reports enable row level security;
alter table public.app_settings enable row level security;

-- Profiles policies
create policy "Users view own profile" on public.profiles
  for select using (auth.uid() = id);
create policy "Users update own profile" on public.profiles
  for update using (auth.uid() = id);

-- Cases policies
create policy "Members view cases" on public.cases
  for select using (public.is_case_member(id));
create policy "Owners create cases" on public.cases
  for insert with check (auth.uid() = owner_id);
create policy "Owners update cases" on public.cases
  for update using (auth.uid() = owner_id);
create policy "Owners delete cases" on public.cases
  for delete using (auth.uid() = owner_id);

-- Case members policies
create policy "Members view case roster" on public.case_members
  for select using (public.is_case_member(case_id));
create policy "Case owners manage roster" on public.case_members
  for all using (
    exists (
      select 1 from public.cases c
      where c.id = case_id and c.owner_id = auth.uid()
    )
  );

-- Case-scoped data policies
create policy "Members access collections" on public.collections
  for all using (public.is_case_member(case_id))
  with check (public.is_case_member(case_id));

create policy "Members access documents" on public.documents
  for all using (public.is_case_member(case_id))
  with check (public.is_case_member(case_id));

create policy "Members access document versions" on public.document_versions
  for all using (
    exists (select 1 from public.documents d where d.id = document_id and public.is_case_member(d.case_id))
  );

create policy "Members access document pages" on public.document_pages
  for all using (public.is_case_member(case_id))
  with check (public.is_case_member(case_id));

create policy "Members access document chunks" on public.document_chunks
  for all using (public.is_case_member(case_id))
  with check (public.is_case_member(case_id));

create policy "Members access ingestion jobs" on public.ingestion_jobs
  for all using (public.is_case_member(case_id))
  with check (public.is_case_member(case_id));

create policy "Members access own chat threads" on public.chat_threads
  for all using (public.is_case_member(case_id) and auth.uid() = user_id)
  with check (public.is_case_member(case_id) and auth.uid() = user_id);

create policy "Members access own chat messages" on public.chat_messages
  for all using (public.is_case_member(case_id) and auth.uid() = user_id)
  with check (public.is_case_member(case_id) and auth.uid() = user_id);

create policy "Members access citations in own threads" on public.citations
  for all using (
    public.is_case_member(case_id) and exists (
      select 1 from public.chat_messages m
      where m.id = message_id and m.user_id = auth.uid()
    )
  );

create policy "Users manage own saved answers" on public.saved_answers
  for all using (public.is_case_member(case_id) and auth.uid() = user_id)
  with check (public.is_case_member(case_id) and auth.uid() = user_id);

create policy "Members access web sources" on public.web_sources
  for all using (public.is_case_member(case_id))
  with check (public.is_case_member(case_id));

create policy "Members access web snapshots" on public.web_snapshots
  for all using (public.is_case_member(case_id))
  with check (public.is_case_member(case_id));

create policy "Users manage own templates" on public.custom_templates
  for all using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users manage own reports" on public.research_reports
  for all using (public.is_case_member(case_id) and auth.uid() = user_id)
  with check (public.is_case_member(case_id) and auth.uid() = user_id);

create policy "Users manage own settings" on public.app_settings
  for all using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 16. Hybrid semantic + keyword retrieval RPC (pre-filtered by permissions, matter, sources, jurisdiction, dates)
create or replace function public.match_document_chunks(
  target_case_id uuid,
  query_text text,
  query_embedding vector(768) default null,
  filter_document_ids uuid[] default null,
  filter_jurisdiction text default null,
  date_from date default null,
  date_to date default null,
  match_count integer default 12
)
returns table (
  chunk_id uuid,
  document_id uuid,
  document_title text,
  version_number integer,
  page_number integer,
  clause_ref text,
  is_proviso_or_exception boolean,
  has_negation boolean,
  start_offset integer,
  end_offset integer,
  media_timestamp text,
  content text,
  context_window text,
  combined_score double precision
)
language sql
stable
as $$
  with permitted as (
    select c.*, d.title as document_title
    from public.document_chunks c
    join public.documents d on d.id = c.document_id
    where c.case_id = target_case_id
      and public.is_case_member(target_case_id)
      and d.status = 'ready'
      and d.is_disabled = false
      and c.version_number = d.current_version
      and (filter_document_ids is null or cardinality(filter_document_ids) = 0 or c.document_id = any(filter_document_ids))
      and (filter_jurisdiction is null or c.jurisdiction = filter_jurisdiction)
      and (date_from is null or c.document_date >= date_from)
      and (date_to is null or c.document_date <= date_to)
  )
  select
    p.id as chunk_id,
    p.document_id,
    p.document_title,
    p.version_number,
    p.page_number,
    p.clause_ref,
    p.is_proviso_or_exception,
    p.has_negation,
    p.start_offset,
    p.end_offset,
    p.media_timestamp,
    p.content,
    p.context_window,
    (
      coalesce(case when query_embedding is not null and p.embedding is not null
        then (1 - (p.embedding <=> query_embedding)) * 0.65 else 0 end, 0)
      + coalesce(ts_rank_cd(p.fts, plainto_tsquery('english', query_text)) * 0.35, 0)
      + case when p.is_proviso_or_exception then 0.05 else 0 end
    ) as combined_score
  from permitted p
  order by combined_score desc, p.document_id, p.chunk_index
  limit greatest(1, least(match_count, 50));
$$;

-- 17. Private Storage bucket & RLS policies (expiring signed URLs only)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'caseleaf-documents',
  'caseleaf-documents',
  false,
  26214400,
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain',
    'text/markdown',
    'text/csv',
    'image/png',
    'image/jpeg',
    'image/webp',
    'audio/mpeg',
    'audio/wav',
    'audio/webm',
    'video/mp4',
    'video/webm'
  ]
)
on conflict (id) do nothing;

create policy "Members read case storage objects" on storage.objects
  for select using (
    bucket_id = 'caseleaf-documents'
    and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
    and public.is_case_member(((storage.foldername(name))[1])::uuid)
  );

create policy "Members upload case storage objects" on storage.objects
  for insert with check (
    bucket_id = 'caseleaf-documents'
    and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
    and public.is_case_member(((storage.foldername(name))[1])::uuid)
  );

create policy "Members delete case storage objects" on storage.objects
  for delete using (
    bucket_id = 'caseleaf-documents'
    and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
    and public.is_case_member(((storage.foldername(name))[1])::uuid)
  );
