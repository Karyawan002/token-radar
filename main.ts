// Token Launch Radar — entry program (Node 22, standard library only).
//
// Reads the sealed DefiLlama snapshot, separates protocols that record no
// token from those whose token already trades, values the pre-token ones with
// a multiple calibrated on the trading set, and writes board.json, the
// dashboard data, and the judge's dossier.
//
// The value model, in one line per protocol:
//   implied = TVL x category multiple x growth factor x age factor x breadth
// - Category multiple: the median market-cap/TVL of protocols in the same
//   category whose token already trades in this snapshot (shrunk toward the
//   overall median when a category has few trading examples, then clamped).
//   Market cap per dollar of TVL is the standard yardstick for what the
//   market pays for capital a protocol has attracted, and it is only
//   comparable within a sector, hence per-category medians.
// - Growth factor: seven-day TVL change, clamped to +/-30%, worth at most
//   +/-15% of value. Momentum matters, one week does not make a valuation.
// - Age factor: how long the protocol has run with no token recorded, from
//   0.85 for a newcomer to 1.15 at three years. A long tokenless record is
//   unclaimed distribution overhang; a brand-new protocol is unproven.
// - Breadth factor: +2% per extra chain, capped at +20%. The same TVL spread
//   over more chains is harder to replicate and reaches more users.
//
// Nothing is hardcoded by name: every figure derives from the snapshot, so
// the same program re-ranks a different snapshot without edits.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-board.ts";

