/**
 * Exact money arithmetic with BigInt fractions. No floating point anywhere:
 * 50% of ₹10,085, ÷ 3 years, × 9/12 months all stay exact until the single
 * final rounding (decision D5).
 */
function gcd(a, b) {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a || 1n;
}

class Q {
  constructor(n, d = 1n) {
    if (d === 0n) throw new Error('Division by zero');
    if (d < 0n) { n = -n; d = -d; }
    const g = gcd(n, d);
    this.n = n / g;
    this.d = d / g;
  }

  /** Accepts '11856.00', '1,13,781', 11856, 12.5 (finite numbers via their decimal text), or a Q. */
  static from(x) {
    if (x instanceof Q) return x;
    if (x === null || x === undefined || x === '') throw new Error('Missing amount');
    if (typeof x === 'bigint') return new Q(x);
    const s = String(x).replace(/[,₹\s]/g, '').replace(/^Rs\.?/i, '');
    const m = s.match(/^(-?)(\d+)(?:\.(\d+))?$/);
    if (!m) throw new Error(`Not a number: "${x}"`);
    const frac = m[3] || '';
    const n = BigInt(m[2] + frac) * (m[1] ? -1n : 1n);
    return new Q(n, 10n ** BigInt(frac.length));
  }

  static zero() { return new Q(0n); }

  add(o) { o = Q.from(o); return new Q(this.n * o.d + o.n * this.d, this.d * o.d); }
  sub(o) { o = Q.from(o); return new Q(this.n * o.d - o.n * this.d, this.d * o.d); }
  mul(o) { o = Q.from(o); return new Q(this.n * o.n, this.d * o.d); }
  div(o) { o = Q.from(o); return new Q(this.n * o.d, this.d * o.n); }
  cmp(o) { o = Q.from(o); const l = this.n * o.d; const r = o.n * this.d; return l < r ? -1 : l > r ? 1 : 0; }
  lt(o) { return this.cmp(o) < 0; }
  gt(o) { return this.cmp(o) > 0; }
  isZero() { return this.n === 0n; }
  isNegative() { return this.n < 0n; }
  static min(a, b) { return Q.from(a).cmp(b) <= 0 ? Q.from(a) : Q.from(b); }
  static max(a, b) { return Q.from(a).cmp(b) >= 0 ? Q.from(a) : Q.from(b); }

  /** Round half away from zero to `decimals` places (₹5,042.50 → ₹5,043 at 0 places). */
  round(decimals = 0) {
    const scale = 10n ** BigInt(decimals);
    const scaled = this.n * scale;
    const neg = scaled < 0n;
    const abs = neg ? -scaled : scaled;
    let q = abs / this.d;
    if ((abs % this.d) * 2n >= this.d) q += 1n;
    return new Q(neg ? -q : q, scale);
  }

  /** Fixed-point text, rounded half up: toFixed(2) → '5042.50'. */
  toFixed(decimals = 2) {
    const r = this.round(decimals);
    const scale = 10n ** BigInt(decimals);
    const v = (r.n * scale) / r.d;
    const neg = v < 0n;
    const abs = (neg ? -v : v).toString().padStart(decimals + 1, '0');
    const int = abs.slice(0, abs.length - decimals) || '0';
    const frac = decimals ? '.' + abs.slice(-decimals) : '';
    return (neg ? '-' : '') + int + frac;
  }

  toString() { return this.toFixed(2); }
  toNumber() { return Number(this.toFixed(6)); }
}

/** Indian grouping for display: 113781 → '1,13,781.00'. */
function formatInr(q, decimals = 2) {
  const [int, frac] = Q.from(q).toFixed(decimals).split('.');
  const neg = int.startsWith('-');
  const digits = neg ? int.slice(1) : int;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  const grouped = rest ? `${rest},${last3}` : last3;
  return `${neg ? '-' : ''}₹${grouped}${frac ? '.' + frac : ''}`;
}

module.exports = { Q, formatInr };
