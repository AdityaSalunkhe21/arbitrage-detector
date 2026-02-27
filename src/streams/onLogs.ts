import { EventEmitter } from 'events';
import {
  Connection,
  PublicKey,
  Logs,
  VersionedTransactionResponse,
  MessageV0,
  TokenBalance as Web3TokenBalance,
} from '@solana/web3.js';
import bs58 from 'bs58';
import { MONITORED_PROGRAM_IDS } from '../config';
import { RawTransaction, CompiledInstruction, TokenBalance } from '../types';

export declare interface OnLogsStream {
  on(event: 'transaction', listener: (tx: RawTransaction) => void): this;
  on(event: 'error', listener: (err: Error) => void): this;
  on(event: 'connected', listener: () => void): this;
}

// Max parallel getTransaction RPC calls — keeps us under free-tier rate limits
const MAX_CONCURRENT = 4;

export class OnLogsStream extends EventEmitter {
  private readonly connection: Connection;
  private subscriptionIds: number[] = [];
  // Deduplicate: a Jupiter tx touches multiple program IDs → fire once per sig
  private readonly recentSigs = new Set<string>();
  // Simple semaphore to cap concurrent getTransaction calls
  private activeRequests = 0;

  constructor(connection: Connection) {
    super();
    this.connection = connection;
  }

  start(): void {
    for (const programId of MONITORED_PROGRAM_IDS) {
      const id = this.connection.onLogs(
        new PublicKey(programId),
        (logs: Logs) => this.handleLogs(logs),
        'confirmed',
      );
      this.subscriptionIds.push(id);
    }
    this.emit('connected');
    console.log(`[OnLogs] Subscribed to ${MONITORED_PROGRAM_IDS.length} programs via Gatekeeper WSS`);
  }

  async stop(): Promise<void> {
    for (const id of this.subscriptionIds) {
      await this.connection.removeOnLogsListener(id).catch(() => undefined);
    }
    this.subscriptionIds = [];
  }

  private handleLogs(logs: Logs): void {
    if (logs.err) return;
    if (this.recentSigs.has(logs.signature)) return;

    this.recentSigs.add(logs.signature);
    // Keep the dedup set bounded
    if (this.recentSigs.size > 2000) {
      const first = this.recentSigs.values().next().value as string;
      this.recentSigs.delete(first);
    }

    // Drop if already at the concurrency cap — avoids 429 storms on free tier
    if (this.activeRequests >= MAX_CONCURRENT) return;

    // Fire-and-forget: fetch full tx and emit
    this.fetchAndEmit(logs.signature).catch((err) => {
      console.debug(`[OnLogs] Failed to fetch ${logs.signature}:`, (err as Error).message);
    });
  }

  private async fetchAndEmit(signature: string): Promise<void> {
    this.activeRequests++;
    try {
      // getTransaction with maxSupportedTransactionVersion: 0 handles both legacy and v0
      let tx = await this.connection.getTransaction(signature, {
        commitment: 'confirmed',
        maxSupportedTransactionVersion: 0,
      });

      // Occasionally the tx isn't indexed yet — one retry after 300ms
      if (!tx) {
        await sleep(300);
        tx = await this.connection.getTransaction(signature, {
          commitment: 'confirmed',
          maxSupportedTransactionVersion: 0,
        });
      }

      if (!tx) return;
      if (tx.meta?.err) return;

      const raw = normalizeTransaction(signature, tx);
      if (raw) this.emit('transaction', raw);
    } finally {
      this.activeRequests--;
    }
  }
}

/**
 * Normalise a VersionedTransactionResponse → RawTransaction.
 *
 * Handles both:
 *   - Legacy Message:  accountKeys: PublicKey[],  instructions[].accounts: number[],  data: string (bs58)
 *   - V0 MessageV0:    staticAccountKeys + loaded, compiledInstructions[].accountKeyIndexes, data: Uint8Array
 */
function normalizeTransaction(
  signature: string,
  tx: VersionedTransactionResponse,
): RawTransaction | null {
  const { message } = tx.transaction;

  let accountKeyPubkeys: PublicKey[];
  let rawInstructions: CompiledInstruction[];

  const isV0 = 'staticAccountKeys' in message;

  if (isV0) {
    const msgV0 = message as MessageV0;
    // Full account key list = static + writable loaded + readonly loaded (from ALTs)
    const loaded = tx.meta?.loadedAddresses;
    accountKeyPubkeys = [
      ...msgV0.staticAccountKeys,
      ...(loaded?.writable ?? []),
      ...(loaded?.readonly ?? []),
    ];
    rawInstructions = msgV0.compiledInstructions.map((ix) => ({
      programIdIndex: ix.programIdIndex,
      // accountKeyIndexes is number[] — pack into Uint8Array (indices fit in one byte)
      accounts: new Uint8Array(ix.accountKeyIndexes),
      data: ix.data, // already Uint8Array
    }));
  } else {
    // Legacy Message
    accountKeyPubkeys = (message as { accountKeys: PublicKey[] }).accountKeys;
    const legacyIxs = (
      message as { instructions: { programIdIndex: number; accounts: number[]; data: string }[] }
    ).instructions;
    rawInstructions = legacyIxs.map((ix) => ({
      programIdIndex: ix.programIdIndex,
      accounts: new Uint8Array(ix.accounts),
      data: bs58.decode(ix.data),
    }));
  }

  // Convert PublicKey[] → Uint8Array[]
  const accountKeys = accountKeyPubkeys.map((pk) => pk.toBytes());

  // Normalise meta token balances to our TokenBalance shape
  const preTokenBalances = normalizeBalances(tx.meta?.preTokenBalances);
  const postTokenBalances = normalizeBalances(tx.meta?.postTokenBalances);

  return {
    signature,
    slot: BigInt(tx.slot),
    transaction: {
      message: {
        accountKeys,
        instructions: rawInstructions,
      },
    },
    meta: {
      preTokenBalances,
      postTokenBalances,
      err: tx.meta?.err ?? undefined,
    },
  };
}

function normalizeBalances(
  balances: Web3TokenBalance[] | null | undefined,
): TokenBalance[] {
  if (!balances) return [];
  return balances.map((b) => ({
    accountIndex: b.accountIndex,
    mint: b.mint,
    uiTokenAmount: {
      amount: b.uiTokenAmount.amount,
      decimals: b.uiTokenAmount.decimals,
      uiAmount: b.uiTokenAmount.uiAmount ?? 0,
      uiAmountString: b.uiTokenAmount.uiAmountString ?? '',
    },
  }));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
