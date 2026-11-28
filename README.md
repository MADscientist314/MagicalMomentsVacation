# Magical Vacations assistant

A small, password-protected website where Jillian Jochum (Magical Moments Vacations) drafts client emails, reviews new inquiries, sorts and answers her inbox, writes compliant marketing posts and makes images for them, plans trips with clients' families and turns them into proposals, itineraries and estimates, or just chats with the assistant, by typing or by talking into the microphone. Claude does the drafting; Jillian reviews and sends everything herself. The same "brains" also ship as a Claude app plugin.

- **Live:** https://magicalvacations.pilotandproof.com (since 2026-11-05). The old address, https://magical-assistant.magicalvacations.workers.dev, still works and forwards there, to the same page (`src/lib/moved.ts`).
- **Design:** [docs/superpowers/specs/2026-10-22-jillian-assistant-design.md](docs/superpowers/specs/2026-10-22-jillian-assistant-design.md)
- **For the person maintaining what it says:** [docs/MAINTAINING.md](docs/MAINTAINING.md)

## How it fits together

```
brains/            what the assistant knows, how each tool behaves, and how the chat talks (plain Markdown) ← edit these
src/               the website (React + Vite)
worker/            Cloudflare Worker: /api/draft (one-off tools), /api/conversations (trips and chats, booking them, and their files), /api/bookings (Active trips), /api/deliverables, /api/drafts, /api/images, /api/read-image and /api/quote-lines (reading supplier quotes), /p/<token> (shared client pages), plus the password sign-in
shared/            code used by both: tool definitions, card-number guard, stream format, deliverable schemas and renderer
migrations/        D1 database tables (applied with wrangler, see below)
scripts/           build-plugin.mjs: brains/ → plugin/magical-vacations/ + a zip
plugin/            GENERATED Claude app plugin (don't edit by hand)
```

The Worker builds Claude's instructions from `brains/` at deploy time, calls `claude-opus-5-5` for every tool (`MODEL` in `worker/claude.ts`) with streaming, and re-streams the text to the browser. Cheaper models were tried for emails and posts on 10/31; Michael chose to keep everything on Opus 5.5 for quality. Card, SSN and passport numbers are blocked in the browser and again in the Worker; in pasted text and attached files the browser replaces them with "[card number removed]" and the like, and says so. Email addresses and phone numbers are masked before anything is sent or saved.

## What's stored

Trips, chats and every tool's finished drafts are saved in a Cloudflare **D1** database (`magical-assistant`, binding `DB`) so Jillian can come back to them:
- `conversations`: one row per trip (titled "<last name> family") or chat, with the trip details and a pin flag.
- `messages`: the conversation, saved as masked text. Jillian's message and Claude's reply are saved together only once the reply finishes, so a reload mid-reply leaves nothing half-saved.
- `deliverables`: every version of each proposal, itinerary, estimate and extras checklist, as JSON (migration 0006 added extras).
- `shares`: the private link for a client document, one per trip and kind, with when it expires (migration 0007).
- `bookings` and `key_dates`: a booked trip's arrival and return days, and its key dates (migration 0008).
- `drafts`: Welcome Center, Inbox Helper, Spread the Magic and Magic Mail drafts, saved when they finish and updated after each refine. Each has a recognizable name ("Whitfield family inquiry") plus the masked form fields, so a reopened draft can be refined further. Inbox Helper drafts can be ticked **Handled**.
- `images`: photos Jillian uploads and images Nano Banana makes, each belonging to a saved Spread the Magic post or a trip, with an estimated cost. The image files themselves are in the R2 bucket `magical-assistant-images` (binding `IMAGES`) under `images/<id>`, served only to signed-in visitors.
- `trip_files`: files Jillian keeps with a trip (supplier itineraries, confirmations, invoices), with their name, type and size (migration 0009). The files themselves are in the same R2 bucket under `files/<trip id>/<id>`, served only to signed-in visitors with `no-store`. A PDF or photo (checked by its first bytes, not its name) opens in a tab; anything else only downloads, with `nosniff` and a sandbox, and web pages, XML and scripts are kept as plain bytes. Up to 25 MB each and 200 per trip (`shared/files.ts`). Nothing goes into a prompt, so the assistant never reads them.
- `usage_events`: the AI cost log (migration 0010). One row per AI call (a trip or chat reply, a document or its revision, a draft, a quote read, a picture) with its model, token counts, web searches and estimated list-price cost (`shared/pricing.ts`), plus one row per trip started. It holds no client text, and its rows stay when a trip is deleted, so a month's cost is `SELECT kind, COUNT(*), SUM(cost_usd) FROM usage_events WHERE month = '2026-12' GROUP BY kind`. The app only writes to it: nothing reads it or limits anything from it, and a failed write is logged and ignored (`worker/usage.ts`).
- `login_failures`: sign-in attempts by IP, for the rate limit.

