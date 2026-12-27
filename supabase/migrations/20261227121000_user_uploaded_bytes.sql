-- Sum of the bytes a user has uploaded, derived from their upload scope
-- (uploads/<userId>/). Used by the per-user storage quota check.
create or replace function public.user_uploaded_bytes(p_user_id uuid)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(
    coalesce(
      nullif(f->>'size', '')::bigint,
      nullif(f->'metadata'->>'size', '')::bigint,
      0
    )
  ), 0)
  from public.library_items li,
       jsonb_array_elements(coalesce(li.audio_files, '[]'::jsonb)) f
  where coalesce(f->'metadata'->>'path', f->>'path', '')
        like '%uploads/' || p_user_id::text || '/%';
$$;

-- The service role calls this from the edge function (no RLS bypass needed on
-- the aggregate path); grants are kept explicit.
grant execute on function public.user_uploaded_bytes(uuid) to authenticated;
