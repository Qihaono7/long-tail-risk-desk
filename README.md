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
  Q* = the largest position (to the cent, never above the proposal) whose
  simulated stressed loss stays inside the budget. Q* is a simulation cap,
  not a quote-verified fill: a RESIZE verdict means re-analyzing at Q*.
  A live round-trip cost over the limit is a hard REJECT, never resized away
  on a model.
- **Explainable policy checks, never averaged away:** mint verified, mint
  authority revoked, Jupiter exit route exists, minimum liquidity, round-trip
  cost vs limit, stressed exit loss vs budget, pool maturity. Any fail blocks
  or resizes the trade. Decision: ACCEPT / RESIZE / REJECT.
- **Jupiter quotes only — no execution, no custody, no wallet signing.**
  Paper-trade ticket with the risk assessment attached, decision log on disk.
- **Live data:** price + SOL ticker polled every 20s (polling only, no
  WebSocket); read-only wallet holdings context (paste an address, never
  connect). Entry/exit figures come from paired Jupiter quotes — buy with the
  proposed USDC, sell the exact acquired amount back; round-trip cost is
  computed from the exact quote amounts, and Jupiter's reported
  `priceImpactPct` (a fraction: 0.01 = 1%) is shown for reference only.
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
node server.js         # serves http://127.0.0.1:3000 (localhost only)
```

No build step, zero npm dependencies (Node 18+ built-in `fetch` + `http`).
The API key lives **only** in `.env` on the server — never in client code, never
committed. See `RULES.md` for the hackathon rules (no leaked keys = disqualified).

Without a key, market data works on CoinGecko's public API and pool data comes
from GeckoTerminal's public API (CoinGecko's own DEX data service — the same
data the onchain endpoints serve). With the Analyst key set, pool and price
requests use the pro endpoints first and fall back to the public APIs on any
non-200 or malformed response. Either way the UI labels the actual source.
Pool selection prefers pools where the mint is the base token, then the
highest reserve on the returned page. All modeled/stress figures are labeled
as simulations, never as live quotes. Changing any input, or waiting 60s,
invalidates the quote snapshot — Analyze again.

## Verified examples (live run, 2026-12-13 08:32 UTC)

Defaults: portfolio $10,000, proposed $2,000, risk tolerance 1% (budget
$100), liquidity floor $30,000, round-trip limit 3%, min pool age 7d, stress
50% liquidity removed + 20% price decline. Pool data: CoinGecko pro onchain.
Numbers move with the market — re-run before quoting them.

| Token | Pool reserve | Paired-quote round-trip | Simulated stressed loss | Q* | Decision |
|---|---|---|---|---|---|
| wSOL | $14,275,865 (SOL/USDC, Orca) | 0.0058% | $400.90 | $499.72 | RESIZE (stress only) |
| BONK | $182,755 (Bonk/SOL, Orca) | 0.3735% | $467.10 | $480.03 | RESIZE (stress only) |
| GOT | $1,253 (GOT/SOL, pump.fun) | 70.20% | $1,783.37 | $196.63 | REJECT (liquidity + round-trip) |

GOT is the cautionary case: Jupiter's reported entry impact was 43.38%, yet
selling the exact acquired amount back returned only about 29.8% of the
$2,000 — which is why the policy check uses paired quote amounts, never the
reported impact alone.

## Attribution

Data by CoinGecko API. Shown on every screen that displays market data.

## Submission checklist

- [ ] Public GitHub repo `Qihaono7/long-tail-risk-desk` — push the fixed code
- [ ] Live demo link
- [ ] Demo video ≤ 3 min (re-run the three cases on camera; numbers above are
      from 2026-12-13 and will have moved)
- [ ] Project name, role of CoinGecko API, how it uses Solana, team X handles
- [x] ChatGPT + Gemini review — merged 9 P0 fixes landed 2026-12-13
- [ ] Submit on Superteam Earn by 15 Dec 2026, 23:59 UTC (16 Dec 07:59 SGT)
- [x] Analyst API key configured server-side (`.env`, never committed)

## Prizes (per track)

- 5 winners per track: 1st $3,000 + Lite 1yr · 2nd $2,000 + Lite 1yr ·
  3rd $1,250 + Lite 1yr · 4th–5th Analyst 1yr. $25,000 USDC total is across
  all 4 tracks. See `RULES.md`.
