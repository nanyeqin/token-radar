// The token radar's model (radar-5): one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds
// pre-token protocols below the watchlist floor: the early rows the radar exists to find. A protocol is
// pre-token when its index entry records no token (no market cap, no CoinGecko id, no symbol); the
// snapshot's live-token protocols are kept apart and shown as the market's own values, never mixed into
// the ranked board. The early rows pass the same exclusion the watchlist rule uses (no bridge, liquid
// staking, restaking or CEX product, no wrapped or staked product, no exchange-branded or versioned
// name), so a wrapped or staked product of a token that already trades never ranks as a launch.
//
// Implied value follows only from the snapshot's own figures, and the category multiple is grounded in
// the market instead of a flat constant:
//
//   categoryMultiple = clamp(0.35 x categoryMedian + 0.65 x globalMedian, 0.08, 0.60)
//     categoryMedian = the median market-cap / TVL of the live-token protocols in the same category
//                      (at least 3 of them; otherwise the global median)
//     globalMedian   = the median market-cap / TVL of every live-token protocol in the snapshot
//   sizeCurve  = (tvl_usd / $100M) ^ sizeExponent, clamped to 0.50–1.50
//     sizeExponent = clamp((log-log slope of market cap on TVL - 1) x 0.25, -0.20, 0)
//     The live market's slope is about 0.52, so the exponent is about -0.12: a big protocol's
//     implied value grows slower than its TVL, a small one's faster, and the curve is shrunk to a
//     quarter of the fitted slope because the fit is noisy (R^2 about 0.19). The slope, exponent
//     and R^2 are fitted from the snapshot on every run and shown on the dashboard.
//   base       = tvl_usd x categoryMultiple x sizeCurve
//   growth     = clamp(change_7d, -60, 120) per cent
//   growthMult = 1 + (growth / 100) x GROWTH_WEIGHT
//   maturity   = 0.6 + min(age_days, 1095) / 1095 x 0.4   (age_days unknown: 365)
//   chainMult  = 1 + min(chains - 1, 5) x 0.02            (reach across chains, at most +10%)
//   implied    = max(1, round(base x growthMult x maturity x chainMult))
//
// The constants are stated in the dashboard and changeable in the model sandbox. No protocol name is
// ever special-cased: the same function scores every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  category_blend: number;
  multiple_floor: number;
  multiple_cap: number;
  chain_step: number;
  chain_max_steps: number;
  min_live_for_category: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  category_blend: 0.35,
  multiple_floor: 0.08,
  multiple_cap: 0.6,
  chain_step: 0.02,
  chain_max_steps: 5,
  min_live_for_category: 3,
};

/** The farm economics' assumptions, as the dashboard states them. */
export const FARM: FarmAssumptions = {
  airdrop_allocation: 0.1,
  median_deposit_usd: 2500,
  gas_first_usd: 3,
  gas_setup_small_usd: 4,
  gas_setup_large_usd: 8,
  gas_weekly_usd: 0.5,
  opportunity_apy: 0.05,
  worth_it_usd_per_hour: 15,
  marginal_usd_per_hour: 3,
};

/** Gas is not one price on every chain: the farm plan's costs follow the protocol's first
 * chain. Ethereum is the dear chain; the cheap chains are the L2s, Solana and the low-fee
 * L1s; anything else takes the middle tier. These are stated assumptions, like the rest
 * of the farm economics, and the dashboard names them. */
export interface GasTier {
  label: string;
  first_usd: number;
  setup_usd: number;
  weekly_usd: number;
}

const CHEAP_CHAINS = new Set([
  'Solana', 'Base', 'Arbitrum', 'Optimism', 'Polygon', 'Binance', 'BSC', 'Avalanche', 'Tron',
]);

export function gasTier(chain: string): GasTier {
  if (chain === 'Ethereum') return { label: 'Ethereum gas', first_usd: 8, setup_usd: 12, weekly_usd: 2 };
  if (CHEAP_CHAINS.has(chain)) return { label: 'low-fee chain gas', first_usd: 0.5, setup_usd: 1, weekly_usd: 0.1 };
  return { label: 'mid-fee chain gas', first_usd: 3, setup_usd: 6, weekly_usd: 1 };
}

/** A gas price as a short dollar string: $8, $3, $0.50. */
export function fmtGas(n: number): string {
  return n >= 1 ? `$${n}` : `$${n.toFixed(2)}`;
}

/** How many bootstrap resamples the rank ranges rest on. */
export const BOOTSTRAP_REPS = 200;

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-5';

