-- Campaign no longer connects to Botdog (Olivier, 2026-12-28: "this is an independant platform").
-- The programs that copied from it are gone. Nothing already saved is deleted: the earlier campaigns,
-- their numbers and messages, and everyone who replied stay readable.
do $$ begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname='campaign-history';
  end if;
end $$;

-- The only function that read the key kept in Radar, then the ones that saved the copies.
drop function public.campaign_history_sources();
drop function public.campaign_history_list(uuid,jsonb,int);
drop function public.campaign_history_save(uuid,uuid,jsonb,jsonb);
drop function public.campaign_history_replies(uuid,jsonb);
drop function public.campaign_history_chats_due(uuid,int);
drop function public.campaign_history_chats_save(uuid,jsonb);
drop function if exists public.campaign_history_steps(uuid,uuid,jsonb);

-- Follow-ups stop handing out Botdog conversations. For someone still to follow up whose LinkedIn
-- conversation is not known, the rating run finds it (once a day at most, last 30 days).
do $$
declare p text[]; d text; begin
  foreach p slice 1 in array array[
    ['public.campaign_followups()','r.botdog_chat','null::text'],
    ['public.campaign_rating_next(timestamptz)','(r.interest is null or r.rated_at<p.at)','(r.interest is null or r.rated_at<p.at or p.chat is null)']] loop
    d:=pg_get_functiondef(p[1]::regprocedure);
    if array_length(string_to_array(d,p[2]),1)<>2 then raise exception '% changed',p[1]; end if;
    execute replace(d,p[2],p[3]);
  end loop;
end $$;
