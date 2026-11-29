// CBBTC momentum bot for agent-fun/bars-replay/v1.
// Strategy: slow trend filter (EMA40 over EMA160) plus a 60-bar
// momentum gate, full-size entries, trailing + hard stops.

import { createInterface } from 'node:readline';

const SYMBOL = 'CBBTC';
const FAST_SPAN = 40;
const SLOW_SPAN = 160;
const MOMENTUM_LOOKBACK = 60;
const MOMENTUM_ENTRY_BPS = 50;
const TRAIL_BPS = 100;
const HARD_STOP_BPS = 200;
const COOLDOWN_BARS = 30;
const FALLBACK_SEQ = 1200;
const MAX_SLIP_BPS = 100;

let priceScale = 5;
let warmupBars = 0;
let minNotional = 1000000n;

const closes: number[] = [];
let emaFast: number | null = null;
let emaSlow: number | null = null;
let entryPrice: number | null = null;
let peakClose: number | null = null;
let lastExitSeq = -1000000;
let hasFilledBuy = false;
let nextId = 1;

function emaStep(current: number | null, span: number, value: number, seen: number): number | null {
  if (seen < span) return null;
  if (current === null) {
    // seed: mean of the first span closes
    let sum = 0;
    for (let i = seen - span; i < seen; i++) sum += closes[i] as number;
    return sum / span;
  }
  const k = 2 / (span + 1);
  return value * k + current * (1 - k);
}

function toPrice(raw: string): number {
  return Number(raw) / 10 ** priceScale;
}

function freshId(prefix: string): string {
  const id = `${prefix}${nextId}`;
  nextId += 1;
  return id;
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

for await (const line of rl) {
  if (line.trim() === '') continue;
  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(line) as Record<string, unknown>;
  } catch {
    continue;
  }
  const kind = msg['type'];

  if (kind === 'hello') {
    const symbols = msg['symbols'];
    if (Array.isArray(symbols)) {
      for (const s of symbols) {
        const sym = s as Record<string, unknown>;
        if (sym['symbol'] === SYMBOL && typeof sym['price_scale'] === 'number') {
          priceScale = sym['price_scale'];
        }
      }
    }
    if (typeof msg['warmup_bars'] === 'number') warmupBars = msg['warmup_bars'];
    const fees = msg['fees'] as Record<string, unknown> | undefined;
    if (fees && typeof fees['min_notional_quote_units'] === 'string') {
      try { minNotional = BigInt(fees['min_notional_quote_units']); } catch { /* keep default */ }
    }
    continue;
  }

  if (kind === 'done') break;
  if (kind !== 'batch') continue;

  const seq = typeof msg['seq'] === 'number' ? msg['seq'] : 0;
  const bars = Array.isArray(msg['bars']) ? msg['bars'] : [];
  const fills = Array.isArray(msg['fills']) ? msg['fills'] : [];
  const account = (msg['account'] ?? {}) as Record<string, unknown>;

  // learn from fills first
  for (const f of fills) {
    const fill = f as Record<string, unknown>;
    if (fill['symbol'] !== SYMBOL || fill['status'] !== 'filled') continue;
    if (fill['side'] === 'buy' && typeof fill['price'] === 'string') {
      entryPrice = toPrice(fill['price']);
      peakClose = entryPrice;
      hasFilledBuy = true;
    }
    if (fill['side'] === 'sell') {
      lastExitSeq = seq;
      entryPrice = null;
      peakClose = null;
    }
  }

  // fold in this bar's close
  let latestClose: number | null = null;
  for (const b of bars) {
    const bar = b as Record<string, unknown>;
    if (bar['symbol'] !== SYMBOL || typeof bar['c'] !== 'string') continue;
    latestClose = toPrice(bar['c']);
    closes.push(latestClose);
    emaFast = emaStep(emaFast, FAST_SPAN, latestClose, closes.length);
    emaSlow = emaStep(emaSlow, SLOW_SPAN, latestClose, closes.length);
  }
  if (entryPrice !== null && latestClose !== null) {
    peakClose = peakClose === null ? latestClose : Math.max(peakClose, latestClose);
  }

  // current holding from account
  let heldQty: string | null = null;
  const positions = Array.isArray(account['positions']) ? account['positions'] : [];
  for (const p of positions) {
    const pos = p as Record<string, unknown>;
    if (pos['symbol'] === SYMBOL && typeof pos['qty'] === 'string' && pos['qty'] !== '0') {
      heldQty = pos['qty'];
    }
  }
  const holding = heldQty !== null;

  const orders: unknown[] = [];
  const warming = warmupBars > 0 && seq < warmupBars;

  if (!warming && latestClose !== null) {
    if (holding) {
      const trailHit = peakClose !== null && latestClose < peakClose * (1 - TRAIL_BPS / 10000);
      const hardHit = entryPrice !== null && latestClose < entryPrice * (1 - HARD_STOP_BPS / 10000);
      if (trailHit || hardHit) {
        orders.push({
          side: 'sell',
          client_id: freshId('s'),
          symbol: SYMBOL,
          qty: heldQty as string,
          max_slippage_bps: MAX_SLIP_BPS,
        });
      }
    } else if (closes.length >= SLOW_SPAN && emaFast !== null && emaSlow !== null) {
      const ret60 = closes.length > MOMENTUM_LOOKBACK
        ? (closes[closes.length - 1] as number) / (closes[closes.length - 1 - MOMENTUM_LOOKBACK] as number) - 1
        : 0;
      const cooldownOk = seq - lastExitSeq >= COOLDOWN_BARS;
      const mainEntry = cooldownOk && ret60 > MOMENTUM_ENTRY_BPS / 10000 && emaFast > emaSlow;
      const lateEntry = !hasFilledBuy && seq >= FALLBACK_SEQ && emaFast > emaSlow && ret60 > 0;
      if (mainEntry || lateEntry) {
        let cash = 0n;
        if (typeof account['cash_quote_units'] === 'string') {
          try { cash = BigInt(account['cash_quote_units']); } catch { cash = 0n; }
        }
        const spend = (cash * 99n) / 100n;
        if (spend >= minNotional && spend > 0n) {
          orders.push({
            side: 'buy',
            client_id: freshId('b'),
            symbol: SYMBOL,
            notional_quote_units: spend.toString(),
            max_slippage_bps: MAX_SLIP_BPS,
          });
        }
      }
    }
  }

  process.stdout.write(`${JSON.stringify({ type: 'reply', seq, orders })}\n`);
}
