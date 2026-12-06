import { runtime } from '../observability/config.ts';
import { metrics } from '../observability/telemetry.ts';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import type { Candidato, DadosProfissional, DadosProjeto, Papel } from './model.ts';
import { ErroDominio } from './model.ts';
import { estrategia } from './strategies.ts';
import type { RecomendacaoStrategy } from './strategies.ts';

export type NomeDecorator = 'cache' | 'auditoria' | 'compressao';
type Ranking = Map<Papel, Candidato[]>;
export interface RegistroAuditoria { projetoId: string; produtorId: string; duracaoMs: number; sucesso: boolean; }
export interface RegistroCompressao { original: number; comprimido: number; dados: Buffer; }
export class RecomendadorBase implements RecomendacaoStrategy {
  recomendar(p: DadosProjeto, fs: DadosProfissional[]) { return estrategia(p.estrategia).recomendar(p, fs); }
}
abstract class Decorator implements RecomendacaoStrategy {
  protected interno: RecomendacaoStrategy;
  constructor(interno: RecomendacaoStrategy) { this.interno = interno; }
  abstract recomendar(p: DadosProjeto, fs: DadosProfissional[]): Ranking;
}
export class CacheDecorator extends Decorator {
  private cache: Map<string, { ate: number; ranking: Ranking }>;
  private ttl: number;
  private agora: () => number;
  private max: number;
  private registrar: (acerto: boolean, produtorId: string) => void;
  constructor(interno: RecomendacaoStrategy, ttl = 5000, agora = Date.now,
    cache = new Map<string, { ate: number; ranking: Ranking }>(), registrar: (acerto: boolean, produtorId: string) => void = () => {}) {
    super(interno); this.max = runtime.enabled ? runtime.config.cacheMax : 100; this.ttl = ttl; this.agora = agora; this.cache = cache;
    this.registrar = registrar;
  }
  recomendar(p: DadosProjeto, fs: DadosProfissional[]) {
    // Inclui produtor, família, política, parâmetros e conteúdo atual do catálogo.
    const { id: _id, ...contexto } = p;
    const chave = createHash('sha256').update(JSON.stringify([contexto, fs])).digest('hex');
    const item = this.cache.get(chave);
    if (item && item.ate > this.agora()) { this.registrar(true, p.produtorId); return structuredClone(item.ranking); }
    this.registrar(false, p.produtorId);
    const ranking = this.interno.recomendar(p, fs);
    for (const [k, v] of this.cache) if (v.ate <= this.agora()) this.cache.delete(k);
    if (this.cache.size >= this.max) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(chave, { ate: this.agora() + this.ttl, ranking: structuredClone(ranking) });
    return ranking;
  }
}
export class AuditoriaDecorator extends Decorator {
  private registrar: (r: RegistroAuditoria) => void;
  constructor(interno: RecomendacaoStrategy, registrar: (r: RegistroAuditoria) => void) { super(interno); this.registrar = registrar; }
  recomendar(p: DadosProjeto, fs: DadosProfissional[]) {
    const inicio = performance.now(); let sucesso = false;
    try { const resultado = this.interno.recomendar(p, fs); sucesso = true; return resultado; }
    finally { this.registrar({ projetoId: p.id, produtorId: p.produtorId, duracaoMs: performance.now() - inicio, sucesso }); }
  }
}
export class CompressaoDecorator extends Decorator {
  private registrar: (r: RegistroCompressao) => void;
  constructor(interno: RecomendacaoStrategy, registrar: (r: RegistroCompressao) => void = () => {}) { super(interno); this.registrar = registrar; }
  recomendar(p: DadosProjeto, fs: DadosProfissional[]): Ranking {
    const json = Buffer.from(JSON.stringify([...this.interno.recomendar(p, fs)]));
    const dados = gzipSync(json, { level: runtime.enabled ? runtime.config.compressionLevel : 6 });
    this.registrar({ original: json.length, comprimido: dados.length, dados });
    // Preserva o contrato Strategy; a fronteira HTTP transmite gzip quando aceito.
    return new Map(JSON.parse(gunzipSync(dados).toString('utf8')) as [Papel, Candidato[]][]);
  }
}
export class PoliticaDecoradores {
  private configVersion = 0;
  private cache = new Map<string, { ate: number; ranking: Ranking }>();
  private registros: RegistroAuditoria[] = [];
  private contadores = new Map<string, { acertos: number; falhas: number }>();
  metricas(produtorId: string) {
    return { ...(this.contadores.get(produtorId) ?? { acertos: 0, falhas: 0 }), ttlMs: runtime.enabled ? runtime.config.cacheTtlMs : 5000, limiteEntradas: runtime.enabled ? runtime.config.cacheMax : 100 };
  }
  consultar(produtorId: string) { return structuredClone(this.registros.filter(r => r.produtorId === produtorId)); }
  aplicar(base: RecomendacaoStrategy, nomes: NomeDecorator[]): RecomendacaoStrategy {
    if (runtime.enabled && this.configVersion !== runtime.config.version) { this.cache.clear();this.configVersion = runtime.config.version; }
    if (nomes.length > 3 || new Set(nomes).size !== nomes.length) throw new ErroDominio('Decoradores repetidos ou em excesso.');
    if (runtime.enabled) {
      const original = base;
      base = { recomendar(p, fs) {
        const start = performance.now();
        try { return original.recomendar(p, fs); }
        finally { metrics.algorithm.observe({ algorithm: p.estrategia }, (performance.now()-start)/1000); }
      } };
      nomes = runtime.config.cacheEnabled ? [...new Set([...nomes, 'cache' as const])] : nomes.filter(n => n !== 'cache');
    }
    const decorated = nomes.reduce((interno, nome) => {
      if (nome === 'cache') return new CacheDecorator(interno, runtime.enabled ? runtime.config.cacheTtlMs : 5000, Date.now, this.cache, (acerto, produtorId) => {
        const c = this.contadores.get(produtorId) ?? { acertos: 0, falhas: 0 };
        c[acerto ? 'acertos' : 'falhas']++;
        if (runtime.enabled) metrics.cache.inc({ result: acerto ? 'hit' : 'miss' });
        this.contadores.set(produtorId, c);
      });
      if (nome === 'auditoria') return new AuditoriaDecorator(interno, r => {
        this.registros.push(r); if (this.registros.length > 1000) this.registros.shift();
      });
      if (nome === 'compressao') return new CompressaoDecorator(interno);
      throw new ErroDominio('Decorator desconhecido.');
    }, base);
    return { recomendar(p,fs) { const result=decorated.recomendar(p,fs);if(runtime.enabled)metrics.recommendations.inc({ algorithm:p.estrategia });return result; } };
  }
}
