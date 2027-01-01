-- Registre : base Supabase. À coller une seule fois dans Supabase › SQL Editor, puis « Run ».

-- 1. Une seule table : un enregistrement = une ligne (même principe que dans l'app)
create table if not exists public.items (
  user_id    uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  id         text        not null,
  data       jsonb,
  deleted    boolean     not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists items_user_updated on public.items (user_id, updated_at);

-- 2. Date de mise à jour fixée par le serveur (sert de repère de synchronisation)
create or replace function public.items_touch() returns trigger language plpgsql as $$
begin new.updated_at := clock_timestamp(); return new; end $$;
drop trigger if exists items_touch on public.items;
create trigger items_touch before insert or update on public.items
  for each row execute function public.items_touch();

-- 3. Sécurité : chaque ligne n'est visible et modifiable que par son propriétaire
alter table public.items enable row level security;
drop policy if exists "items: lire les siens" on public.items;
drop policy if exists "items: ajouter les siens" on public.items;
drop policy if exists "items: modifier les siens" on public.items;
drop policy if exists "items: supprimer les siens" on public.items;
create policy "items: lire les siens"      on public.items for select using (user_id = auth.uid());
create policy "items: ajouter les siens"   on public.items for insert with check (user_id = auth.uid());
create policy "items: modifier les siens"  on public.items for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "items: supprimer les siens" on public.items for delete using (user_id = auth.uid());

-- 3 bis. Droits d'accès à la table pour les comptes connectés (les règles ci-dessus filtrent ensuite par propriétaire)
grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.items to authenticated;

-- 4. Temps réel (les autres appareils reçoivent les changements en direct)
do $$ begin
  alter publication supabase_realtime add table public.items;
exception when duplicate_object then null; end $$;

-- 5. Photos : dossier privé, un sous-dossier par compte
insert into storage.buckets (id, name, public) values ('photos', 'photos', false)
  on conflict (id) do nothing;
drop policy if exists "photos: lire les siennes" on storage.objects;
drop policy if exists "photos: ajouter les siennes" on storage.objects;
drop policy if exists "photos: supprimer les siennes" on storage.objects;
create policy "photos: lire les siennes" on storage.objects for select
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "photos: ajouter les siennes" on storage.objects for insert
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "photos: supprimer les siennes" on storage.objects for delete
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
