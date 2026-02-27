import { PoolState, PriceImpact } from '../types';

// Q64.64 fixed-point constant for sqrt price math
const Q64 = 2n ** 64n;

/**
 * Simulates the price impact of a swap on a Raydium CLMM pool.
 *
 * Uses the current sqrtPrice from the pool state to estimate price before/after.
 * For a more accurate simulation, tick traversal would be needed — this provides
 * a first-order approximation assuming the swap stays within the current tick range.
 *
 * sqrtPriceX64 is a Q64.64 fixed-point number representing sqrt(price).
 * price = (sqrtPriceX64 / 2^64)^2
 */
export function simulateClmmImpact(
  pool: PoolState,
  amountIn: bigint,
  isTokenAIn: boolean
): PriceImpact | null {
  if (pool.dexType !== 'raydium-clmm') return null;
  if (!pool.sqrtPriceX64 || !pool.liquidity) return null;
  if (pool.sqrtPriceX64 === 0n || pool.liquidity === 0n) return null;
  if (amountIn === 0n) return null;

  const sqrtPrice = pool.sqrtPriceX64;
  const L = pool.liquidity;

  // Current price: price = sqrtPrice^2 / Q64^2
  // priceFloat = (sqrtPrice / 2^64)^2
  const sqrtPriceFloat = Number(sqrtPrice) / Number(Q64);
  const priceBefore = sqrtPriceFloat * sqrtPriceFloat;

  // Apply fee
  const feeMultiplier = 1 - pool.feeRate;
  const effectiveAmountIn = amountIn;

  // For a CLMM swap within a single tick range:
  // If token A is input (selling A for B):
  //   delta_sqrt_price = amountIn / L  (simplified, ignoring fee for price calc)
  //   new_sqrt_price = current_sqrt_price - amountIn * (1-fee) / L
  // If token B is input (selling B for A):
  //   new_sqrt_price = current_sqrt_price + amountIn * (1-fee) / L
  //
  // This is a rough approximation; real CLMM math uses:
  //   new_sqrtPrice = L * sqrtPrice / (L + amountIn * sqrtPrice) for token A input
  //   new_sqrtPrice = sqrtPrice + amountIn / L for token B input

  let newSqrtPriceFloat: number;
  let amountOut: bigint;

  const LFloat = Number(L);
  const amtInFloat = Number(effectiveAmountIn) * feeMultiplier;
  const sqrtP = sqrtPriceFloat;

  if (isTokenAIn) {
    // Selling token A (x): new_sqrtP = L * sqrtP / (L + amt * sqrtP)
    newSqrtPriceFloat = (LFloat * sqrtP) / (LFloat + amtInFloat * sqrtP);
    // amountOut (token B) = L * (sqrtP - newSqrtP)
    const delta = sqrtP - newSqrtPriceFloat;
    amountOut = BigInt(Math.floor(LFloat * delta));
  } else {
    // Selling token B (y): new_sqrtP = sqrtP + amt / L
    newSqrtPriceFloat = sqrtP + amtInFloat / LFloat;
    // amountOut (token A) = L * (1/newSqrtP - 1/sqrtP)
    const delta = 1 / newSqrtPriceFloat - 1 / sqrtP;
    amountOut = BigInt(Math.max(0, Math.floor(LFloat * delta)));
  }

  if (newSqrtPriceFloat <= 0) return null;

  const priceAfter = newSqrtPriceFloat * newSqrtPriceFloat;
  const impactPct = Math.abs((priceAfter - priceBefore) / priceBefore) * 100;

  return {
    poolId: pool.poolId,
    priceBefore,
    priceAfter,
    impactPct,
    amountOut,
  };
}
