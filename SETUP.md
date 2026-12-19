# The Penultimate Awards setup

The project is a static public ballot plus a separate admin page, backed by Supabase. It has no live Supabase project configured yet, so the public page stays in preview mode until you create a project and add its public URL and key.

## What is included

- index.html and voter.js: the public awards page. It loads a published ballot from Supabase, lets a voter select nominees across categories, and submits the whole ballot once.
- admin.html and admin.js: a separate dashboard for ballot imports, private voter-code generation, voting controls, aggregate results, and activity.
- The SQL migration in supabase/migrations: tables, access rules, submission functions, scheduled-state logic, aggregate reporting, and audit logging.
- The Supabase functions: server-side name search, code validation and submission, and one-time voter-code generation.
- supabase-config.js: public browser configuration. It must contain only the project URL and public anon/publishable key.
- CSV templates for nominations and the voter roster.

The current sample categories and nominee names remain in the preview. With no Supabase project configured, selections stay in page memory and the final submit button is disabled.

## 1. Create a Supabase project

Create a project in Supabase and keep its database password and service-role key private. In Authentication → Providers, enable email/password for administrators. Disable public sign-ups; create admin accounts from the Supabase dashboard.

The voter flow does not create Supabase Auth accounts. A voter searches the imported name list, selects their name, and enters the private one-time code you distribute.

## 2. Apply the database migration

Open the project's SQL Editor and run the files in supabase/migrations in filename order. For a project that already ran the original award platform migration, apply only any newer migration files that have not yet been run. The migrations create the schema, row-level security rules, photo bucket, result functions, and ballot transaction. The attendee registration setup also needs `202612180001_registration_roster_sync.sql`; it adds an admin-only function to copy class names into the separate Cloudflare registration event.

## 3. Create the first administrator

In Authentication → Users, add your administrator account. Copy its user UUID, then run the following in the SQL Editor, replacing the placeholder with that UUID:

    insert into public.admin_users (user_id)
    values ('PASTE-ADMIN-USER-UUID-HERE')
    on conflict (user_id) do nothing;

Only user IDs in admin_users can use the dashboard. Do not enable admin self-registration.

## 4. Deploy the Supabase functions

Install the Supabase CLI, open a terminal in this project folder, and run:

    supabase login
    supabase link --project-ref YOUR_PROJECT_REF
    supabase functions deploy lookup-voters
    supabase functions deploy submit-ballot
    supabase functions deploy generate-voter-codes

The first two functions accept public requests and apply server-side rate limits. Code generation requires a signed-in admin. Supabase supplies the server-only service-role key to deployed functions; never copy it into a browser file.

Set the public site origin for function CORS after choosing a host:

    supabase secrets set SITE_ORIGIN=https://YOUR-SITE-DOMAIN

The code falls back to a wildcard origin for local setup. Set SITE_ORIGIN to the exact deployed origin before opening voting.

## 5. Connect the static site

In Project Settings → API, copy the project URL and public anon/publishable key into supabase-config.js:

    window.AWARDS_SUPABASE = {
      url: "https://YOUR-PROJECT.supabase.co",
      anonKey: "YOUR-PUBLIC-ANON-KEY"
    };

The anon key is expected to be public. Row-level security and function permissions protect the database. The service-role key is secret and must never appear in this file.

Publish these files to the root of a static host:

- index.html, voter.js, admin.html, admin.js, supabase-config.js
- the existing media/ and photos/ assets, if you have them

Then use /admin.html to access the organizer dashboard. The pages load Supabase JS and the spreadsheet reader from public CDNs, so the site needs outbound access to those CDNs.

## 6. Import the awards and roster

For nominations, upload a CSV or Excel workbook whose first sheet has one row per nominee, or a Word (.docx) document containing a table with the same columns in its first row. Use the supplied template columns:

    category, category_description, nominee, nominee_description, photo_url

The admin page groups rows into categories and lets you edit the imported data before saving a draft. Each category needs at least two nominees. You can paste an HTTPS photo URL or upload an image in the draft table. Publish only after reviewing the names and ordering.

For voter eligibility, upload a CSV or Excel workbook with a name column, or a Word (.docx) document containing a table whose first row has column headers. Add an optional label for classmates with duplicate names; that label appears in search results. Generating codes downloads a private CSV once. The database stores only code hashes. Keep the downloaded file private and distribute each code directly to its matching person.

Before voting opens, while no code has been used and no ballot has been submitted, you may replace the code list; doing so invalidates every earlier code. Once voting opens or a ballot is submitted, the roster is locked.

## 7. Configure the voting window

In Voting controls, set the start and end in Africa/Lagos time. Choose Schedule to let the database determine when voting opens and closes, or choose Open now / Close voting for manual control. The database rejects submissions outside the open window, even if the page is still loaded.

Anonymous voting is enabled by default. In that mode, voter code redemption is stored separately from ballot choices; ballot records contain no voter ID, admins see aggregate totals, and raw choices are not available through the dashboard. If you turn anonymity off before the first submission, voter identity is stored with the ballot and administrators can see identified choices. This setting cannot be changed after the first submission.

Every eligible code can submit once. The selected categories and nominees are validated in a single database transaction; skipped categories are permitted. The code is consumed in that same transaction, and submitted ballot choices cannot be edited or deleted from the public app.

## Admin recovery notes

- If the private code CSV is lost before anyone votes, generate a replacement roster to invalidate the old codes and download new ones.
- If voting has begun, do not replace the class list. For a lost code, handle the replacement deliberately in Supabase and preserve the existing voter record's eligibility state.
- The first administrator must be provisioned manually in Supabase. Do not add a public admin sign-up route.
- Keep database backups enabled for the duration of voting.
## Optimize nominee photos

The admin photo uploader converts images in the browser to WebP, limits the width to 600 px, aims for files under 100 KB, and uploads with a one-year cache policy. It warns when the source file is over 2 MB and rejects a compressed output over 2 MB.

To review and optimize images already in the `awards-photos` bucket:

1. Copy `.env.example` to `.env` and add `SUPABASE_URL` plus `SUPABASE_SERVICE_ROLE_KEY`. Keep `.env` local; Git ignores it.
2. Install project dependencies with `npm install`.
3. Run `node scripts/optimize-nominee-images.mjs` for a dry run. It downloads each source image to calculate the WebP size, prints the planned object path and matching nominee rows, and makes no remote changes.
4. Voting locks nominee edits after scheduling or the first submission. Apply `supabase/migrations/202612110001_allow_live_nominee_photo_refresh.sql` in the Supabase SQL editor first; it permits changes to `photo_url` only when every other nominee field stays identical.
5. After reviewing the dry-run totals, run `node scripts/optimize-nominee-images.mjs --apply` to upload new WebP objects and update `award_nominees.photo_url`. The original objects remain in Storage.

The database update matches nominee IDs and checks that each `photo_url` still points to the source image before replacing it. Review the dry-run output before using `--apply`.

## Live Event mode

The optional live event uses Vercel pages and Cloudflare Durable Objects for event data. Attendee registration syncs the class roster once from Supabase; registration and raffle traffic stays on Cloudflare. For host-password setup and instructions for nominations, voting, attendee check-in, and raffle display, see [live-event/README.md](live-event/README.md). The published ballot and nominee photo storage remain on Supabase.
