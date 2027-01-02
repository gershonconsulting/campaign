# STATUS — campaign.gershon.ai
Last updated: 2027-01-02

## Guided start for new users (2027-01-01, Olivier: "We collect two main information Linkedin profile and company website at first and our AI should do the help") ✅ live 2027-01-01 (PR #62), each account's own report: see below
- `#onboarding` (`src/Onboarding.tsx`, rules in `src/onboarding.ts`), order set by Olivier: profile and website; customers from Sales
  Navigator leads; Knowledge from the website; signals; Radar, report emails and people with access. Each step is red, orange or green.
- `campaign-onboarding` reads the website (6 public pages at most, private addresses refused), the user's own profile, lead lists and up to
  200 leads. Of a lead only job, industry, size and country leave the server. 20 reads a day per account. Sends nothing.
- `campaign-writer`: new `draft-personas` and `suggest-signals`. Everything is a proposal: the user adds, corrects, confirms. Filled
  sections are never replaced, so accounts prepared by Gershon keep their Knowledge and campaigns.
- Reports: `settings.reportEmails` (5 at most). Each account gets only its own numbers, once a campaign of its own is on the sending engine.
  The report of all accounts still goes to Gershon only (`campaign_report_targets`, `campaign_engine_report()`); `campaign_account_report(day, workspace)` is the same report
  for one account. Migration 202701010040 only adds. A change to one report must be made to both.
- ❌ to install: migration 202701010040, then `campaign-daily-report`. Everything else is live, "Create from a description" too.
- ✅ Run live on Gershon's own account 2027-01-01: website, profile, lead lists, 200 saved leads, AI personas and AI signals.
- ❌ Not run live yet: a value proposition drafted from a website for an empty account, and a new user's first sign-in.

## The dashboard standard for every platform (2027-01-01, Olivier: "should be the norm for ALL dashboard of ALL our platform dashboards and summaries")
- `docs/dashboard-standard/`: the rules and the master copy of `ga-dash.js`, used by 12 platforms. Nothing changes on campaign.gershon.ai itself.

## Three coloured sections on a campaign page (2027-01-01, Olivier: "great sections in 3 colors (the same)") ✅ live 2027-01-01 (PR #60)
- Nothing (red), Sent (orange), Replied (green): a moving number, its share, and a click lists those people. Site only, no migration.
- Colours come from the shared scale (`src/tone.ts`, `--bad`, `--near`, `--good`). `src/motion.ts` moves numbers.

## Invitations from the Admin page (2027-01-01, Olivier: "Missing the Send an invitation option", "Don't just display things, always offer an option to click on something to do something") ✅ live 2027-01-01 (PR #58)
- "Send invitation" on each person who has not signed in, and "Send an invitation" for a new person in an existing or new account.
  The message (English or French) is shown first and can be changed; nothing leaves before Send is pressed.
- `campaign-invite` sends it through Resend from campaign@gershon.ai, answers go to Olivier. It runs as the signed-in person: the
  database refuses anyone who is not in `platform_admins`. Same window, second click: no second email. Needs `RESEND_API_KEY`;
  without it the page says so and offers Copy.
- `campaign_team.invite_sent_at` = the email provider accepted it. Invitations sent by hand are not known.
- Clicking an account opens its people and campaigns with their messages. A new account starts with sending stopped.
- Standing rule for every page: what is shown should lead to something to do.
- Install: migration 202701010002, function `campaign-invite`, then the site.

## Real messages on campaign pages (2027-01-01, Olivier: "the messages are not correct and the drip messages are not displayed"; "always offer an option to click on something to do something") ✅ live 2027-01-01 (PR #57)
- When people have their own text, "Messages in this campaign" shows what each person receives (Previous / Next person) and
  the general text is folded under it. Without personal texts nothing changes.
- A campaign with a single message says it has no follow-up message.
- "Edit this message" changes one person's text until it goes out (`campaign_person_text`); refused once sent, being sent or stopped.
  It never sends, resumes or reschedules. The text shared by everyone still cannot change after the start.
- "Everyone in this campaign" gives each person one status: Nothing (red), Sent (orange: an invitation or a message went out),
  Replied (green). Click a status to list only those people. The stage and the reason of a failure stay under it.
- Install: migration 202701010010, then the site. Without the migration the texts show and the Edit button stays hidden.

