import bs58 from 'bs58';
import { DecodedSwap, RawTransaction } from '../types';
import { PROGRAM_IDS } from '../config';

// Raydium CLMM swap instruction — Anchor 8-byte discriminator
// keccak256("global:swap")[0..8] = f8c69e91e17587c8
const SWAP_DISCRIMINATOR = Buffer.from([0xf8, 0xc6, 0x9e, 0x91, 0xe1, 0x75, 0x87, 0xc8]);

// Raydium CLMM swap_v2 discriminator (used in newer versions)
// sha256("global:swap_v2")[0..8]
const SWAP_V2_DISCRIMINATOR = Buffer.from([0x2b, 0x04, 0xed, 0x0b, 0x1a, 0xc9, 0x1e, 0x62]);

// Account indices in the CLMM swap instruction
const POOL_ID_INDEX = 2;  // pool_state account

export function decodeRaydiumClmmSwap(
  tx: RawTransaction,
  ixIndex: number
): DecodedSwap | null {
  const ix = tx.transaction.message.instructions[ixIndex];
  if (!ix) return null;

  const data = normalizeData(ix.data);
  if (!data || data.length < 8) return null;

  const isSwap = matchesDiscriminator(data, SWAP_DISCRIMINATOR);
  const isSwapV2 = matchesDiscriminator(data, SWAP_V2_DISCRIMINATOR);
  if (!isSwap && !isSwapV2) return null;

  // CLMM swap layout (after 8-byte discriminator):
  // amount: u64 (8 bytes)
  // other_amount_threshold: u64 (8 bytes)
  // sqrt_price_limit_x64: u128 (16 bytes)
  // is_base_input: bool (1 byte)
  if (data.length < 41) return null;

  const amount = readU64LE(data, 8);
  const otherAmountThreshold = readU64LE(data, 16);
  const isBaseInput = data[40] === 1;

  const accountKeys = tx.transaction.message.accountKeys;
  const ixAccounts = normalizeAccounts(ix.accounts);

  if (ixAccounts.length <= POOL_ID_INDEX) return null;

  const poolIdKey = accountKeys[ixAccounts[POOL_ID_INDEX]];
  if (!poolIdKey) return null;

  const poolId = bs58.encode(poolIdKey);

  // Input/output vault indices depend on swap direction
  // For CLMM: accounts[4]=inputVault, accounts[5]=outputVault (or reversed)
  const inputVaultKey = ixAccounts[4] !== undefined ? accountKeys[ixAccounts[4]] : undefined;
  const outputVaultKey = ixAccounts[5] !== undefined ? accountKeys[ixAccounts[5]] : undefined;

  const tokenIn = inputVaultKey ? bs58.encode(inputVaultKey) : poolId;
  const tokenOut = outputVaultKey ? bs58.encode(outputVaultKey) : poolId;

  return {
    txSignature: tx.signature,
    programId: PROGRAM_IDS.raydiumClmm,
    poolId,
    tokenIn,
    tokenOut,
    amountIn: isBaseInput ? amount : otherAmountThreshold,
    minAmountOut: isBaseInput ? otherAmountThreshold : amount,
    dexType: 'raydium-clmm',
  };
}

function matchesDiscriminator(data: Uint8Array, discriminator: Buffer): boolean {
  if (data.length < discriminator.length) return false;
  for (let i = 0; i < discriminator.length; i++) {
    if (data[i] !== discriminator[i]) return false;
  }
  return true;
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
