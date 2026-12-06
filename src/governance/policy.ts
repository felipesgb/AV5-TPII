import { defaults } from '../observability/config.ts';
import type { RuntimeConfig } from '../observability/config.ts';
export const services = ['api','profissionais','projetos','notificacoes'] as const;
export interface Snapshot { latency: number | null; cacheHit: number | null; cpu: Partial<Record<string, number>>; }
export interface Decision { action: string; service?: string; config?: RuntimeConfig; }
export class Policy {
  config: RuntimeConfig;
  private since = new Map<string, number>();
  private lastAction = new Map<string, number>();
  private lastSample?: number;
  private latencyWindow: number;
  private cpuWindow: number;
  private cooldown: number;
  constructor(config = { ...defaults }, windows = { latency: 300000, cpu: 600000, cooldown: 300000 }) {
    this.config = { ...config }; this.latencyWindow = windows.latency; this.cpuWindow = windows.cpu; this.cooldown = windows.cooldown;
  }
  evaluate(s: Snapshot, now: number, replicas: Record<string, number>): Decision[] {
    // Missing samples and long interruptions cannot be counted as sustained violations.
    if (this.lastSample !== undefined && now - this.lastSample > 90000) this.since.clear();
    this.lastSample = now;
    const held = (key: string, yes: boolean, duration: number) => {
      if (!yes) { this.since.delete(key); return false; }
      if (!this.since.has(key)) this.since.set(key, now);
      return now - this.since.get(key)! >= duration;
    };
    const ready = (key: string) => now-(this.lastAction.get(key) ?? -Infinity) >= this.cooldown;
    const out: Decision[] = [];
    let config = { ...this.config };
    if (held('latency', s.latency !== null && s.latency > 2, this.latencyWindow) && config.strategy !== 'orcamento') {
      config.strategy = 'orcamento'; out.push({ action: 'strategy_budget' });
    }
    if (s.cacheHit !== null && ready('cache')) {
      if (s.cacheHit < .3 && config.cacheTtlMs < 60000) {
        config.cacheTtlMs = Math.min(60000, config.cacheTtlMs*2); config.cacheMax = Math.min(1000, config.cacheMax*2);
        out.push({ action: 'cache_expand' }); this.lastAction.set('cache',now);
      } else if (s.cacheHit > .8 && config.cacheTtlMs > 1000) {
        config.cacheTtlMs = Math.max(1000, Math.floor(config.cacheTtlMs/2));
        out.push({ action: 'cache_fresh' }); this.lastAction.set('cache',now);
      }
    }
    // Reduce compression work when CPU is high; restore normal compression on recovery.
    if (s.cpu.api !== undefined && s.cpu.api > .7 && config.compressionLevel !== 1) { config.compressionLevel = 1; out.push({ action: 'compression_fast' }); }
    if (s.cpu.api !== undefined && s.cpu.api < .3 && config.compressionLevel !== 6) { config.compressionLevel = 6; out.push({ action: 'compression_normal' }); }
    if (out.length) {
      config.version++;
      for (const d of out) d.config = { ...config };
      this.config = config;
    }
    for (const name of services) {
      const cpu = s.cpu[name];
      const high = cpu !== undefined && Number.isFinite(cpu) && cpu > .7;
      if (held(`cpu:${name}`, high, this.cpuWindow) && (replicas[name] ?? 0) < 1 && ready(`scale:${name}`)) {
        out.push({ action: 'scale_up', service: name }); this.lastAction.set(`scale:${name}`,now);
      }
      if (cpu !== undefined && Number.isFinite(cpu) && cpu < .3 && (replicas[name] ?? 0) > 0 && ready(`scale:${name}`)) {
        out.push({ action: 'scale_down', service: name }); this.lastAction.set(`scale:${name}`,now);
      }
    }
    return out;
  }
}
