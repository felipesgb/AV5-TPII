import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { profissionaisDemo, projetoDemo } from '../src/infrastructure/seed.ts';
import { estrategia } from '../src/domain/strategies.ts';

export function precisaoEmK(ids: string[], relevantes: string[], k: number): number {
  if (!Number.isInteger(k) || k <= 0) throw new Error('k precisa ser inteiro positivo.');
  return [...new Set(ids.slice(0, k))].filter((id) => relevantes.includes(id)).length / k;
}

export function avaliar() {
  // Rótulos definidos para este exemplo: Ana, Bia e Caio atendem à direção
  // técnica exigida. Preço e preferência anterior do produtor são outros objetivos.
  const relevantes = ['ana', 'bia', 'caio'];
  const pessoas = [
    { id: 'ana', nivel: 10, preco: 60000, nota: 2 },
    { id: 'bia', nivel: 9, preco: 50000, nota: 3 },
    { id: 'caio', nivel: 8, preco: 40000, nota: 4 },
    { id: 'davi', nivel: 4, preco: 10000, nota: 5 },
    { id: 'eva', nivel: 3, preco: 12000, nota: 5 },
    { id: 'fabio', nivel: 2, preco: 8000, nota: 5 },
  ].map((f) => ({
    ...profissionaisDemo[0]!,
    id: f.id,
    nome: f.id,
    email: `${f.id}@example.com`,
    competencias: { direcao: f.nivel },
    precoMinimo: f.preco,
    precoMedio: f.preco,
    precoMaximo: f.preco,
    historico: [],
    avaliacoes: [
      {
        produtorId: projetoDemo.produtorId,
        genero: 'drama',
        nota: f.nota,
        comentario: '',
        data: '2026-01-01',
      },
    ],
  }));
  return [
    { tecnico: 1, historico: 3 },
    { tecnico: 4, historico: 1 },
  ].flatMap((parametros) =>
    (['cosseno', 'colaborativa', 'orcamento'] as const).map((nome) => {
      const ranking = estrategia(nome)
        .recomendar({ ...projetoDemo, parametros }, pessoas)
        .get('DIRETOR')!;
      const primeiros = ranking.slice(0, 3).map((c) => c.profissional.id);
      return {
        estrategia: nome,
        parametros,
        primeiros,
        relevantes,
        precisao: precisaoEmK(primeiros, relevantes, 3),
      };
    }),
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  console.log(
    JSON.stringify(
      {
        metrica: 'precision@3',
        natureza: 'Exemplo sintético rotulado; não estima qualidade em produção.',
        resultados: avaliar(),
      },
      null,
      2,
    ),
  );
}
