/**
 * The statistics, tests and maths a school lab report asks a spreadsheet for.
 *
 * Every function here is checked against another spreadsheet program's answers
 * in `__tests__/sheet-functions.test.ts`. Names and rules are Excel's: a pair
 * counts only when both cells hold a number, and what has no answer says so
 * with Excel's own error.
 */
export type FunctionScalar = string | number | boolean | null;
export type FunctionValue = FunctionScalar | FunctionValue[];

type Call = {
  /** The nth argument as one number. */
  at: (index: number, fallback?: number) => number;
  /** The nth argument as a yes or no. */
  yes: (index: number, fallback?: boolean) => boolean;
  /** Every cell of the nth argument, in reading order. */
  cells: (index: number) => FunctionScalar[];
  /** The numbers among them. */
  numbers: (index: number) => number[];
  /** The numbers of every argument together. */
  all: () => number[];
  count: number;
  text: (index: number) => string;
  /** Whether a value meets a condition such as ">5" or "a". */
  meets: (value: FunctionScalar, condition: FunctionScalar) => boolean;
};

/** Fails with Excel's own error code. */
function fail(code: "#NUM!" | "#DIV/0!" | "#N/A" | "#VALUE!"): never {
  throw new Error(code);
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const mean = (values: readonly number[]) => (values.length ? sum(values) / values.length : fail("#DIV/0!"));
/** The squares of the distances from the mean, added up. */
const spread = (values: readonly number[]) => { const middle = mean(values); return sum(values.map((value) => (value - middle) ** 2)); };
const variance = (values: readonly number[]) => (values.length > 1 ? spread(values) / (values.length - 1) : fail("#DIV/0!"));
const ascending = (values: readonly number[]) => [...values].sort((left, right) => left - right);

function pairs(call: Call, left: number, right: number) {
  const [a, b] = [call.cells(left), call.cells(right)];
  if (a.length !== b.length) fail("#N/A");
  const kept = a.flatMap((value, index) => (isNumber(value) && isNumber(b[index]) ? [[value, b[index]] as const] : []));
  if (!kept.length) fail("#DIV/0!");
  const [meanA, meanB] = [mean(kept.map(([value]) => value)), mean(kept.map(([, value]) => value))];
  return {
    n: kept.length, meanA, meanB,
    aa: sum(kept.map(([value]) => (value - meanA) ** 2)),
    bb: sum(kept.map(([, value]) => (value - meanB) ** 2)),
    ab: sum(kept.map(([one, two]) => (one - meanA) * (two - meanB))),
  };
}

/** A straight line through the points, y first as in SLOPE(y, x). */
function line(call: Call, y: number, x: number) {
  const { n, meanA, meanB, aa, bb, ab } = pairs(call, y, x);
  if (!bb) fail("#DIV/0!");
  const slope = ab / bb;
  return { n, slope, intercept: meanA - slope * meanB, left: Math.max(0, aa - slope * ab), xx: bb, yy: aa, meanX: meanB, ab };
}

// ---- distributions --------------------------------------------------------

function logGamma(value: number): number {
  if (value < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * value))) - logGamma(1 - value);
  const parts = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  const x = value - 1;
  const series = parts.reduce((total, part, index) => (index ? total + part / (x + index) : part), 0);
  const t = x + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(series);
}

/** The share of a beta distribution below x, by continued fraction. */
function betaBelow(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - betaBelow(1 - x, b, a);
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x)) / a;
  const tiny = 1e-300;
  let c = 1;
  let d = 1 / (1 - ((a + b) * x) / (a + 1) || tiny);
  let result = d;
  for (let m = 1; m <= 500; m += 1) {
    for (const step of [(m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m)), (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1))]) {
      d = 1 / (1 + step * d || tiny);
      c = 1 + step / c || tiny;
      result *= d * c;
    }
    if (Math.abs(d * c - 1) < 1e-16) break;
  }
  return front * result;
}

/** The share of a gamma distribution above x. */
function gammaAbove(a: number, x: number): number {
  if (x <= 0) return 1;
  const front = Math.exp(a * Math.log(x) - x - logGamma(a));
  if (x < a + 1) {
    let term = 1 / a;
    let total = term;
    for (let n = 1; n < 1000 && Math.abs(term) > Math.abs(total) * 1e-17; n += 1) { term *= x / (a + n); total += term; }
    return 1 - front * total;
  }
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let result = d;
  for (let n = 1; n < 1000; n += 1) {
    const step = -n * (n - a);
    b += 2;
    d = 1 / (step * d + b || tiny);
    c = b + step / c || tiny;
    result *= d * c;
    if (Math.abs(d * c - 1) < 1e-16) break;
  }
  return front * result;
}

