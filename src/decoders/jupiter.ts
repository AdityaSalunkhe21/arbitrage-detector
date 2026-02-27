import bs58 from 'bs58';
import { DecodedSwap, RawTransaction } from '../types';
import { PROGRAM_IDS } from '../config';

// Jupiter v6 instruction discriminators (Anchor 8-byte)
// sharedAccountsRoute: sha256("global:shared_accounts_route")[0..8]
const SHARED_ACCOUNTS_ROUTE_DISC = Buffer.from([0xe5, 0x17, 0xcb, 0x97, 0x7a, 0xe3, 0xad, 0x2a]);
// route: sha256("global:route")[0..8]
const ROUTE_DISC = Buffer.from([0xe5, 0x17, 0xcb, 0x97, 0x7a, 0xe3, 0xad, 0x2b]);

// sharedAccountsExactOutRoute
const SHARED_EXACT_OUT_DISC = Buffer.from([0xb0, 0xd1, 0x69, 0xa8, 0x9a, 0x7d, 0x45, 0x37]);

// Account indices for sharedAccountsRoute
const TOKEN_PROGRAM_INDEX = 0;
const SOURCE_MINT_INDEX = 2;   // input mint (source_mint account)
const DESTINATION_MINT_INDEX = 3; // output mint (destination_mint account)
const SOURCE_TOKEN_ACCOUNT_INDEX = 5;
const DESTINATION_TOKEN_ACCOUNT_INDEX = 6;

export function decodeJupiterSwap(
  tx: RawTransaction,
  ixIndex: number
): DecodedSwap | null {
  const ix = tx.transaction.message.instructions[ixIndex];
  if (!ix) return null;

  const data = normalizeData(ix.data);
  if (!data || data.length < 8) return null;

  const isSharedRoute = matchesDiscriminator(data, SHARED_ACCOUNTS_ROUTE_DISC);
  const isRoute = matchesDiscriminator(data, ROUTE_DISC);
  const isExactOut = matchesDiscriminator(data, SHARED_EXACT_OUT_DISC);

  if (!isSharedRoute && !isRoute && !isExactOut) return null;

  // sharedAccountsRoute layout after discriminator:
  // id: u8 (1 byte) — route plan ID
  // route_plan: Vec<RoutePlanStep> — variable length
  // in_amount: u64
  // quoted_out_amount: u64
  // slippage_bps: u16
  // platform_fee_bps: u8
  if (data.length < 26) return null;

  // Parse amounts — after discriminator (8) + id (1) + route_plan vec length (4)
  // route_plan vec length tells us how many hops
  const routePlanLen = readU32LE(data, 9);
  // Each RoutePlanStep is: swap: SwapV2 (variable) + percent: u8 + input_index: u8 + output_index: u8
  // SwapV2 is a tagged union; skip for now and use token balance changes for amounts
  // We just need in_amount which is after the route plan

  // Fall back to extracting from token balance changes in meta
  const tokenIn = extractTokenInFromMeta(tx, ixIndex, ix);
  const tokenOut = extractTokenOutFromMeta(tx, ixIndex, ix);

  if (!tokenIn || !tokenOut) return null;

  const accountKeys = tx.transaction.message.accountKeys;
  const ixAccounts = normalizeAccounts(ix.accounts);

  // Use first account as pool proxy — Jupiter routes through many pools
  // Use the source token account's owner as pool ID approximation
  const poolIdKey = ixAccounts[SOURCE_TOKEN_ACCOUNT_INDEX] !== undefined
    ? accountKeys[ixAccounts[SOURCE_TOKEN_ACCOUNT_INDEX]]
    : accountKeys[ixAccounts[0]];

  const poolId = poolIdKey ? bs58.encode(poolIdKey) : 'jupiter-aggregated';

  // Attempt to parse amounts from instruction data
  // After discriminator(8) + id(1) + route_plan_len(4) + route_plan_steps(variable)
  // We can't reliably skip variable-length route plan, so use 0 as fallback
  // Actual amounts will be inferred from token balance changes
  const amountIn = extractAmountFromBalanceChanges(tx, tokenIn, true);
  const amountOut = extractAmountFromBalanceChanges(tx, tokenOut, false);

  return {
    txSignature: tx.signature,
    programId: PROGRAM_IDS.jupiterV6,
    poolId,
    tokenIn: tokenIn.mint,
    tokenOut: tokenOut.mint,
    amountIn,
    minAmountOut: amountOut,
    dexType: 'jupiter',
  };
}