Nothing expires on its own except share links (30 days). Deleting a trip or chat deletes its messages, documents, images, files, share links, booking and key dates; deleting a saved draft deletes its images too. D1 Time Travel can restore the whole database to any minute in the last 30 days (7 on the free plan): `npx wrangler d1 time-travel restore magical-assistant --timestamp=<when>`. That rolls back every trip, not just one, so export first if other work has happened since.

## Trips and client documents

**Adventure Planner** (`#/trips`) is a list of trips, pinned first, then most recent. Each trip is an ongoing conversation: **Plan it** asks for the first day-by-day plan, and then she chats to change it. The Welcome Center's **Start a trip** button carries the inquiry's details into a new trip; nothing is saved until she clicks **Plan it**. A per-trip lock stops two replies running at once (the second request gets 409).

**Pasting and attaching.** The new-trip form has a **Supplier itinerary, client email or notes** box (`material`, up to 50,000 characters), the trip's chat box takes up to 50,000 characters a message (`MAX_MESSAGE` in `shared/conversations.ts`), and so does Inbox Helper's email box. A field with `attach: true` in `shared/tools.ts` gets the paperclip (`src/components/AttachField.tsx`); the trip's chat box has one too. Every big text box is a `TextBox` (`src/components/TextBox.tsx`): it grows as she types, shows a counter near the limit, and turns a pasted email that arrives as HTML code into plain text (`src/lib/plainText.ts`). The paperclip, drag-and-drop or a paste of a file reads a PDF (pdf.js, loaded only when needed; `src/lib/pdfText.ts`), a saved email (.eml, including PDFs attached to it; `src/lib/emailFile.ts`), an .html or a .txt file in the browser, and adds its text between `[Attached: name]` and `[End of name]` lines (`src/lib/attachments.ts`). Nothing is uploaded as a file.

**Screenshots and photos** (Nov 9, John's feedback: on a Mac, screenshots of supplier sites couldn't be pasted in) go through the same paperclip, drag-and-drop and paste: a Mac screenshot file, the floating thumbnail dragged onto a box, or one copied to the clipboard (⌘⌃⇧4) and pasted with ⌘V. The browser shrinks the picture and cuts a tall one into overlapping slices (`src/lib/imageText.ts`, limits in `shared/quotes.ts`), then `/api/read-image` (`worker/quotes.ts`) has Claude write out its text, prices exactly as shown. Nothing is stored; the text comes back as an `[Attached: name (screenshot, read by the assistant)]` block, so it counts as her own material for prices, and she's told to check each price against the supplier's page. A scanned PDF is read the same way (its first 10 pages, drawn with pdf.js). When Word, Excel or Numbers puts a picture of copied text on the clipboard next to the text, the text is pasted instead (`filesToAttach`). HEIC photos can't be opened in Chrome, and Outlook .msg files aren't supported; both get a plain-English message saying what to do instead. In the conversation, a long message or one with an attachment folds to her own words plus a 📎 chip.

The side panel makes three client documents from the conversation: a **proposal**, an **itinerary** and an **estimate**. A proposal is either **Just this trip** (one option: the trip as planned, chosen by default when she pasted or attached an itinerary) or **Compare options** (2–4 options, which Claude can research on the web with **Suggest options for me**, or she can list her own). Claude returns JSON in a fixed schema (`shared/deliverables.ts`); code renders it into one branded HTML page, adds her signature and footer from `brains/`, and adds up estimate totals. Any price that doesn't appear in Jillian's own messages or the pasted material is blanked to **Add price**.

