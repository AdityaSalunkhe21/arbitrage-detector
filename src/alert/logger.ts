import { ArbOpportunity } from '../types';

const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const CYAN = '\x1b[36m';
const RED = '\x1b[31m';
const DIM = '\x1b[2m';

export function logArb(opp: ArbOpportunity): void {
  const time = new Date(opp.timestamp).toLocaleTimeString('en-US', { hour12: false });
  const tokenAShort = shortenAddress(opp.tokenA);
  const tokenBShort = shortenAddress(opp.tokenB);
  const direction = `${tokenAShort}→${tokenBShort}`;

  const gapColor = opp.gapPct >= 1.0 ? RED : opp.gapPct >= 0.5 ? YELLOW : GREEN;
  const profitStr = opp.estimatedProfitUsd > 0
    ? `~$${opp.estimatedProfitUsd.toFixed(2)}`
    : 'unknown';

  console.log('');
  console.log(
    `${BOLD}${GREEN}[ARB]${RESET} ${DIM}${time}${RESET} ` +
    `${BOLD}${direction}${RESET} | ` +
    `Gap: ${gapColor}${BOLD}${opp.gapPct.toFixed(3)}%${RESET} | ` +
    `Est. profit: ${BOLD}${YELLOW}${profitStr}${RESET}`
  );
  console.log(
    `      ${DIM}Triggered by:${RESET} ${CYAN}${opp.triggeredBy}${RESET} ${DIM}(pending)${RESET}`
  );
  console.log(
    `      ${DIM}Raydium post-swap:${RESET} ${opp.raydiumPostSwapPrice.toFixed(6)}  ${DIM}|  Jupiter best:${RESET} ${opp.jupiterBestPrice.toFixed(6)}`
  );
  console.log(
    `      ${DIM}Pool:${RESET} ${opp.pool}`
  );
  console.log('');
}

export function logSwapDetected(
  txSig: string,
  programName: string,
  poolId: string,
  tokenIn: string,
  tokenOut: string,
  amountIn: bigint
): void {
  const time = new Date().toLocaleTimeString('en-US', { hour12: false });
  console.log(
    `${DIM}[SWAP] ${time} ${programName} | pool: ${shortenAddress(poolId)} | ` +
    `${shortenAddress(tokenIn)}→${shortenAddress(tokenOut)} | ` +
    `amtIn: ${amountIn.toString()} | sig: ${shortenAddress(txSig)}${RESET}`
  );
}

export function logInfo(message: string): void {
  console.log(`${CYAN}[INFO]${RESET} ${message}`);
}

export function logError(message: string, err?: unknown): void {
  const errMsg = err instanceof Error ? err.message : String(err ?? '');
  console.error(`${RED}[ERR]${RESET} ${message}${errMsg ? ': ' + errMsg : ''}`);
}

function shortenAddress(addr: string): string {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 4)}...${addr.slice(-4)}`;
}
