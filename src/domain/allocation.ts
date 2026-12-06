import type { Candidato, DadosProjeto, MembroEquipe, Papel, Requisito } from './model.ts';

interface Combinacao {
  membros: MembroEquipe[];
  custo: number;
  qualidade: number;
  objetivo: number;
}

// Para n papéis, basta manter os n melhores nomes de cada papel para um
// objetivo aditivo: no máximo n-1 desses nomes estarão usados em outros papéis.
function resolver(
  requisitos: Requisito[],
  ranking: Map<Papel, Candidato[]>,
  objetivo: (c: Candidato, r: Requisito) => number,
): Combinacao[] {
  const pessoas = new Map<string, { indice: number; candidato: Candidato; valor: number }[]>();
  requisitos.forEach((r, indice) => {
    const melhores: { indice: number; candidato: Candidato; valor: number }[] = [];
    for (const candidato of ranking.get(r.papel) ?? []) {
      const opcao = { indice, candidato, valor: objetivo(candidato, r) };
      const posicao = melhores.findIndex(
        (atual) =>
          opcao.valor > atual.valor ||
          (opcao.valor === atual.valor &&
            (candidato.custo < atual.candidato.custo ||
              (candidato.custo === atual.candidato.custo &&
                candidato.profissional.id < atual.candidato.profissional.id))),
      );
      if (posicao >= 0) melhores.splice(posicao, 0, opcao);
      else if (melhores.length < requisitos.length) melhores.push(opcao);
      if (melhores.length > requisitos.length) melhores.pop();
    }
    for (const opcao of melhores) {
      const id = opcao.candidato.profissional.id;
      const opcoes = pessoas.get(id) ?? [];
      opcoes.push(opcao);
      pessoas.set(id, opcoes);
    }
  });
  let estados = new Map<number, Combinacao>([
    [0, { membros: [], custo: 0, qualidade: 0, objetivo: 0 }],
  ]);
  for (const opcoes of pessoas.values()) {
    const seguintes = new Map(estados);
    for (const [mascara, estado] of estados)
      for (const { indice, candidato: c, valor } of opcoes) {
        if (mascara & (1 << indice)) continue;
        const destino = mascara | (1 << indice);
        const anterior = seguintes.get(destino);
        const novoObjetivo = estado.objetivo + valor,
          custo = estado.custo + c.custo;
        if (
          anterior &&
          (anterior.objetivo > novoObjetivo ||
            (anterior.objetivo === novoObjetivo && anterior.custo <= custo))
        )
          continue;
        const r = requisitos[indice]!;
        seguintes.set(destino, {
          objetivo: novoObjetivo,
          custo,
          qualidade: estado.qualidade + c.nota * r.peso,
          membros: [
            ...estado.membros,
            {
              papel: r.papel,
              profissionalId: c.profissional.id,
              custo: c.custo,
              nota: c.nota,
              aceitoProdutor: false,
              aceitoProfissional: false,
            },
          ],
        });
      }
    estados = seguintes;
  }
  return [...estados.values()];
}

export function comporEquipe(
  projeto: DadosProjeto,
  ranking: Map<Papel, Candidato[]>,
  fixos: MembroEquipe[],
): MembroEquipe[] {
  const requisitos = projeto.requisitos.filter((r) => !fixos.some((m) => m.papel === r.papel));
  const idsFixos = new Set(fixos.map((m) => m.profissionalId));
  const livres = new Map(
    [...ranking].map(([papel, candidatos]) => [
      papel,
      candidatos.filter((c) => !idsFixos.has(c.profissional.id)),
    ]),
  );
  const saldo = projeto.orcamento - fixos.reduce((s, m) => s + m.custo, 0);
  const importancia = (e: Combinacao) =>
    e.membros.reduce((s, m) => s + requisitos.find((r) => r.papel === m.papel)!.peso, 0);
  const comparar = (a: Combinacao, b: Combinacao) =>
    b.membros.length - a.membros.length ||
    importancia(b) - importancia(a) ||
    b.qualidade - a.qualidade ||
    a.custo - b.custo;
  // O custo mínimo por conjunto de papéis garante a viabilidade, mesmo quando
  // a busca por qualidade não encontra a melhor pontuação sob o orçamento.
  let alternativas = resolver(requisitos, livres, (c) => -c.custo);
  const pesoTotal = requisitos.reduce((s, r) => s + r.peso, 0) || 1;
  for (const penalidade of [0, 0.25, 1, 4]) {
    const tentativa = resolver(
      requisitos,
      livres,
      (c, r) => (c.nota * r.peso) / pesoTotal - (penalidade * c.custo) / Math.max(1, saldo),
    );
    alternativas.push(...tentativa);
    if (
      penalidade === 0 &&
      tentativa.some((e) => e.membros.length === requisitos.length && e.custo <= saldo)
    )
      break;
  }
  alternativas = alternativas.filter((e) => e.custo <= saldo).sort(comparar);
  return [...fixos, ...alternativas[0]!.membros];
}
