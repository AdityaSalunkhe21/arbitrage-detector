import { PoolState } from '../types';
import { CONFIG } from '../config';

class PoolStateCache {
  private readonly cache = new Map<string, PoolState>();

  get(poolId: string): PoolState | undefined {
    const state = this.cache.get(poolId);
    if (!state) return undefined;

    // Check TTL
    if (Date.now() - state.fetchedAt > CONFIG.poolCacheTtlMs) {
      this.cache.delete(poolId);
      return undefined;
    }

    return state;
  }

  set(state: PoolState): void {
    this.cache.set(state.poolId, state);
  }

  has(poolId: string): boolean {
    return this.get(poolId) !== undefined;
  }

  delete(poolId: string): void {
    this.cache.delete(poolId);
  }

  size(): number {
    return this.cache.size;
  }

  // Evict all expired entries
  evictExpired(): void {
    const now = Date.now();
    for (const [poolId, state] of this.cache.entries()) {
      if (now - state.fetchedAt > CONFIG.poolCacheTtlMs) {
        this.cache.delete(poolId);
      }
    }
  }
}

// Singleton cache instance
export const poolCache = new PoolStateCache();

// Run cache eviction every 60 seconds
setInterval(() => poolCache.evictExpired(), 60_000).unref();
