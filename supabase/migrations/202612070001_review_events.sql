create table public.review_events (
  id bigint generated always as identity primary key,
  reviewer_id uuid not null references auth.users (id) on delete cascade,
  request_id uuid not null,
  item_id text not null check (char_length(item_id) between 1 and 2048),
  choice text check (choice in ('Bad', 'Average', 'Good', 'Skip')),
  reason text not null default '' check (char_length(reason) <= 240),
  created_at timestamptz not null default now(),
  unique (reviewer_id, request_id)
);

create index review_events_reviewer_order on public.review_events (reviewer_id, id);
create index review_events_reviewer_item on public.review_events (reviewer_id, item_id, id desc);
alter table public.review_events enable row level security;
revoke all on public.review_events from anon, authenticated;
grant select on public.review_events to authenticated;
create policy "Reviewers see only their own history" on public.review_events
  for select to authenticated using ((select auth.uid()) = reviewer_id);

create function public.save_review(
  p_request_id uuid, p_item_id text, p_choice text, p_reason text, p_previous_id bigint
) returns public.review_events
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  previous_id bigint;
  review public.review_events;
begin
  if actor is null then raise exception 'Sign in first'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text, 0));
  select * into review from public.review_events
    where reviewer_id = actor and request_id = p_request_id;
  if found then return review; end if;
  select id into previous_id from public.review_events
    where reviewer_id = actor and item_id = p_item_id order by id desc limit 1;
  if previous_id is distinct from p_previous_id then
    raise sqlstate 'PT409' using message = 'This item changed on another device.';
  end if;
  insert into public.review_events (reviewer_id, request_id, item_id, choice, reason)
    values (actor, p_request_id, p_item_id, p_choice, coalesce(p_reason, ''))
    returning * into review;
  return review;
end;
$$;

revoke all on function public.save_review(uuid, text, text, text, bigint) from public, anon;
grant execute on function public.save_review(uuid, text, text, text, bigint) to authenticated;
