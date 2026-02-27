import bs58 from 'bs58';
import { DecodedSwap, RawTransaction } from '../types';
import { PROGRAM_IDS } from '../config';

// Raydium AMM v4 swap instruction discriminator
const SWAP_DISCRIMINATOR = 0x09;

// Account indices in the swap instruction's account list (0-based)
// Reference: https://github.com/raydium-io/raydium-amm/blob/master/program/src/instruction.rs
const POOL_ID_INDEX = 1;        // amm account
const VAULT_A_INDEX = 4;        // pool coin vault (token A)
const VAULT_B_INDEX = 5;        // pool pc vault (token B)

export function decodeRaydiumAmmSwap(
  tx: RawTransaction,
  ixIndex: number
): DecodedSwap | null {
  const ix = tx.transaction.message.instructions[ixIndex];
  if (!ix) return null;

  const data = normalizeData(ix.data);
  if (!data || data.length < 17) return null;

  // First byte is the instruction discriminator
  if (data[0] !== SWAP_DISCRIMINATOR) return null;

  // Layout: [u8 discriminator][u64 amountIn][u64 minAmountOut]
  const amountIn = readU64LE(data, 1);
  const minAmountOut = readU64LE(data, 9);

  const accountKeys = tx.transaction.message.accountKeys;
  const ixAccounts = normalizeAccounts(ix.accounts);

  if (ixAccounts.length <= Math.max(POOL_ID_INDEX, VAULT_A_INDEX, VAULT_B_INDEX)) {
    return null;
  }

  const poolIdKey = accountKeys[ixAccounts[POOL_ID_INDEX]];
  const vaultAKey = accountKeys[ixAccounts[VAULT_A_INDEX]];
  const vaultBKey = accountKeys[ixAccounts[VAULT_B_INDEX]];

  if (!poolIdKey || !vaultAKey || !vaultBKey) return null;

  const poolId = bs58.encode(poolIdKey);

  // The vault that receives amountIn is the "in" vault.
  // We use the vault addresses as proxies for the token mints (resolved via pool state).
  // For now we store vault addresses; pool cache will map these to actual mint addresses.
  const tokenIn = bs58.encode(vaultAKey);
  const tokenOut = bs58.encode(vaultBKey);

  return {
    txSignature: tx.signature,
    programId: PROGRAM_IDS.raydiumAmm,
    poolId,
    tokenIn,
    tokenOut,
    amountIn,
    minAmountOut,
    dexType: 'raydium-amm',
  };
}

function normalizeData(data: Uint8Array | string): Uint8Array | null {
  if (data instanceof Uint8Array) return data;
  if (typeof data === 'string') {
    try {
      return bs58.decode(data);
    } catch {
      return null;
    }
  }
  return null;
}

function normalizeAccounts(accounts: Uint8Array | number[]): number[] {
  if (accounts instanceof Uint8Array) return Array.from(accounts);
  return accounts;
}

function readU64LE(data: Uint8Array, offset: number): bigint {
  let result = 0n;
  for (let i = 0; i < 8; i++) {
    result |= BigInt(data[offset + i]) << BigInt(i * 8);
  }
  return result;
}
