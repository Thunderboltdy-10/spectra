/*
 * What each measured amount costs, in millionths of a dollar (06, "Raw and
 * dollars"). Every point keeps its raw amounts beside these, so a price change
 * never loses history: old days can be priced again from the amounts.
 *
 * Convex Professional's overage rates (convex.dev/pricing, November 2026):
 * function calls $2 per million, database I/O $0.20 per GB, action compute
 * $0.30 per GB-hour, data egress $0.12 per GB. Included quotas are shared by
 * everyone, so each call is priced at the margin. Fly's egress is $0.02 per GB;
 * its machines are a fixed fee entered with the bills.
 */

export const RATES_FROM = "2026-11-01";

const GB = 1_000_000_000;
const MICROS = 1_000_000;

export const CONVEX_RATES = {
  perCall: 2 / 1_000_000,
  perDbByte: 0.2 / GB,
  /** Per MiB of memory held for a millisecond: $0.30 per GiB-hour. */
  perActionMbMs: 0.3 / (1024 * 3_600_000),
  perEgressByte: 0.12 / GB,
};

export const FLY_RATES = { perEgressByte: 0.02 / GB };

type ConvexAmounts = { calls: number; dbReadBytes: number; dbWriteBytes: number; actionMbMs: number; egressBytes: number };

export function convexMicros(amounts: ConvexAmounts) {
  return (
    (amounts.calls * CONVEX_RATES.perCall +
      (amounts.dbReadBytes + amounts.dbWriteBytes) * CONVEX_RATES.perDbByte +
      amounts.actionMbMs * CONVEX_RATES.perActionMbMs +
      amounts.egressBytes * CONVEX_RATES.perEgressByte) *
    MICROS
  );
}

export function gatewayMicros(amounts: { gatewayBytes: number }) {
  return amounts.gatewayBytes * FLY_RATES.perEgressByte * MICROS;
}