## Admin page (2027-01-01, Olivier: "an Admin section where I can see our current users", "With the number of campaigns in place, running and some stats") ✅ live 2027-01-01 (PR #56)
- Manage > Admin (`src/Admin.tsx`, rules in `src/admin.ts`): every account with its campaigns, running ones and results, and every
  user with account, access, sign-in and LinkedIn connection. Read only.
- Opens only for the logins in `campaign_engine.platform_admins`. A role inside a workspace, even owner, never opens it. The menu
  asks `campaign_is_admin()`; `campaign_admin_accounts()` checks again. Invitation codes are never returned.
- Counts only what Campaign sent: no earlier campaigns, no hidden ones. Owner logins with the same name show as one person.

## Campaigns from a description (2026-12-26, asked by Olivier) ✅ merged and tested, ❌ not switched on
- Until the writer has its key, Create campaign keeps opening the templates (`writerReady` in `src/store.ts`), so the site
  can be published at any time. Once it answers, Create campaign opens `#campaigns/new`: the user describes the campaign; `campaign-writer` (`plan-campaign`) drafts
  the audience, a Sales Navigator search and the messages. The user corrects and approves; that creates a draft and
  connects the search as its prospect list. Starting stays a separate step. Templates are still one click away.
- The writer returns names only. `src/plan.ts` turns them into LinkedIn's ids (`src/salesNavigatorIds.ts`) and the
  address; what has no id is shown as "not in the search", never guessed. Cities and states are not covered.
- The approved description is the campaign's target (`brief.audience`): no ideal customer is needed. The value
  proposition must still be confirmed before starting, in the app and on the server.
- Search results carry no company name, so these messages use `{{firstName | there}}` only.
- ❌ To switch on: Olivier adds `ANTHROPIC_API_KEY` to the function secrets, then campaign-writer and campaign-api
  (same commit), then the site.
- ❌ Never run yet: the real Claude API (`ANTHROPIC_API_KEY`) and a real Sales Navigator search through Unipile.

## Invitations: used and maximum (2027-01-01, Olivier: "show % of max possibilities. How many invitations can we do per day per week per month based on the profile, and how many we did for the period") ✅ database installed 2027-01-01, site published from PR #59
- Dashboard: today, last 7 and last 30 days per LinkedIn account (`src/InviteUsage.tsx`, rules in `src/inviteUsage.ts`). Same figures per
  account on the Admin page. Counts only what Campaign sent (`sender_daily_counters`); no LinkedIn call.
- Maximums are estimates, LinkedIn publishes none: Sales Navigator or Recruiter 40 a day, 200 a week; Premium or Free 20 and 100.
  A month is four weeks: no monthly limit is known. Rolling days, like LinkedIn's week.
- Subscription: what the user picked on the Dashboard (`settings.linkedinPlans`), else Sales Navigator once a Signals search answered,
  else unknown with the lower figures. Campaign's own ceiling stays 25 a day (database check).
- Install: migration 202701010020, then the site.

## One colour scale and moving graphs (2027-01-01, Olivier: "red not good, orange almost ok, green ok", "stunning interactive graphs, make them move") ✅ live 2027-01-01 (PR 61)
- Scale in `src/tone.ts`, colours `--good`, `--near`, `--bad` in style.css: green from the target, orange from half of it, red under that, no
  colour below 20 sends. Proposed targets: 30% accepted, 10% replies per message, 80% of LinkedIn's room used (over the maximum is red).
- Used on Dashboard, Summary, Personas, Reports, Admin and the campaign table. Red, orange and green no longer mean anything else in
  graphs: invitations, messages and replies are sky, blue and violet.
- `src/Graphs.tsx`: dials, daily columns, numbers that count up. All of it stands still with "reduce motion".
- Migration 202701010030 installed (30 days per account).

## Booking link (2026-12-29, Olivier: "in the settings we request the user to provide us with a Calendly or a calendar or a Google Calendar option so we can have a call to action") ✅ published 2026-12-31
- Settings > LinkedIn account asks each person who sends for their booking link (`src/BookingLinks.tsx`, rules in `src/booking.ts`).
  Any https booking page; the user's own Calendly account or private Google Calendar page is refused with what to paste instead.
- Stored in `settings.bookingLinks` ({id, name, url}); no database change. For a connected sender the id is the sender's; one saved
  before LinkedIn is connected is matched by name afterwards.
- "Add booking link" in a message puts `{{bookingLink}}`. A campaign uses its sender's own link, or the one chosen in the
  campaign's Settings (`bookingId`), never somebody else's by default. No link = the campaign does not start and says why.
