import * as dotenv from 'dotenv';

dotenv.config();

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) throw new Error(`Missing required environment variable: ${name}`);
  return val;
}

const apiKey = requireEnv('HELIUS_API_KEY');

// Gatekeeper (beta) removes Cloudflare from the critical path — same API key, no extra cost.
// Falls back to standard Helius endpoint if SOLANA_RPC_URL is explicitly set.
const rpcUrl =
  process.env.SOLANA_RPC_URL ||
  `https://beta.helius-rpc.com?api-key=${apiKey}`;

// Derive WSS from the HTTP URL (https → wss, http → ws)
const wssUrl =
  process.env.SOLANA_WSS_URL ||
  rpcUrl.replace(/^https/, 'wss').replace(/^http(?!s)/, 'ws');

export const CONFIG = {
  heliusApiKey: apiKey,
  solanaRpcUrl: rpcUrl,
  solanaWssUrl: wssUrl,
  arbThresholdPct: parseFloat(process.env.ARB_THRESHOLD_PCT || '0.3'),
  minSwapAmountUsd: parseFloat(process.env.MIN_SWAP_AMOUNT_USD || '1000'),
  poolCacheTtlMs: 30_000,
  arbDebounceSecs: 2,
};

export const PROGRAM_IDS = {
  raydiumAmm: '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8',
  raydiumClmm: 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK',
  jupiterV6: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',
};

// All program IDs we want to monitor
export const MONITORED_PROGRAM_IDS = Object.values(PROGRAM_IDS);
