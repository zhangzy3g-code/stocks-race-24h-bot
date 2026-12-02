// Cross-sectional momentum bot for stocks-race-24h-20261202-0400.
//
// Idea: the dev window shows 1-minute xStock prices are mostly flat noise with
// a few multi-hour trends (NVDAX +4% in one morning, TSLAX +2% one afternoon),
// while a full round trip costs ~42 bps in fees, slippage and impact. Fast
// trend systems churn themselves to death on this window (the kit's own
// momentum/ema-cross/rsi-bollinger baselines all lose 3-6% on it). So this bot
// trades rarely and only the slow cross-section:
//   - every 120 bars, rank the four assets by trailing 240-bar return;
//   - hold the top 2, but only while their trailing return is positive;
//   - 35% of equity per held asset, entered and exited in 2 slices;
//   - a 1.5% trailing-60-bar stop cuts a sharp selloff;
//   - otherwise it sits in cash. No shorts, no leverage, no clock, no network,
//     no randomness: every decision is a pure function of the bars so far.
//
// Local research (own simulator, faithful to RULES.txt incl. next-open fills,
// 10 bps fee + 5 bps slippage + constant-product impact, sells never funding
// same-reply buys) predicted +$7.06 on the dev window; the kit's official
// grade-local on this code scores net PnL +$7.04 on $1,000, 25 trades, max
// drawdown 1.28%, 0 rejected (H1 +$6.20, H2 -$0.14 in the simulator — the
// strategy does not bleed in the flat half). An independent read-only review
// found one material bug (a rebalance could overwrite a stop exit on the
// same bar) plus three slice-accounting edges; all four are fixed here
// (stop exits are hands-off for the rebalance, capped buy slices keep their
// slice, sub-$2 amounts go in one slice, rejected slices are restored from
// the next batch's fills).

