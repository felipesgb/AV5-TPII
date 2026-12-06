import { servicoDoProjeto } from './services.ts';
import { comporEquipe } from './allocation.ts';
import { randomUUID } from 'node:crypto';
import { ErroDominio, Profissional } from './model.ts';
import { FabricaPadrao } from './factories.ts';
import type { FabricaProjeto } from './factories.ts';
import type {
  Candidato,
  DadosProfissional,
  DadosProjeto,
  Equipe,
  MembroEquipe,
  Papel,
} from './model.ts';
import type { RecomendacaoStrategy } from './strategies.ts';

export abstract class OrquestradorEquipe {
  protected fabrica: FabricaProjeto;
  // Propriedade não gravável: subclasses implementam as etapas, não substituem o fluxo.
  readonly orquestrar!: (
    p: DadosProjeto,
    profissionais: DadosProfissional[],
    estrategia?: RecomendacaoStrategy,
    fixos?: MembroEquipe[],
    excluidos?: Partial<Record<Papel, string[]>>,
    papeisAlvo?: Papel[],
  ) => Equipe;
  constructor(fabrica: FabricaProjeto = new FabricaPadrao(), decorar: (base: RecomendacaoStrategy) => RecomendacaoStrategy = base => base) {
    this.fabrica = fabrica;
    Object.defineProperty(this, 'orquestrar', {
      writable: false,
      configurable: false,
      value: (
        p: DadosProjeto,
        profissionais: DadosProfissional[],
        estrategia?: RecomendacaoStrategy,
        fixos: MembroEquipe[] = [],
        excluidos: Partial<Record<Papel, string[]>> = {},
        papeisAlvo?: Papel[],
      ) => {
        p = this.fabrica.criarProjeto(p).dados;
        this.validarRestricoes(p);
        // Valida o projeto completo; apenas a composição fica limitada aos papéis-alvo.
        if (papeisAlvo) p = { ...p, requisitos: p.requisitos.filter(
          (r) => papeisAlvo.includes(r.papel) || fixos.some((m) => m.papel === r.papel),
        ) };
        const normalizados = this.normalizarDados(p, profissionais);
        const base = decorar(this.fabrica.criarRecomendador(estrategia));
        // A família avalia o projeto completo antes da distribuição recursiva dos papéis.
        const calculado = base.recomendar(p, normalizados);
        const ranking = servicoDoProjeto(p).recomendar(p, normalizados, {
          recomendar: (parte) => new Map(parte.requisitos.map(r => [r.papel, calculado.get(r.papel) ?? []])),
        });
        for (const [papel, candidatos] of ranking)
          ranking.set(
            papel,
            candidatos.filter((c) => !excluidos[papel]?.includes(c.profissional.id)),
          );
        return this.posProcessar(p, ranking, fixos);
      },
    });
  }
  protected abstract validarRestricoes(p: DadosProjeto): void;
  protected abstract normalizarDados(
    p: DadosProjeto,
    profissionais: DadosProfissional[],
  ): DadosProfissional[];
  protected abstract posProcessar(
    p: DadosProjeto,
    ranking: Map<Papel, Candidato[]>,
    fixos: MembroEquipe[],
  ): Equipe;
}
export class OrquestradorPadrao extends OrquestradorEquipe {
  protected validarRestricoes(p: DadosProjeto): void {
    this.fabrica.criarValidador().validarDados(p);
  }
  protected normalizarDados(
    p: DadosProjeto,
    profissionais: DadosProfissional[],
  ): DadosProfissional[] {
    const local = p.localizacao.trim().toLocaleLowerCase('pt-BR');
    const validador = this.fabrica.criarValidador();
    return profissionais.filter(
      (f) =>
        f.ativo && new Profissional(f).aceitar(validador).length === 0 &&
        f.disponivelDe <= p.inicio &&
        f.disponivelAte >= p.prazo &&
        (f.remoto || f.localizacao.trim().toLocaleLowerCase('pt-BR') === local),
    );
  }
  protected posProcessar(
    p: DadosProjeto,
    ranking: Map<Papel, Candidato[]>,
    fixos: MembroEquipe[],
  ): Equipe {
    const custoFixo = fixos.reduce((s, m) => s + m.custo, 0);
    if (custoFixo > p.orcamento)
      throw new ErroDominio('As escolhas fixas excedem o orçamento. Reavalie a equipe inteira.');
    const membros = comporEquipe(p, ranking, fixos);
    return {
      id: randomUUID(),
      dataFormacao: null,
      status: membros.length === p.requisitos.length ? 'SUGERIDA' : 'PARCIAL',
      membros,
    };
  }
}
