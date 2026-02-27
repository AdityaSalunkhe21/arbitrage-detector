import { PoolState, PriceImpact } from '../types';

/**
 * Simulates the price impact of a swap on a Raydium AMM v4 (x*y=k) pool.
 *
 * Formula:
 *   amountOut = (reserveB * amountIn * (1 - fee)) / (reserveA + amountIn * (1 - fee))
 *   priceAfter = (reserveB - amountOut) / (reserveA + amountIn)
 */
export function simulateAmmImpact(
  pool: PoolState,
  amountIn: bigint,
  isTokenAIn: boolean
): PriceImpact | null {
  if (pool.dexType !== 'raydium-amm') return null;
  if (!pool.reserveA || !pool.reserveB) return null;
  if (pool.reserveA === 0n || pool.reserveB === 0n) return null;
  if (amountIn === 0n) return null;

  const reserveIn = isTokenAIn ? pool.reserveA : pool.reserveB;
  const reserveOut = isTokenAIn ? pool.reserveB : pool.reserveA;

  // Price before = reserveOut / reserveIn (output tokens per input token)
  const priceBefore = Number(reserveOut) / Number(reserveIn);

  // Apply fee: use 1e9 precision to avoid floating point in bigint arithmetic
  // fee factor = (1 - feeRate), represented as numerator/denominator
  const FEE_DENOM = 10_000n;
  const feeBps = BigInt(Math.round(pool.feeRate * 10_000));
  const feeNumerator = FEE_DENOM - feeBps; // e.g. 9975 for 0.25% fee

  // amountInWithFee = amountIn * feeNumerator
  const amountInWithFee = amountIn * feeNumerator;

  // amountOut = (reserveOut * amountInWithFee) / (reserveIn * FEE_DENOM + amountInWithFee)
  const numerator = reserveOut * amountInWithFee;
  const denominator = reserveIn * FEE_DENOM + amountInWithFee;

  if (denominator === 0n) return null;

  const amountOut = numerator / denominator;

  // New reserves after swap
  const newReserveIn = reserveIn + amountIn;
  const newReserveOut = reserveOut - amountOut;

  if (newReserveOut <= 0n) return null;

  // Price after = newReserveOut / newReserveIn
  const priceAfter = Number(newReserveOut) / Number(newReserveIn);

  const impactPct = Math.abs((priceAfter - priceBefore) / priceBefore) * 100;

  return {
    poolId: pool.poolId,
    priceBefore,
    priceAfter,
    impactPct,
    amountOut,
  };
}
