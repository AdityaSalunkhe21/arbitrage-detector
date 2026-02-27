import 'dotenv/config';
import { Connection } from '@solana/web3.js';
import { CONFIG, PROGRAM_IDS } from './config';
import { OnLogsStream } from './streams/onLogs';
import { decodeTransaction } from './decoders/index';
import { fetchRaydiumAmmPool } from './pools/raydiumAmm';
import { fetchRaydiumClmmPool } from './pools/raydiumClmm';
import { detectArb } from './arb/detector';
import { logInfo, logError, logSwapDetected } from './alert/logger';
import { DecodedSwap } from './types';

// --- Stats counters ---
let txProcessed = 0;
let swapsDecoded = 0;
let arbOpportunities = 0;

async function main(): Promise<void> {
  logInfo('Solana MEV Arbitrage Detector starting...');
  logInfo(`Threshold: ${CONFIG.arbThresholdPct}% | Min swap: $${CONFIG.minSwapAmountUsd}`);
  logInfo(`RPC:  ${CONFIG.solanaRpcUrl}`);
  logInfo(`WSS:  ${CONFIG.solanaWssUrl}`);

  const connection = new Connection(CONFIG.solanaRpcUrl, {
    commitment: 'confirmed',
    wsEndpoint: CONFIG.solanaWssUrl,
  });

  // Verify RPC connectivity
  try {
    const slot = await connection.getSlot();
    logInfo(`RPC connected — current slot: ${slot}`);
  } catch (err) {
    logError('RPC connection failed', err);
    process.exit(1);
  }

  const stream = new OnLogsStream(connection);

  stream.on('connected', () => {
    logInfo('Subscribed — streaming confirmed swap transactions via onLogs');
  });

  stream.on('error', (err) => {
    logError('Stream error', err);
  });

  stream.on('transaction', async (tx) => {
    txProcessed++;
    if (tx.meta?.err) return;

    let swaps: DecodedSwap[];
    try {
      swaps = decodeTransaction(tx);
    } catch (err) {
      console.debug(`[main] Decode error for ${tx.signature}:`, (err as Error).message);
      return;
    }

    if (swaps.length === 0) return;
    swapsDecoded += swaps.length;

    for (const swap of swaps) {
      await processSwap(connection, swap);
    }
  });

  // Print stats every 30 seconds
  setInterval(() => {
    logInfo(
      `Stats — TX processed: ${txProcessed} | Swaps decoded: ${swapsDecoded} | Arb opportunities: ${arbOpportunities}`,
    );
  }, 30_000);

  // Graceful shutdown
  const shutdown = async () => {
    logInfo('Shutting down...');
    await stream.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => { shutdown().catch(() => process.exit(1)); });
  process.on('SIGTERM', () => { shutdown().catch(() => process.exit(1)); });

  stream.start();
}

async function processSwap(connection: Connection, swap: DecodedSwap): Promise<void> {
  if (swap.dexType === 'jupiter') {
    console.debug(`[main] Jupiter swap: ${swap.txSignature}`);
    return;
  }

  logSwapDetected(
    swap.txSignature,
    dexName(swap.dexType),
    swap.poolId,
    swap.tokenIn,
    swap.tokenOut,
    swap.amountIn,
  );

  let pool = null;
  try {
    if (swap.dexType === 'raydium-amm') {
      pool = await fetchRaydiumAmmPool(connection, swap.poolId);
    } else if (swap.dexType === 'raydium-clmm') {
      pool = await fetchRaydiumClmmPool(connection, swap.poolId);
    }
  } catch (err) {
    logError(`Pool fetch failed for ${swap.poolId}`, err);
    return;
  }

  if (!pool) {
    console.debug(`[main] Could not fetch pool state for ${swap.poolId}`);
    return;
  }

  try {
    const opp = await detectArb(swap, pool);
    if (opp) arbOpportunities++;
  } catch (err) {
    logError(`Arb detection failed for ${swap.poolId}`, err);
  }
}

function dexName(dexType: DecodedSwap['dexType']): string {
  switch (dexType) {
    case 'raydium-amm': return 'Raydium AMM';
    case 'raydium-clmm': return 'Raydium CLMM';
    case 'jupiter': return 'Jupiter v6';
  }
}

main().catch((err) => {
  logError('Fatal error', err);
  process.exit(1);
});