const normalBelow = (z: number) => (z < 0 ? gammaAbove(0.5, (z * z) / 2) / 2 : 1 - gammaAbove(0.5, (z * z) / 2) / 2);
/** Both tails beyond t together. */
const studentTails = (t: number, freedom: number) => (freedom < 1 ? fail("#NUM!") : betaBelow(freedom / (freedom + t * t), freedom / 2, 0.5));
const chiAbove = (x: number, freedom: number) => (freedom < 1 || x < 0 ? fail("#NUM!") : gammaAbove(freedom / 2, x / 2));
const fisherAbove = (x: number, one: number, two: number) => (one < 1 || two < 1 || x < 0 ? fail("#NUM!") : betaBelow(two / (two + one * x), two / 2, one / 2));

/** Where a falling share reaches `target`: halving the gap until it can't get closer. */
function whereFalls(share: (x: number) => number, target: number) {
  let [low, high] = [0, 1];
  while (share(high) > target && high < 1e300) { low = high; high *= 2; }
  for (let turn = 0; turn < 200 && high - low > high * 1e-16; turn += 1) {
    const middle = (low + high) / 2;
    if (share(middle) > target) low = middle; else high = middle;
  }
  return (low + high) / 2;
}
const chance = (value: number, open = true) => (value > 0 && (open ? value < 1 : value <= 1) ? value : fail("#NUM!"));
const normalAt = (p: number) => (chance(p) === 0.5 ? 0 : p > 0.5 ? whereFalls((z) => 1 - normalBelow(z), 1 - p) : -whereFalls((z) => normalBelow(-z), p));
const studentAt = (tails: number, freedom: number) => whereFalls((t) => studentTails(t, freedom), chance(tails, false));

// ---- places in an ordered list ---------------------------------------------

function percentile(values: readonly number[], share: number, exclusive = false) {
  if (!values.length || share < 0 || share > 1) fail("#NUM!");
  const ordered = ascending(values);
  const place = exclusive ? share * (ordered.length + 1) - 1 : share * (ordered.length - 1);
  if (place < 0 || place > ordered.length - 1) fail("#NUM!");
  const below = ordered[Math.floor(place)]!;
  return below + (place - Math.floor(place)) * (ordered[Math.ceil(place)]! - below);
}
const quarter = (value: number) => { const at = Math.trunc(value); return at < 0 || at > 4 ? fail("#NUM!") : at / 4; };

function mode(values: readonly number[]) {
  const seen = new Map<number, number>();
  for (const value of values) seen.set(value, (seen.get(value) ?? 0) + 1);
  let best: number | undefined;
  for (const [value, times] of seen) if (times > 1 && times > (best === undefined ? 1 : seen.get(best)!)) best = value;
  return best ?? fail("#N/A");
}

// ---- tests -----------------------------------------------------------------

function studentTest(call: Call) {
  const [tails, kind] = [Math.trunc(call.at(2)), Math.trunc(call.at(3))];
  if (![1, 2].includes(tails) || ![1, 2, 3].includes(kind)) fail("#NUM!");
  const answer = (t: number, freedom: number) => (Number.isFinite(t) ? (studentTails(t, freedom) * tails) / 2 : fail("#DIV/0!"));
  if (kind === 1) {
    const [a, b] = [call.cells(0), call.cells(1)];
    if (a.length !== b.length) fail("#N/A");
    const apart = a.flatMap((value, index) => { const other = b[index]; return isNumber(value) && isNumber(other) ? [value - other] : []; });
    return answer(mean(apart) / Math.sqrt(variance(apart) / apart.length), apart.length - 1);
  }
  const [a, b] = [call.numbers(0), call.numbers(1)];
  const [one, two] = [variance(a) / a.length, variance(b) / b.length];
  if (kind === 2) {
    const shared = (spread(a) + spread(b)) / (a.length + b.length - 2);
    return answer((mean(a) - mean(b)) / Math.sqrt(shared * (1 / a.length + 1 / b.length)), a.length + b.length - 2);
  }
  return answer((mean(a) - mean(b)) / Math.sqrt(one + two), (one + two) ** 2 / (one ** 2 / (a.length - 1) + two ** 2 / (b.length - 1)));
}

