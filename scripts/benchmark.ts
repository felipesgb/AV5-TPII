import { randomUUID } from 'node:crypto';
import { cpus, platform, release } from 'node:os';
import { writeFile } from 'node:fs/promises';
import { criarBanco } from '../src/infrastructure/database.ts';
import {
  ProfissionalSchema,
  CompetenciaSchema,
  AvaliacaoSchema,
} from '../src/infrastructure/entities.ts';
import { RepositorioPostgres } from '../src/infrastructure/repository.ts';
import { criarApp } from '../src/http/app.ts';
import { PAPEIS } from '../src/domain/model.ts';
import type { Algoritmo, DadosProfissional } from '../src/domain/model.ts';
import { profissionaisDemo, projetoDemo, produtorDemo } from '../src/infrastructure/seed.ts';
import {
  AuditoriaRecomendacao,
  BarramentoEventos,
  DespachanteEventos,
  NotificadorEmail,
  NotificadorInterno,
} from '../src/application/events.ts';

const url = process.env.BENCH_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_bench'))
  throw new Error('Use BENCH_DATABASE_URL em um banco descartável com sufixo _bench.');
const db = criarBanco(url);
await db.initialize();
await db.runMigrations();
await db.query(
  'TRUNCATE auditoria, notificacoes, entregas, eventos, projetos, profissionais CASCADE',
);
const pessoas: DadosProfissional[] = Array.from({ length: 10000 }, (_, i) => ({
  ...profissionaisDemo[0]!,
  id: randomUUID(),
  nome: `Profissional ${i}`,
  email: `profissional${i}@example.com`,
  historico: [],
  papeis: [PAPEIS[i % 6]!],
  competencias: { tecnica: 5 + (i % 6), criacao: i % 11 },
  precoMinimo: 10000 + (i % 5000),
  precoMedio: 20000 + (i % 5000),
  precoMaximo: 50000,
  avaliacoes: [
    {
      produtorId:
        i % 100 === 0
          ? produtorDemo
          : `30000000-0000-4000-8000-${String(i % 10).padStart(12, '0')}`,
      genero: 'drama',
      nota: 1 + (i % 5),
      comentario: '',
      data: '2026-01-01',
    },
  ],
}));
for (let i = 0; i < pessoas.length; i += 500) {
  const lote = pessoas.slice(i, i + 500);
  await db
    .getRepository(ProfissionalSchema)
    .insert(lote.map(({ competencias, avaliacoes, historico, ...p }) => p));
  await db.getRepository(CompetenciaSchema).insert(
    lote.flatMap((p) =>
      Object.entries(p.competencias).map(([nome, nivel]) => ({
        profissionalId: p.id,
        nome,
        nivel,
      })),
    ),
  );
  await db
    .getRepository(AvaliacaoSchema)
    .insert(
      lote.flatMap((p) =>
        p.avaliacoes.map((a) => ({ ...a, id: randomUUID(), profissionalId: p.id })),
      ),
    );
}
const repo = new RepositorioPostgres(db);
const app = criarApp(repo);
const bus = new BarramentoEventos();
for (const o of [
  new AuditoriaRecomendacao(repo),
  new NotificadorEmail(repo),
  new NotificadorInterno(repo),
])
  bus.adicionarObservador(o);
const worker = new DespachanteEventos(repo, bus);
const timer = setInterval(() => {
  void worker.executar().catch(console.error);
}, 500);
const endereco = await app.listen({ port: 0, host: '127.0.0.1' });
const resultados: unknown[] = [];
let aprovado = true;
try {
  for (const estrategia of ['cosseno', 'colaborativa', 'orcamento'] as Algoritmo[]) {
    async function requisitar() {
      const p = projetoDemo;
      const inicio = performance.now();
      const resposta = await fetch(`${endereco}/projetos`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...p,
          id: randomUUID(),
          estrategia,
          requisitos: PAPEIS.map((papel) => ({
            papel,
            peso: 1,
            competencias: { tecnica: 10, criacao: 5 },
          })),
        }),
      });
      const corpo = (await resposta.json()) as {
        equipe?: { membros: { profissionalId: string; custo: number }[] };
        avisos?: string[];
      };
      const membros = corpo.equipe?.membros ?? [];
      return {
        ms: performance.now() - inicio,
        ok:
          resposta.status === 201 &&
          membros.length === 6 &&
          new Set(membros.map((m) => m.profissionalId)).size === 6 &&
          membros.reduce((s, m) => s + m.custo, 0) <= p.orcamento &&
          corpo.avisos?.length === 0,
      };
    }
    const fria = await requisitar();
    const inicio = performance.now();
    const lote = await Promise.all(Array.from({ length: 100 }, () => requisitar()));
    const tempos = lote.map((r) => r.ms).sort((a, b) => a - b);
    const resultado = {
      estrategia,
      friaMs: Math.round(fria.ms),
      concorrencia: 100,
      requisicoes: 100,
      erros: lote.filter((r) => !r.ok).length,
      p50Ms: Math.round(tempos[49]!),
      p95Ms: Math.round(tempos[94]!),
      p99Ms: Math.round(tempos[98]!),
      maxMs: Math.round(tempos[99]!),
      duracaoLoteMs: Math.round(performance.now() - inicio),
      todasAbaixoDe2s: tempos.every((t) => t < 2000),
    };
    resultados.push(resultado);
    aprovado &&= fria.ok && fria.ms < 2000 && resultado.erros === 0 && resultado.todasAbaixoDe2s;
    console.log(JSON.stringify(resultado));
  }
  const relatorio = {
    data: new Date().toISOString(),
    node: process.version,
    sistema: `${platform()} ${release()}`,
    cpu: cpus()[0]?.model,
    profissionais: pessoas.length,
    transporte: 'HTTP TCP loopback; PostgreSQL real; observadores ativos; 1 processo Node',
    resultados,
    aprovado,
  };
  await writeFile('benchmark.json', JSON.stringify(relatorio, null, 2));
  if (!aprovado)
    throw new Error(
      'Carga reprovada: houve falha, degradação ou resposta a partir de dois segundos.',
    );
} finally {
  clearInterval(timer);
  await app.close();
  await worker.executar();
  await db.destroy();
}
