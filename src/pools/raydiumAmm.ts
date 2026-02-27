import { Connection, PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import { PoolState } from '../types';
import { poolCache } from './cache';

// Raydium AMM v4 pool account layout
// Reference: https://github.com/raydium-io/raydium-amm/blob/master/program/src/state.rs
// AmmInfo struct field offsets (all little-endian):
const LAYOUT = {
  STATUS: 0,           // u64 (8)
  NONCE: 8,            // u64 (8)
  ORDER_NUM: 16,       // u64 (8)
  DEPTH: 24,           // u64 (8)
  COIN_DECIMALS: 32,   // u64 (8)
  PC_DECIMALS: 40,     // u64 (8)
  STATE: 48,           // u64 (8)
  RESET_FLAG: 56,      // u64 (8)
  MIN_SIZE: 64,        // u64 (8)
  VOL_MAX_CUT_RATIO: 72, // u64 (8)
  AMOUNT_WAVE: 80,     // u64 (8)
  COIN_AMOUNT: 88,     // u64 (8) — coin vault balance (reserve A)
  PC_AMOUNT: 96,       // u64 (8) — pc vault balance (reserve B)
  // ... many more fields
  COIN_VAULT: 336,     // PublicKey (32)
  PC_VAULT: 368,       // PublicKey (32)
  COIN_MINT: 400,      // PublicKey (32) — token A mint
  PC_MINT: 432,        // PublicKey (32) — token B mint
  // fee rate fields
  TRADE_FEE_NUMERATOR: 696,    // u64 (8)
  TRADE_FEE_DENOMINATOR: 704,  // u64 (8)
};

const AMM_INFO_SIZE = 752;
// Standard Raydium AMM fee: 0.25% (25/10000)
const DEFAULT_FEE_RATE = 0.0025;

export async function fetchRaydiumAmmPool(
  connection: Connection,
  poolId: string
): Promise<PoolState | null> {
  // Check cache first
  const cached = poolCache.get(poolId);
  if (cached) return cached;

  try {
    const pubkey = new PublicKey(poolId);
    const accountInfo = await connection.getAccountInfo(pubkey);

    if (!accountInfo || accountInfo.data.length < AMM_INFO_SIZE) {
      console.debug(`[RaydiumAMM] Pool ${poolId} not found or too small`);
      return null;
    }

    const data = accountInfo.data;

    const reserveA = readU64LE(data, LAYOUT.COIN_AMOUNT);
    const reserveB = readU64LE(data, LAYOUT.PC_AMOUNT);
    const tokenA = bs58.encode(data.slice(LAYOUT.COIN_MINT, LAYOUT.COIN_MINT + 32));
    const tokenB = bs58.encode(data.slice(LAYOUT.PC_MINT, LAYOUT.PC_MINT + 32));

    // Read fee rate
    const feeNumerator = readU64LE(data, LAYOUT.TRADE_FEE_NUMERATOR);
    const feeDenominator = readU64LE(data, LAYOUT.TRADE_FEE_DENOMINATOR);
    const feeRate =
      feeDenominator > 0n
        ? Number(feeNumerator) / Number(feeDenominator)
        : DEFAULT_FEE_RATE;

    const poolState: PoolState = {
      poolId,
      dexType: 'raydium-amm',
      reserveA,
      reserveB,
      tokenA,
      tokenB,
      feeRate,
      fetchedAt: Date.now(),
    };

    poolCache.set(poolState);
    return poolState;
  } catch (err) {
    console.error(`[RaydiumAMM] Failed to fetch pool ${poolId}:`, (err as Error).message);
    return null;
  }
}

function readU64LE(data: Buffer, offset: number): bigint {
  let result = 0n;
  for (let i = 0; i < 8; i++) {
    result |= BigInt(data[offset + i]) << BigInt(i * 8);
  }
  return result;
}