**Price breakdowns** (Nov 9): each proposal option's price can be itemized (`price.lines` in `shared/deliverables.ts`: what it's for, how many, price each; a discount is a negative price). Code adds the lines up (`optionTotal`, and `settleTotals` saves the total as `amount`), never Claude, and the family's page shows the lines with a Total. The proposal chooser has a quote box (paperclip, paste or drop screenshots, or type prices) whose text goes with **Make the proposal** and is then kept in the trip's conversation (`QUOTES_NOTE`). When the quote's own grand total doesn't match the lines, a "For Jillian only" note says so. In the editor, **Fill from a quote** on an option reads a pasted screenshot, PDF or text into that option's lines (`/api/quote-lines`, with the same price check against the quote's own numbers), with Undo; **Break it down** and **Use one price** switch between the two. Proposals saved before Nov 9 have no lines and keep their one price.

**Draft the email to the family** (Nov 9) is under the document buttons once a document exists. She picks which documents to link (the newest proposal and itinerary by default) and can say what else to mention. The browser puts the newest version of each on its family link (making the link if needed, which restarts its 30 days), writes the quote's options, lines and totals from the proposal itself (`src/lib/emailDraft.ts`), and sends it all to the trip chat, where the planner writes the email (rules in `brains/skills/adventure-planner/SKILL.md`). A reply that starts with `**Subject:**` shows as an email with **Copy subject**, **Copy email** (links paste as links into Gmail, or as "words: address" in plain text) and **Open in my email** (a `mailto:` link). She can ask for changes in the chat like any other reply. The app still never sends the email itself. She fixes text and prices in the preview (**Save as new version**, no AI call) and downloads the client copy as HTML or prints it to PDF. Before saving, `tidyDeliverable` drops empty lines, options and days, and a save that still has a gap says exactly what to fill in ("Option 2 needs a name — fill it in or remove the option.").

**Extras** is a fourth document, made with its own button: checklists such as a packing list, apps to download, before you go and good to know (`EXTRAS_TOPICS` in `shared/deliverables.ts`), plus anything she adds in her own words. Packing lists belong there, never as a day of the itinerary.

**Share link** (in a document's window) makes a private page for the family at `/p/<token>`, with a 32-character random token, that works for 30 days (`SHARE_DAYS` in `shared/shares.ts`) without the magic words. Sharing again moves the same link to the version she's looking at and restarts the 30 days; **Stop sharing** ends it at once. The page is served by `worker/shares.ts` (`run_worker_first` in `wrangler.jsonc` sends `/p/*` to the Worker) with `no-store`, `noindex` and a strict Content-Security-Policy, and only shows that document's own pictures. PDF stays the default way to send a document; the app never emails clients.

**Active trips** (`#/trips/active`) lists booked trips. **Mark as booked** on a trip asks for the arrival and return days (it reads them from the trip's dates when it can) and adds reminders 60, 30 and 7 days before arrival, worded for the destination (`defaultReminders` in `shared/bookings.ts`). They're Jillian's typical timing, not booking rules, so she can change, tick off or remove each one and add her own (final payment, insurance). Reminders move when arrival moves (they keep `days_before`); a date she adds or changes stays put. On a late booking, a reminder that has already passed is due today, and a trip that's already under way gets none. The tab shows what's due in the next 7 days (with overdue dates for trips that haven't started, and arrivals), the trips coming up, and an **Ask** box that starts a chat with her question followed by every upcoming trip and its key dates (`askAboutTrips` in `src/lib/activeTrips.ts`).

**Trip files** on a trip's page are the trip's folder in the cloud (`src/components/TripFiles.tsx`, `worker/files.ts`): Jillian adds files with the button or by dropping them on the card. **Download all** builds one zip in the browser (`src/lib/tripZip.ts`, with fflate), laid out the way she files a client by hand: a folder each for Proposals, Itineraries, Estimates and Extras with every version as the family's copy (HTML with its pictures inside, so it opens anywhere and prints to PDF), then Pictures (the trip's photos and pictures) and Files. It adds one item at a time and lists anything it couldn't fetch rather than failing. It's her backup, and she can drop the folder into Google Drive. (Google Drive itself was considered on Nov 7 and left out: it needs a Google Cloud sign-in app and a second sign-in for her, for little gain.)

## Images (Nano Banana)