function chiTest(call: Call, shape: { rows: number; columns: number } | null) {
  const [seen, expected] = [call.cells(0), call.cells(1)];
  if (seen.length !== expected.length || seen.length < 2) fail("#N/A");
  const { rows, columns } = shape ?? { rows: seen.length, columns: 1 };
  const total = sum(seen.map((value, index) => {
    const wanted = expected[index];
    if (!isNumber(value) || !isNumber(wanted)) return fail("#VALUE!");
    return wanted ? (value - wanted) ** 2 / wanted : fail("#DIV/0!");
  }));
  return chiAbove(total, rows > 1 && columns > 1 ? (rows - 1) * (columns - 1) : seen.length - 1);
}

function fisherTest(call: Call) {
  const [a, b] = [call.numbers(0), call.numbers(1)];
  const [one, two] = [variance(a), variance(b)];
  if (!one || !two) fail("#DIV/0!");
  const share = fisherAbove(one / two, a.length - 1, b.length - 1);
  return 2 * Math.min(share, 1 - share);
}

// ---- counting and rounding ---------------------------------------------------

function factorial(value: number) {
  const whole = Math.trunc(value);
  if (whole < 0 || whole > 170) fail("#NUM!");
  let result = 1;
  for (let step = 2; step <= whole; step += 1) result *= step;
  return result;
}
function choose(from: number, take: number) {
  const [n, k] = [Math.trunc(from), Math.trunc(take)];
  if (n < 0 || k < 0 || k > n) fail("#NUM!");
  let result = 1;
  for (let step = 1; step <= Math.min(k, n - k) && Number.isFinite(result); step += 1) result = (result * (n - step + 1)) / step;
  return Math.round(result);
}
const divisor = (left: number, right: number): number => (right ? divisor(right, left % right) : left);
const awayTo = (value: number, odd: boolean) => {
  let size = Math.ceil(Math.abs(value));
  if (size % 2 !== (odd ? 1 : 0)) size += 1;
  return value < 0 ? -size : size;
};
function binomial(call: Call) {
  const [hits, tries, p] = [Math.trunc(call.at(0)), Math.trunc(call.at(1)), call.at(2)];
  if (hits < 0 || hits > tries || p < 0 || p > 1) fail("#NUM!");
  const one = (k: number) => choose(tries, k) * p ** k * (1 - p) ** (tries - k);
  return call.yes(3) ? sum(Array.from({ length: hits + 1 }, (_, k) => one(k))) : one(hits);
}
function poisson(call: Call) {
  const [hits, usual] = [Math.trunc(call.at(0)), call.at(1)];
  if (hits < 0 || usual < 0) fail("#NUM!");
  const one = (k: number) => Math.exp(k * Math.log(usual) - usual - logGamma(k + 1));
  return call.yes(2) ? sum(Array.from({ length: hits + 1 }, (_, k) => one(k))) : one(hits);
}
function normal(call: Call) {
  const [middle, deviation] = [call.at(1), call.at(2)];
  if (deviation <= 0) fail("#NUM!");
  const z = (call.at(0) - middle) / deviation;
  return call.yes(3) ? normalBelow(z) : Math.exp(-(z * z) / 2) / (deviation * Math.sqrt(2 * Math.PI));
}
const doubt = (call: Call, reach: (alpha: number, size: number) => number) => {
  const [alpha, deviation, size] = [chance(call.at(0)), call.at(1), Math.trunc(call.at(2))];
  return deviation <= 0 || size < 1 ? fail("#NUM!") : (reach(alpha, size) * deviation) / Math.sqrt(size);
};

// ---- money -------------------------------------------------------------------

const worthNow = (rate: number, flows: readonly number[], first: number) => sum(flows.map((flow, index) => flow / (1 + rate) ** (index + first)));
function returnRate(flows: readonly number[], guess: number) {
  if (!flows.some((flow) => flow > 0) || !flows.some((flow) => flow < 0)) fail("#NUM!");
  let rate = guess;
  for (let turn = 0; turn < 100; turn += 1) {
    const slope = sum(flows.map((flow, index) => (-index * flow) / (1 + rate) ** (index + 1)));
    const next = rate - worthNow(rate, flows, 0) / slope;
    if (!Number.isFinite(next) || next <= -1) return fail("#NUM!");
    if (Math.abs(next - rate) < 1e-14) return next;
    rate = next;
  }
  return Math.abs(worthNow(rate, flows, 0)) < 1e-7 ? rate : fail("#NUM!");
}
/** What one steady payment adds up to, and what one sum grows to. */
function steady(rate: number, periods: number, atStart: boolean) {
  const growth = (1 + rate) ** periods;
  return { growth, payments: rate ? ((growth - 1) / rate) * (atStart ? 1 + rate : 1) : periods };
}

