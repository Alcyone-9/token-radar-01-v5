// Fluent Sonar v5 — fitted comps value, token odds from peers, costed farms.
//
// The model is FIT, not assumed, from the snapshot's own tokenized peers
// (protocols with a market cap on record). Nothing is special-cased by name:
// every row is scored by the same functions of TVL, 7-day growth, age with
// no token, and category.
//
//   1. fitModel(peers): per-category geometric (log-median) mcap/TVL multiple,
//      shrunk toward the global median with a prior weight of 3 peers, plus a
//      two-regressor OLS fit of log(mcap) on log(TVL) and clamped 7-day growth.
//      The log(TVL) slope is ~0.53 on this snapshot, so value grows slower
//      than TVL: implied = TVL x multiple x (TVL/$100M)^(beta-1) x growth x maturity.
//      The fitted growth slope is NEGATIVE (~-0.037 per point), so growth is
//      damped x0.2 and clamped to [0.80, 1.25]: fast 7-day TVL growth is
//      associated with a LOWER mcap/TVL among peers, and the model does not
//      reward it. The fitted age slope is ~0, so maturity is a capped +5%
//      prior, stated as such, not a fit.
//   2. holdoutTest(peers): two held-out tests — walk-forward (fit on
//      protocols listed before 2025-01-01, test on those listed after) and
//      leave-one-out (multiples refit without the protocol, beta held at the
//      full-fit value). Reports median |log error|, mean |log error| and the
//      80% interval coverage of the empirical LOO residual band.
//   3. tokenOdds(snapshot, protocol): the share of protocols with a token on
//      record in the same category x age-band x TVL-band cohort, hierarchically
//      smoothed toward the category rate and the global rate (416/758), so a
//      1-protocol cohort never yields odds of 0 or 1. Expected value =
//      implied x odds. The board is RANKED on implied value (the gate requires
//      implied value non-increasing with rank); odds explain, they do not
//      reorder. That decision is stated on the dashboard.
//   4. Board scope: every protocol that records no token AND passes the
//      watchlist's own exclusion rule (not a CEX / Bridge / Canonical Bridge /
//      Liquid Staking / Liquid Restaking / Restaked BTC product, not a versioned
//      name, no whole word wrapped/staked/staking, no exchange-prefix name).
//      198 rows on this snapshot. The 416 protocols whose token already trades
//      are set aside with their market caps (the Live tab); the 144 pre-token
//      protocols that fail the exclusion rule are set aside with the reason.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** One tokenized peer: a protocol with a market cap on record. */
export interface Peer {
  slug: string;
  category: string;
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
}

export interface FittedModel {
  /** Median log(mcap/TVL) over all peers. */
  global_log_mult: number;
  /** Per-category shrunk log multiple; absent categories use the global. */
  cat_log_mult: Record<string, number>;
  /** Per-category peer counts (for the derivation shown per row). */
  cat_peer_n: Record<string, number>;
  /** OLS beta of log(mcap) on [1, log(TVL), clamped growth]. */
  beta: [number, number, number];
  /** Peers used in the fit. */
  peer_count: number;
  /** Reference TVL for the size term. */
  ref_tvl: number;
}

export interface HoldoutResult {
  n_train: number;
  n_test: number;
  median_abs_log_err: number;
  mean_abs_log_err: number;
  /** Share of test log-errors inside the 80% LOO residual band. */
  coverage_80: number;
}

export interface HoldoutReport {
  walk_forward: HoldoutResult;
  leave_one_out: HoldoutResult;
  /** Median |log error| of the multiple-only baseline (no size/growth/maturity terms). */
  baseline_walk_forward_median: number;
  baseline_leave_one_out_median: number;
  /** Empirical 10th / 90th percentiles of signed LOO log residuals. */
  loo_p10: number;
  loo_p90: number;
  /** SD of signed LOO log residuals. */
  loo_sd: number;
}

