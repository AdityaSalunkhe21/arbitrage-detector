import axios from 'axios';
import { DecodedSwap, PoolState, PriceImpact, ArbOpportunity } from '../types';
import { CONFIG } from '../config';
import { simulateAmmImpact } from '../simulator/ammImpact';
import { simulateClmmImpact } from '../simulator/clmmImpact';
import { logArb } from '../alert/logger';

// Track last arb alert time per pool to debounce
const lastArbTime = new Map<string, number>();

// Known stablecoin mints (for USD estimation)
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const USDT_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';

export async function detectArb(
  swap: DecodedSwap,
  pool: PoolState
): Promise<ArbOpportunity | null> {
  // Debounce: skip if same pool had an alert in the last N seconds
  const lastTime = lastArbTime.get(pool.poolId) ?? 0;
  if (Date.now() - lastTime < CONFIG.arbDebounceSecs * 1000) return null;

  // Simulate price impact
  const isTokenAIn = swap.tokenIn === pool.tokenA;
  let impact: PriceImpact | null;

  if (pool.dexType === 'raydium-amm') {
    impact = simulateAmmImpact(pool, swap.amountIn, isTokenAIn);
  } else {
    impact = simulateClmmImpact(pool, swap.amountIn, isTokenAIn);
  }

  if (!impact) {
    console.debug(`[ArbDetector] Could not simulate impact for pool ${pool.poolId}`);
    return null;
  }

  // Skip trivial price impacts (less than 0.05%)
  if (impact.impactPct < 0.05) return null;

  // Fetch Jupiter best price for the same pair
  const jupiterPrice = await fetchJupiterPrice(pool.tokenA, pool.tokenB);
  if (jupiterPrice === null) return null;

  // Raydium post-swap price: tokenA per tokenB
  const raydiumPostSwapPrice = impact.priceAfter;

  // Gap between Raydium and Jupiter
  const gapPct = Math.abs((raydiumPostSwapPrice - jupiterPrice) / jupiterPrice) * 100;

  if (gapPct < CONFIG.arbThresholdPct) return null;

  // Estimate profit in USD (rough: gap × swap amount × USD price)
  const estimatedProfitUsd = estimateProfit(
    gapPct,
    swap.amountIn,
    pool.tokenA,
    pool.tokenB,
    jupiterPrice
  );

  const opp: ArbOpportunity = {
    triggeredBy: swap.txSignature,
    pool: pool.poolId,
    tokenA: pool.tokenA,
    tokenB: pool.tokenB,
    raydiumPostSwapPrice,
    jupiterBestPrice: jupiterPrice,
    gapPct,
    estimatedProfitUsd,
    timestamp: Date.now(),
  };

  lastArbTime.set(pool.poolId, Date.now());
  logArb(opp);
  return opp;
}

async function fetchJupiterPrice(
  tokenA: string,
  tokenB: string
): Promise<number | null> {
  try {
    // Use a standard 1 SOL equivalent amount for price discovery
    const amount = 1_000_000_000; // 1 token in base units (adjust based on decimals)

    const url = `https://quote-api.jup.ag/v6/quote?inputMint=${tokenA}&outputMint=${tokenB}&amount=${amount}&slippageBps=50`;
    const response = await axios.get<JupiterQuoteResponse>(url, { timeout: 3000 });

    const data = response.data;
    if (!data.outAmount || !data.inAmount) return null;

    // price = outAmount / inAmount (how many tokenB per tokenA)
    return Number(data.outAmount) / Number(data.inAmount);
  } catch (err) {
    // Jupiter API may fail for illiquid pairs
    console.debug(`[ArbDetector] Jupiter quote failed for ${tokenA}→${tokenB}:`, (err as Error).message);
    return null;
  }
}

function estimateProfit(
  gapPct: number,
  amountIn: bigint,
  tokenA: string,
  tokenB: string,
  jupiterPrice: number
): number {
  // Convert gap % to a rough profit estimate
  // Profit ≈ gap_fraction × amount_in_value_usd × (1 - gas_costs)
  const gapFraction = gapPct / 100;

  // Rough USD value of amountIn
  // If tokenB is a stablecoin, the jupiterPrice gives us USD/tokenA directly
  const isStablecoinB = tokenB === USDC_MINT || tokenB === USDT_MINT;
  const isStablecoinA = tokenA === USDC_MINT || tokenA === USDT_MINT;

  let amountInUsd: number;
  const amountInFloat = Number(amountIn);

  if (isStablecoinB) {
    // tokenA is the asset, tokenB is USD-like
    // jupiterPrice = tokenB per tokenA, which is ~USD per token
    // But decimals vary; approximate with raw numbers
    amountInUsd = amountInFloat * jupiterPrice / 1e6; // rough USDC adjustment
  } else if (isStablecoinA) {
    // tokenA is USD-like
    amountInUsd = amountInFloat / 1e6;
  } else {
    // Neither is a stablecoin — rough estimate using price
    amountInUsd = amountInFloat * jupiterPrice / 1e9;
  }

  // Estimated profit: gap fraction × amount × efficiency factor
  // Subtract estimated gas (Solana: ~$0.001-0.01 per tx, negligible)
  return Math.max(0, gapFraction * amountInUsd * 0.8);
}

interface JupiterQuoteResponse {
  inputMint: string;
  inAmount: string;
  outputMint: string;
  outAmount: string;
  otherAmountThreshold: string;
  swapMode: string;
  slippageBps: number;
  priceImpactPct: string;
}
