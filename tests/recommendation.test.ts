import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adequacao, estrategia } from '../src/domain/strategies.ts';
import { comporEquipe } from '../src/domain/allocation.ts';
import { PAPEIS } from '../src/domain/model.ts';
import type { Candidato, MembroEquipe, Papel } from '../src/domain/model.ts';
import { profissional, projeto } from './fixtures.ts';
import { avaliar, precisaoEmK } from '../scripts/evaluate.ts';

test('competência mede nível atendido e não penaliza habilidades adicionais', () => {
  assert.equal(adequacao({ direcao: 10 }, { direcao: 1 }), 0.1);
  assert.equal(adequacao({ direcao: 10 }, { direcao: 10, extra: 10 }), 1);
  assert.equal(adequacao({ direcao: 10 }, { direcao: 20 }), 1);
  assert.equal(adequacao({ direcao: 10 }, { edicao: 10 }), 0);
  assert.equal(adequacao({}, {}), 0);
  assert.ok(adequacao({ a: 10, b: 10 }, { a: 10 }) < 0.5);
});

test('gênero e papel do histórico mudam a pontuação sem substituir competência', () => {
  const p = projeto(),
    bom = profissional({
      id: 'bom',
      historico: [{ projetoId: '1', genero: 'DRAMA', papel: 'DIRETOR' }],
    });
  const outro = profissional({
    id: 'outro',
    historico: [{ projetoId: '2', genero: 'comedia', papel: 'DIRETOR' }],
  });
  for (const nome of ['cosseno', 'colaborativa', 'orcamento'] as const) {
    const ranking = estrategia(nome).recomendar(p, [outro, bom]).get('DIRETOR')!;
    assert.equal(ranking[0]!.profissional.id, 'bom');
    assert.ok(ranking[0]!.nota > ranking[1]!.nota);
  }
  const semPeso = { ...p, parametros: { tecnico: 1, historico: 0 } };
  const ranking = estrategia('cosseno').recomendar(semPeso, [outro, bom]).get('DIRETOR')!;
  assert.equal(ranking[0]!.nota, ranking[1]!.nota);
  const outroPapel = {
    ...outro,
    historico: [{ projetoId: '2', genero: 'comedia', papel: 'EDITOR' as const }],
  };
  assert.equal(estrategia('cosseno').recomendar(p, [outroPapel]).get('DIRETOR')![0]!.nota, 1);
});

test('alocação encontra equipe que a escolha do primeiro candidato impediria', () => {
  const versatil = profissional({
    id: 'versatil',
    papeis: ['DIRETOR', 'EDITOR'],
    competencias: { direcao: 10, edicao: 10 },
  });
  const diretor = profissional({ id: 'diretor', competencias: { direcao: 8 } });
  const p = projeto({ orcamento: 100000 });
  const ranking = estrategia('cosseno').recomendar(p, [versatil, diretor]);
  const membros = comporEquipe(p, ranking, []);
  assert.equal(membros.length, 2);
  assert.equal(membros.find((m) => m.papel === 'EDITOR')!.profissionalId, 'versatil');
  assert.equal(membros.find((m) => m.papel === 'DIRETOR')!.profissionalId, 'diretor');
  const fixo: MembroEquipe = { ...membros[1]!, aceitoProdutor: true, aceitoProfissional: true };
  assert.equal(
    comporEquipe(p, ranking, [fixo]).find((m) => m.papel === fixo.papel),
    fixo,
  );
});

test('viabilidade e prioridade de papéis coincidem com busca exaustiva em 150 catálogos', () => {
  let seed = 491;
  const sorteio = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % n;
  };
  for (let caso = 0; caso < 150; caso++) {
    const requisitos = PAPEIS.slice(0, 1 + sorteio(6)).map((papel) => ({
      papel,
      peso: 1 + sorteio(5),
      competencias: { tecnica: 10 },
    }));
    const p = projeto({ requisitos, orcamento: 1 + sorteio(100) });
    const pessoas = Array.from({ length: 1 + sorteio(7) }, (_, i) =>
      profissional({ id: String(i) }),
    );
    const ranking = new Map<Papel, Candidato[]>(
      requisitos.map((r) => [
        r.papel,
        pessoas
          .filter(() => sorteio(3) > 0)
          .map((f) => ({ profissional: f, nota: sorteio(100) / 100, custo: 1 + sorteio(40) })),
      ]),
    );
    let quantidade = 0,
      peso = 0;
    const explorar = (indice: number, ids: Set<string>, custo: number, importancia: number) => {
      if (custo > p.orcamento) return;
      if (indice === requisitos.length) {
        if (ids.size > quantidade || (ids.size === quantidade && importancia > peso)) {
          quantidade = ids.size;
          peso = importancia;
        }
        return;
      }
      const r = requisitos[indice]!;
      explorar(indice + 1, ids, custo, importancia);
      for (const c of ranking.get(r.papel)!)
        if (!ids.has(c.profissional.id)) {
          explorar(
            indice + 1,
            new Set([...ids, c.profissional.id]),
            custo + c.custo,
            importancia + r.peso,
          );
        }
    };
    explorar(0, new Set(), 0, 0);
    const equipe = comporEquipe(p, ranking, []);
    assert.equal(equipe.length, quantidade, `catálogo ${caso}`);
    assert.equal(new Set(equipe.map((m) => m.profissionalId)).size, equipe.length);
    assert.equal(
      equipe.reduce((s, m) => s + requisitos.find((r) => r.papel === m.papel)!.peso, 0),
      peso,
    );
    assert.ok(equipe.reduce((s, m) => s + m.custo, 0) <= p.orcamento);
  }
});

test('precision@k usa rótulos independentes, penaliza posições ausentes e permite comparar parâmetros', () => {
  assert.equal(precisaoEmK(['a', 'b', 'c'], ['a', 'c'], 3), 2 / 3);
  assert.equal(precisaoEmK(['a', 'a'], ['a'], 3), 1 / 3);
  assert.equal(precisaoEmK([], [], 3), 0);
  assert.throws(() => precisaoEmK([], [], 0));
  const resultados = avaliar();
  assert.equal(resultados.length, 6);
  assert.ok(resultados.every((r) => r.precisao >= 0 && r.precisao <= 1));
  assert.ok(new Set(resultados.map((r) => r.precisao)).size > 1);
});