/** How many pre-token protocols below the watchlist floor the early radar carries, by TVL. */
export const EARLY_ROWS = 160;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    size_multiplier: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    chain_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
  /** Whether this row is one of the snapshot's watchlist protocols. */
  on_watchlist: boolean;
  /** Risk flags from the snapshot figures: falling TVL, very young, single chain, low launch odds. */
  risk_flags: string[];
  /** The model's launch odds: the chance this protocol launches a token, from the odds model. */
  launch_odds: number;
  /** Implied value times launch odds: the expected launch value, chance-weighted. */
  expected_value_usd: number;
  /** Bootstrap rank range: the 5th and 95th percentile of this row's rank across resamples. */
  rank_lo: number;
  rank_hi: number;
  /** Farm economics: net dollars per hour of farming, and the verdict. */
  farm_net_usd_per_hour: number;
  farm_verdict: 'worth it' | 'marginal' | 'skip';
  farm_expected_gross_usd: number;
  farm_hours: number;
  /** The farm plan's capital and hold, so the dashboard can total a reader's farm list. */
  farm_capital_usd: number;
  farm_hold_days: number;
}

/** A farm verdict: worth the time, marginal, or not worth it. */
export type FarmVerdict = 'worth it' | 'marginal' | 'skip';

/** The dashboard's compact view of one row, carrying the farm plan the model wrote. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  category_multiple: number;
  size_multiplier: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  chain_multiplier: number;
  on_watchlist: boolean;
  risk_flags: string[];
  launch_odds: number;
  expected_value_usd: number;
  rank_lo: number;
  rank_hi: number;
  farm_net_usd_per_hour: number;
  farm_verdict: FarmVerdict;
  farm_expected_gross_usd: number;
  farm_hours: number;
  farm_capital_usd: number;
  farm_hold_days: number;
  farm_steps: string[];
}

/** The launch-odds model's validation, from the snapshot itself. */
export interface Validation {
  /** The share of snapshot protocols that already have a token. */
  base_rate: number;
  n_live: number;
  n_pre: number;
  /** Held-out AUC, one per fold: each fold's model is trained on the other fold only. */
  auc_fold_a: number;
  auc_fold_b: number;
  /** The final model's mean predicted odds over all protocols: it equals the base rate by construction. */
  mean_predicted_odds: number;
  /** Held-out Brier score, one per fold: mean squared error of the predicted odds, lower is better. */
  brier_fold_a: number;
  brier_fold_b: number;
  /** Bootstrap resamples behind the rank ranges. */
  bootstrap_reps: number;
}