interface Protocol {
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

interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

const here = fileURLToPath(new URL(".", import.meta.url));
const BOARD_SIZE = 160;

// Categories that are a wrapped, staked or bridged form of a token that
// already trades, plus centralised exchanges: not a launch still to come.
const EXCLUDED_CATEGORIES = new Set([
  "Bridge",
  "Canonical Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
  "CEX",
]);
const EXCHANGE_PREFIX =
  /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

function recordsNoToken(p: Protocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/** A protocol whose own token may still be to come. */
function isCandidate(p: Protocol): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (EXCLUDED_CATEGORIES.has(p.category ?? "")) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  if (VERSION_SUFFIX.test(p.name)) return false;
  return p.tvl_usd > 0;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/**
 * Median market-cap/TVL per category from protocols whose token trades,
 * shrunk toward the overall median by sample size and clamped to a sane
 * band so one odd category cannot dominate the board.
 */
function categoryMultiples(protocols: Protocol[]): {
  overall: number;
  byCategory: Map<string, { multiple: number; samples: number }>;
} {
  const trading = protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
  // Winsorise each ratio: a token priced at hundreds of times its TVL is a
  // speculation outlier, not a multiple to value a whole category by.
  const ratio = (p: Protocol) => clamp(p.mcap_usd! / p.tvl_usd, 0.01, 3);
  const overall = median(trading.map(ratio));
  const grouped = new Map<string, number[]>();
  for (const p of trading) {
    const key = p.category ?? "Uncategorised";
    const list = grouped.get(key) ?? [];
    list.push(ratio(p));
    grouped.set(key, list);
  }
  const byCategory = new Map<string, { multiple: number; samples: number }>();
  for (const [category, ratios] of grouped) {
    // Strong shrinkage: a category with one trading example mostly inherits
    // the overall median until it has evidence of its own.
    const weight = ratios.length / (ratios.length + 8);
    const shrunk = weight * median(ratios) + (1 - weight) * overall;
    byCategory.set(category, {
      multiple: clamp(shrunk, 0.03, 1.5),
      samples: ratios.length,
    });
  }
  return { overall, byCategory };
}

function ageYears(p: Protocol, asOf: string): number | null {
  if (p.listed_at === null) return null;
  const days =
    (Date.parse(asOf) - Date.parse(p.listed_at)) / 86_400_000;
  return Math.max(0, days / 365.25);
}

interface Scored {
  protocol: Protocol;
  tier: "watchlist" | "early";
  implied: number;
  multiple: number;
  multipleSamples: number;
  growthFactor: number;
  ageFactor: number;
  breadthFactor: number;
  age: number | null;
}

function score(
  p: Protocol,
  snapshot: Snapshot,
  multiples: ReturnType<typeof categoryMultiples>,
): Scored {
  const category = p.category ?? "Uncategorised";
  const entry = multiples.byCategory.get(category);
  const multiple = entry?.multiple ?? clamp(multiples.overall, 0.03, 1.5);
  const change = clamp(p.change_7d ?? 0, -30, 30);
  const growthFactor = 1 + change / 200;
  const age = ageYears(p, snapshot.as_of);
  const ageFactor = age === null ? 0.95 : 0.85 + 0.1 * Math.min(age, 3);
  const breadthFactor = 1 + 0.02 * Math.min(Math.max(p.chains.length - 1, 0), 10);
  const implied = Math.max(
    1,
    Math.round(
      p.tvl_usd * multiple * growthFactor * ageFactor * breadthFactor,
    ),
  );
  return {
    protocol: p,
    tier: snapshot.watchlist.includes(p.slug) ? "watchlist" : "early",
    implied,
    multiple,
    multipleSamples: entry?.samples ?? 0,
    growthFactor,
    ageFactor,
    breadthFactor,
    age,
  };
}

// --- Farm plans -----------------------------------------------------------
// Concrete, costed, timed steps. Amounts scale with the protocol's TVL so
// the plan is meaningful for a $5M protocol and a $500M one alike; the
// category decides what "using it" actually means.

function money(n: number): string {
  if (n >= 1000) return `$${Math.round(n / 100) * 100}`;
  return `$${Math.round(n / 10) * 10}`;
}

const CATEGORY_ACTION: Record<string, string> = {
  Dexs: "swap between two major pairs and add liquidity to one pool",
  Lending: "supply a stablecoin, then borrow a small amount against it and repay",
  Yield: "deposit into one vault and let it compound untouched",
  "Yield Aggregator": "deposit into one vault and let it compound untouched",
  Restaking: "restake through the protocol and delegate to one operator",
  RWA: "buy or mint the smallest eligible real-world-asset position",
  CDP: "open a small collateralised position and keep its ratio conservative",
  Derivatives: "open and close a few small trades across different markets",
  "Basis Trading": "deposit into the basis vault and hold through one funding cycle",
  "Risk Curators": "allocate to one curated vault and read its risk report",
  "Onchain Capital Allocator": "allocate to one strategy vault and monitor its reports",
  Insurance: "buy the smallest cover policy or underwrite a small pool share",
  Privacy: "make a few ordinary transfers through the protocol's own interface",
  Indexes: "buy a small position in one index product and hold it",
  CeDeFi: "complete the account checks, then deposit and withdraw once",
};

function farmSteps(s: Scored): string[] {
  const p = s.protocol;
  const stake = clamp(p.tvl_usd * 0.00002, 250, 10_000);
  const mainChain = p.chains[0] ?? "its main chain";
  const gas = mainChain === "Ethereum" ? 60 : 12;
  const action =
    CATEGORY_ACTION[p.category ?? ""] ??
    "use the core product the way a regular user would, end to end";
  const secondChain =
    p.chains.length > 1
      ? `Repeat a smaller version on ${p.chains[1]} so the wallet shows activity on two of its ${p.chains.length} chains, not one.`
      : `It runs only on ${mainChain}, so depth beats breadth: use a second feature there instead of repeating the first.`;
  const weeks = s.tier === "watchlist" ? 12 : 8;
  return [
    `Verify ${p.name} from its official site and docs first (never a search ad or a DM link), use one wallet you control, and set aside ${money(stake)} of working capital plus about $${gas} for ${mainChain} gas. Budget 30 minutes.`,
    `Week 1: ${action} with about ${money(stake)}. Keep the position open rather than round-tripping it the same day; depth and duration are what points programs usually measure.`,
    secondChain,
    `Stay active for ${weeks} weeks: one genuine interaction a week, about 10 minutes each, varying amounts and days. One honest wallet used over time reads differently from a burst of identical transactions, and sybil filters remove the burst.`,
    `Review monthly against the radar: if TVL falls more than 30% from $${Math.round(p.tvl_usd / 1e6)}M or no points, quests or community program appears after ${weeks} weeks, withdraw and redeploy the ${money(stake)} elsewhere.`,
    `If a token is announced, claim only through the official announcement and check the contract address twice; points create no entitlement, so treat any allocation as a bonus on capital that was already working.`,
  ];
}

// --- Board assembly -------------------------------------------------------

function buildBoard(snapshot: Snapshot) {
  const multiples = categoryMultiples(snapshot.protocols);
  const scored = snapshot.protocols
    .filter(isCandidate)
    .map((p) => score(p, snapshot, multiples))
    .sort((a, b) => b.implied - a.implied);
  const chosen = new Map<string, Scored>();
  for (const s of scored.slice(0, BOARD_SIZE)) chosen.set(s.protocol.slug, s);
  // The watchlist is the floor: every watchlist protocol is on the board,
  // even one the model ranks below the cut.
  for (const s of scored) {
    if (s.tier === "watchlist") chosen.set(s.protocol.slug, s);
  }
  const board = [...chosen.values()].sort((a, b) => b.implied - a.implied);
  return { board, multiples, candidateCount: scored.length };
}

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1];
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg("input", "/input");
const inputFile = inputArg.endsWith(".json")
  ? inputArg
  : join(inputArg, "snapshot.json");
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = arg("output", process.env.MAKEFUN_OUTPUT_DIR ?? "/output");
const snapshot = JSON.parse(readFileSync(inputFile, "utf8")) as Snapshot;
const { board, multiples, candidateCount } = buildBoard(snapshot);

const rows = board.map((s, i) => ({
  slug: s.protocol.slug,
  name: s.protocol.name,
  rank: i + 1,
  implied_value_usd: s.implied,
  farm_steps: farmSteps(s),
  tier: s.tier,
  category: s.protocol.category ?? "Uncategorised",
  chains: s.protocol.chains,
  tvl_usd: s.protocol.tvl_usd,
  change_7d: s.protocol.change_7d,
  age_years: s.age === null ? null : Math.round(s.age * 100) / 100,
  multiple: Math.round(s.multiple * 1000) / 1000,
  multiple_samples: s.multipleSamples,
  growth_factor: Math.round(s.growthFactor * 1000) / 1000,
  age_factor: Math.round(s.ageFactor * 1000) / 1000,
  breadth_factor: Math.round(s.breadthFactor * 1000) / 1000,
}));

// The trading set, kept visibly separate: it calibrates the model and is
// never ranked as a launch still to come.
const live = snapshot.protocols
  .filter((p) => !recordsNoToken(p) && p.mcap_usd !== null && p.tvl_usd > 0)
  .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
  .slice(0, 12)
  .map((p) => ({
    name: p.name,
    symbol: p.symbol,
    category: p.category ?? "Uncategorised",
    tvl_usd: p.tvl_usd,
    mcap_usd: p.mcap_usd,
    ratio: Math.round(((p.mcap_usd ?? 0) / p.tvl_usd) * 1000) / 1000,
  }));

const radar = {
  as_of: snapshot.as_of,
  floor_usd: snapshot.floor_usd,
  stats: {
    protocols: snapshot.protocols.length,
    watchlist: snapshot.watchlist.length,
    candidates: candidateCount,
    board: rows.length,
    trading: snapshot.protocols.filter((p) => !recordsNoToken(p)).length,
    overall_multiple: Math.round(multiples.overall * 1000) / 1000,
    implied_total: rows.reduce((sum, r) => sum + r.implied_value_usd, 0),
  },
  rows,
  live,
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, "board.json"), `${JSON.stringify({ rows })}\n`);
writeFileSync(
  join(out, "data.js"),
  `window.RADAR = ${JSON.stringify(radar)};\n`,
);

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith(".")) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, "dashboard"), join(out, "dashboard"));
const shots = copyFiles(join(here, "screenshots"), join(out, "screenshots"));
if (shots.length < 3) {
  process.stderr.write(
    `token radar: screenshots/ holds ${shots.length} images; hand in 3\n`,
  );
  process.exit(1);
}

writeFileSync(
  join(out, "dossier.json"),
  buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} watchlist, ${candidateCount} pre-token candidates, ${rows.length} board rows, overall multiple ${radar.stats.overall_multiple}\n`,
);
