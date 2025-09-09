// ===== Helpers =====
function mlToProb(ml) {
  if (!isFinite(ml) || ml === 0) throw new Error("ML cannot be 0");
  return ml < 0 ? (-ml) / (-ml + 100) : 100 / (ml + 100);
}
function probToMl(p) {
  p = Math.min(Math.max(p, 1e-6), 1 - 1e-6);
  return p >= 0.5 ? Math.round(-100 * p / (1 - p)) : Math.round(100 * (1 - p) / p);
}
function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
function currency(n){ return new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n); }
function ts(dt=Date.now()){ return new Date(dt).toLocaleString(); }

function toWinFromStake(stake, ml) {
  return ml < 0 ? (stake * 100) / (-ml) : (stake * ml) / 100;
}

function safeMl(ml) {
  if (!isFinite(ml)) ml = 100;
  if (ml > 2000) ml = 2000;
  if (ml < -2000) ml = -2000;
  if (ml > -100 && ml < 100) ml = (ml >= 0 ? 100 : -100);
  return Math.trunc(ml);
}

// ===== Auto Adjust Core =====
function autoAdjustTwoWay(mlFav0, mlDog0, targetHold, exposureFav, exposureDog, handle, opts = {}) {
  const k    = opts.sensitivity ?? 0.10;   // aggressiveness
  const dMax = opts.deltaMax   ?? 0.03;    // max prob shift per update (3pp)
  const pMin = opts.pMin       ?? 0.02;
  const pMax = opts.pMax       ?? 0.98;
  const mlMin = opts.mlMin     ?? -2000;
  const mlMax = opts.mlMax     ??  2000;

  // 1) Opening prices -> implied probs (with vig)
  let pf = mlToProb(mlFav0), pd = mlToProb(mlDog0);
  // 2) De-vig to true probs
  const s = pf + pd;
  let tf = pf / s, td = pd / s;

  // 3) Imbalance-based move
  const liabGap = (exposureDog ?? 0) - (exposureFav ?? 0); // + means too much dog risk
  const denom   = Math.max(1, handle ?? 0);
  let d = k * (liabGap / denom);
  d = clamp(d, -dMax, dMax);

  tf = clamp(tf + d, pMin, pMax);
  td = 1 - tf;
  td = clamp(td, pMin, pMax);
  tf = 1 - td;

  // 4) Re-apply target overround
  const scale = 1 + (targetHold ?? 0);
  pf = tf * scale; pd = td * scale;

  // 5) Back to MLs + hard bounds
  let mlFav = probToMl(pf);
  let mlDog = probToMl(pd);
  mlFav = clamp(mlFav, mlMin, -100);
  mlDog = clamp(mlDog, 100, mlMax);

  return { mlFav, mlDog, note: `Δprob=${(d*100).toFixed(1)}pp; dog-fav liab gap=${liabGap.toFixed(2)}` };
}

// ===== State =====
const state = {
  board: {
    title: 'Bears vs Vikings',
    openFavML: -264,
    openDogML: 180,
    currFavML: -264,
    currDogML: 180,
    fixedOverround: 0.045,
    targetHold: 0.05,
    lastNote: ''
  },
  limits: {
    open: true,
    maxStake: 1000,
    maxPerBettor: 5000,
    maxHandle: 20000
  },
  tickets: [],
  graded: false,
  gradeResult: null
};

// ===== DOM =====
const el = id => document.getElementById(id);

function readSetup() {
  state.board.title = el('marketTitle').value || 'Untitled';
  state.board.fixedOverround = (Number(el('fixedOverround').value) || 0) / 100;
  state.board.targetHold = (Number(el('targetHold').value) || 0) / 100;
  state.board.openFavML = safeMl(Number(el('openFavML').value));
  state.board.openDogML = safeMl(Number(el('openDogML').value));
  state.board.currFavML = state.board.openFavML;
  state.board.currDogML = state.board.openDogML;
  state.board.lastNote = 'Board reset to opening prices.';
  state.tickets = [];
  state.graded = false;
  state.gradeResult = null;
  renderAll();
}

function renderBoard() {
  el('currFavML').textContent = state.board.currFavML;
  el('currDogML').textContent = state.board.currDogML;
  el('adjNote').textContent = state.board.lastNote || '—';

  // snapshot: simple PnL at opening prices
  const snap = snapshotPNL();
  el('handle').textContent = currency(snap.handle);
  el('pnlFav').textContent = currency(snap.pnlFav);
  el('pnlDog').textContent = currency(snap.pnlDog);
}