- Not in invitation notes. The link is written into the texts at the start: later changes do not reach a started campaign.
- `campaign-api` must carry this version before the site is published. ❌ `campaign-writer` does not propose the link by itself.

## Stop buttons, blacklist, answers to invitations (2026-12-28, Karen findings 1 and 3, Olivier: "1 and 2")
- "Blacklist & stop" (every campaign of the workspace) and "Stop sequences" (that campaign) now stop the person on the
  sending engine first (`stop-people` in campaign-api, `campaign_engine_stop_people`). If that fails the app says nobody was stopped.
- The Radar feed leaves out blacklisted people and people not ticked in Radar; queued people who get unticked are held, and
  released when ticked again. Holds made by anyone else are never touched.
- Answers from people who accepted an invitation and were never messaged (invitation-only campaigns) are looked for:
  `connected` in `campaign_engine_watch`. Same number of LinkedIn reads as before (one quiet conversation per run).
- Migration 202612290001; tests/stop-people.test.ts.
- ✅ Migration, campaign-reconcile and campaign-api installed 2026-12-28. ✅ Site published 2026-12-31 from d0f82d0 (PR #53, zip on deploy/build). ❌ Not clicked on a real person yet.
- ❌ Text and delay edits after a campaign started still do not reach the engine (Karen finding 2).

## Dashboard, Summary, Growth, Personas (2026-12-28, Olivier: number of running campaigns and their success rate; "Use the same format for the dashboard, the summary, the growth and the personas as Radar") ❌ to install and publish
- Four pages under Overview (`src/Overview.tsx`, numbers in `src/overview.ts`), in the layout of Radar's pages, with visible campaigns only. The fit ring and the follow-ups use everyone who replied.
- Success rate = replies per message sent, the same as "Reply rate" elsewhere. Numbers from before a campaign moved into Campaign are not in it.
- A running campaign whose start date is ahead shows as "Scheduled" on every screen (`shownStatus` in `src/results.ts`). Display only: the database still says running.
- Personas = job titles grouped by role (`roleOf`, Radar's rules). No verdict below 20 messages. Campaign has no industry, company size or country per person, so those rows of Radar's page are not there.
- Install: migration 202612280020 (function `campaign_personas`; acceptances count only when Campaign sent the invitation), then the site.

## People in common (2026-12-27, Olivier: "we need to know how many people they have in common") ❌ see install line
- The number comes with the profile already read before each invitation: no extra LinkedIn request.
- Kept in `campaign_contacts.shared_connections`; null = LinkedIn did not say, never shown as 0.
- Shown per person, per campaign, in Reports and in the exports, always with how many invitations are known.
- Install: migration 202612270010, then `campaign-worker`, then the site. ✅ Checked
  2026-12-27 on one real profile: `shared_relations_count` is at the top level of the answer (undocumented for profiles).
- Invitations sent, or people already read, before the install have no number. Do not reopen profiles for it.

## No connection to Botdog (2026-12-28, Olivier: "remove all connections to Botdog, this is an independent platform")
- Campaign reads and writes nothing in Botdog: function `campaign-history`, its cron job and its database functions
  are gone (migration 202612280010), no screen names or links to it. Radar stays the prospect source; KYC is not used.
- Kept: the saved history (33 earlier campaigns, who replied, their sequences) in `history_*`. It no longer changes.
  `source = 'botdog'` there is only a stored value; the screens say "Earlier campaign".
- Replies from earlier campaigns open the LinkedIn conversation, else the profile. The rating run finds missing
  conversations on LinkedIn, at most 30 people a day.
- Botdog 34 and 27 fully paused 2026-12-28. Campaigns "34 - …" and "27 - …" continue their people (Olivier's choice),
  like Radar Prospects did: `wait_until` = sent + 180 days for open invitations.
- Radar still holds its own Botdog key, columns and inactive push job. Its feed must keep skipping people with
  `botdog_pushed` set, or they would be contacted twice.
- Older notes below that mention Botdog syncs or links describe the past.

## Own campaigns only (2026-12-25, Olivier: "let's build our own campaigns")
- `hidden` on campaigns (default no) and history_campaigns (default yes) keeps a campaign off the dashboard and
  the list; nothing is deleted. Follow-ups, ratings and numbering still use everything. Migration 202612260007.
- Shown: 26, 28, 75, 76, 77, and 78 until Olivier decides. Hidden: 74 Pilot 01 (paused) and every Botdog campaign.
- Botdog 5, 17, 18, 27, 34, 73: visits and invitations paused through its API, messages go on. 26 and 28: fully paused.

## Done ✅
- ✅ M1 and M2 merged: v2 connection foundation and normalized dry-run engine.
- ✅ Three list types: own Radar (dynamic), CSV (static), Sales Navigator URL (dynamic).
- ✅ M3 built and installed on the Radar database (Olivier's choice for the pilot):
  live lookup, invitation, first message, follow-up through Unipile v2; intent before
  every send; ambiguous outcomes never auto-retried; pilot allow-list of 5 names;
  kill switch and scheduler secret in the database; database limiter on every call.
- ✅ Scheduler: pg_cron jobs campaign-planner (SQL) and campaign-worker (HTTP), every minute.
- ✅ Refusal fix: reason stored on the intent; two refusals in a row pause the sender.
- ✅ First live sends 2026-12-17: AgentDisco 01 (messages to 1st-degree contacts).

## Reports page (2026-12-25, Olivier: "We need the Report menu under Manage as well", PR #39) ✅ live 2026-12-25
- ✅ Site published 2026-12-25, 12:24 PM New York, from 59c9f2d (PR #37, #38, #39 and #41) and checked live: December 14 to 20
  shows 38 messages and 3 replies.
- ✅ Manage > Reports (`src/Reports.tsx`): weekly and monthly, our own campaigns only (Olivier's choice on
  2026-12-25: no Botdog, no hidden campaigns), from the results the app already loads. No database change. The Reports section in Settings stays.
- Weeks run Monday to Sunday and open on the last full week. The current month stops at yesterday and is compared
  with the same days of the month before (`reportPeriod` in `src/results.ts`, tests/reports.test.ts).

## Reply ratings (2026-12-25, Olivier: "Use the code from pulse", "Fit high medium low, interest high medium low") ✅ live 2026-12-25 (Olivier's OK)
- ✅ Interest: Pulse's keyword rules (`_shared/pulse/`, copied from Pulse 5.16.1) plus a few phrases for answers
  they left at Medium (`_shared/rating.ts`). Pulse's AI fallback is not included: Campaign has no key for it.
- Rules (Olivier, 2026-12-25): "Interest is based on the response we get from the prospect", "Fit is based on the match between the ICP and the profile".
- Fit today: Gershon's ICP in Radar (Radar's grade, else the job title); none for campaigns Radar does not feed. The screen shows the source.
- ❌ Fit against the campaign's own target: needs the ideal customers in Knowledge and `ANTHROPIC_API_KEY`.
- Interest is read on LinkedIn only (Botdog no longer read since 2026-12-28).
- ✅ No message text stored; the reason is one word from a fixed list. A rating set by hand always wins.
- Last 30 days only; older replies get Fit only. At most 30 people a day (its share of Unipile's 100 a day),
  starting 2026-12-26 10:10 AM New York: 2 of about 50 were rated before the daily limit was reached.
- ✅ Function `campaign-rating` is a one-line import of this repository at a fixed commit; to update, change the commit and deploy again.

## Team access for follow-ups (2026-12-25, Olivier: "give access just like in radar"; chose read only)
- ✅ Migration 202612250010 installed and `campaign-conversation` online 2026-12-25.
- Settings > Team: name, LinkedIn profile, optional email, level, personal one-use link (`/?invite=`).
- Follow-ups level: a `campaign_team` row, never a `campaign_members` row, so every other function
  refuses it. New follow-up functions must check `campaign_engine.followup_workspace()`. Full = admin.
- `campaign-conversation` reads one conversation live (only people on the follow-up list), sends
  nothing, stores no text; `history_replies.chat_id` keeps the thread id only.
- Provider calls share the 8-a-minute limiter with sending. One person belongs to one workspace.
- Background jobs stop at 5 of the 8 calls; reading and queued sends may use all 8 (202612260004).
- Unipile allows 100 requests a day per account for EACH kind of request (seen live 2026-12-25: "Retry
  in 22 hours"). The reply check used them up. It now runs every 30 minutes and reads only conversations
  that moved, plus one quiet one per run at most weekly (202612260005). New jobs must stay well under 100.
- ✅ Read on the live site 2026-12-26: one campaign person and one Botdog person, sides and times right.

## Knowledge, material, messages, onboarding (2026-12-25, PR #28) ✅ installed with Olivier's OK, site published from the merge commit
- ✅ Knowledge page on the model of Publish (formerly in Social): value proposition, ideal customers,
  competitors, writing style. "Correct" / "Needs changes" per section; editing the text cancels the verdict.
- ✅ A campaign targets one ideal customer. It starts only when that one and the value proposition are confirmed.
- ✅ Marketing material: PDF, Word, PowerPoint, text. Read in the browser; only the text is stored.
- ✅ `campaign-writer` drafts empty sections and proposes messages per target. It never saves or sends.
  Unconfirmed sections are not used. 40 requests a day per workspace. Model claude-opus-5-6, fallback
  claude-opus-4-8 named explicitly. Never use Fable (Olivier), so never `fallbacks: "default"`.
- ✅ Onboarding (`#onboarding`), order set by Olivier 2026-12-25: what you sell, who you sell to, connect LinkedIn, then
  Radar as an optional step. Settings > General shows the Radar connection; No there removes the step. Someone who
  connects LinkedIn from onboarding comes back to it (LinkedIn's sign-in itself returns to `#senders`).
- ✅ Olivier's knowledge base copied from Publish 2026-12-25; every section is his to confirm.
- ✅ Migrations 202612260002 and 003 installed 2026-12-25; functions campaign-api and campaign-writer pinned to the merge commit.
- ✅ `ANTHROPIC_API_KEY` is set (seen in the logs 2027-01-01).
- ❌ The writer has only been tested with simulated answers, not against the real Claude API.

## Suggested ideal customers (2026-12-27, Olivier: "The persona feature from radar should be used also here")
- ✅ Live 2026-12-27 with Olivier's OK (PR #45, dcfa9e4): migration 202612270001 and the site. No LinkedIn call, no AI.
- "Who do you sell to?" and Knowledge propose customers from Sales Navigator's Recommended Leads, which Radar's
  extension reads. Same groups as Radar's Personas page (`src/personas.ts` follows `functions/api/personas.js`).
- `campaign_persona_leads()` returns title, industry, size and place only, and only the member's own.
- "Add" creates an ideal customer to complete and confirm; nothing existing is replaced.
- Needs Radar: without it the panel offers to connect it. Reading the leads through Unipile is not built.

## Signals (2026-12-27, Olivier: "This is for me. Implement it. But we need a signal menu for our other users") ✅ live 2026-12-28
- Manage > Signals (`src/Signals.tsx`, catalogue in `src/signals.ts`): each workspace chooses its signals, good or strong,
  and may add its own. Nothing is assumed for a new user. Separate from Fit and Interest.
- Read from Sales Navigator by `campaign-signals`, on the user's own lead lists (Radar's two lists, or a list added to a
  campaign): new job, promoted, viewed you, follows you, past colleague, active. Shared connection comes from Radar.
- Marked by hand: reacted to posts, company growth, funding, new leader, and the three US signals.
- Effect: within the same Radar grade, the strongest signals are looked up and invited first (`signal_weight` in `plan_m2`).
- One page per run, 20 runs a day; each signal again after 7 days. Radar's `limits_pause_until` stops it.
- ✅ Installed 2026-12-27 with Olivier's OK: migrations 202612270020 and 202612270021 (the first live page ran into the
  8-second limit), function `campaign-signals`, `supabase/ops/install-signals.sql`. Site published 2026-12-28 (3237f11).
- The reader also waits while the LinkedIn account is paused. "Promoted" was refused at first (min 0 is not allowed): fixed 2026-12-28.

## Settings clean-up (2026-12-25, asked by Olivier) ✅ live (0fc26b7, PR #31)
- ✅ Settings has two sections: General and Reports. Integrations (Supabase, Unipile), Clients, Snippets
  and Blacklist are gone from the screen; their data and the blacklist check before sending stay.
- ✅ Radar is a Yes/No choice (`settings.radar`, missing = Yes): it shows or hides Radar as a prospect
  source. It never touches running campaigns or the Radar feed.
- ✅ LinkedIn account is the first section of Settings (`#settings/linkedin`); Radar is marked optional, no longer a menu item (Olivier, 2026-12-25).
  `#senders` still opens it: LinkedIn's sign-in returns there.
- ✅ No Contacts page (Olivier, 2026-12-25): prospects, import and export are inside each campaign.
  `#contacts` opens Campaigns. Only the list and export across all campaigns are gone.
- ✅ Reports: daily report Yes/No; `campaign-daily-report` obeys it (✅ redeployed; off in Settings today).
- ✅ `campaign_save` repaired 2026-12-25 with Olivier's OK (migration 202612260001_campaign_save_fix): before it,
  nothing edited in the app was ever saved, including "Stop all sending".

## Campaign numbers (2026-12-25, Olivier: "All campaigns have a number first")
- ✅ The 7 campaigns in Campaign renamed in the database: 26 Radar Prospects and 28 Radar Bridges keep
  their Botdog numbers; Pilot 01 is 74; AgentDisco 01 to 04 are 75 to 78 (73 was Botdog's highest).
- ✅ New and duplicated campaigns get the next number (`src/numbering.ts`; migration 202612250004 covers
  campaigns created directly on the engine, installed 2026-12-25 with Olivier's OK).

## App icon (2026-12-24, picture supplied by Olivier)
- ✅ Red megaphone replaces the paper plane: browser tab, home screen, and `src/BrandMark.tsx` in the app.

## Conversation links (2026-12-25, Olivier: "we need the actual link collected")

- The button opens the exact conversation and says where: LinkedIn's thread when known ("Open conversation"),
  else Botdog's inbox ("Open in Botdog"), else the profile ("Open profile"). Links checked on his account.
- LinkedIn's `compose/?recipient=` link is gone: it opens an empty page for people without a conversation.
- `campaign-history` collects Botdog's chat id and sending account ahead of time (`GET /leads/{id}`, 100 people
  a run, no message kept, no LinkedIn call). LinkedIn thread ids come from the rating run: Unipile allows 100
  requests a day per kind, so 30 people a day.
- Every page now opens at its top; a campaign link from far down Follow-ups looked like it did nothing.
- ✅ Migrations 202612250030 and 202612250040 and `campaign-history` installed. ✅ Site published 2026-12-25 from a6def26 (PR #34) and checked live.

## Results and follow-ups (2026-12-24) ✅ built and tested, ❌ see install line
- ✅ Dashboard, clickable campaigns with statistics, Follow-ups list (`src/Results.tsx`).
- ✅ Olivier's rule: conversations are NOT collected. A reply is stored as who and when; a database
  constraint (`inbox_no_text`) refuses text. "Open conversation" links straight to LinkedIn:
  `/messaging/thread/<id>/` when the thread is known, else `/messaging/compose/?recipient=<slug>`
  (both checked on his account 2026-12-24).
- ✅ Earlier Botdog campaigns: `campaign-history` copies totals, daily numbers and who replied from
  Botdog's API (GET only). Running campaigns hourly, finished ones daily, 10 per run.
  The key is the one saved in Radar for the member's `campaign_members.radar_owner`.
- ✅ "To follow up" = replied in the last 30 days and not marked done; earlier ones are "Older replies".
- ✅ Verified 2026-12-24: 33 Botdog campaigns, 708 people; daily numbers add up to Botdog's totals.
- Known limit: Campaign cannot see whether he already answered on LinkedIn; "Done" is manual.
- ✅ Installed 2026-12-24 (Olivier's OK): migration 202612250001, function `campaign-history`, cron every
  15 minutes (supabase/ops/install-results-cron.sql).

## Messages and duplicate (PR #27) ✅ live 2026-12-25 (Olivier's OK), checked on the live site
- ✅ Clicking any campaign shows its messages under the numbers: engine campaigns and the Botdog ones
  (`campaign_messages`). "Read" next to a person shows that person's own text and when it was sent.
- ✅ Duplicate: icon on every row and button on the campaign page. It makes a draft with the same sequence and
  the next free number (`src/duplicate.ts`). Prospects are never copied. What cannot be copied is listed first.
- ✅ Botdog sequences are read by `campaign-history` (GET only) into `history_campaigns.steps`.
- ✅ Migration 202612260020 installed; `campaign-history` pinned to b3a498a. The 51 texts already sent match what "Read" shows.
- Limits: side paths, AI review and attachments are not copied; InMail and invitation-only drafts cannot start yet.

## Client workspaces and M4 detection (2026-12-24) ✅ live for Olivier's account only (Olivier: "finish my account first")
- ✅ One workspace per client; one LinkedIn account belongs to exactly one workspace.
- ✅ "Connect LinkedIn account" links the account to that workspace (screen + engine).
- ✅ Start / Pause / Resume / Archive in the app act on the sending engine. Unsupported steps
  (InMail, reactions, company invites, A/B, scheduled start) are refused, never approximated.
- ✅ "Stop all sending" in Settings really stops that workspace. New workspaces start stopped.
- ✅ Replies and acceptances: `campaign-reconcile` polls; follow-ups re-check the chat first.
- ✅ `campaign_members.radar_owner` links a login to its Radar account when emails differ.
- Likely cause of the refused invitations on 2026-12-17: another campaign (notes signed BD32)
  sends 23–37 invitations a day from Olivier's own account.
- ✅ Daily limits saved in the app apply at once; one card per LinkedIn account.
- ✅ Edge Functions campaign-api, linkedin-connect, campaign-lists online; reply check every minute.
- ❌ Olivier Dirdarian, Anne Smadja-Wagner, Stéphane Masson: no workspace, login or email yet.

## Radar campaigns out of Botdog (2026-12-24, Olivier: "1" and "all campaigns resumed today")
- ✅ PR #21 merged and its migration 202612250002 installed. Sending on; 12 invitations a day.
- ✅ Cron job radar-botdog-push switched off (kept, inactive). Botdog 26 and 28: PROFILE_VISIT and
  SEND_INVITATION paused through its API (`POST /v1/campaigns/{id}/pause-activities`); messages stay on.
- ✅ Running: Pilot 01 (5 invitations waiting) and Radar Bridges (cf3f022a). First sends: Friday
  2026-12-25, 8:30 AM New York. AgentDisco 04 starts 2027-01-04, 9 AM.
- ✅ 2026-12-25: first invitations accepted by LinkedIn: 12 sent (9 Bridges, 3 Pilot 01), 1 person refused
  (invited in the past 3 weeks). Radar Prospects (add2f055) started the same morning.
- ✅ Botdog's daily invitation limit lowered from 40 to 28 (Olivier).
- ✅ Refusals about one person no longer count towards the account pause (migration 202612250003,
  installed 2026-12-25 with Olivier's OK). Unknown reasons still count.
- ✅ 2026-12-25 (Olivier): Botdog 26 and 28 fully paused; Radar Prospects took over its open people:
  6 mid-sequence at their next message (chat id set, so replies are checked before each send) and 69
  invitations still open on LinkedIn (`wait_until` = sent + 180 days, migration 202612260011). Left out:
  6 invitations no longer on LinkedIn and 2 people connected before Botdog's invitation.
  Their invitations count in Botdog's totals; their acceptances from now on count in Campaign too.
- Ask Olivier before turning anything in Botdog 26 or 28 back on.
- ✅ Reply check before message 1 too (migration 202612260012, campaign-worker, installed 2026-12-25 with
  Olivier's OK): looks for a conversation, reads it only when one exists, and holds the message if the
  person wrote since our invitation. If LinkedIn can't be checked, the message waits.
- ✅ LinkedIn's invitation limit holds invitations only (migration 202612280001, installed 2026-12-28 with
  Olivier's OK): 24 hours, then one try; people keep their place, messages go on. Two refusals in a row
  within 24 hours still pause the account. Invitations are held until Wednesday 12-30, 8:30 AM
  (`sender_accounts.invites_hold_until`). Daily limit 25 since 2026-12-25 (Olivier).
- LinkedIn's weekly invitation limit: Botdog went to 0 invitations on 12-04, 12-10 and 12-17 after
  120 to 180 in the week, and Campaign's two refusals were on 12-17. "34 - CC03" sends about 30 a day.
- Engine waits are whole days: Botdog's "2 hours" before message 1 is "at once" here.
- Pending invitations are not withdrawn automatically (Botdog did after 30 days).

## Connect LinkedIn step (2026-12-24, Olivier's option 97)
- ✅ A connected account shows "Connected" and no connect button; a lost session shows "Reconnect",
  which signs the same account in again. The server also refuses to send a connected user to Unipile.
- ✅ Unipile's sign-in page is on auth.gershon.ai with Campaign branding: CNAME auth -> auth.unipile.com
  (Cloudflare, DNS only: keep the proxy off), verified and activated in the Unipile v2 dashboard.

## Sign in with LinkedIn (2026-12-24)
- ✅ Built: LinkedIn button (appears by itself once the provider is on in Supabase Auth);
  `campaign_login_access` + `campaign_claim_access()` open a workspace from a verified,
  listed LinkedIn email. Email link stays as a fallback. tests/signin.test.ts.
- LinkedIn app "Campaign" (client ID 86rq4puagghimm) created by Olivier.
  Return address: https://pkzeeqehwmtnqxdpdesl.supabase.co/auth/v1/callback
- ✅ Live 2026-12-24 (PR #23): migration installed, olivier@attia.com listed as owner, provider on,
  site deployed; the button reaches LinkedIn's sign-in page.
- ❌ First complete sign-in by Olivier not yet seen (`campaign_login_access.claimed_at` is empty until then).
- New person: add one `campaign_login_access` row with their LinkedIn email and workspace.
- This is separate from the Unipile connection, which stays the sending route.

## Daily report (2026-12-17) ✅ built, ❌ email key missing
- ✅ `campaign_engine_report()` installed on the Radar database and checked on live data.
- ✅ Endpoint `campaign-daily-report` deployed; preview mode (`send:false`) returns 200.
- ✅ pg_cron job `campaign-daily-report`: weekdays 5:30 PM New York.
- ✅ 8 Node tests for subject, problems and HTML.
- ❌ No email goes out yet: `RESEND_API_KEY` is not set as an Edge Function secret on the
  Radar project. Until then the endpoint answers "Email is not configured".
- Details: docs/DAILY-REPORT.md.

## Live screens (2026-12-18) ✅ deployed, sign-in ready for Olivier to test
- ✅ `campaign_engine_live()`: read-only, signed-in workspace members only, own workspace
  only, no prospect names or message texts. Installed on the Radar database.
- ✅ Campaigns screen: "Live on LinkedIn" table (status, progress, invitations, messages).
- ✅ LinkedIn accounts screen: real sender card (today's counts, limits, working hours).
- ✅ Tests: tests/live.test.ts (helpers + the function in in-memory PostgreSQL).
- ✅ Deployed 2026-12-18 to campaign.gershon.ai (zip from deploy/build, Cloudflare upload);
  the site now opens on the sign-in screen (connected workspace, no demo data).
- ✅ Login olivier@gershonconsulting.com created (owner), approved by Olivier 2026-12-17.
- ✅ Supabase Auth redirect addresses: https://campaign.gershon.ai and /**.
- ✅ Sign-in link email delivered 2026-12-18 03:25 UTC; function checked as his user
  (4 campaigns, 38 messages). ❌ Post-login screens not yet seen in a browser.
- ❌ Supabase Site URL is still http://localhost:3000; public sign-up is still enabled
  (no access without a `campaign_members` row).
- LinkedIn account behind the sender: olivier@attia.com.
- ❌ Overview, Contacts, Inbox and Reports still read the browser draft, not the engine.

## Public home page (2026-12-18) ✅ live
- ✅ `src/Home.tsx`: visitors who are not signed in see the home page; "Sign in" opens the
  sign-in form (`#signin` opens it directly). Signed-in users go straight to the app.
- ✅ Structure follows Botdog's home page (hero, problem, 3 steps, features, account safety,
  FAQ, final call); own copy and Gershon design. No Radar mention (Olivier: Campaign is a
  separate application). No pricing, testimonials, logos or numbers: none exist yet.
- ✅ Deployed 2026-12-18 from a359dc6 (zip on deploy/build, Cloudflare upload) and checked
  live: home page shown, sign-in button present, no Radar mention.
- ✅ tests/home.test.ts. ❌ Copy describes acceptance-based waits and the daily report email,
  which depend on M4 and on the missing email key.

## Campaigns on the engine (2026-12-17, end of day)
- AgentDisco 01 / 02 / 03: completed; 38 messages sent, 0 send errors, 1 lookup failed.
- Pilot 01 (Radar ICP, 5 prospects): resumed 2026-12-24; 0 invitations sent on 12-17 (refused, rate limited).

## Open ❌
- ❌ Move the engine from Radar to its own Supabase project later.
- ❌ Browser screens for per-contact text/preview.
- ❌ M4 rest: webhooks, automatic resolution of ambiguous sends, replying from the app.
- ❌ M5: running-campaign source integration/write-back.
- ❌ M6: production deployment via workflow, login/membership and health verification.
- ❌ M7 (issue #9): dashboard live; still missing health score, best-time heatmap, audience, weekly goal.
- ❌ Rotate the Unipile test key in Vault before go-live (Claude).

## Tests
- Node: `pnpm test` (2 PostgreSQL-only tests run in CI). Deno: `supabase/functions/_tests/`.

## Deploy route
A missing file is a real 404 (`public/404.html`, no catch-all `_redirects`; the app only uses `#` addresses).
2026-12-25: the first publish of PR #40 was blank for about 2 minutes and rolled back. Likely cause: the catch-all
answered the new script with the home page while the files were still spreading, and that answer is cacheable for 4 hours.
Cloudflare Pages project: gershon-campaign; domain: campaign.gershon.ai.
Use .github/workflows/deploy.yml at M6 only. Server functions: Supabase (Radar project).
No direct uploads or setup commands for Olivier.
