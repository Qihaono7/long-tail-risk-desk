# Long Tail Hackathon — rules summary
# Sources (read 2026-12-03):
# - Superteam Earn listing: https://superteam.fun/earn/hackathon/long-tail
# - Builder Kit: https://gcko.io/ao8aje5
# - API access form: https://tally.so/r/4arjxO
# - Coverage: https://solanacompass.com/news/solana-perps-and-prediction-markets-hackathon-offers-51k-as-superteam-and-coingecko-open-the-long-tail-hackathon

## Dates (UTC unless noted)
- Build window: 1–15 Dec 2026
- Submission deadline: 15 Dec 2026, 23:59 UTC = 16 Dec 2026, 07:59 SGT
- Results: 22 Dec 2026, 12:00 UTC

## Prizes (corrected 2026-12-03 — ChatGPT cross-check vs the Earn listing)
- $25,000 USDC total is across ALL 4 tracks; each track carries $6,250 cash.
- **5 winners PER track**: 1st $3,000 + CoinGecko Lite plan 1 year; 2nd $2,000 + Lite 1 year;
  3rd $1,250 + Lite 1 year; 4th–5th CoinGecko Analyst plan 1 year (no cash).
  (4 tracks × 5 = 20 winners total; "$100,000+" headline = cash + CoinGecko's own
  valuation of the API plans.)
- **Analyst API access application closes 12 Dec 2026, 23:59 UTC** — claim early.
  Free until 31 Dec 2026 (normally $129/month), 500,000 calls, 500 req/min.

## Tracks
1. Analytics, data and media — dashboards, research and publishing tools on market data
2. AI agents — agents that research, monitor, decide and act on live CoinGecko data
3. Consumer apps — apps, wallets, widgets and payment flows for everyday users
4. Trading and financial markets — trading bots, backtesters, tools for sizing and
   managing positions  ← WE ARE HERE

## Entry rules (Builder Kit — operative rules)
- A working product that uses Solana; built during the hackathon
- One starter "recipe" per track exists to learn from — a recipe with a new skin
  will NOT be considered for prizes
- NEVER commit API keys: key in `.env`, share `env.example` instead.
  A leaked key takes the entry out of the running.
- Show "Data by Coingecko API" wherever the data appears
- Kit sets up CoinGecko MCP server + agent skill, and Solana MCP server + dev skill
  for AI-coding-tool builders

## Submission fields (Superteam Earn)
- Public GitHub repository
- Demo video, max 3 minutes
- Project name
- Role of the CoinGecko API
- How the project uses Solana
- Team members' names on X

## Judging criteria — GAP
- The Earn listing's FAQ section (eligibility, multiple-track entries, prior work)
  is JS-rendered and did not come through in text fetch; no per-track scoring
  rubric was retrievable from any public source on 2026-12-03.
- Do NOT quote a rubric. The operative guidance is the Builder Kit + the
  hackathon theme: a real product people will actually use to trade/follow markets.
- NOTE: the "could this be a real product people will actually use?" judge
  question is documented for the sibling Perps hackathon, not Long Tail —
  do not attribute it to Long Tail.

## API access (Analyst key, free until 31 Dec 2026)
- Form: https://tally.so/r/4arjxO — key is emailed to you
- Fields: email; name; X handle (optional); Superteam Earn profile link (required,
  used to match registration to participation); GitHub profile URL (optional);
  country of residence (required, for eligibility)
- NO wallet, NO KYC, NO payment
- Access: REST + WebSocket, NOT webhooks. Plan normally $129/month.
- PREREQUISITE: a Superteam Earn account + profile first (the form asks for the
  profile link, and submission itself goes through Earn).

## Steps needing Lyu (do NOT do these for her)
1. Create / log into a Superteam Earn account; copy her Earn profile link.
2. Fill the Tally form (email, name, country of residence; optional X + GitHub).
3. Wait for the emailed Analyst API key; hand the key to the build (it goes in
   `.env` only, never in chat/files/repo).
4. Create the public GitHub repo `Qihaono7/long-tail-risk-desk`
   (browser or manual — the GitHub App token has no repo-create permission).
5. At submission time: the Earn submission itself is her step (account-bound).

## Direction decision (2026-12-03) — SETTLED by Lyu 08:33
**Merged Exit-First Tail Risk Desk.** Core question: "How much of this token can I
buy today while retaining a reasonable ability to exit under stressed market
conditions?" The old static 0–100 risk score is a SECONDARY indicator only —
never the product. Tagline: "Know your exit before you enter."
- ChatGPT's frame: Exit Curve (position size vs modeled exit impact under
  current / −50% / −75% liquidity), interactive stress engine (liquidity-removed
  and price-decline sliders), risk-budget position sizing
  (Q* = max Q with stressed loss ≤ budget), explainable policy checks that are
  never averaged away, Jupiter quotes only (no execution), paper-trade ticket.
- Gemini's live elements: WebSocket live pool stats where the Analyst plan
  supports them (polling fallback until the key arrives), read-only wallet
  holdings context (paste address, no connect, no signing).
- UI: dark Bloomberg-terminal style, one desktop screen, three focal points
  (market / exit depth / risk engine).
Rejected / deferred (and why):
- **Guardrail Swap's live execution** (Gemini's #1): deferred — it needs the
  user's wallet connected and real funds in the demo trade. Per Lyu's rule
  (2026-12-03: nothing trading-related touches real money until she says so),
  execution stays quotes-only + paper trading.
- **TailReplay** (ChatGPT #2, Gemini #3 — replay historical crashes): kept as a
  possible supporting feature only if time remains after the P0 build.
- **ExitMap** (ChatGPT #3 — whole-portfolio liquidation): post-hackathon
  expansion, not in scope.
- **Cross-Asset RWA Spread Trader** (Gemini #2) and **Long-Tail Regime
  Backtester** (Gemini #3): not pursued — weaker fit for the Trading track's
  "are the numbers right, and is the risk handled?" lens and heavier to build
  in 10 days.
Original direction (superseded, kept for the record): Track 4, Tail Risk Desk —
risk score + position sizer for Solana long-tail tokens. Reasons: the track
description literally lists sizing/managing positions; CoinGecko onchain data
is the core input; the Solana mint is the core identity; real daily trader
need; Lyu's proven desk rules are the differentiator; buildable as a
single-page app + tiny proxy in days; demo is crisp.
Considered and ranked below (original three-way, 2026-12-03):
- #2 AI agents — watchlist anomaly agent (monitor/decide/act). Real need, but
  needs scheduler + notifications + onchain acting; heavier, demo harder in 3 min.
- #3 Analytics — tokenized-stock screener. Weak: it IS the Builder Kit's own
  starter recipe; a reskin will not be considered for prizes.