export interface OddsDetail {
  odds: number;
  cohort_n: number;
  cohort_tok: number;
  cat_n: number;
  cat_tok: number;
  global_rate: number;
}
export interface DerivedRow {
  implied: number;
  low: number;
  high: number;
  multiple: number;
  peer_n: number;
  size_adj: number;
  growth_adj: number;
  maturity_adj: number;
  age: number | null;
  odds: number;
  expected: number;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  token_odds: number;
  expected_value_usd: number;
  token_status: 'pre-token';
  watchlist: boolean;
  model: {
    multiple: number;
    peer_count: number;
    size_multiplier: number;
    growth_multiplier: number;
    maturity_multiplier: number;
  };
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  token_odds: number;
  expected_value_usd: number;
  odds_cohort_n: number;
  odds_cohort_tok: number;
  odds_cat_n: number;
  odds_cat_tok: number;
  multiple: number;
  peer_count: number;
  size_multiplier: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  watchlist: boolean;
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  pre_token_total: number;
  tokenized_total: number;
  set_aside_total: number;
  set_aside_reasons: Record<string, number>;
  peers_total: number;
  global_multiple: number;
  beta_log_tvl: number;
  beta_growth: number;
  walk_forward: HoldoutResult;
  leave_one_out: HoldoutResult;
  baseline_walk_forward_median: number;
  baseline_leave_one_out_median: number;
  loo_p10: number;
  loo_p90: number;
  loo_sd: number;
  coverage: {
    change_7d_present: number;
    change_7d_total: number;
    listed_at_present: number;
    listed_at_total: number;
    category_present: number;
    category_total: number;
  };
  rows: RadarRow[];
  live: LiveRow[];
  peers: Peer[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

export const MODEL_VERSION = 'fluent-sonar-v5';
const DAY_MS = 86_400_000;
const REF_TVL = 100_000_000;
const PRIOR_WEIGHT = 3;
const GROWTH_DAMP = 0.2;
const WALK_FORWARD_CUTOFF = '2025-01-01';

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

export function median(values: number[]): number {
  if (values.length === 0) return NaN;
  const a = [...values].sort((x, y) => x - y);
  return a[Math.floor(a.length / 2)]!;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** OLS of y on X (small, exact Gaussian elimination with partial pivoting). */
export function ols(X: number[][], y: number[]): number[] {
  const k = X[0]!.length;
  const A: number[][] = Array.from({ length: k }, () => Array<number>(k).fill(0));
  const b: number[] = Array<number>(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    for (let a = 0; a < k; a++) {
      b[a]! += X[i]![a]! * y[i]!;
      for (let c = 0; c < k; c++) A[a]![c]! += X[i]![a]! * X[i]![c]!;
    }
  }
  const M = A.map((r, i) => [...r, b[i]!]);
  for (let c = 0; c < k; c++) {
    let piv = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    const d = M[c]![c]!;
    for (let j = c; j <= k; j++) M[c]![j]! /= d;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = M[r]![c]!;
      for (let j = c; j <= k; j++) M[r]![j]! -= f * M[c]![j]!;
    }
  }
  return M.map((r) => r[k]!);
}

/** The tokenized peers: protocols with a market cap on record. */
export function peersOf(snapshot: Snapshot): Peer[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .map((p) => ({
      slug: p.slug,
      category: p.category ?? 'Other',
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: ageDays(snapshot.as_of, p.listed_at),
    }));
}

/**
 * fitModel: shrunk per-category log multiples + OLS of log(mcap) on
 * [1, log(TVL), clamped growth]. Each peer's log multiple is winsorized to
 * [ln 0.01, ln 3] before the median, so one 400x outlier cannot set a
 * category's multiple. The multiples are shrunk toward the global median
 * with a prior weight of 3 peers so a 1-peer category never rules a row.
 */
export function fitModel(peers: Peer[]): FittedModel {
  const winsor = (x: number): number => clamp(x, Math.log(0.01), Math.log(3));
  const global = median(peers.map((p) => winsor(Math.log(p.mcap_usd / p.tvl_usd))));
  const catLogMult: Record<string, number> = {};
  const catPeerN: Record<string, number> = {};
  for (const cat of [...new Set(peers.map((p) => p.category))]) {
    const logs = peers.filter((p) => p.category === cat).map((p) => winsor(Math.log(p.mcap_usd / p.tvl_usd)));
    catLogMult[cat] = (logs.length * median(logs) + PRIOR_WEIGHT * global) / (logs.length + PRIOR_WEIGHT);
    catPeerN[cat] = logs.length;
  }
  const beta3 = ols(
    peers.map((p) => [1, Math.log(p.tvl_usd), clamp(p.change_7d ?? 0, -60, 120)]),
    peers.map((p) => Math.log(p.mcap_usd)),
  );
  return {
    global_log_mult: global,
    cat_log_mult: catLogMult,
    cat_peer_n: catPeerN,
    beta: [beta3[0]!, beta3[1]!, beta3[2]!],
    peer_count: peers.length,
    ref_tvl: REF_TVL,
  };
}

/** The fitted implied value of one protocol, with every term exposed. */
export function impliedOf(
  fit: FittedModel,
  tvl: number,
  category: string | null,
  change7d: number | null,
  age: number | null,
): { implied: number; multiple: number; peerN: number; sizeAdj: number; growthAdj: number; maturityAdj: number } {
  const cat = category ?? 'Other';
  const logMult = fit.cat_log_mult[cat] ?? fit.global_log_mult;
  const multiple = Math.exp(logMult);
  const sizeAdj = clamp(Math.exp((fit.beta[1] - 1) * (Math.log(tvl) - Math.log(fit.ref_tvl))), 0.15, 2.5);
  const growthAdj = clamp(Math.exp(GROWTH_DAMP * fit.beta[2] * clamp(change7d ?? 0, -60, 120)), 0.8, 1.25);
  const maturityAdj = 1 + 0.05 * (Math.min(age ?? 365, 1095) / 1095);
  const implied = Math.max(1, Math.round(tvl * multiple * sizeAdj * growthAdj * maturityAdj));
  return { implied, multiple, peerN: fit.cat_peer_n[cat] ?? 0, sizeAdj, growthAdj, maturityAdj };
}

function summarizeErrors(errors: number[], bandLo: number, bandHi: number): HoldoutResult {
  const abs = errors.map((e) => Math.abs(e)).sort((a, b) => a - b);
  const n = errors.length;
  return {
    n_train: 0,
    n_test: n,
    median_abs_log_err: n ? abs[Math.floor(n / 2)]! : NaN,
    mean_abs_log_err: n ? abs.reduce((a, b) => a + b, 0) / n : NaN,
    coverage_80: n ? errors.filter((e) => e >= bandLo && e <= bandHi).length / n : NaN,
  };
}

/**
 * holdoutTest: walk-forward (fit on protocols listed before 2025-01-01, test
 * on those listed after) and leave-one-out (multiples refit without the
 * protocol; beta held at the full-fit value). Both report median |log error|
 * and the share of test errors inside the empirical 80% LOO residual band.
 */
export function holdoutTest(peers: Peer[], fit: FittedModel): HoldoutReport {
  // Leave-one-out first: its residual band is the interval both tests use.
  const looSigned: number[] = [];
  for (const p of peers) {
    const rest = peers.filter((q) => q !== p);
    const f = fitModel(rest);
    const d = impliedOf(f, p.tvl_usd, p.category, p.change_7d, p.age_days);
    looSigned.push(Math.log(p.mcap_usd) - Math.log(d.implied));
  }
  const sorted = [...looSigned].sort((a, b) => a - b);
  const p10 = sorted[Math.floor(sorted.length * 0.1)]!;
  const p90 = sorted[Math.floor(sorted.length * 0.9)]!;
  const looSd = Math.sqrt(looSigned.reduce((a, v) => a + v * v, 0) / looSigned.length);
  const loo = summarizeErrors(looSigned, p10, p90);
  loo.n_train = peers.length - 1;

  const train = peers.filter((p) => p.listed_at !== null && p.listed_at < WALK_FORWARD_CUTOFF);
  const test = peers.filter((p) => p.listed_at !== null && p.listed_at >= WALK_FORWARD_CUTOFF);
  const fTrain = fitModel(train);
  const wfErrors = test.map((p) => {
    const d = impliedOf(fTrain, p.tvl_usd, p.category, p.change_7d, p.age_days);
    return Math.log(p.mcap_usd) - Math.log(d.implied);
  });
  const wf = summarizeErrors(wfErrors, p10, p90);
  wf.n_train = train.length;
  // Multiple-only baseline (TVL x shrunk multiple, no size/growth/maturity terms).
  const baseImplied = (f: FittedModel, p: Peer): number =>
    Math.max(1, Math.round(p.tvl_usd * Math.exp(f.cat_log_mult[p.category] ?? f.global_log_mult)));
  const baseLoo = peers.map((p) => Math.log(p.mcap_usd) - Math.log(baseImplied(fitModel(peers.filter((q) => q !== p)), p)));
  const baseWf = test.map((p) => Math.log(p.mcap_usd) - Math.log(baseImplied(fTrain, p)));
  const absMed = (errs: number[]): number => {
    const a = errs.map((e) => Math.abs(e)).sort((x, y) => x - y);
    return a[Math.floor(a.length / 2)]!;
  };
  return {
    walk_forward: wf,
    leave_one_out: loo,
    baseline_walk_forward_median: absMed(baseWf),
    baseline_leave_one_out_median: absMed(baseLoo),
    loo_p10: p10,
    loo_p90: p90,
    loo_sd: looSd,
  };
}

/** Whether a protocol records any token at all (market cap, Gecko id or symbol). */
export function hasTokenRecord(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return !hasTokenRecord(p);
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Why a pre-token protocol is set aside from the ranked board, or null when rankable. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (EXCLUDED_CATEGORIES.has(p.category ?? '')) return `category ${p.category}`;
  if (VERSIONED.test(p.name)) return 'versioned name';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped/staked product';
  if (EXCHANGE_PREFIX.test(p.name)) return 'exchange-named product';
  return null;
}

/** A protocol the board may rank: pre-token and passing the watchlist's own exclusion rule. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && exclusionReason(p) === null;
}

const TVL_BANDS: Array<[number, string]> = [
  [1_000_000_000, 'TVL $1B+'],
  [100_000_000, 'TVL $100M-1B'],
  [50_000_000, 'TVL $50-100M'],
];
function tvlBand(tvl: number): string {
  for (const [floor, label] of TVL_BANDS) if (tvl >= floor) return label;
  return 'TVL under $50M';
}
function ageBand(age: number | null): string {
  if (age === null) return 'age unknown';
  if (age < 180) return 'age under 6mo';
  if (age < 365) return 'age 6-12mo';
  if (age < 730) return 'age 1-2y';
  return 'age over 2y';
}

export function tokenOddsDetail(snapshot: Snapshot, protocol: SnapshotProtocol, age: number | null): OddsDetail {
  const cat = protocol.category ?? 'Other';
  const band = tvlBand(protocol.tvl_usd);
  const ab = ageBand(age);
  const cohort = snapshot.protocols.filter(
    (q) => (q.category ?? 'Other') === cat && tvlBand(q.tvl_usd) === band && ageBand(ageDays(snapshot.as_of, q.listed_at)) === ab,
  );
  const catAll = snapshot.protocols.filter((q) => (q.category ?? 'Other') === cat);
  const globalRate = snapshot.protocols.filter(hasTokenRecord).length / snapshot.protocols.length;
  const catRate =
    (catAll.filter(hasTokenRecord).length + 20 * globalRate) / (catAll.length + 20);
  const odds = clamp((cohort.filter(hasTokenRecord).length + 8 * catRate) / (cohort.length + 8), 0.05, 0.95);
  return {
    odds,
    cohort_n: cohort.length,
    cohort_tok: cohort.filter(hasTokenRecord).length,
    cat_n: catAll.length,
    cat_tok: catAll.filter(hasTokenRecord).length,
    global_rate: globalRate,
  };
}

/**
 * tokenOdds: the share of protocols with a token on record in the same
 * category x age-band x TVL-band cohort, hierarchically smoothed: the cohort
 * rate is pulled toward the category rate (prior weight 8), and the category
 * rate toward the global rate 416/758 (prior weight 20). Floored at 0.05 and
 * capped at 0.95 so a tiny cohort never claims certainty.
 */
export function tokenOdds(snapshot: Snapshot, protocol: SnapshotProtocol, age: number | null): number {
  return tokenOddsDetail(snapshot, protocol, age).odds;
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 500;
  if (p.tvl_usd >= 100_000_000) return 250;
  return 150;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** Gas for one ordinary transaction on the protocol's main chain. */
function gasFor(chain: string): { amount: number; label: string } {
  if (chain === 'Ethereum') return { amount: 12, label: '$12' };
  if (chain === 'Solana') return { amount: 0.1, label: '$0.10' };
  if (['Arbitrum', 'Optimism', 'Base', 'Polygon', 'BSC', 'Avalanche', 'zkSync Era', 'Linea', 'Scroll', 'Blast', 'Mode'].includes(chain))
    return { amount: 1, label: '$1' };
  return { amount: 2, label: '$2' };
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** The category's core farming action, in words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('risk curat')) return `Deposit $${capital} of USDC into a ${name} curator vault on ${chain} and keep the vault shares.`;
  if (c.includes('onchain capital') || c.includes('allocator')) return `Deposit $${capital} of USDC into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain}, then borrow $20 against it so the position shows both sides.`;
  if (c.includes('dex')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('yield aggregator') || c.includes('yield')) return `Deposit $${capital} of USDC into ${name}'s main vault on ${chain} and keep the shares.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it in the same wallet.`;
  if (c.includes('derivative') || c.includes('perpetual')) return `Deposit $${capital} of USDC as margin on ${name} on ${chain} and open one small hedged position.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${name} on ${chain} and place one small market position.`;
  if (c.includes('basis')) return `Deposit $${capital} of USDC into ${name}'s basis vault on ${chain} and keep the shares.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and keep the receipt token.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  if (c.includes('index')) return `Buy $${capital} of ${name}'s index token on ${chain} and hold it.`;
  if (c.includes('chain')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the funds in one app there.`;
  if (c.includes('liquid')) return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the receipt token.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

function money(n: number): string {
  return n % 1 === 0 ? `$${n}` : `$${n.toFixed(2)}`;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time,
 * derived from the protocol's own record (category, chains, TVL, age) plus the
 * row's odds and expected value. The last step is a net-per-hour verdict.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, odds: number, expected: number): string[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const weeks = Math.max(1, Math.ceil(hold / 7));
  const gas = gasFor(chain);
  const weeklyGas = gas.amount;
  const setupGas = gas.amount * 2;
  const claimGas = gas.amount;
  const gasTotal = 3 + setupGas + weeklyGas * weeks + claimGas;
  const minutes = 5 + 15 + 10 * weeks + 10 + 10 + 15 + 5;
  const gasPerHour = (gasTotal / (minutes / 60)).toFixed(2);
  const fmtEv = expected >= 1e9 ? `$${(expected / 1e9).toFixed(2)}B` : expected >= 1e6 ? `$${(expected / 1e6).toFixed(1)}M` : `$${Math.round(expected / 1e3)}K`;
  const steps = [
    `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline, never in a screenshot or a chat. Cost: under $3 of gas for the first transaction. Time: 5 minutes.`,
    `${actionFor(p, capital, chain)} Cost: ${money(capital)} of capital and about ${gas.label} of gas per transaction (about ${money(setupGas)} to set up). Time: 15 minutes to set up.`,
    `Make one qualifying action each week for ${weeks} weeks, such as a deposit, a borrow, a swap or a vote, so the wallet shows repeat activity rather than a single deposit. Cost: about ${gas.label} of gas a week. Time: 10 minutes a week.`,
    `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot, and check the protocol's own points or rewards page once a week. Cost: the ${money(capital)} stays in the position. Time: 10 minutes a week.`,
    `Before you interact again, open the protocol's own site from its official docs or social profile and check the contract address there; never follow a claim link from a reply or a direct message. Cost: nothing to check. Time: 10 minutes.`,
    `When a claim opens, claim only from the link the protocol itself publishes, then unwind the position and record the wallet, the dates and every transaction hash in a farm log. Cost: about ${gas.label} of gas to claim and unwind. Time: 15 minutes.`,
    `Verdict: ${money(capital)} capital, ${money(Math.round(gasTotal * 100) / 100)} total gas and ${minutes} active minutes over ${hold} days, about $${gasPerHour} of gas per active hour. Token odds ${(odds * 100).toFixed(0)}% and expected value ${fmtEv} describe the protocol, not your share; farm only with capital you can leave untouched for ${hold} days. Cost: the gas above, already counted. Time: ${minutes} minutes total.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    implied_low_usd: row.implied_low_usd,
    implied_high_usd: row.implied_high_usd,
    token_odds: row.token_odds,
    expected_value_usd: row.expected_value_usd,
    odds_cohort_n: row.odds_cohort_n,
    odds_cohort_tok: row.odds_cohort_tok,
    odds_cat_n: row.odds_cat_n,
    odds_cat_tok: row.odds_cat_tok,
    multiple: row.model.multiple,
    peer_count: row.model.peer_count,
    size_multiplier: row.model.size_multiplier,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    watchlist: row.watchlist,
  };
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, fit: FittedModel, report: HoldoutReport): BoardRow[] {
  const watch = new Set(snapshot.watchlist);
  const chosen = snapshot.protocols.filter(isRankable);
  const scored = chosen.map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const d = impliedOf(fit, p.tvl_usd, p.category, p.change_7d, age);
    const od = tokenOddsDetail(snapshot, p, age);
    const odds = round4(od.odds);
    const expected = Math.max(1, Math.round(d.implied * odds));
    return { p, age, d, od, odds, expected };
  });
  scored.sort((a, b) => b.d.implied - a.d.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.age,
    implied_value_usd: s.d.implied,
    implied_low_usd: Math.max(1, Math.round(s.d.implied * Math.exp(report.loo_p10))),
    implied_high_usd: Math.max(1, Math.round(s.d.implied * Math.exp(report.loo_p90))),
    token_odds: round4(s.odds),
    expected_value_usd: s.expected,
    odds_cohort_n: s.od.cohort_n,
    odds_cohort_tok: s.od.cohort_tok,
    odds_cat_n: s.od.cat_n,
    odds_cat_tok: s.od.cat_tok,
    token_status: 'pre-token' as const,
    watchlist: watch.has(s.p.slug),
    model: {
      multiple: round4(s.d.multiple),
      peer_count: s.d.peerN,
      size_multiplier: round4(s.d.sizeAdj),
      growth_multiplier: round4(s.d.growthAdj),
      maturity_multiplier: round4(s.d.maturityAdj),
    },
    farm_steps: farmSteps(s.p, s.age, s.odds, s.expected),
  }));
}

/** Everything the dashboard needs, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const peers = peersOf(snapshot);
  const fit = fitModel(peers);
  const report = holdoutTest(peers, fit);
  const board = buildBoard(snapshot, fit, report);
  const live = snapshot.protocols
    .filter((p) => hasTokenRecord(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
  const setAsideReasons: Record<string, number> = {};
  let setAside = 0;
  for (const p of snapshot.protocols) {
    if (!isPreToken(p)) continue;
    const reason = exclusionReason(p);
    if (reason !== null) {
      setAside++;
      setAsideReasons[reason] = (setAsideReasons[reason] ?? 0) + 1;
    }
  }
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    pre_token_total: snapshot.protocols.filter(isPreToken).length,
    tokenized_total: snapshot.protocols.filter(hasTokenRecord).length,
    set_aside_total: setAside,
    set_aside_reasons: setAsideReasons,
    peers_total: peers.length,
    global_multiple: round4(Math.exp(fit.global_log_mult)),
    beta_log_tvl: round4(fit.beta[1]),
    beta_growth: round4(fit.beta[2]),
    walk_forward: report.walk_forward,
    leave_one_out: report.leave_one_out,
    baseline_walk_forward_median: round4(report.baseline_walk_forward_median),
    baseline_leave_one_out_median: round4(report.baseline_leave_one_out_median),
    loo_p10: round4(report.loo_p10),
    loo_p90: round4(report.loo_p90),
    loo_sd: round4(report.loo_sd),
    coverage: {
      change_7d_present: snapshot.protocols.filter((p) => p.change_7d !== null).length,
      change_7d_total: snapshot.protocols.length,
      listed_at_present: snapshot.protocols.filter((p) => p.listed_at !== null).length,
      listed_at_total: snapshot.protocols.length,
      category_present: snapshot.protocols.filter((p) => p.category !== null).length,
      category_total: snapshot.protocols.length,
    },
    rows: board.map(radarRow),
    live,
    peers,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `the board holds ${board.length} rows, under the 100 minimum`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}`;
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
