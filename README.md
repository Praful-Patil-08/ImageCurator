# FrameDNA Curator

FrameDNA turns a creator’s public YouTube uploads into a thumbnail review queue.
Review designs as **Bad**, **Average**, or **Good**, record the reason, and find
earlier decisions in **My Reviews**. **Ask Laya** compares the current design
traits with your prior independent ratings.

## Implementation decisions

- **Import latency.** Open the queue with five entries and fetch the next batch
  while the reviewer works. The browser loads the current image directly from
  YouTube and can preload one upcoming image. In one four-year MKBHD test, the
  first thumbnail was ready to rate in 1.3 seconds. Fetching the complete list of
  380 entries took 18.2 seconds through the previous importer.
- **Queue scope.** Search by creator and filter by category, time period, or
  video format. YouTube’s public metadata can leave some formats unclear.
  **All videos** keeps those uploads available for review.
- **Review history.** Keep current ratings and their revisions visible.
  Account-backed saves use request IDs so connection retries reuse the original
  request. Supabase scopes each account’s history to that reviewer.
- **Personalized hints.** Show matching prior ratings before the reviewer has
  enough examples for a calibrated Laya decision. Record when a reviewer saw
  a hint so independent ratings can be used for later fitting.

## Local curator

```sh
npm ci
npm run dev
```

Use Node.js 22.18 or newer. Open the address printed by Vite. A new workspace
opens **Discover**. The **Review** tab also has six original sample thumbnails
for a fresh workspace. Local ratings are saved in this browser. Use Left, Up,
or Right to rate, Space to skip, and Ctrl or Command + Z to undo.
On touchscreens, swipe directly on the image. **Save data** disables preloading.

**Discover → Import JSON list** accepts an array of titles and HTTPS image URLs.
It replaces the untouched sample queue or appends unique entries to an active queue.

```json
[
  {"title": "An authorized thumbnail", "url": "https://example.invalid/thumbnail.jpg"}
]
```

**Export ratings** saves the current local ratings as JSON. These are review
records. The Laya training format below also needs reviewer identifiers, rubric
versions, visual traits, and eligibility fields. Account sign-in, cross-device
sync, and YouTube import work as described below.

### Discover and review

For local use, copy `.env.example` to the ignored `.env`, set `YOUTUBE_API_KEY`
to your restricted YouTube Data API v3 key, and restart `npm run dev`.
The dev server handles the Google requests.

Open **Discover** to search for any public YouTube creator by name, exact
`@handle`, or channel ID. Choose a domain using YouTube’s video categories,
set a time period from one to five years (two by default), and select a channel.
Choose **All videos**, **Full videos**, or **Shorts** under **Video format**.
The importer uses YouTube’s Shorts thumbnail when available and otherwise uses
duration and player dimensions. **All videos** includes unclassified uploads.
Check the summary and click **Import this** to start loading the queue. The
first five entries open Review. The next five arrive when two or fewer unrated
entries remain. **Save data** defers the next batch until the current one runs
out. The review screen loads the current image and, with preloading enabled,
one upcoming image.
Discover offers **Resume review** for the current queue while its previews are
available. When the queue is complete, open **My Reviews** or discover another
creator.

**My Reviews** filters ratings and reasons, opens revision history, and lets you
edit a saved rating. Local reviews stay in the current browser. Export existing
local reviews before switching to a Supabase account for a copy of those records.

### Shared account setup