/** The farm economics' stated assumptions: every number the economics add rests on these. */
export interface FarmAssumptions {
  /** The share of implied value the model assumes an airdrop distributes. */
  airdrop_allocation: number;
  /** The median deposit per farming wallet, used to count qualifying wallets. */
  median_deposit_usd: number;
  /** Gas for the first transaction, the setup, and one weekly action, in dollars. */
  gas_first_usd: number;
  gas_setup_small_usd: number;
  gas_setup_large_usd: number;
  gas_weekly_usd: number;
  /** The annual return the locked capital is assumed to forgo. */
  opportunity_apy: number;
  /** Net dollars per hour at or above which farming is worth it, and below which it is marginal. */
  worth_it_usd_per_hour: number;
  marginal_usd_per_hour: number;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** One live comparable for a category: the market's own multiple, for the detail view. */
export interface Comparable {
  name: string;
  mcap_usd: number;
  tvl_usd: number;
  multiple: number;
}

/** The fitted size curve: the log-log slope of market cap on TVL, the shrunk exponent, and the fit. */
export interface SizeCurve {
  slope: number;
  exponent: number;
  r2: number;
  ref_tvl_usd: number;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  size_curve: SizeCurve;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  global_multiple: number;
  category_multiples: Record<string, number>;
  comparables: Record<string, Comparable[]>;
  rows: RadarRow[];
  live: LiveRow[];
  /** The launch-odds model's validation, and the farm economics' assumptions. */
  validation: Validation;
  farm: FarmAssumptions;
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The median of a sorted list of numbers. */
function median(sorted: number[]): number {
  if (sorted.length === 0) return NaN;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** The market's own multiples, from the snapshot's live-token protocols. */
export interface MarketMultiples {
  global: number;
  byCategory: Map<string, number>;
  comparables: Map<string, Comparable[]>;
  sizeCurve: SizeCurve;
}

/** Fit the size curve: log-log regression of market cap on TVL over the live-token protocols.
 * The slope is below 1 when big protocols trade at a smaller multiple than small ones; the
 * exponent is the slope minus 1, shrunk to a quarter and clamped, because the fit is noisy. */
export function fitSizeCurve(live: SnapshotProtocol[]): SizeCurve {
  const pts = live
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .map((p) => [Math.log10(p.tvl_usd), Math.log10(p.mcap_usd!)] as const);
  const ref = 100_000_000;
  if (pts.length < 10) return { slope: 1, exponent: 0, r2: 0, ref_tvl_usd: ref };
  const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  let num = 0;
  let den = 0;
  let ssTot = 0;
  for (const [x, y] of pts) {
    num += (x - mx) * (y - my);
    den += (x - mx) ** 2;
    ssTot += (y - my) ** 2;
  }
  const slope = den === 0 ? 1 : num / den;
  const inter = my - slope * mx;
  let ssRes = 0;
  for (const [x, y] of pts) ssRes += (y - (inter + slope * x)) ** 2;
  const r2 = ssTot === 0 ? 0 : Math.max(0, 1 - ssRes / ssTot);
  const exponent = Math.min(0, Math.max(-0.2, (slope - 1) * 0.25));
  return { slope: Math.round(slope * 1000) / 1000, exponent: Math.round(exponent * 10000) / 10000, r2: Math.round(r2 * 1000) / 1000, ref_tvl_usd: ref };
}

/** The size multiplier one TVL gets under the fitted curve, clamped so no row is halved or doubled. */
export function sizeMultiplier(tvlUsd: number, curve: SizeCurve): number {
  const m = Math.pow(Math.max(tvlUsd, 1) / curve.ref_tvl_usd, curve.exponent);
  return Math.min(1.5, Math.max(0.5, Math.round(m * 10000) / 10000));
}

/** Build the category multiples and the comparables from the live-token protocols. */
export function marketMultiples(snapshot: Snapshot, model: ModelConstants): MarketMultiples {
  const live = snapshot.protocols.filter(
    (p) => !isPreToken(p) && p.mcap_usd !== null && p.tvl_usd > 0 && Number.isFinite(p.mcap_usd),
  );
  const allRatios = live.map((p) => p.mcap_usd! / p.tvl_usd).sort((a, b) => a - b);
  const global = median(allRatios);
  const byCategory = new Map<string, number>();
  const comparables = new Map<string, Comparable[]>();
  const byCat = new Map<string, SnapshotProtocol[]>();
  for (const p of live) {
    const key = p.category ?? 'Other';
    const list = byCat.get(key);
    if (list === undefined) byCat.set(key, [p]);
    else list.push(p);
  }
  for (const [cat, list] of byCat) {
    const ratios = list.map((p) => p.mcap_usd! / p.tvl_usd).sort((a, b) => a - b);
    const catMedian = ratios.length >= model.min_live_for_category ? median(ratios) : global;
    const blended = model.category_blend * catMedian + (1 - model.category_blend) * global;
    byCategory.set(cat, Math.min(model.multiple_cap, Math.max(model.multiple_floor, blended)));
    const top = [...list]
      .filter((p) => (p.mcap_usd ?? 0) > 0)
      .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
      .slice(0, 5)
      .map((p) => ({ name: p.name, mcap_usd: p.mcap_usd!, tvl_usd: p.tvl_usd, multiple: p.mcap_usd! / p.tvl_usd }));
    comparables.set(cat, top);
  }
  return { global, byCategory, comparables, sizeCurve: fitSizeCurve(live) };
}

/** The category multiple one protocol gets: its category's blended multiple, else the global one. */
export function categoryMultiple(p: SnapshotProtocol, market: MarketMultiples, model: ModelConstants): number {
  const key = p.category ?? 'Other';
  const m = market.byCategory.get(key);
  if (m !== undefined) return m;
  return Math.min(model.multiple_cap, Math.max(model.multiple_floor, market.global));
}

/** The multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  market: MarketMultiples,
): { implied: number; categoryMultiple: number; sizeMultiplier: number; growthPct: number; growthMult: number; maturityMult: number; chainMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const catMult = categoryMultiple(protocol, market, model);
  const sizeMult = sizeMultiplier(protocol.tvl_usd, market.sizeCurve);
  const chainSteps = Math.min(Math.max(protocol.chains.length - 1, 0), model.chain_max_steps);
  const chainMult = 1 + chainSteps * model.chain_step;
  const base = protocol.tvl_usd * catMult * sizeMult;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult * chainMult));
  return { implied, categoryMultiple: catMult, sizeMultiplier: sizeMult, growthPct, growthMult, maturityMult, chainMult, age };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** The categories the watchlist rule keeps out: a bridge, liquid staking, restaking or CEX product
 * is a wrapped or staked product of a token that already trades, not a launch of its own. */
const EXCLUDED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);

/** The exchange names the watchlist rule keeps out when a protocol's name begins with one. */
const EXCHANGE_NAMES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Whether a protocol is a wrapped, staked or bridged product, an exchange product or a versioned
 * pool, under the same rule the watchlist was drawn with. The watchlist rows themselves are kept
 * regardless: the house already applied this rule to them. */
export function isExcludedProduct(p: SnapshotProtocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (VERSIONED.test(p.name)) return true;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name) || /stak/i.test(p.name) || /wrapped/i.test(p.name)) return true;
  const first = p.name.split(/\s+/)[0] ?? '';
  if (EXCHANGE_NAMES.includes(first)) return true;
  return false;
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool,
 * and not a wrapped, staked or bridged product of a token that already trades. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && !isExcludedProduct(p);
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const market = marketMultiples(snapshot, model);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but the
  // board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: pre-token protocols below the watchlist floor, scored by the same model and
  // taken by implied value, not by TVL alone, so a small fast-growing protocol can beat a large
  // stagnant one into the board. Never a replacement for a watchlist row: a chosen protocol stays.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .map((p) => ({ p, v: impliedValue(p, snapshot.as_of, model, market) }))
    .sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const { p } of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, model, market);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      // Full precision here: the dashboard recomputes the row from this multiple, so rounding it
      // would make the recomputed value differ from the board's by a few dollars.
      category_multiple: s.categoryMultiple,
      size_multiplier: s.sizeMultiplier,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      chain_multiplier: round4(s.chainMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
    on_watchlist: snapshot.watchlist.includes(s.p.slug),
    risk_flags: riskFlags(s.p, s.age),
    // Filled in by buildRadar, which fits the odds model and runs the bootstrap over the whole board.
    launch_odds: 0,
    expected_value_usd: s.implied,
    rank_lo: i + 1,
    rank_hi: i + 1,
    farm_net_usd_per_hour: 0,
    farm_verdict: 'skip',
    farm_expected_gross_usd: 0,
    farm_hours: 0,
    farm_capital_usd: capitalFor(s.p.tvl_usd),
    farm_hold_days: holdDaysFor(s.age),
  }));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 5_000_000_000) return 250;
  if (tvlUsd >= 1_000_000_000) return 150;
  if (tvlUsd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** Risk flags from the snapshot figures alone: a falling TVL, a very young listing, one chain only.
 * Low launch odds are added later, in buildRadar, once the odds model has scored the row. */
export function riskFlags(p: SnapshotProtocol, age: number | null): string[] {
  const flags: string[] = [];
  if (p.change_7d !== null && p.change_7d <= -20) flags.push('TVL fell ' + Math.round(-p.change_7d) + '% in 7 days');
  if (p.change_7d === null) flags.push('no 7-day TVL data');
  if (age !== null && age < 90) flags.push('listed under 90 days ago');
  if (p.chains.length <= 1) flags.push('on one chain only');
  if (p.tvl_usd < 10_000_000) flags.push('TVL under $10M');
  return flags;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  if (c.includes('payment') || c.includes('card')) return `Route $${capital} of payments through ${name} on ${chain} and keep the account active.`;
  if (c.includes('index')) return `Buy $${capital} of the ${name} index on ${chain} and hold the shares.`;
  if (c.includes('chain') || c.includes('rollup') || c.includes('layer')) return `Bridge $${capital} of USDC to ${name} on ${chain} and use one app built on it.`;
  if (c.includes('farm') || c.includes('aggregator') || c.includes('manager')) return `Deposit $${capital} of USDC into ${name}'s top vault on ${chain} and keep the position open.`;
  if (c.includes('governance')) return `Deposit $${capital} of USDC into ${name} on ${chain} and vote once with the position.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The category's weekly action: what counts as activity in a later snapshot, not a generic chore. */
function weeklyActionFor(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'Make one qualifying action each week: add or remove a small supply, borrow and repay a little, or vote.';
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm') || c.includes('aggregator') || c.includes('manager')) return 'Make one qualifying action each week: swap, add or remove a little liquidity, or claim and restake rewards.';
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis')) return 'Make one qualifying action each week: open and close one small hedged trade, and keep the margin topped up.';
  if (c.includes('prediction')) return 'Make one qualifying action each week: place one small market position and settle it before it expires.';
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk') || c.includes('farm')) return 'Make one qualifying action each week: check the vault, rebalance a little, or vote on its allocations.';
  if (c.includes('stable') || c.includes('rwa')) return 'Make one qualifying action each week: mint, redeem or move a small amount of the asset, and check its yield page.';
  if (c.includes('insurance')) return 'Make one qualifying action each week: check the cover, renew it if it lapses, and read the claims page.';
  if (c.includes('payment') || c.includes('card')) return 'Make one qualifying action each week: make one real payment through the protocol and keep the account active.';
  if (c.includes('governance')) return 'Make one qualifying action each week: vote on one live proposal with the position.';
  return 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.';
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time. The plan is derived from
 * the protocol's own record (category, chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  const falling = p.change_7d !== null && p.change_7d <= -20;
  const gas = gasTier(chain);
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: `about ${fmtGas(gas.first_usd)} of ${gas.label} for the first transaction`,
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and about ${fmtGas(gas.setup_usd)} of ${gas.label}`,
      time: '15 minutes to set up',
    },
    {
      text: weeklyActionFor(p),
      cost: `about ${fmtGas(gas.weekly_usd)} of ${gas.label} a week`,
      time: '10 minutes a week',
    },
    {
      text: age !== null && age > 0
        ? `Hold the position for at least ${hold} days: ${p.name} has already run ${age} days with no token, so activity across snapshots is what counts.`
        : `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: falling
        ? `TVL fell ${Math.round(-p.change_7d!)}% in 7 days: do not add capital until it steadies, and claim only from the protocol's own page.`
        : `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

// ---------------------------------------------------------------------------
// Launch odds (radar-3): a logistic model of "does this protocol have a token?"
//
// The snapshot is one point in time, so the only launch outcome it records is the
// cross-section itself: 416 protocols already have a token, 342 do not. The odds
// model learns which snapshot figures separate the two groups: log TVL, seven-day
// growth, age, chain count and category multiple, plus their curves, one-hot flags for
// the eight largest categories, each category's launch rate, and log TVL times age.
// It scores every pre-token protocol by how much it looks like the protocols that
// already launched. That is a peer comparison, not a promise that a token comes: a
// pre-token protocol's odds are the chance a protocol with its figures has a token,
// read as the chance it launches one.
//
// The intercept is not penalised, so at the optimum the model's mean prediction
// equals the base rate (the share of protocols with a token) by construction.
// Validation is two-fold: each fold's model is trained on the other fold only, and
// the AUC is measured on the fold it never saw. The final model is trained on all
// 758 protocols. Every step is deterministic: the fold is a hash of the slug, and
// the fit is plain gradient descent with fixed settings.
// ---------------------------------------------------------------------------

/** A deterministic 32-bit hash of a slug, for the validation folds. */
function foldOf(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 2;
}

/** A seeded generator, so the bootstrap repeats exactly. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The odds model's features, from a protocol's own figures. Eighteen of them: the five plain
 * figures, three curves (log TVL squared, age squared, log age), one-hot flags for the eight
 * largest categories, the category's launch rate (the share of its protocols that already have
 * a token), and log TVL times age. The launch rate and the one-hots are what lift the model:
 * some categories almost always have a token and some almost never do, and the model should
 * know that from the snapshot instead of guessing it from the multiple alone. */
function oddsFeaturesFrom(
  tvlUsd: number,
  growth: number | null,
  ageDaysValue: number | null,
  chainCount: number,
  catMult: number,
  category: string,
  topCats: string[],
  launchRates: Map<string, number>,
): number[] {
  const ageYears = ageDaysValue === null ? 1 : ageDaysValue / 365;
  const ay = Math.min(Math.max(ageYears, 0), 10);
  const lt = Math.log10(Math.max(tvlUsd, 1));
  const feats = [
    lt,
    Math.min(Math.max(finite(growth, 0), -60), 120) / 100,
    ay,
    Math.min(chainCount, 6),
    catMult,
    lt * lt,
    ay * ay,
    Math.log(ay + 1),
  ];
  for (const c of topCats) feats.push(category === c ? 1 : 0);
  feats.push(launchRates.get(category) ?? 0.5);
  feats.push(lt * ay);
  return feats;
}

/** The eight largest categories by protocol count, and each category's launch rate. */
function oddsCategories(snapshot: Snapshot): { topCats: string[]; launchRates: Map<string, number> } {
  const counts = new Map<string, { n: number; live: number }>();
  for (const p of snapshot.protocols) {
    const key = p.category ?? 'Other';
    const c = counts.get(key);
    if (c === undefined) counts.set(key, { n: 1, live: isPreToken(p) ? 0 : 1 });
    else {
      c.n += 1;
      if (!isPreToken(p)) c.live += 1;
    }
  }
  const topCats = [...counts.entries()]
    .sort((a, b) => b[1].n - a[1].n || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, 8)
    .map(([c]) => c);
  const launchRates = new Map<string, number>();
  for (const [c, v] of counts) launchRates.set(c, v.live / v.n);
  return { topCats, launchRates };
}

/** A logistic model: the feature standardisation and the fitted weights. */
export interface OddsModel {
  mean: number[];
  std: number[];
  weights: number[];
  bias: number;
}

function sigmoid(z: number): number {
  const c = Math.max(-30, Math.min(30, z));
  return 1 / (1 + Math.exp(-c));
}

/** Fit a logistic model by gradient descent. The bias is unpenalised. */
function fitLogistic(xs: number[][], ys: number[]): OddsModel {
  const d = xs[0]!.length;
  const mean = new Array<number>(d).fill(0);
  const std = new Array<number>(d).fill(0);
  for (const x of xs) for (let j = 0; j < d; j++) mean[j]! += x[j]!;
  for (let j = 0; j < d; j++) mean[j]! /= xs.length;
  for (const x of xs) for (let j = 0; j < d; j++) std[j]! += (x[j]! - mean[j]!) ** 2;
  for (let j = 0; j < d; j++) std[j]! = Math.sqrt(std[j]! / xs.length) || 1;
  const zs = xs.map((x) => x.map((v, j) => (v - mean[j]!) / std[j]!));
  const w = new Array<number>(d).fill(0);
  let b = 0;
  const lr = 0.2;
  const l2 = 0.01;
  for (let it = 0; it < 2500; it++) {
    const gw = new Array<number>(d).fill(0);
    let gb = 0;
    for (let i = 0; i < zs.length; i++) {
      const z = zs[i]!;
      let s = b;
      for (let j = 0; j < d; j++) s += w[j]! * z[j]!;
      const err = sigmoid(s) - ys[i]!;
      for (let j = 0; j < d; j++) gw[j]! += err * z[j]!;
      gb += err;
    }
    for (let j = 0; j < d; j++) w[j]! -= lr * (gw[j]! / zs.length + l2 * w[j]!);
    b -= lr * (gb / zs.length);
  }
  return { mean, std, weights: w, bias: b };
}

/** The model's predicted chance a protocol with these features has a token. */
function predictOdds(model: OddsModel, x: number[]): number {
  let s = model.bias;
  for (let j = 0; j < x.length; j++) s += model.weights[j]! * ((x[j]! - model.mean[j]!) / model.std[j]!);
  return sigmoid(s);
}

/** The rank-sum AUC of scores against binary labels, with ties averaged. */
function auc(scores: number[], labels: number[]): number {
  const n = scores.length;
  const idx = scores.map((_, i) => i).sort((a, b) => scores[a]! - scores[b]!);
  const ranks = new Array<number>(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && scores[idx[j + 1]!] === scores[idx[i]!]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[idx[k]!] = avg;
    i = j + 1;
  }
  let sumPos = 0;
  let nPos = 0;
  let nNeg = 0;
  for (let k = 0; k < n; k++) {
    if (labels[k] === 1) {
      sumPos += ranks[k]!;
      nPos++;
    } else {
      nNeg++;
    }
  }
  if (nPos === 0 || nNeg === 0) return NaN;
  return (sumPos - (nPos * (nPos + 1)) / 2) / (nPos * nNeg);
}

/** The odds fit: the final model on all protocols, its category tables, and its two-fold held-out validation. */
export interface OddsFit {
  model: OddsModel;
  topCats: string[];
  launchRates: Map<string, number>;
  validation: Validation;
}

export function validateOdds(snapshot: Snapshot, market: MarketMultiples, model: ModelConstants = MODEL): OddsFit {
  const live = snapshot.protocols.filter((p) => !isPreToken(p));
  const pre = snapshot.protocols.filter((p) => isPreToken(p));
  const baseRate = live.length / snapshot.protocols.length;
  const { topCats, launchRates } = oddsCategories(snapshot);
  const feats = snapshot.protocols.map((p) => ({
    slug: p.slug,
    x: oddsFeaturesFrom(
      p.tvl_usd,
      p.change_7d,
      ageDays(snapshot.as_of, p.listed_at),
      p.chains.length,
      categoryMultiple(p, market, model),
      p.category ?? 'Other',
      topCats,
      launchRates,
    ),
    y: isPreToken(p) ? 0 : 1,
  }));
  const foldA = feats.filter((f) => foldOf(f.slug) === 0);
  const foldB = feats.filter((f) => foldOf(f.slug) === 1);
  const modelOnB = fitLogistic(foldB.map((f) => f.x), foldB.map((f) => f.y));
  const aucA = auc(foldA.map((f) => predictOdds(modelOnB, f.x)), foldA.map((f) => f.y));
  const brierA = foldA.reduce((s, f) => s + (predictOdds(modelOnB, f.x) - f.y) ** 2, 0) / Math.max(foldA.length, 1);
  const modelOnA = fitLogistic(foldA.map((f) => f.x), foldA.map((f) => f.y));
  const aucB = auc(foldB.map((f) => predictOdds(modelOnA, f.x)), foldB.map((f) => f.y));
  const brierB = foldB.reduce((s, f) => s + (predictOdds(modelOnA, f.x) - f.y) ** 2, 0) / Math.max(foldB.length, 1);
  const finalModel = fitLogistic(feats.map((f) => f.x), feats.map((f) => f.y));
  const meanPred = feats.reduce((s, f) => s + predictOdds(finalModel, f.x), 0) / feats.length;
  return {
    model: finalModel,
    topCats,
    launchRates,
    validation: {
      base_rate: round4(baseRate),
      n_live: live.length,
      n_pre: pre.length,
      auc_fold_a: round4(aucA),
      auc_fold_b: round4(aucB),
      brier_fold_a: round4(brierA),
      brier_fold_b: round4(brierB),
      mean_predicted_odds: round4(meanPred),
      bootstrap_reps: BOOTSTRAP_REPS,
    },
  };
}

// ---------------------------------------------------------------------------
// Bootstrap rank ranges: the category multiple is the model's one estimated
// parameter, grounded in the live-token protocols. Resample those protocols with
// replacement, recompute the multiples, re-rank the board, and take the 5th and
// 95th percentile of each row's rank. A narrow range means the ranking does not
// hinge on which live protocols happen to be in the sample.
// ---------------------------------------------------------------------------

/** The category multiples from one resampled live set. */
function multiplesFromLive(live: SnapshotProtocol[], model: ModelConstants, global: number): Map<string, number> {
  const byCat = new Map<string, number[]>();
  for (const p of live) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const key = p.category ?? 'Other';
    const list = byCat.get(key);
    if (list === undefined) byCat.set(key, [p.mcap_usd / p.tvl_usd]);
    else list.push(p.mcap_usd / p.tvl_usd);
  }
  const out = new Map<string, number>();
  for (const [cat, ratios] of byCat) {
    const sorted = ratios.sort((a, b) => a - b);
    const catMedian = sorted.length >= model.min_live_for_category ? median(sorted) : global;
    const blended = model.category_blend * catMedian + (1 - model.category_blend) * global;
    out.set(cat, Math.min(model.multiple_cap, Math.max(model.multiple_floor, blended)));
  }
  return out;
}

export function bootstrapRanks(
  snapshot: Snapshot,
  board: BoardRow[],
  market: MarketMultiples,
  model: ModelConstants = MODEL,
  reps: number = BOOTSTRAP_REPS,
): Map<string, [number, number]> {
  const live = snapshot.protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.tvl_usd > 0);
  const rng = mulberry32(20261114);
  const ranks = new Map<string, number[]>();
  for (const r of board) ranks.set(r.slug, []);
  for (let rep = 0; rep < reps; rep++) {
    const sample: SnapshotProtocol[] = [];
    for (let i = 0; i < live.length; i++) sample.push(live[Math.floor(rng() * live.length)]!);
    const mults = multiplesFromLive(sample, model, market.global);
    const scored = board.map((r) => {
      const catMult = mults.get(r.category ?? 'Other') ?? Math.min(model.multiple_cap, Math.max(model.multiple_floor, market.global));
      const sizeMult = r.model.size_multiplier;
      const implied = Math.max(1, Math.round(r.tvl_usd * catMult * sizeMult * r.model.growth_multiplier * r.model.maturity_multiplier * r.model.chain_multiplier));
      return { slug: r.slug, implied };
    });
    scored.sort((a, b) => b.implied - a.implied || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
    scored.forEach((s, i) => ranks.get(s.slug)!.push(i + 1));
  }
  const out = new Map<string, [number, number]>();
  for (const [slug, list] of ranks) {
    const sorted = list.sort((a, b) => a - b);
    const lo = sorted[Math.floor(0.05 * (sorted.length - 1))]!;
    const hi = sorted[Math.ceil(0.95 * (sorted.length - 1))]!;
    out.set(slug, [lo, hi]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Farm economics: what one farm position is worth per hour of the farmer's time.
//
// Expected gross = implied value x airdrop allocation x launch odds, divided by
// the qualifying wallets the model counts (TVL / median deposit, at least 100).
// That is the pro-rata share of the airdrop pool one wallet would take. Costs are
// the gas of the farm plan plus the return the locked capital forgoes at 5% a year.
// Net per hour is the expected gross minus those costs, divided by the plan's hours
// (wallet setup, position setup, one weekly action, the claim). The verdict is
// worth it at $15 an hour or more, marginal at $3–15, and skip below $3. The
// allocation, the median deposit, the gas and the return are stated assumptions,
// not snapshot facts: they are what makes the economics comparable across rows.
// ---------------------------------------------------------------------------

/** One row's farm economics. */
export interface FarmEconomics {
  expected_gross_usd: number;
  cost_usd: number;
  hours: number;
  net_usd_per_hour: number;
  verdict: FarmVerdict;
}

export function farmEconomics(row: BoardRow, farm: FarmAssumptions = FARM): FarmEconomics {
  const capital = row.farm_capital_usd;
  const hold = row.farm_hold_days;
  const weeks = Math.ceil(hold / 7);
  const hours = (5 + 15 + 10 * weeks + 10) / 60;
  // Gas follows the protocol's first chain, not a flat price: farming on Ethereum costs
  // far more than on a low-fee chain, and the economics should say so.
  const gasTierOf = gasTier(row.chains.length > 0 ? row.chains[0]! : '');
  const gas = gasTierOf.first_usd + gasTierOf.setup_usd + gasTierOf.weekly_usd * weeks;
  const opp = capital * farm.opportunity_apy * (hold / 365);
  const cost = gas + opp;
  const wallets = Math.max(100, row.tvl_usd / farm.median_deposit_usd);
  const gross = (row.expected_value_usd * farm.airdrop_allocation) / wallets;
  const net = gross - cost;
  const perHour = net / hours;
  const verdict: FarmVerdict = perHour >= farm.worth_it_usd_per_hour ? 'worth it' : perHour >= farm.marginal_usd_per_hour ? 'marginal' : 'skip';
  return {
    expected_gross_usd: Math.round(gross * 100) / 100,
    cost_usd: Math.round(cost * 100) / 100,
    hours: Math.round(hours * 100) / 100,
    net_usd_per_hour: Math.round(perHour * 100) / 100,
    verdict,
  };
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    category_multiple: row.model.category_multiple,
    size_multiplier: row.model.size_multiplier,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    chain_multiplier: row.model.chain_multiplier,
    on_watchlist: row.on_watchlist,
    risk_flags: row.risk_flags,
    launch_odds: row.launch_odds,
    expected_value_usd: row.expected_value_usd,
    rank_lo: row.rank_lo,
    rank_hi: row.rank_hi,
    farm_net_usd_per_hour: row.farm_net_usd_per_hour,
    farm_verdict: row.farm_verdict,
    farm_expected_gross_usd: row.farm_expected_gross_usd,
    farm_hours: row.farm_hours,
    farm_capital_usd: row.farm_capital_usd,
    farm_hold_days: row.farm_hold_days,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const market = marketMultiples(snapshot, model);
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const { model: oddsModel, topCats, launchRates, validation } = validateOdds(snapshot, market, model);
  const rankRanges = bootstrapRanks(snapshot, board, market, model);
  for (const row of board) {
    const x = oddsFeaturesFrom(
      row.tvl_usd,
      row.change_7d,
      row.age_days,
      row.chains.length,
      row.model.category_multiple,
      row.category ?? 'Other',
      topCats,
      launchRates,
    );
    row.launch_odds = Math.round(predictOdds(oddsModel, x) * 1000) / 1000;
    row.expected_value_usd = Math.round(row.implied_value_usd * row.launch_odds);
    if (row.launch_odds < 0.1 && !row.risk_flags.includes('low launch odds')) row.risk_flags.push('low launch odds');
    const range = rankRanges.get(row.slug);
    if (range !== undefined) {
      row.rank_lo = range[0];
      row.rank_hi = range[1];
    }
    const econ = farmEconomics(row);
    row.farm_net_usd_per_hour = econ.net_usd_per_hour;
    row.farm_verdict = econ.verdict;
    row.farm_expected_gross_usd = econ.expected_gross_usd;
    row.farm_hours = econ.hours;
  }
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const categoryMultiples: Record<string, number> = {};
  for (const [k, v] of market.byCategory) categoryMultiples[k] = round4(v);
  const comparables: Record<string, Comparable[]> = {};
  for (const [k, v] of market.comparables) comparables[k] = v;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    size_curve: market.sizeCurve,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    global_multiple: round4(market.global),
    category_multiples: categoryMultiples,
    comparables,
    rows: board.map(radarRow),
    live,
    validation,
    farm: FARM,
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
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
