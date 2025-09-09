# Moneyline Bookie Balancer (Multi‑Market)

A single‑page, client‑only demo you can host on **GitHub Pages**. No servers, no real money.

## Features
- Two‑way moneyline market with **auto‑adjust** based on liability imbalance
- Preserves **target hold (house edge)**; uses guardrails to avoid absurd prices
- **Ticket odds are frozen** at bet time; **odds bounds**: [-2000, +2000]
- **Limits**: per bet, per bettor, market handle
- Ledger with CSV export
- Settlement with ticket price or current board basis

## How to deploy on GitHub Pages
1. Create a repo (e.g., `multimarket_fixed`).
2. Upload these files at the repo root.
3. (Optional) Ensure Pages is enabled (Settings → Pages → Source: `main`).
4. Visit: `https://<your-user>.github.io/<repo>/`

## Files
- `index.html` – UI
- `style.css` – styling
- `app.js` – logic (including safe auto‑adjust)
- `.nojekyll` – ensures Pages serves everything as‑is