**Picture Perfect** (`#/images`, its own tile on the home screen) makes any image on its own: a social graphic, a flyer, a promo, a holiday greeting. Those images and photos belong to no post or trip (both owner columns empty, migration 0004). Under a finished Spread the Magic post there's also **Images for this post** (the post's **Make an image** button jumps to it), each trip page has **Pictures for this trip** (a trip picture of the family living their plan, or a countdown, birthday, welcome-home or bon voyage card), and the **Review & edit** tab of an itinerary or proposal has a **Pictures** panel: a cover plus one picture per day (itinerary) or per option (proposal), or a photo from the trip's gallery placed as it is. Trip pictures read the trip's plan (`tripPlan` in `worker/images.ts`: the latest itinerary, otherwise the latest day-by-day plan in the conversation, without the notes). With the family's photos (or earlier trip pictures) picked, it's that family in the picture. Without them, the prompt says not to guess what the family looks like: the picture shows the place and the moment with no people, or people only far away or from behind (`NO_FAMILY_PHOTOS` and `PLACE_SCENES` in `worker/images.ts`), unless her words say who to show. Document pictures are stored with `purpose = 'document'` (migration 0005) so they stay out of the trip's gallery; the document JSON holds their ids (`coverPhoto`, `days[].photo`, `options[].photo`), the edit route only accepts this trip's pictures, and the browser embeds them as data: URLs so the HTML file and the PDF carry them. Jillian picks a shape (Square, Portrait 4:5, Story 9:16, Wide 16:9), can add up to 3 of her own photos, says what it should show, and clicks **Make an image**. **Change this one** sends the image back with her new instructions; **Download** saves it for posting.

- The Worker (`worker/images.ts`) builds the prompt itself from the saved post (without the notes), the trip details or (for Picture Perfect) her business, plus her words and `brains/images.md`, then calls Google's `gemini-nano-banana-2.1` at 1K (`IMAGE_MODEL` in `worker/gemini.ts`). The browser only sends ids, a shape and her words.
- `brains/images.md` only blocks branding problems (copied logos, an "official" look, a character as her logo, suggesting she works for Disney or Universal) and unconfirmed prices or dates. Google applies its own rules and may refuse an image.
- Photos are shrunk to 1600 px JPEG in the browser before upload (5 MB limit; JPEG, PNG or WebP checked by their first bytes). Her words go through the same card/SSN/passport guard and contact masking as everything else.
- At most 100 new images across the site in any 24 hours (`DAILY_IMAGE_LIMIT` in `shared/images.ts`), as a cost guard.

## Chat and the microphone

Besides the tools, there's a free-form chat (`#/chat`, also reachable from the "Or just ask me anything" bar on the home screen). It uses the same reference pack plus `brains/chat.md` and can search the web. Chats are saved under **Your chats**, where she can pin or delete them.

The microphone button uses the browser's built-in speech recognition (Safari and Chrome on a Mac). What she says is typed into the box for her to check and send; it isn't sent automatically. Where the browser can't listen (e.g. Firefox), the button doesn't appear. Note that Safari and Chrome do the speech-to-text on Apple's or Google's servers.

## Local development

Needs Node.js 22 or newer.

```bash
npm install
cp .dev.vars.example .dev.vars   # then add a real Anthropic API key and pick the magic words
npm run db:migrate:local         # creates the local D1 tables under .wrangler/
npm run dev
```

## Signing in

