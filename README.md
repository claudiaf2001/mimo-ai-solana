# mimo

Public app: https://mimo-tips.up.railway.app

## Why we built mimo

### Beauty is the cash machine of retail

The global beauty industry is worth about $450 billion a year, and it grows about 5% a year to 2030 (McKinsey & Company, State of Beauty 2025). People do not buy skincare once. They buy it every month, for years, and they keep adding to it.

The reason is simple: almost everyone wants to look good and stay young for as long as possible, and they are willing to do a lot for it. For many women, skincare is not a luxury. It is a must: a long-term investment in themselves, often put before other needs.

And here is the fact: when we want to buy something expensive, we do a lot of research. We ask AI, we ask people, and we even ask a doctor if we can. All of that costs energy, time and more money. We made it simpler.

### But the investment runs blind

We can't trust beauty reviews anymore. Influencers are paid to praise products. "Holy grail, 10/10 #ad" tells you nothing. And most reviews are written on day one, before the product had time to work.

Nobody measures the result. People spend money on their skin for months, then cannot say if it worked. "I think my redness is better?" is a feeling, not a result. Memory is short, and the light in the bathroom mirror changes every day.

### So we built mimo

mimo is a beauty companion: a friend you can share your day with. It is a small blue cloud mascot. You interact in the simplest way: just open the camera, scan, and talk.

## What mimo does

mimo is an AI beauty companion with a mascot. You talk to it about your skincare: the products you use, how your skin feels, and what worked. mimo turns what you share into your own skin record, checks the products you name, and warns you when two products clash.

Honest reviews earn points. A valid review mints points on Solana. You spend them in the mimo store to feed the mascot, dress it up, or buy it a treat. Points never depend on what a review says.

This is a demo on Solana devnet. Product lists and peer reviews are sample data, and the screens that show them say "sample".

## Contents

