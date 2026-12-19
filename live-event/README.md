# Live Event mode

This is a separate, Kahoot-style event flow. The phone page, host panel, and projection display are static files served by the existing Vercel site. Live room state, nominations, votes, and timed result snapshots are handled by a Cloudflare Worker with one SQLite-backed Durable Object per six-digit room PIN. The nominations and voting flow does not call Supabase. Attendee registration syncs the class list once from Supabase; registration and raffle activity then stays on Cloudflare.

The published awards ballot and nominee photos remain on Supabase. Registration makes one admin-only roster sync during event setup; its check-in and raffle traffic do not query Supabase.

## Host flow

1. On the production site, open `https://your-site.vercel.app/live-event/host.html` and enter the Cloudflare host password.
2. The host sets the event title, categories, one event-wide voting duration, and how often the display publishes interim results.
3. The room opens in a joining lobby. Participants scan the QR or open the participant link, then enter its PIN and a nickname at `/live-event/`. The main display shows the joining code, QR, link, and participant count.
4. When the room is ready, the host starts nominations. The main display switches to the nomination list and hides the joining QR and link. Each participant may suggest one nominee per category. Duplicate suggestions are grouped; the host approves or rejects every pending item before closing nominations.
5. The host opens one timed voting window for the whole event. The main display switches to the live results and keeps the join information hidden. On their phones, participants can choose one nominee in any number of categories, then submit those selections; they may skip categories or submit more selections before the timer ends. Each participant can vote once per category. The projection updates aggregate tallies for every category at the configured interval; the event window closes automatically when its timer ends, or the host can close it early.
6. After voting closes, the host ends the room to show final results and download full-tally or winners-only CSV files.

## Show the live event

1. Deploy the site to Vercel and the live Worker to Cloudflare.
2. On the laptop connected to the projector or event display, open `https://your-site.vercel.app/live-event/host.html`.
3. Enter the host password and create the event.
4. In the room panel, select **Open main display**. The link already includes the room PIN; open it in the browser connected to the large screen and press **F11** for fullscreen.
5. Participants scan the QR or use the participant link while the joining lobby is open. Click **Start nominations** on the host page when the room is ready; the main display then hides the joining QR and link and focuses on nominations. The QR is generated locally, without a third-party CDN.

Nomination and vote writes are validated in the Durable Object. The public projection shows approved nominations and aggregate tallies. It never displays participant names or individual vote records.

## Deploy the live service

1. Install Node.js if it is not already installed. From the project root, sign in to Cloudflare with Wrangler:

       npx wrangler@latest login

2. In `live-event/wrangler.jsonc`, replace the `LIVE_SITE_ORIGIN` placeholder with the exact production Vercel origin, such as `https://your-site.vercel.app` (no trailing slash). Do this before deployment so the Worker only accepts browser calls from your site.

3. Set a strong, private host password as a Cloudflare secret. Use a password of at least 20 characters and do not put it in a source file:

       npx wrangler@latest secret put LIVE_HOST_PASSWORD --config live-event/wrangler.jsonc

4. Deploy the Durable Object and Worker:

       npx wrangler@latest deploy --config live-event/wrangler.jsonc

   Wrangler prints a `workers.dev` URL when deployment finishes.

5. Paste that exact HTTPS URL into `live-event/config.js` as `window.LIVE_EVENT_API_BASE`, with no trailing slash.

6. Deploy the project to Vercel. Open `/live-event/host.html` to create a room. Share the six-digit PIN or QR code with participants and open the display link on the event screen.

For local Worker development, use:

    npx wrangler@latest dev --config live-event/wrangler.jsonc

The static pages need to be served by a local web server as well. Temporarily set `LIVE_SITE_ORIGIN` in `live-event/wrangler.jsonc` to that local site's origin and set `LIVE_EVENT_API_BASE` in `live-event/config.js` to the local Worker URL while developing; restore both production values before publishing to Vercel.


## Attendee registration and raffle

The registration and raffle tools use the same Cloudflare Worker, but a separate SQLite-backed Durable Object and six-digit PIN from live nominations and voting. Attendee names are copied once from the Supabase class roster when an administrator creates a registration event. Only each class member's roster ID and display name are synced; one-time voting codes, ballot records, and nominee data are never copied. Search, registration writes, attendee numbers, and raffle draws then stay on Cloudflare.

1. Apply `supabase/migrations/202612180001_registration_roster_sync.sql` in the Supabase SQL Editor. This adds an admin-only roster read function used once during event setup.
2. Deploy the Cloudflare Worker after updating this project. The `RegistrationEvent` Durable Object is declared in `wrangler.jsonc`; the existing `LIVE_HOST_PASSWORD` secret is reused.
3. Deploy the project to Vercel, sign in to `/admin.html`, and open **Attendees & raffle**.
4. Enter an event name and the Cloudflare host password, then select **Sync class & create event**. The admin-only roster is copied to the new Cloudflare event.
5. Share the private staff registration QR/link with door staff. Staff search the official class list and select the right member, or use **Add attendee not on class list** for a guest or other unlisted person. Enter the number given at the door. A name can be registered once per event and each number can be used once. Numbers do not need to be preloaded or match a preset format. Added names are saved with the event and are included in attendee exports and raffle draws.
6. When check-in is finished, close registration. Enter a prize and winner count, then draw. Each attendee can win once per event. The public raffle display link shows saved winners with both their name and number.

The staff link contains a private access token. Share it only with the check-in team. The raffle display link is public and does not expose the class roster or attendee list. The host can refresh the admin page after signing back in on the same browser to resume the active event.
## Timing and access notes

- The event-wide voting time can be 15–900 seconds. The results display interval can be 5, 10, 15, 30, or 60 seconds. The Worker publishes fresh aggregates for all categories at each scheduled interval and immediately when event voting closes. These intervals use Cloudflare Durable Object alarms, so treat them as a timed cadence rather than a hard real-time guarantee.
- Votes are written as they arrive. Only the projection's published aggregate snapshot waits for the next interval. The final snapshot publishes when the timer ends or the host closes the round.
- Room PIN plus nickname is a convenient event check-in, not proof of a participant's identity. A person can use multiple devices and different nicknames. The unique nickname and per-category vote constraint prevent repeat votes under the same participant account. Use the existing individual-code ballot for a formal, identity-checked result.
- Cloudflare's free plan has daily request, compute, and storage limits. The event screens show service connection errors if the Worker is unreachable; run a rehearsal with the expected audience size before the event. Review current limits on Cloudflare's [Durable Objects pricing page](https://developers.cloudflare.com/durable-objects/platform/pricing/).
- The host token is kept in the host browser's local storage so a refresh can resume controls. End the room after the event and keep the host password private.
