# Tail Risk Desk — Exit-First Trading

**Track:** Trading and financial markets (Superteam × CoinGecko Long Tail, 1–15 Dec 2026)

**Tagline:** Know your exit before you enter.

A pre-trade risk terminal for Solana long-tail tokens. It answers one question:
**how much of this token can I buy today while retaining a reasonable ability
to exit under stressed market conditions?**

- **Exit Curve (signature):** position size vs modeled exit price impact under
  current liquidity, 50% liquidity removed, and 75% liquidity removed — one
  chart shows why size matters.
- **Interactive stress engine:** sliders for liquidity removed and token price
  decline; modeled loss and the position recommendation update live.
- **Risk-budget position sizing:** risk budget = portfolio × risk tolerance;
  Q* = the largest position whose stressed loss stays inside the budget.
  Proposed $2,000 can come back capped at $899, with the math shown.
- **Explainable policy checks, never averaged away:** mint verified, mint
  authority revoked, Jupiter exit route exists, minimum liquidity, round-trip
  cost vs limit, stressed exit loss vs budget, pool maturity. Any fail blocks
  or resizes the trade. Decision: ACCEPT / RESIZE / REJECT.
- **Jupiter quotes only — no execution, no custody, no wallet signing.**
  Paper-trade ticket with the risk assessment attached, decision log on disk.
- **Live data:** price + SOL ticker polled every 20s (Analyst WebSocket plugs
  into the same `/api/live` shape when the key arrives); read-only wallet
  holdings context (paste an address, never connect).
- The old 0–100 risk score is still shown, but only as a **secondary signal** —
  the decision comes from the checks and the stress engine, never the score.

## Why this wins

- It is execution-aware, not another token screener: CoinGecko **onchain**
  data (price, liquidity, FDV, pool age, volume) + Jupiter size-specific
  entry/exit quotes + Solana RPC mint verification are the core inputs.
- Solana is the core identity: every analysis starts from a Solana mint;
  the mint itself is verified on-chain (authorities, decimals, supply).
- It is a tool a real trader uses before every trade, not a demo shell.

## Run it

```bash
cp .env.example .env   # put COINGECKO_API_KEY in .env (Analyst key from the hackathon)
node server.js         # serves http://localhost:3000
```

No build step, zero npm dependencies (Node 18+ built-in `fetch` + `http`).
The API key lives **only** in `.env` on the server — never in client code, never
committed. See `RULES.md` for the hackathon rules (no leaked keys = disqualified).

Without a key, market data works on CoinGecko's public API and pool data comes
from GeckoTerminal's public API (CoinGecko's own DEX data service — the same
data the onchain endpoints serve). With the Analyst key set, the proxy
auto-switches to the pro onchain endpoints. Either way the UI labels the
source. All modeled/stress figures are labeled as simulations, never as live
quotes.

## Attribution

Data by CoinGecko API. Shown on every screen that displays market data.

## Submission checklist

- [ ] Public GitHub repo `Qihaono7/long-tail-risk-desk` (create via browser / Lyu)
- [ ] Demo video ≤ 3 min
- [ ] Project name, role of CoinGecko API, how it uses Solana, team X handles
- [ ] ChatGPT + Gemini review before submitting
- [ ] Submit on Superteam Earn by 15 Dec 2026, 23:59 UTC (16 Dec 07:59 SGT)
- [ ] Analyst API key: apply by **12 Dec 2026, 23:59 UTC** (Tally form, needs Lyu)

## Prizes (per track)

- 5 winners per track: 1st $3,000 + Lite 1yr · 2nd $2,000 + Lite 1yr ·
  3rd $1,250 + Lite 1yr · 4th–5th Analyst 1yr. $25,000 USDC total is across
  all 4 tracks. See `RULES.md`.