- [Why we built mimo](#why-we-built-mimo)
- [What mimo does](#what-mimo-does)
- [Folders](#folders)
- [Run](#run)
- [How it works](#how-it-works)
- [The agent](#the-agent)
- [Points on Solana](#points-on-solana)
- [Sign-in with Dynamic](#sign-in-with-dynamic)
- [Product check with Firecrawl](#product-check-with-firecrawl)
- [Voice with ElevenLabs](#voice-with-elevenlabs)
- [Android app and Solana Mobile](#android-app-and-solana-mobile)
- [Database](#database)
- [Env files](#env-files)
- [Tests](#tests)
- [Cost](#cost)
- [Data and privacy](#data-and-privacy)

## Folders

| Folder | What it holds |
| --- | --- |
| `src/` | The web app (React, Vite). The Android app shows this same app. |
| `server/` | The API server (Hono): the agent turn, voice, product check, points, live camera relay, database. |
| `shared/` | Types and rules that the app and the server both use (shop, points, product match). |
| `solana/` | The Anchor program `mimo_points` and the devnet addresses. |
| `public/` | Landing page media, logo. |
| `apk/` | The Android app: `apk/mimo.apk`. |

## Run

One app port, one API port:

| What | Where |
| --- | --- |
| App | http://localhost:5175 |
| API | http://localhost:8788 (the app calls it through `/api`) |

1. Install the packages.
   ```bash
   npm install
   ```
2. Copy the env templates and fill them in. See [Env files](#env-files).
   ```bash
   cp .env.example .env
   ```
   ```bash
   cp .env.app.example .env.development.local
   ```
3. Start the app and the API together.
   ```bash
   npm run dev
   ```
4. Open http://localhost:5175 and sign in.

## How it works

- **Landing page first.** Signed out, the front page is the story landing page. After sign-in, the app opens. While Dynamic makes the wallet, mimo talks to you on the landing page.
- **Talk.** Tap the mic and tell mimo one answer or one story. mimo replies in its own voice and writes what it heard into your record: products you use, a review, how your skin is doing.
- **Live camera.** Show a product to the camera and talk. mimo sees the product, answers in its voice, and each exchange goes into the chat.
- **Shelf.** Your products. mimo watches them for clashes and says when and how a combination can still work. A product mimo does not know is looked up on the web (Firecrawl), and its ingredients are read, so the clash check covers it too.
- **Camera.** Scan a product label, or check your skin.
- **Explore.** Products ranked by reviews from people with your skin type.
- **mimo store.** Fur colors, accessories and eight treats, bought with points.
- **Food.** Each chat turn, spoken turn, live camera exchange and review eats one talk. mimo has 10 free talks a day. Treats add more talks (2 for a rice cracker, up to 22 for a party cake), and those carry over. When mimo is hungry, the snack panel replaces the chat input and the mic. Shelf warnings still show.

Your memory (stories, shelf, diary) stays in this browser, kept apart for each account. The server keeps a copy of what mimo heard (see [Database](#database)).

## The agent

Each message is one turn. A turn goes through these steps:

1. **Read.** TypeSafe Jev reads the message (`server/read.ts`) and labels it: the subject, the products, the feeling. It has a time budget; when it is late or has no key, the turn continues without it.
2. **Route.** The labels pick a lane (`server/route.ts`):
   - `routine`: mimo's code reads the answer from your records. No model call.
   - `advice`: mimo's code searches the catalog first, then one model call writes the reply.
   - `talk`: one model call. The model can use tools: `find_products`, `peer_reviews`, `check_shelf`, `my_history`, `read_link`.
3. **Reply.** The chat model writes the reply in one fixed shape (`server/chat/contract.ts`): the words, a mood, an optional question with answer chips, and the evidence it used.
4. **Record.** What mimo heard becomes records (`server/observe.ts`): products used, reviews, progress. New products go to your shelf. A review is offered to you before it is shared.

**Where the model runs.** The app runs the chat model itself with Firebase AI Logic (`src/lib/ai/`): Gemini on the device when the device has a model (Gemini Nano in Chrome, the Android on-device model), and Gemini in the cloud when it does not. The server then does steps 1, 2 and 4, and the app does step 3. When the app has no Firebase set up, the server runs the whole turn with the model in `CHAT_PROVIDER` (OpenAI or Claude).

**Live camera.** The server relays the camera and the mic to Gemini Live (`server/live.ts`) and keeps the key. Live models answer only in audio, in Gemini's own voice. The app does not play that audio. It takes the text of each reply, speaks it in mimo's ElevenLabs voice sentence by sentence, and stops when you talk over it. Each exchange goes into the chat and through the same record step as a typed story. Limits per session, per user and per day are in `server/live-guard.ts`.

**Judgment rules.** mimo uses neutral words about skin and never judges how skin looks. A product clash is a warning with a plan that still works, not a "no". Every claim shows its source.

## Points on Solana

The program is in `solana/` (Anchor 0.32.1). Devnet addresses (`solana/deployment.devnet.json`):

| What | Address |
| --- | --- |
| Program `mimo_points` | `HQ6GREfc4MPH59sSMPV5yxn8aqYEmk1gr1DyDmbwBd3i` |
| Points mint (Token-2022, "Mimo Points", MIMO) | `Bs59GoTxTRAEPzgMMtL8m3xTFFHiwTMkiBfibis58YyB` |
| Config (mint authority) | `34fL54xNkB2kPGmtqhbjiAW2WCyo9NPK3JUYGWJAbaQb` |
| Sponsor (pays fees and rent) | `5gfum7jVAPrKG2gfM5xDg6iFZikx3YquLbUaRSHCK39d` |

**Points are a token that cannot be sent.** The mint uses the Token-2022 NonTransferable extension. Points can be earned and spent, not traded.

**Earn (mint).**

1. You share a review, or tell mimo a story about a product.
2. The server checks the product: mimo's catalog first, then Firecrawl on the web.
3. The server signs `record_review`. The program records the review by the sha256 hash of its content (one `Review` account per hash, so the same review never mints twice) and mints the points: 20 for a review, 10 for a story. The program refuses more than 100 points in one call.
4. You sign nothing and need no SOL.

**Spend (burn).**

1. You pick an item in the mimo store.
2. The server builds the transaction with the sponsor as the fee payer.
3. Your wallet signs it. The server adds the sponsor's signature only to a transaction that it built itself, then sends it.
4. `buy_item` burns the price and records the item as yours (furs, accessories). `buy_treat` burns the price and feeds mimo.

**Wallet proof.** The Dynamic sign-in token does not carry the wallet. So after sign-in, the wallet signs one message (`shared/chain.ts`, `linkMessage`) once. The server checks the ed25519 signature and returns a wallet ticket (HMAC, 30 days). The app sends the ticket with each points call.

**Limits.** Each account earns points for at most 10 reviews and stories a day, and for one per product per day (`server/chain/routes.ts`).

**Keys.** The upgrade authority (deploy key) and the sponsor are two different keys. A leaked sponsor key cannot change the program, and `set_authority` rotates the sponsor.

**Build and deploy.**

```bash
npm run chain:build
```
```bash
npm run chain:deploy
```

`chain:build` builds the program and copies its IDL to `server/chain/`. After a deploy, a one-time setup makes the mint and the config, writes the store items on chain, and saves the addresses to `solana/deployment.<cluster>.json`. The devnet addresses above are already set up.

## Sign-in with Dynamic

Dynamic JavaScript SDK, headless: Google or an email code, in mimo's own dialog. After sign-in, Dynamic makes a Solana embedded wallet for you. The server checks the Dynamic token against the environment's public keys (JWKS) and reads only the user id.

Dynamic dashboard settings that must be on: Solana (Chains and Networks), Solana embedded wallets, email sign-in, Google sign-in (it needs a Google OAuth client).

## Product check with Firecrawl

Firecrawl is a web search and page reading service. mimo uses it from the server only; the key never goes to the app.

- **Is the product real?** Before a review mints points, the server looks for the product in mimo's catalog. When it is not there, the server sends one Firecrawl search (`/v2/search`) for the brand and product name. A result page that names the product counts as proof. Results are cached for a day.
- **What is in it?** When a product mimo does not know joins your shelf, Firecrawl reads up to two ingredient pages (`/v2/scrape`, as markdown). The server finds the ingredient list (INCI), and maps it to actives (retinoids, AHA and BHA acids, niacinamide and more, in `shared/match.ts`). The shelf keeps the list, so the clash check covers the product and the app asks only once.
- **Privacy.** Only the brand and product name leave the server. Never your words, your name or your wallet.
- **Limits.** 40 product lookups a day per user (`POST /api/products/lookup`).

Without a key, the web check is skipped and the review is marked "sample".

## Voice with ElevenLabs

- **One voice everywhere.** The landing page clips and every spoken reply in the app use the same ElevenLabs voice (`ELEVENLABS_VOICE_ID`), the same model (`eleven_multilingual_v2`) and the same voice settings. The server speaks with timestamps (`POST /api/voice/speak`), so the mascot's mouth follows the words. The app plays the audio through Web Audio.
- **Listening.** The browser's own speech recognition where it works (Chrome, Safari). Where it does not (Brave, for example), mimo records the turn and the server transcribes it with ElevenLabs Scribe (`POST /api/voice/listen`). The key needs the "Speech to Text" permission for that.
- **Live camera.** Gemini Live hears you and writes the reply; ElevenLabs speaks it in mimo's voice.
- **Limits.** Spoken lines are cached. Each user has a daily limit of characters and transcriptions, so one account cannot spend all the credits.

When the voice is not available, the app shows why on the screen. It does not switch to another voice in silence.

## Android app and Solana Mobile

The Android app is `apk/mimo.apk`. It is built for Solana Mobile devices.

The Android app shows the same web app (`src/`), so every screen and every rule above is the same. The app adds what only a phone can do well:

- **Camera.** The product scan, the skin check and the live camera use the phone's camera directly.
- **Push notifications (OneSignal).** mimo reminds you of your routine, and tells you when it is hungry or when new reviews of your products come in.
- **Tap to pay.** Pay for the subscription (it feeds mimo every day) and for purchases in the mimo store with one tap.

Points and the wallet are the same as on the web: sign in with Dynamic, and your points follow your account.

## Database

Postgres (on Railway). It keeps what mimo hears, for each signed-in user:

- `turns`: one row per chat turn that heard something: your words, the reply, the products, feelings, facts and events.
- `observations`: one row per product used, review, or progress in that turn.

This is the data that mimo learns from over time: which products people use, how they feel about them, and what changed. Today the product facts come from Firecrawl; over time they come from this history.

The user is stored as a hash of the sign-in id, never the email or the wallet.

One statement per turn, sent after the reply. Nothing runs when nobody talks: no timers, no polling, no retries.

## Env files

| File | For | Keys |
| --- | --- | --- |
| `.env` | server (secret) | `MIMO_SESSION_SECRET`, `DYNAMIC_ENVIRONMENT_ID`, `SOLANA_CLUSTER`, `MIMO_SPONSOR_KEYPAIR`, `FIRECRAWL_API_KEY`, `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `GEMINI_API_KEY`, `DATABASE_URL`, fallback chat model keys, `TYPESAFE_API_KEY` |
| `.env.development.local` | app (public ids) | `VITE_DYNAMIC_ENVIRONMENT_ID`, `VITE_FIREBASE_*` |

Templates with notes for each key: `.env.example` (server) and `.env.app.example` (app). A missing key turns its part off, and the app says so. Never commit `.env` or a keypair.

## Tests

```bash
npm test
```

The chain tests run on a local validator:

```bash
npm run chain:local
```
```bash
npm run test:chain
```

## Cost

- No timers and no polling. Each request makes a fixed, small number of calls.
- Postgres: one write per chat turn that heard something.
- Solana (paid by the sponsor): about 0.0018 SOL rent for each review record, plus about 0.0034 SOL once per user (member account and points account). The network fee is 0.000005 SOL. On devnet this is free.
- Firecrawl: 2 credits per new product search, plus 1 per ingredient page.
- ElevenLabs: characters for each spoken line (cached), and one transcription for each spoken turn when the browser cannot listen.
- Gemini Live: billed while a live session is open; sessions have time limits.

## Data and privacy

- Your memory stays in the browser. The server keeps what mimo heard under a hash of your sign-in id.
- On chain: your wallet, the product id and the hash of each review. Never the review text, the email or a name.
- Reviews are anonymous to other users.
- mimo is a skincare companion, not medical advice.

## License

MIT. See [LICENSE](LICENSE).