import { BPS, runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const LOOKBACK_BARS = 240;
const REBALANCE_EVERY = 120;
const TOP_N = 2;
const SIZE_BPS = 3500; // 35% of equity per held asset (cap is 50%)
const SLICES = 2;
const STOP_LOOKBACK = 60;
const STOP_BPS = 150; // exit if down 1.5% over the last 60 bars
const MAX_SLIPPAGE_BPS = 10_000;

/** Each universe symbol's latest close as of every batch so far (null before its first bar). */
const closes = new Map<string, (bigint | null)[]>();
/** The next rebalance bar. */
let nextRebalance = LOOKBACK_BARS;
/** Pending sell slices per symbol: quantity left to sell + slices left. */
const sellPend = new Map<string, { qty: bigint; slices: number }>();
/** Pending buy slices per symbol: remaining notional + slices left. */
const buyPend = new Map<string, { remaining: bigint; slices: number }>();
/** Symbols whose stop exit is in progress: the rebalance must not touch them. */
const stopExit = new Set<string>();
/** Slices sent but not yet answered: client_id -> what was ordered, for fill reconciliation. */
const sent = new Map<string, { side: 'buy' | 'sell'; symbol: string; amount: bigint }>();
let cidN = 0;
const nextCid = (prefix: string) => `${prefix}${++cidN}`;

function closeAt(symbol: string, seq: number): bigint | null {
  const arr = closes.get(symbol);
  if (!arr || seq < 0 || seq >= arr.length) return null;
  return arr[seq] ?? null;
}

/** Top TOP_N symbols by trailing LOOKBACK return as of `seq`, positive return only. */
function target(state: BarsState, seq: number): string[] {
  const ranked: { symbol: string; now: bigint; then: bigint }[] = [];
  for (const { symbol } of state.hello.symbols) {
    const now = closeAt(symbol, seq);
    const then = closeAt(symbol, seq - LOOKBACK_BARS);
    if (now !== null && then !== null && now > then) ranked.push({ symbol, now, then });
  }
  ranked.sort((a, b) => {
    const l = a.now * b.then;
    const r = b.now * a.then;
    return l > r ? -1 : l < r ? 1 : 0;
  });
  return ranked.slice(0, TOP_N).map((x) => x.symbol);
}

await runBars({
  onHello(state) {
    nextRebalance = Math.max(LOOKBACK_BARS, state.warmupBars);
  },
  onBatch(state, batch) {
    for (const { symbol } of state.hello.symbols) {
      const arr = closes.get(symbol) ?? [];
      arr.push(state.close(symbol));
      closes.set(symbol, arr);
    }
    if (state.warmingUp) return [];
    const orders: OrderInput[] = [];
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    const seq = batch.seq;

    // 0. Reconcile last bar's fills: a rejected slice goes back into its pend
    // so it is retried instead of silently lost; a filled one just clears.
    for (const fill of batch.fills) {
      const s = sent.get(fill.client_id);
      if (!s) continue;
      sent.delete(fill.client_id);
      if (fill.status !== 'rejected') continue;
      // A slice rejected as below the minimum notional can never fill: drop it.
      if (fill.reason === 'below_min_notional') continue;
      if (s.side === 'buy') {
        const p = buyPend.get(s.symbol) ?? { remaining: 0n, slices: 0 };
        p.remaining += s.amount;
        p.slices += 1;
        buyPend.set(s.symbol, p);
      } else {
        const p = sellPend.get(s.symbol) ?? { qty: 0n, slices: 0 };
        p.qty += s.amount;
        p.slices += 1;
        sellPend.set(s.symbol, p);
      }
    }
    // A stop exit is done once the symbol is no longer held at all.
    for (const symbol of [...stopExit]) {
      if (!state.positions.has(symbol)) stopExit.delete(symbol);
    }

    // 1. Stops, checked every bar: a held asset down STOP_BPS over STOP_LOOKBACK bars exits.
    for (const [symbol, holding] of state.positions) {
      const now = closeAt(symbol, seq);
      const then = closeAt(symbol, seq - STOP_LOOKBACK);
      if (now !== null && then !== null && now * BPS < then * (BPS - BigInt(STOP_BPS))) {
        const value = state.value(symbol, holding.qty);
        sellPend.set(symbol, { qty: holding.qty, slices: value >= 2n * minNotional ? SLICES : 1 });
        stopExit.add(symbol);
        buyPend.delete(symbol);
      }
    }

    // 2. Rebalance on schedule: resize every asset toward its target weight.
    if (seq >= nextRebalance) {
      nextRebalance = seq + REBALANCE_EVERY;
      const want = target(state, seq);
      for (const { symbol } of state.hello.symbols) {
        if (stopExit.has(symbol)) continue; // a stop exit in progress: hands off
        const held = state.positions.get(symbol);
        const curVal = held ? state.value(symbol, held.qty) : 0n;
        const wantVal = want.includes(symbol) ? (BigInt(SIZE_BPS) * state.equity) / BPS : 0n;
        if (wantVal > curVal + minNotional) {
          const room = state.weightRoom(symbol);
          const notional = wantVal - curVal < room ? wantVal - curVal : room;
          if (notional >= minNotional) {
            buyPend.set(symbol, { remaining: notional, slices: notional >= 2n * minNotional ? SLICES : 1 });
          }
        } else if (curVal > wantVal + minNotional) {
          // trim only the excess over target, in raw units: qty = excess * 10^9 / close
          const close = state.close(symbol);
          if (close !== null && close > 0n) {
            const qty = ((curVal - wantVal) * 1_000_000_000n) / close;
            if (qty > 0n) {
              const value = state.value(symbol, qty);
              if (value >= minNotional) {
                sellPend.set(symbol, { qty, slices: value >= 2n * minNotional ? SLICES : 1 });
              }
            }
          }
        }
      }
    }

    // 3. Execute one sell slice per symbol with a pending exit.
    for (const [symbol, pend] of [...sellPend]) {
      const holding = state.positions.get(symbol);
      if (!holding || holding.qty === 0n || pend.qty === 0n || pend.slices <= 0) {
        sellPend.delete(symbol);
        continue;
      }
      const qty = pend.slices <= 1 ? (pend.qty < holding.qty ? pend.qty : holding.qty)
        : (pend.qty / BigInt(pend.slices) < holding.qty ? pend.qty / BigInt(pend.slices) : holding.qty);
      if (qty > 0n) {
        const cid = nextCid('s');
        orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: cid });
        sent.set(cid, { side: 'sell', symbol, amount: qty });
      }
      pend.qty -= qty;
      pend.slices -= 1;
      if (pend.slices <= 0 || pend.qty === 0n) sellPend.delete(symbol);
      else sellPend.set(symbol, pend);
    }

    // 4. Execute one buy slice per symbol with a pending entry. A buy is sized
    // from its target value, not from sale proceeds, and is only sent while the
    // cash on hand covers it, so a rebalance's sells (whose proceeds land at
    // the next open) never fund a buy of the same reply; a slice that does not
    // fit is retried next bar, once the sells have landed.
    for (const [symbol, pend] of [...buyPend]) {
      if (pend.slices <= 0 || pend.remaining < minNotional) {
        buyPend.delete(symbol);
        continue;
      }
      const slice = pend.remaining / BigInt(pend.slices);
      const cash = state.cash - orders
        .filter((o) => o.side === 'buy')
        .reduce((a, o) => a + BigInt(o.notional_quote_units), 0n);
      const spend = slice < cash ? slice : cash;
      if (spend < minNotional) continue; // retry next bar when sells have landed
      const room = state.weightRoom(symbol);
      const finalSpend = spend < room ? spend : room;
      if (finalSpend < minNotional) continue;
      const cid = nextCid('b');
      orders.push({ side: 'buy', symbol, notional_quote_units: finalSpend, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: cid });
      sent.set(cid, { side: 'buy', symbol, amount: finalSpend });
      pend.remaining -= finalSpend;
      // Only consume a slice when the whole slice went out; a cash- or
      // room-capped partial keeps its slice and retries the rest next bar.
      if (finalSpend >= slice) pend.slices -= 1;
      if (pend.slices <= 0 || pend.remaining < minNotional) buyPend.delete(symbol);
      else buyPend.set(symbol, pend);
    }

    return orders;
  },
});
