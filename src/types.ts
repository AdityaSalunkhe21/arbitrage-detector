export interface DecodedSwap {
  txSignature: string;
  programId: string;
  poolId: string;
  tokenIn: string;   // mint address
  tokenOut: string;  // mint address
  amountIn: bigint;
  minAmountOut: bigint;
  dexType: 'raydium-amm' | 'raydium-clmm' | 'jupiter';
}

export interface PoolState {
  poolId: string;
  dexType: 'raydium-amm' | 'raydium-clmm';
  // AMM fields
  reserveA?: bigint;
  reserveB?: bigint;
  // CLMM fields
  sqrtPriceX64?: bigint;
  liquidity?: bigint;
  currentTick?: number;
  feeRate: number;  // e.g. 0.0025 = 0.25%
  tokenA: string;
  tokenB: string;
  fetchedAt: number;
}

export interface PriceImpact {
  poolId: string;
  priceBefore: number;  // tokenA per tokenB
  priceAfter: number;
  impactPct: number;
  amountOut: bigint;
}

export interface ArbOpportunity {
  triggeredBy: string;  // pending tx signature
  pool: string;
  tokenA: string;
  tokenB: string;
  raydiumPostSwapPrice: number;
  jupiterBestPrice: number;
  gapPct: number;
  estimatedProfitUsd: number;
  timestamp: number;
}

// Raw transaction data extracted from Yellowstone SubscribeUpdate.
//
// Yellowstone nesting (3 levels deep):
//   SubscribeUpdate
//     .transaction: SubscribeUpdateTransaction
//       .slot: string
//       .transaction: SubscribeUpdateTransactionInfo
//         .signature: Uint8Array   ← single bs58 sig
//         .transaction: Transaction
//           .message: Message { accountKeys, instructions }
//         .meta: TransactionStatusMeta
export interface RawTransaction {
  signature: string;        // bs58-encoded
  slot: bigint;
  transaction: {
    message: {
      accountKeys: Uint8Array[];
      instructions: CompiledInstruction[];
    };
  };
  meta?: {
    preTokenBalances?: TokenBalance[];
    postTokenBalances?: TokenBalance[];
    err?: unknown;          // TransactionError | undefined
  };
}

// Matches solana-storage.proto CompiledInstruction
export interface CompiledInstruction {
  programIdIndex: number;
  accounts: Uint8Array;     // byte array of account indices
  data: Uint8Array;
}

export interface TokenBalance {
  accountIndex: number;
  mint: string;
  uiTokenAmount: {
    amount: string;
    decimals: number;
    uiAmount: number;
    uiAmountString: string;
  };
}