The site asks for one shared password, called "the magic words". It comes from the `APP_PASSWORD` secret and is never in this repository. Capitals, spaces and punctuation don't matter, so "Magic Words!" and "magicwords" are the same password. A successful sign-in sets a signed, HttpOnly cookie that lasts 30 days, and opening or using the site renews it, so she stays signed in while she keeps using the site. If she is signed out in the middle of something, the sign-in box opens on top of the page and what she was doing carries on afterwards (`src/lib/reauth.ts`); edits to a document that she hasn't saved are kept in her browser until she saves them or throws them away (`src/lib/unsavedEdits.ts`). Every request turned away is logged with its reason (`signed-out` in the Worker's logs). The form has a hidden username ("Magical Moments") so Chrome and Safari offer to save the password. Changing `APP_PASSWORD` signs everyone out. After 10 wrong tries from one IP address in 15 minutes, sign-in answers "Too many tries" until the window passes.

Because anyone who knows the magic words can spend API credit, keep them out of anything public and keep the Anthropic spend limit in place. For a stronger lock, you can also turn on Cloudflare Access for the Worker; it works alongside the password with no code changes.

| Script | What it does |
|---|---|
| `npm run dev` | Local site + Worker at http://localhost:5173 |
| `npm test` | Unit tests (Vitest) |
| `npm run typecheck` | TypeScript check |
| `npm run build` | Production build into `dist/` |
| `npm run build:plugin` | Rebuild `plugin/` and `dist-plugin/magical-vacations.zip` from `brains/` |
| `npm run cf-typegen` | Regenerate `worker-configuration.d.ts` after changing `wrangler.jsonc` |
| `npm run db:migrate:local` | Apply new files in `migrations/` to the local D1 database |
| `npm run db:migrate` | Apply new files in `migrations/` to the live D1 database |
| `npm run deploy` | Build and deploy to Cloudflare |

## Deploying (one time)

You need a Cloudflare account on **Workers Paid ($5/month)**, because the free plan's 10 ms CPU limit is too tight for streaming long replies, and an Anthropic API key.

1. `npx wrangler login`
2. `npx wrangler secret put ANTHROPIC_API_KEY`, then paste the key.
3. `npx wrangler secret put APP_PASSWORD`, then type the magic words Jillian will use.
4. `npx wrangler d1 create magical-assistant`, then copy the `database_id` it prints into `wrangler.jsonc`, and run `npm run db:migrate` to create the tables.
   Then `npx wrangler r2 bucket create magical-assistant-images` for the images.
   For images, make a key at https://aistudio.google.com/apikey (restrict it to the Gemini API, turn on billing, and set a monthly spend cap on the **Spend** page), then `npx wrangler secret put GEMINI_API_KEY`. Without it, everything else works and images say "Images aren't connected yet".
5. `npm run deploy`. The site is now at `https://magical-assistant.<your-subdomain>.workers.dev`, and at the custom domain in `routes` in `wrangler.jsonc` (`magicalvacations.pilotandproof.com`, a Custom Domain on the pilotandproof.com zone in the same Cloudflare account; the deploy creates its DNS record and certificate). `workers_dev: true` keeps the workers.dev address on, because adding `routes` would otherwise turn it off.
6. **Auto-deploy from GitHub:** **Settings → Builds → Connect** to this repository, and set:
   - **Build command:** `npm run build`. The Vite build writes the deploy config and bundles `brains/` into the Worker, so `wrangler deploy` on its own won't work.
   - **Deploy command:** `npx wrangler deploy`

   Every push to `main` then redeploys. The Worker name must stay `magical-assistant` to match `wrangler.jsonc`. Auto-deploy doesn't touch the database: when a change adds a file to `migrations/`, run `npm run db:migrate` **before** pushing, because the push deploys the new code straight away.

   **Status:** turned on 2026-10-31. Cloudflare's GitHub app is installed on this repository only; build logs are under **magical-assistant → Deployments** in the Cloudflare dashboard.
7. **Cap the spend:** in the Anthropic Console, set a monthly limit for the workspace that owns the key (for example $25), and a monthly spend cap in Google AI Studio (for example $10).

Rough cost: an email, inquiry review or post is a few cents; a trip plan with web searches is about $0.25–0.50, up to about $1 when it uses all 20 of its searches (every reply that can search, including chat and Spread the Magic, may run up to 20; each search is $0.01 plus the tokens it reads, and the cap is `WEB_SEARCH` in `worker/claude.ts`); each follow-up message in a trip or chat re-reads the saved conversation (mostly from the prompt cache, so cheaply); a client document is a few cents to about $0.20. An image is about 3.4¢ (Google, Nano Banana 2.1 at 1K), billed to the Google account that owns `GEMINI_API_KEY`.

## The Claude app plugin

`npm run build:plugin` writes `plugin/magical-vacations/` and `dist-plugin/magical-vacations.zip`. A GitHub Action (`.github/workflows/plugin.yml`) rebuilds and commits `plugin/` whenever `brains/` changes on `main`. `.claude-plugin/marketplace.json` lets the Claude app add this repository as a plugin marketplace. Install steps are in [docs/MAINTAINING.md](docs/MAINTAINING.md).