function matching(call: Call) {
  const values = call.cells(0);
  return values.filter((value, index): value is number => {
    if (!isNumber(value)) return false;
    for (let at = 1; at + 1 < call.count; at += 2) {
      const range = call.cells(at);
      if (range.length !== values.length) fail("#VALUE!");
      if (!call.meets(range[index] ?? null, call.cells(at + 1)[0] ?? null)) return false;
    }
    return true;
  });
}

const within = (value: number, limit: number) => (Math.abs(value) > limit ? fail("#NUM!") : value);
const whole = (call: Call) => { const list = call.all().map((value) => Math.trunc(value)); return !list.length || list.some((value) => value < 0) ? fail("#NUM!") : list; };

export const SCIENCE_FUNCTIONS: Readonly<Record<string, (call: Call, shapes: ReadonlyArray<{ rows: number; columns: number } | null>) => FunctionValue>> = {
  // A straight line through measurements
  SLOPE: (call) => line(call, 0, 1).slope,
  INTERCEPT: (call) => line(call, 0, 1).intercept,
  RSQ: (call) => { const { aa, bb, ab } = pairs(call, 0, 1); return aa && bb ? (ab * ab) / (aa * bb) : fail("#DIV/0!"); },
  CORREL: (call) => { const { aa, bb, ab } = pairs(call, 0, 1); return aa && bb ? ab / Math.sqrt(aa * bb) : fail("#DIV/0!"); },
  STEYX: (call) => { const fit = line(call, 0, 1); return fit.n > 2 ? Math.sqrt(fit.left / (fit.n - 2)) : fail("#DIV/0!"); },
  FORECAST: (call) => { const fit = line(call, 1, 2); return fit.intercept + fit.slope * call.at(0); },
  /** The line and how sure it is: slope and intercept, with their uncertainties below when asked. */
  LINEST: (call) => {
    if (call.count > 2 && !call.yes(2, true)) return fail("#VALUE!");
    const fit = line(call, 0, 1);
    if (!call.yes(3)) return [fit.slope, fit.intercept];
    const freedom = fit.n - 2;
    const error = freedom > 0 ? Math.sqrt(fit.left / freedom) : 0;
    return [
      fit.slope, fit.intercept,
      error / Math.sqrt(fit.xx), error * Math.sqrt(1 / fit.n + fit.meanX ** 2 / fit.xx),
      fit.yy ? (fit.ab * fit.ab) / (fit.yy * fit.xx) : 1, error,
      fit.left ? ((fit.yy - fit.left) / fit.left) * freedom : null, freedom,
      fit.yy - fit.left, fit.left,
    ];
  },
  "COVARIANCE.P": (call) => { const { n, ab } = pairs(call, 0, 1); return ab / n; },
  "COVARIANCE.S": (call) => { const { n, ab } = pairs(call, 0, 1); return n > 1 ? ab / (n - 1) : fail("#DIV/0!"); },

  // How spread out measurements are
  "STDEV.P": (call) => Math.sqrt(spread(call.all()) / call.all().length),
  "VAR.P": (call) => spread(call.all()) / call.all().length,
  DEVSQ: (call) => spread(call.all()),
  AVEDEV: (call) => { const values = call.all(); const middle = mean(values); return mean(values.map((value) => Math.abs(value - middle))); },
  SUMSQ: (call) => sum(call.all().map((value) => value * value)),
  SUMXMY2: (call) => { const [a, b] = [call.cells(0), call.cells(1)]; return a.length === b.length ? sum(a.map((value, index) => { const other = b[index]; return isNumber(value) && isNumber(other) ? (value - other) ** 2 : 0; })) : fail("#N/A"); },
  GEOMEAN: (call) => (call.all().some((value) => value <= 0) || !call.all().length ? fail("#NUM!") : Math.exp(mean(call.all().map(Math.log)))),
  HARMEAN: (call) => (call.all().some((value) => value <= 0) || !call.all().length ? fail("#NUM!") : 1 / mean(call.all().map((value) => 1 / value))),
  MODE: (call) => mode(call.all()),
  PERCENTILE: (call) => percentile(call.numbers(0), call.at(1)),
  "PERCENTILE.EXC": (call) => percentile(call.numbers(0), call.at(1), true),
  QUARTILE: (call) => percentile(call.numbers(0), quarter(call.at(1))),
  "QUARTILE.EXC": (call) => percentile(call.numbers(0), quarter(call.at(1)), true),
  SKEW: (call) => { const values = call.all(); const n = values.length; const deviation = Math.sqrt(variance(values)); if (n < 3 || !deviation) return fail("#DIV/0!"); const middle = mean(values); return (n / ((n - 1) * (n - 2))) * sum(values.map((value) => ((value - middle) / deviation) ** 3)); },
  STANDARDIZE: (call) => (call.at(2) > 0 ? (call.at(0) - call.at(1)) / call.at(2) : fail("#NUM!")),
  "RANK.AVG": (call) => {
    const [target, pool] = [call.at(0), call.numbers(1)];
    const equal = pool.filter((value) => value === target).length;
    if (!equal) return fail("#N/A");
    return pool.filter((value) => (call.yes(2) ? value < target : value > target)).length + (equal + 1) / 2;
  },

  // Whether a difference means anything
  "T.TEST": studentTest,
  "CHISQ.TEST": (call, shapes) => chiTest(call, shapes[0] ?? null),
  "F.TEST": fisherTest,
  "CHISQ.DIST.RT": (call) => chiAbove(call.at(0), Math.trunc(call.at(1))),
  "CHISQ.INV.RT": (call) => { const freedom = Math.trunc(call.at(1)); return whereFalls((x) => chiAbove(x, freedom), chance(call.at(0), false)); },
  "T.DIST.2T": (call) => (call.at(0) < 0 ? fail("#NUM!") : studentTails(call.at(0), Math.trunc(call.at(1)))),
  "T.DIST.RT": (call) => { const half = studentTails(call.at(0), Math.trunc(call.at(1))) / 2; return call.at(0) < 0 ? 1 - half : half; },
  TDIST: (call) => (call.at(0) < 0 || ![1, 2].includes(Math.trunc(call.at(2))) ? fail("#NUM!") : (studentTails(call.at(0), Math.trunc(call.at(1))) * Math.trunc(call.at(2))) / 2),
  "T.INV.2T": (call) => studentAt(call.at(0), Math.trunc(call.at(1))),
  "T.INV": (call) => { const p = chance(call.at(0)); return p === 0.5 ? 0 : p > 0.5 ? studentAt(2 * (1 - p), Math.trunc(call.at(1))) : -studentAt(2 * p, Math.trunc(call.at(1))); },
  "F.DIST.RT": (call) => fisherAbove(call.at(0), Math.trunc(call.at(1)), Math.trunc(call.at(2))),
  "NORM.DIST": normal,
  "NORM.S.DIST": (call) => (call.yes(1, true) ? normalBelow(call.at(0)) : Math.exp(-(call.at(0) ** 2) / 2) / Math.sqrt(2 * Math.PI)),
  "NORM.INV": (call) => (call.at(2) > 0 ? call.at(1) + call.at(2) * normalAt(call.at(0)) : fail("#NUM!")),
  "NORM.S.INV": (call) => normalAt(call.at(0)),
  "CONFIDENCE.NORM": (call) => doubt(call, (alpha) => normalAt(1 - alpha / 2)),
  "CONFIDENCE.T": (call) => doubt(call, (alpha, size) => (size > 1 ? studentAt(alpha, size - 1) : fail("#DIV/0!"))),
  "BINOM.DIST": binomial,
  "POISSON.DIST": poisson,

  // Maths
  LOG10: (call) => (call.at(0) > 0 ? Math.log10(call.at(0)) : fail("#NUM!")),
  ASIN: (call) => Math.asin(within(call.at(0), 1)),
  ACOS: (call) => Math.acos(within(call.at(0), 1)),
  ATAN: (call) => Math.atan(call.at(0)),
  ATAN2: (call) => (call.at(0) || call.at(1) ? Math.atan2(call.at(1), call.at(0)) : fail("#DIV/0!")),
  SINH: (call) => Math.sinh(call.at(0)),
  COSH: (call) => Math.cosh(call.at(0)),
  TANH: (call) => Math.tanh(call.at(0)),
  RADIANS: (call) => (call.at(0) * Math.PI) / 180,
  DEGREES: (call) => (call.at(0) * 180) / Math.PI,
  FACT: (call) => factorial(call.at(0)),
  COMBIN: (call) => choose(call.at(0), call.at(1)),
  PERMUT: (call) => choose(call.at(0), call.at(1)) * factorial(call.at(1)),
  GCD: (call) => whole(call).reduce(divisor),
  LCM: (call) => whole(call).reduce((left, right) => (left && right ? (left * right) / divisor(left, right) : 0)),
  EVEN: (call) => awayTo(call.at(0), false),
  ODD: (call) => awayTo(call.at(0), true),
  MROUND: (call) => { const [value, step] = [call.at(0), call.at(1)]; return !step ? 0 : value * step < 0 ? fail("#NUM!") : Math.sign(value) * Math.round(Math.abs(value / step)) * Math.abs(step); },
  QUOTIENT: (call) => (call.at(1) ? Math.trunc(call.at(0) / call.at(1)) : fail("#DIV/0!")),

  // Only the rows that match
  AVERAGEIFS: (call) => mean(matching(call)),
  MAXIFS: (call) => { const values = matching(call); return values.length ? values.reduce((left, right) => Math.max(left, right)) : 0; },
  MINIFS: (call) => { const values = matching(call); return values.length ? values.reduce((left, right) => Math.min(left, right)) : 0; },

  // What a cell holds
  ISNUMBER: (call) => isNumber(call.cells(0)[0]),
  ISTEXT: (call) => typeof call.cells(0)[0] === "string" && call.cells(0)[0] !== "",
  ISEVEN: (call) => Math.trunc(Math.abs(call.at(0))) % 2 === 0,
  ISODD: (call) => Math.trunc(Math.abs(call.at(0))) % 2 === 1,
  EXACT: (call) => call.text(0) === call.text(1),
  REPLACE: (call) => { const [text, start, length] = [call.text(0), Math.trunc(call.at(1)), Math.trunc(call.at(2))]; return start < 1 || length < 0 ? fail("#VALUE!") : text.slice(0, start - 1) + call.text(3) + text.slice(start - 1 + length); },
  ROWS: (_call, shapes) => shapes[0]?.rows ?? 1,
  COLUMNS: (_call, shapes) => shapes[0]?.columns ?? 1,

  // Money
  NPV: (call) => { const flows = Array.from({ length: call.count - 1 }, (_, index) => call.numbers(index + 1)).flat(); return flows.length ? worthNow(call.at(0), flows, 1) : fail("#VALUE!"); },
  IRR: (call) => returnRate(call.numbers(0), call.at(1, 0.1)),
  PMT: (call) => { const { growth, payments } = steady(call.at(0), call.at(1), call.yes(4)); return payments ? -(call.at(2) * growth + call.at(3)) / payments : fail("#NUM!"); },
  PV: (call) => { const { growth, payments } = steady(call.at(0), call.at(1), call.yes(4)); return -(call.at(2) * payments + call.at(3)) / growth; },
  FV: (call) => { const { growth, payments } = steady(call.at(0), call.at(1), call.yes(4)); return -(call.at(2) * payments + call.at(3) * growth); },
};

/** Names Excel kept from before 2010, and newer spellings of the same function. */
export const FUNCTION_ALIASES: Readonly<Record<string, string>> = {
  PEARSON: "CORREL", "FORECAST.LINEAR": "FORECAST", COVAR: "COVARIANCE.P", STDEVP: "STDEV.P", VARP: "VAR.P",
  "MODE.SNGL": "MODE", "PERCENTILE.INC": "PERCENTILE", "QUARTILE.INC": "QUARTILE", TTEST: "T.TEST", CHITEST: "CHISQ.TEST", FTEST: "F.TEST",
  CHIDIST: "CHISQ.DIST.RT", CHIINV: "CHISQ.INV.RT", TINV: "T.INV.2T", FDIST: "F.DIST.RT", NORMDIST: "NORM.DIST", NORMSDIST: "NORM.S.DIST",
  NORMINV: "NORM.INV", NORMSINV: "NORM.S.INV", CONFIDENCE: "CONFIDENCE.NORM", BINOMDIST: "BINOM.DIST", POISSON: "POISSON.DIST",
};
