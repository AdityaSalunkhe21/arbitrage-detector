import { Connection, PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import { PoolState } from '../types';
import { poolCache } from './cache';

// Raydium CLMM PoolState account layout
// Reference: https://github.com/raydium-io/raydium-clmm/blob/master/programs/amm/src/states/pool.rs
// After the 8-byte Anchor discriminator:
const LAYOUT = {
  DISCRIMINATOR: 0,      // 8 bytes (Anchor)
  AMM_CONFIG: 8,         // PublicKey (32)
  POOL_CREATOR: 40,      // PublicKey (32)
  TOKEN_VAULT_0: 72,     // PublicKey (32) — token A vault
  TOKEN_VAULT_1: 104,    // PublicKey (32) — token B vault
  OBSERVATION_KEY: 136,  // PublicKey (32)
  MINT_DECIMALS_0: 168,  // u8
  MINT_DECIMALS_1: 169,  // u8
  TICK_SPACING: 170,     // u16
  LIQUIDITY: 172,        // u128 (16 bytes)
  SQRT_PRICE_X64: 188,   // u128 (16 bytes)
  TICK_CURRENT: 204,     // i32 (4 bytes)
  PADDING3: 208,         // u16
  FEE_GROWTH_GLOBAL_0: 210, // u128 (16)
  FEE_GROWTH_GLOBAL_1: 226, // u128 (16)
  PROTOCOL_FEES_TOKEN_0: 242, // u64 (8)
  PROTOCOL_FEES_TOKEN_1: 250, // u64 (8)
  SWAP_IN_AMOUNT_TOKEN_0: 258, // u128 (16)
  SWAP_OUT_AMOUNT_TOKEN_1: 274, // u128 (16)
  SWAP_IN_AMOUNT_TOKEN_1: 290, // u128 (16)
  SWAP_OUT_AMOUNT_TOKEN_0: 306, // u128 (16)
  STATUS: 322,           // u8
  PADDING: 323,          // [u8; 7]
  MINT_0: 330,           // PublicKey (32) — token A mint
  MINT_1: 362,           // PublicKey (32) — token B mint
};

const POOL_STATE_SIZE = 1544;

export async function fetchRaydiumClmmPool(
  connection: Connection,
  poolId: string
): Promise<PoolState | null> {
  // Check cache first
  const cached = poolCache.get(poolId);
  if (cached) return cached;

  try {
    const pubkey = new PublicKey(poolId);
    const accountInfo = await connection.getAccountInfo(pubkey);

    if (!accountInfo || accountInfo.data.length < POOL_STATE_SIZE) {
      // Try smaller — some versions have different sizes
      if (!accountInfo || accountInfo.data.length < 400) {
        console.debug(`[RaydiumCLMM] Pool ${poolId} not found or too small`);
        return null;
      }
    }

    const data = accountInfo.data;

    const sqrtPriceX64 = readU128LE(data, LAYOUT.SQRT_PRICE_X64);
    const liquidity = readU128LE(data, LAYOUT.LIQUIDITY);
    const currentTick = readI32LE(data, LAYOUT.TICK_CURRENT);
    const tokenA = bs58.encode(data.slice(LAYOUT.MINT_0, LAYOUT.MINT_0 + 32));
    const tokenB = bs58.encode(data.slice(LAYOUT.MINT_1, LAYOUT.MINT_1 + 32));

    // CLMM fee rate is stored in the AmmConfig account, not the pool directly.
    // Common values: 100 bps (1%), 500 bps (0.5%), 2000 bps (0.2%), 100 bps
    // Default to 0.25% as a reasonable estimate; can be refined by fetching AmmConfig
    const feeRate = 0.0025;

    const poolState: PoolState = {
      poolId,
      dexType: 'raydium-clmm',
      sqrtPriceX64,
      liquidity,
      currentTick,
      tokenA,
      tokenB,
      feeRate,
      fetchedAt: Date.now(),
    };

    poolCache.set(poolState);
    return poolState;
  } catch (err) {
    console.error(`[RaydiumCLMM] Failed to fetch pool ${poolId}:`, (err as Error).message);
    return null;
  }
}

function readU128LE(data: Buffer, offset: number): bigint {
  let result = 0n;
  for (let i = 0; i < 16; i++) {
    result |= BigInt(data[offset + i]) << BigInt(i * 8);
  }
  return result;
}

function readI32LE(data: Buffer, offset: number): number {
  const unsigned =
    data[offset] |
    (data[offset + 1] << 8) |
    (data[offset + 2] << 16) |
    (data[offset + 3] << 24);
  return unsigned | 0; // Convert to signed 32-bit
}
