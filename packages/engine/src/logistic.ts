/**
 * L2-regularised logistic regression fitted by iteratively reweighted least squares
 * (Newton's method), plus the metrics used to evaluate it. Pure and deterministic.
 */

export interface LogisticModel {
  features: string[];
  /** weights[0] is the intercept, then one weight per feature (on standardised inputs) */
  weights: number[];
  mean: number[];
  scale: number[];
  lambda: number;
}

export const sigmoid = (z: number) => (z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)));

/** Solve A x = b for a small symmetric positive-definite A (Gaussian elimination with partial pivoting). */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    [M[c]!, M[p]!] = [M[p]!, M[c]!];
    const d = M[c]![c]! || 1e-12;
    for (let r = c + 1; r < n; r++) {
      const f = M[r]![c]! / d;
      if (f === 0) continue;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r]![n]!;
    for (let k = r + 1; k < n; k++) s -= M[r]![k]! * x[k]!;
    x[r] = s / (M[r]![r]! || 1e-12);
  }
  return x;
}

export function fitLogistic(
  X: number[][],
  y: number[],
  features: string[],
  opts: { lambda?: number; iterations?: number; weights?: number[] } = {},
): LogisticModel {
  const lambda = opts.lambda ?? 1;
  const n = X.length;
  const d = features.length;
  if (n === 0) throw new Error("fitLogistic: no rows");
  const sw = opts.weights ?? new Array(n).fill(1);
  const mean = new Array(d).fill(0);
  const scale = new Array(d).fill(0);
  let wsum = 0;
  for (let i = 0; i < n; i++) {
    wsum += sw[i]!;
    for (let j = 0; j < d; j++) mean[j] += sw[i]! * X[i]![j]!;
  }
  for (let j = 0; j < d; j++) mean[j]! /= wsum;
  for (let i = 0; i < n; i++) for (let j = 0; j < d; j++) scale[j] += sw[i]! * (X[i]![j]! - mean[j]!) ** 2;
  for (let j = 0; j < d; j++) scale[j] = Math.sqrt(scale[j]! / wsum) || 1;
  const Z = X.map((row) => [1, ...row.map((v, j) => (v - mean[j]!) / scale[j]!)]);

  let w = new Array(d + 1).fill(0);
  for (let it = 0; it < (opts.iterations ?? 50); it++) {
    const H = Array.from({ length: d + 1 }, () => new Array(d + 1).fill(0));
    const g = new Array(d + 1).fill(0);
    for (let i = 0; i < n; i++) {
      const z = Z[i]!;
      let s = 0;
      for (let j = 0; j <= d; j++) s += w[j]! * z[j]!;
      const p = sigmoid(s);
      const r = sw[i]! * (p - y[i]!);
      const v = sw[i]! * Math.max(p * (1 - p), 1e-9);
      for (let j = 0; j <= d; j++) {
        g[j] += r * z[j]!;
        const vz = v * z[j]!;
        for (let k = j; k <= d; k++) H[j]![k] += vz * z[k]!;
      }
    }
    for (let j = 0; j <= d; j++) for (let k = 0; k < j; k++) H[j]![k] = H[k]![j]!;
    // Ridge penalty on everything but the intercept.
    for (let j = 1; j <= d; j++) {
      g[j] += lambda * w[j]!;
      H[j]![j] += lambda;
    }
    const step = solve(H, g);
    let maxStep = 0;
    w = w.map((wj, j) => {
      maxStep = Math.max(maxStep, Math.abs(step[j]!));
      return wj - step[j]!;
    });
    if (maxStep < 1e-8) break;
  }
  return { features, weights: w, mean, scale, lambda };
}

export function predict(model: LogisticModel, x: number[]): number {
  let s = model.weights[0]!;
  for (let j = 0; j < model.features.length; j++) s += model.weights[j + 1]! * ((x[j]! - model.mean[j]!) / model.scale[j]!);
  return sigmoid(s);
}

/** Per-feature contribution to the logit (for explanations), in feature order. */
export function contributions(model: LogisticModel, x: number[]): { feature: string; logit: number }[] {
  return model.features.map((f, j) => ({ feature: f, logit: model.weights[j + 1]! * ((x[j]! - model.mean[j]!) / model.scale[j]!) }));
}

export interface Metrics {
  n: number;
  logLoss: number;
  brier: number;
  auc: number;
  accuracy: number;
  /** reliability: predicted vs observed rate in ten equal-width bins */
  calibration: { bin: number; predicted: number; observed: number; n: number }[];
}

export function evaluate(p: number[], y: number[]): Metrics {
  const n = p.length;
  let ll = 0;
  let br = 0;
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const q = Math.min(Math.max(p[i]!, 1e-12), 1 - 1e-12);
    ll -= y[i]! ? Math.log(q) : Math.log(1 - q);
    br += (p[i]! - y[i]!) ** 2;
    if ((p[i]! >= 0.5 ? 1 : 0) === y[i]!) acc++;
  }
  // AUC via the rank-sum (Mann-Whitney) statistic, ties averaged.
  const idx = p.map((v, i) => i).sort((a, b) => p[a]! - p[b]!);
  const rank = new Array(n).fill(0);
  for (let i = 0; i < n; ) {
    let j = i;
    while (j + 1 < n && p[idx[j + 1]!] === p[idx[i]!]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) rank[idx[k]!] = avg;
    i = j + 1;
  }
  const pos = y.reduce((a, b) => a + b, 0);
  const neg = n - pos;
  let rs = 0;
  for (let i = 0; i < n; i++) if (y[i]!) rs += rank[i]!;
  const auc = pos && neg ? (rs - (pos * (pos + 1)) / 2) / (pos * neg) : NaN;
  const bins = Array.from({ length: 10 }, (_, b) => ({ bin: b, sp: 0, so: 0, n: 0 }));
  for (let i = 0; i < n; i++) {
    const b = Math.min(9, Math.floor(p[i]! * 10));
    bins[b]!.sp += p[i]!;
    bins[b]!.so += y[i]!;
    bins[b]!.n++;
  }
  return {
    n,
    logLoss: ll / n,
    brier: br / n,
    auc,
    accuracy: acc / n,
    calibration: bins.filter((b) => b.n > 0).map((b) => ({ bin: b.bin, predicted: b.sp / b.n, observed: b.so / b.n, n: b.n })),
  };
}

/** Wilson score interval for a proportion (95% by default). */
export function wilson(successes: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1];
  const p = successes / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [(c - m) / d, (c + m) / d];
}