1. In Supabase, disable public sign-ups and create each founder's confirmed
   email/password user. Add the project URL and publishable key to `.env` as
   `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
2. Link the Supabase CLI to your project and run `supabase db push`. This applies
   the migration in `supabase/migrations/`.
3. Set `YOUTUBE_API_KEY` in Supabase Edge Function secrets. Deploy the importer
   with `supabase functions deploy import-mkbhd --no-verify-jwt`. The function
   checks the supplied user token with Supabase Auth before using the key.
4. Restart the local app or rebuild the frontend with the two public settings.
   Sign in and import. Account ratings are stored in `public.review_events`.
   Private reviews are scoped to the signed-in user. Use **Discover** on a new
   device to load previews alongside your existing ratings.

For a hosted frontend, set the two public Supabase variables in the hosting
build environment, run `npm ci` and `npm run build`, and publish `dist/`.
The nested upstream Laya checkout, the local model cache, editor settings, and
private environment files are excluded from the FrameDNA repository.

YouTube preview metadata is refreshed on re-import and expires in the app after
29 days. Previous ratings stay available when a preview is unavailable.

```sh
npm test
npm run build
python3 -m unittest discover -s tests
```

## Personal thumbnail hints

On a review card, choose a **Design trait** and click **Ask Laya**. The first
line compares your own independent ratings with matching traits. Examples
include reasons such as “clear focal point,” “readable typography,” and “low
contrast.” Choosing a trait also attaches it to your next rating. Reviews made
after seeing a hint are marked so future fits can use independent decisions.

The local dev server checks the trained Laya model after at least 60 usable
reviews with varied ratings. It can still abstain. The browser sends your
design observations and ratings to the local inference process. The trained
path uses `.framedna-private/venv/bin/python` and the cached weights described
below. Set `LAYA_PYTHON` in the server environment to select another Python.
A static deployment can show the prior-review comparison from the browser.

`curator_laya.py` specializes Laya for a reviewer's **Bad / Average / Good** judgments
of thumbnail design, including music artwork. A local inference host describes an
authorized original once at a 480-pixel preview size. It asks about focal point,
lettering, layout density, dominant subject, and subject contrast. It drops uncertain
observations. Only these visual traits enter the preference model. Titles, artist
popularity, audio, captions, and other reviewers' ratings are excluded.

Install the pinned Laya dependency with its vision extra in a Python 3.10+
environment on the inference host. The first model load needs pretrained
weights.

```sh
python3 -m venv .framedna-private/venv
. .framedna-private/venv/bin/activate
export HF_HOME="$PWD/.framedna-private/hf"
python -m pip install -r requirements-laya.txt
python curator_laya.py describe /path/to/authorized-original.jpg > .framedna-private/design.json
```

Keep one current row per reviewer and artwork version in a private JSON Lines export.
Copy `asset_version`, `rubric_version`, and `features` from the descriptor. Use the
same rubric version for the review itself. A shared `design_family` ID
keeps related artwork or template variants in the same evaluation split. Use the
actual permission and independent-review status from your records. Example format:

```json
{"reviewer":"founder-1","asset_version":"example-version","rubric_version":"thumbnail-design-v1","design_family":"example-cover-series","features":{"focus":"one focal point","text":"legible text"},"rating":"Good","training_eligible":true,"independent":true}
```

```sh
python curator_laya.py fit .framedna-private/reviews.jsonl --reviewer founder-1
python curator_laya.py suggest .framedna-private/design.json --reviewer founder-1
```

With no personal profile, the suggestion is `null`. Passing `--blind` also returns
`null`. A qualifying suggestion contains a rating and one sentence with counts from
that reviewer's history. A suggestion never writes a review. For repeated requests,
keep one `ReviewerHints` session per authenticated reviewer on the inference host.
Supply blind status from the assignment and reload the session after refits or
permission changes. CLI reviewer IDs select local files and provide no authentication.

### How a reviewer qualifies for hints

The workflow fits a small decision head with Laya's `VegaAgent.fit`. The image reader
stays frozen. The training export includes only independent, training-eligible
judgments. Stable hashing assigns each design family to fitting, calibration, or
testing in approximate proportions of 65%, 15%, and 20%. The fit report returns the
actual counts. Skips and designs without usable observations contribute no labels.

The pilot enables hints after at least 10 hints on held-out designs, at least 80% of
those hints matching the reviewer, and more matches than guessing the reviewer's
most frequent training rating on those same designs. These are initial settings.
They do not establish future accuracy. The report includes hints shown, correct
hints, and baseline matches. Each hint also needs Laya to select the fitted head,
route the decision as reliable, and have a matching visual trait that occurred in
at least three prior designs with the suggested rating and at least two thirds of
that trait's rated examples. Individual sessions suppress previously reviewed artwork.

To judge whether the hints help people, compare time per decision and later rating
reversals with hints enabled and hidden on different, comparable samples. Keep
blind ratings available for evaluation as the collection grows.