interface TokenInfo {
  mint: string;
  accountIndex: number;
}

function extractTokenInFromMeta(
  tx: RawTransaction,
  _ixIndex: number,
  _ix: RawTransaction['transaction']['message']['instructions'][number]
): TokenInfo | null {
  if (!tx.meta?.preTokenBalances || !tx.meta?.postTokenBalances) return null;

  // Find the account with the largest decrease in token balance (that's the input)
  let maxDecrease = 0n;
  let result: TokenInfo | null = null;

  for (const pre of tx.meta.preTokenBalances) {
    const post = tx.meta.postTokenBalances.find(
      (p) => p.accountIndex === pre.accountIndex && p.mint === pre.mint
    );
    if (!post) continue;

    const preAmt = BigInt(pre.uiTokenAmount.amount);
    const postAmt = BigInt(post.uiTokenAmount.amount);
    if (preAmt > postAmt) {
      const decrease = preAmt - postAmt;
      if (decrease > maxDecrease) {
        maxDecrease = decrease;
        result = { mint: pre.mint, accountIndex: pre.accountIndex };
      }
    }
  }

  return result;
}

function extractTokenOutFromMeta(
  tx: RawTransaction,
  _ixIndex: number,
  _ix: RawTransaction['transaction']['message']['instructions'][number]
): TokenInfo | null {
  if (!tx.meta?.preTokenBalances || !tx.meta?.postTokenBalances) return null;

  // Find account with the largest increase in token balance (that's the output)
  let maxIncrease = 0n;
  let result: TokenInfo | null = null;

  for (const post of tx.meta.postTokenBalances) {
    const pre = tx.meta.preTokenBalances.find(
      (p) => p.accountIndex === post.accountIndex && p.mint === post.mint
    );
    if (!pre) continue;

    const preAmt = BigInt(pre.uiTokenAmount.amount);
    const postAmt = BigInt(post.uiTokenAmount.amount);
    if (postAmt > preAmt) {
      const increase = postAmt - preAmt;
      if (increase > maxIncrease) {
        maxIncrease = increase;
        result = { mint: post.mint, accountIndex: post.accountIndex };
      }
    }
  }

  return result;
}

function extractAmountFromBalanceChanges(
  tx: RawTransaction,
  tokenInfo: TokenInfo,
  isInput: boolean
): bigint {
  if (!tx.meta?.preTokenBalances || !tx.meta?.postTokenBalances) return 0n;

  const pre = tx.meta.preTokenBalances.find(
    (b) => b.accountIndex === tokenInfo.accountIndex && b.mint === tokenInfo.mint
  );
  const post = tx.meta.postTokenBalances.find(
    (b) => b.accountIndex === tokenInfo.accountIndex && b.mint === tokenInfo.mint
  );

  if (!pre || !post) return 0n;

  const preAmt = BigInt(pre.uiTokenAmount.amount);
  const postAmt = BigInt(post.uiTokenAmount.amount);

  if (isInput) {
    return preAmt > postAmt ? preAmt - postAmt : 0n;
  } else {
    return postAmt > preAmt ? postAmt - preAmt : 0n;
  }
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

function readU32LE(data: Uint8Array, offset: number): number {
  return (
    data[offset] |
    (data[offset + 1] << 8) |
    (data[offset + 2] << 16) |
    (data[offset + 3] << 24)
  );
}
