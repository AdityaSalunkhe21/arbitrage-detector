import bs58 from 'bs58';
import { DecodedSwap, RawTransaction } from '../types';
import { PROGRAM_IDS } from '../config';
import { decodeRaydiumAmmSwap } from './raydiumAmm';
import { decodeRaydiumClmmSwap } from './raydiumClmm';
import { decodeJupiterSwap } from './jupiter';

/**
 * Dispatches transaction instructions to the correct decoder based on program ID.
 * Returns all decoded swaps found in the transaction (a Jupiter tx may be a single swap).
 */
export function decodeTransaction(tx: RawTransaction): DecodedSwap[] {
  const swaps: DecodedSwap[] = [];
  const accountKeys = tx.transaction.message.accountKeys;

  for (let i = 0; i < tx.transaction.message.instructions.length; i++) {
    const ix = tx.transaction.message.instructions[i];
    const programIdIndex = ix.programIdIndex;
    const programKey = accountKeys[programIdIndex];
    if (!programKey) continue;

    const programId = bs58.encode(programKey);

    let decoded: DecodedSwap | null = null;

    switch (programId) {
      case PROGRAM_IDS.raydiumAmm:
        decoded = decodeRaydiumAmmSwap(tx, i);
        break;
      case PROGRAM_IDS.raydiumClmm:
        decoded = decodeRaydiumClmmSwap(tx, i);
        break;
      case PROGRAM_IDS.jupiterV6:
        decoded = decodeJupiterSwap(tx, i);
        break;
    }

    if (decoded) swaps.push(decoded);
  }

  return swaps;
}
