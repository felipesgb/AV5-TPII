import { metrics } from './telemetry.ts';

export interface RuntimeConfig { version: number; strategy: 'original' | 'orcamento'; cacheEnabled: boolean; cacheTtlMs: number; cacheMax: number; compressionLevel: number; }
export const defaults: RuntimeConfig = { version: 0, strategy: 'original', cacheEnabled: true, cacheTtlMs: 5000, cacheMax: 100, compressionLevel: 6 };
export const runtime = { enabled: Boolean(process.env.SERVICO), config: { ...defaults } };
metrics.cache.inc({ result: 'hit' }, 0);
metrics.cache.inc({ result: 'miss' }, 0);
for (const [setting, value] of Object.entries({ cache_ttl_ms: defaults.cacheTtlMs, cache_max: defaults.cacheMax, cache_enabled: 1, budget_strategy: 0, compression_level: defaults.compressionLevel })) metrics.config.set({ setting }, value);
export function validConfig(value: unknown): value is RuntimeConfig {
  const v = value as RuntimeConfig | undefined;
  return !!v && Number.isSafeInteger(v.version) && v.version >= 0 && ['original','orcamento'].includes(v.strategy)
    && typeof v.cacheEnabled === 'boolean' && Number.isInteger(v.cacheTtlMs) && v.cacheTtlMs >= 1000 && v.cacheTtlMs <= 60000
    && Number.isInteger(v.cacheMax) && v.cacheMax >= 10 && v.cacheMax <= 1000 && Number.isInteger(v.compressionLevel) && v.compressionLevel >= 1 && v.compressionLevel <= 9;
}
export function applyConfig(c: RuntimeConfig) {
  if (!validConfig(c)) throw new Error('Configuração inválida.');
  if (c.version <= runtime.config.version) return false;
  runtime.config = { ...c }; runtime.enabled = true;
  metrics.config.set({ setting: 'cache_ttl_ms' }, c.cacheTtlMs);
  metrics.config.set({ setting: 'cache_max' }, c.cacheMax);
  metrics.config.set({ setting: 'cache_enabled' }, Number(c.cacheEnabled));
  metrics.config.set({ setting: 'budget_strategy' }, Number(c.strategy === 'orcamento'));
  metrics.config.set({ setting: 'compression_level' }, c.compressionLevel);
  metrics.changes.inc({ action: 'applied' });
  return true;
}