function renderLedger() {
  const tbody = el('ledger').querySelector('tbody');
  tbody.innerHTML = '';
  state.tickets.forEach((t, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>#${i+1}</td>
      <td>${ts(t.time)}</td>
      <td>${t.bettor || ''}</td>
      <td>${t.side}</td>
      <td>${currency(t.stake)}</td>
      <td>${t.ml}</td>
      <td>${t.paid ? 'Yes' : 'No'}</td>
      <td>${t.notes || ''}</td>`;
    tbody.appendChild(tr);
  });
}

function renderSettlementNote(text) {
  el('settleSummary').textContent = text || '—';
}

function renderAll() {
  renderBoard();
  renderLedger();
  renderSettlementNote(state.graded ? state.gradeResult?.summary : '—');
}

// ===== Calculations =====
function tallyLiability(tickets) {
  let handle = 0, expFav = 0, expDog = 0;
  for (const t of tickets) {
    handle += t.stake;
    const tw = toWinFromStake(t.stake, t.ml);
    if (t.side === 'Favorite') expFav += tw; else expDog += tw;
  }
  return { handle, expFav, expDog };
}

function snapshotPNL() {
  const { handle, expFav, expDog } = tallyLiability(state.tickets);
  // Profit if favorite wins = stakes of dog bets - payouts to favorite winners
  const payFav = state.tickets.filter(t => t.side === 'Favorite').reduce((s,t)=>s+toWinFromStake(t.stake,t.ml),0);
  const payDog = state.tickets.filter(t => t.side === 'Underdog').reduce((s,t)=>s+toWinFromStake(t.stake,t.ml),0);
  const pnlFav = handle - payFav;
  const pnlDog = handle - payDog;
  return { handle, pnlFav, pnlDog };
}

function maybeAutoAdjust() {
  const { handle, expFav, expDog } = tallyLiability(state.tickets);
  const { mlFav, mlDog, note } = autoAdjustTwoWay(
    state.board.openFavML,
    state.board.openDogML,
    state.board.targetHold,
    expFav, expDog, handle,
    { sensitivity: 0.10, deltaMax: 0.03, pMin: 0.02, pMax: 0.98, mlMin: -2000, mlMax: 2000 }
  );
  state.board.currFavML = safeMl(mlFav);
  state.board.currDogML = safeMl(mlDog);
  state.board.lastNote  = note;
  renderBoard();
}

// ===== Events =====
el('applySetup').addEventListener('click', () => {
  readSetup();
});

el('addBet').addEventListener('click', () => {
  if (state.graded) { alert('Market graded. Reset to post new bets.'); return; }
  if (!el('marketOpen').checked) { alert('Market is closed.'); return; }
  const bettor = el('bettor').value.trim();
  const side = el('side').value;
  const stake = Number(el('stake').value);
  const notes = el('notes').value.trim();
  if (!bettor) { alert('Enter bettor name'); return; }
  if (!(stake > 0)) { alert('Stake must be > 0'); return; }

  // limits
  const { maxStake, maxPerBettor, maxHandle } = state.limits;
  const handleNow = tallyLiability(state.tickets).handle + stake;
  if (stake > Number(el('maxStake').value)) { alert('Stake exceeds Max Stake per Bet'); return; }
  // total per bettor
  const totalForBettor = state.tickets.filter(t=>t.bettor===bettor).reduce((s,t)=>s+t.stake,0) + stake;
  if (totalForBettor > Number(el('maxPerBettor').value)) { alert('Bettor exceeds Max Total'); return; }
  if (handleNow > Number(el('maxHandle').value)) { alert('Market handle limit reached'); return; }

  // freeze board ML to ticket
  const ml = side === 'Favorite' ? state.board.currFavML : state.board.currDogML;

  // extra guard
  if (Math.abs(ml) > 2000) { alert('Board ML out of bounds'); return; }

  state.tickets.push({
    bettor, side, stake, ml, time: Date.now(), notes, paid: false
  });
  renderLedger();
  maybeAutoAdjust();
});

el('clearBets').addEventListener('click', () => {
  if (!confirm('Clear all bets?')) return;
  state.tickets = [];
  state.graded = false;
  state.gradeResult = null;
  state.board.lastNote = 'All bets cleared.';
  renderAll();
});

el('exportCSV').addEventListener('click', () => {
  const header = ['id','time','bettor','side','stake','ticket_ml','paid','notes'];
  const rows = state.tickets.map((t,i)=>[
    i+1, new Date(t.time).toISOString(), t.bettor, t.side, t.stake, t.ml, t.paid?'yes':'no', (t.notes||'').replace(/,/g,';')
  ]);
  const csv = [header, ...rows].map(r=>r.join(',')).join('\n');
  const blob = new Blob([csv], {type:'text/csv'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'bets_ledger.csv'; a.click();
  URL.revokeObjectURL(url);
});

// Settlement
el('grade').addEventListener('click', () => {
  if (state.graded) { alert('Already graded.'); return; }
  const winner = el('winner').value; // 'Favorite' or 'Underdog'
  const priceBasis = el('priceBasis').value; // 'Ticket Price' or 'Current Board'

  let paid = 0, winners = 0, losers = 0;
  for (const t of state.tickets) {
    const isWinner = (t.side === winner);
    if (isWinner) {
      let ml = t.ml;
      if (priceBasis === 'Current Board') {
        ml = (winner === 'Favorite') ? state.board.currFavML : state.board.currDogML;
      }
      paid += toWinFromStake(t.stake, ml);
      winners++;
    } else {
      losers++;
    }
  }
  const handle = tallyLiability(state.tickets).handle;
  const bookNet = handle - paid;
  const summary =
    `Winner: ${winner}\nHandle: ${currency(handle)}\n`+
    `Winners: ${winners} · Losers: ${losers}\n`+
    `Paid to winners (profit only): ${currency(paid)}\n`+
    `Book Net: ${currency(bookNet)}`;

  state.graded = true;
  state.gradeResult = { winner, priceBasis, paid, bookNet, summary };
  renderSettlementNote(summary);
});

el('ungrade').addEventListener('click', () => {
  state.graded = false;
  state.gradeResult = null;
  renderSettlementNote('—');
});

// limits inputs sync
['marketOpen','maxStake','maxPerBettor','maxHandle'].forEach(id=>{
  el(id).addEventListener('change', ()=>{
    state.limits.open = el('marketOpen').checked;
    state.limits.maxStake = Number(el('maxStake').value);
    state.limits.maxPerBettor = Number(el('maxPerBettor').value);
    state.limits.maxHandle = Number(el('maxHandle').value);
  });
});

// init
readSetup();
