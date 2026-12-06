import { servicoDoProjeto, normalizarServicos } from './services.ts';
import type { ServicoProjeto, DadosServico } from './services.ts';
import type { NomeDecorator } from './decorators.ts';
import { randomUUID } from 'node:crypto';

export const PAPEIS = [
  'DIRETOR',
  'DIRETOR_FOTOGRAFIA',
  'SONOPLASTA',
  'EDITOR',
  'ROTEIRISTA',
  'EFEITOS_VISUAIS',
  'ANIMADOR',
  'MODELADOR_3D',
  'DIRETOR_ARTE',
  'REDATOR',
] as const;
export type Papel = (typeof PAPEIS)[number];
export type Algoritmo = 'cosseno' | 'colaborativa' | 'orcamento';
export type Vetor = Record<string, number>;
export interface Competencia {
  nome: string;
  nivel: number;
}
export interface Avaliacao {
  produtorId: string;
  genero: string;
  nota: number;
  comentario: string;
  data: string;
}
export interface Historico {
  projetoId: string;
  genero: string;
  papel: Papel;
}
export interface DadosProfissional {
  id: string;
  nome: string;
  email: string;
  papeis: Papel[];
  competencias: Vetor;
  precoMinimo: number;
  precoMedio: number;
  precoMaximo: number;
  disponivelDe: string;
  disponivelAte: string;
  localizacao: string;
  remoto: boolean;
  ativo: boolean;
  avaliacoes: Avaliacao[];
  historico: Historico[];
}
export interface Requisito {
  papel: Papel;
  peso: number;
  competencias: Vetor;
}
export interface DadosProjeto {
  // Ausência do tipo mantém o contrato da ATVI. Novas famílias são registráveis.
  tipo?: string;
  especificacoes?: EspecificacoesProjeto;
  restricoes?: RestricoesProjeto;
  id: string;
  produtorId: string;
  genero: string;
  duracao: number;
  orcamento: number;
  inicio: string;
  prazo: string;
  captacao: 'documentario' | 'ficcao' | 'animacao';
  localizacao: string;
  servicoPrincipal?: DadosServico | null;
  decoradores?: NomeDecorator[];
  requisitos: Requisito[];
  estrategia: Algoritmo;
  parametros: { tecnico: number; historico: number };
}
export interface EspecificacoesProjeto {
  tema?: string;
  entrevistados?: string[];
  tecnica?: '2D' | '3D';
  software?: string;
  framesPorSegundo?: number;
  segundosRenderPorFrame?: number;
  marca?: string;
  publicoAlvo?: string;
  duracaoMaxima?: number;
}
export interface RestricoesProjeto {
  competenciasObrigatorias?: Vetor;
}
export interface Candidato {
  profissional: DadosProfissional;
  nota: number;
  custo: number;
}
export interface MembroEquipe {
  papel: Papel;
  profissionalId: string;
  custo: number;
  nota: number;
  aceitoProdutor: boolean;
  aceitoProfissional: boolean;
}
export interface Equipe {
  id: string;
  dataFormacao: string | null;
  status: 'PARCIAL' | 'SUGERIDA' | 'CONFIRMADA';
  membros: MembroEquipe[];
}
export interface Convite {
  id: string;
  projetoId: string;
  profissionalId: string;
  papel: Papel;
  versao: number;
  status: 'PENDENTE' | 'ACEITO' | 'RECUSADO' | 'CANCELADO';
}
export interface Recomendacao {
  projeto: DadosProjeto;
  equipe: Equipe;
  convites: Convite[];
  versao: number;
  excluidos: Partial<Record<Papel, string[]>>;
  avisos: string[];
}
export interface EventoRecomendacao {
  id: string;
  tipo: string;
  origem: string;
  data: string;
  dados: { projetoId?: string; atorId: string; destinatarios: string[]; [key: string]: unknown };
}
export const evento = (tipo: string, dados: EventoRecomendacao['dados']): EventoRecomendacao => ({
  id: randomUUID(),
  tipo,
  dados,
  origem: 'cinebridge',
  data: new Date().toISOString(),
});
export class ErroDominio extends Error {
  status: number;
  constructor(mensagem: string, status = 422) {
    super(mensagem);
    this.status = status;
  }
}
export interface VisitanteProjeto<T> {
  visitarProjeto(projeto: Projeto): T;
  visitarProfissional(profissional: Profissional): T;
}
export class Profissional {
  dados: DadosProfissional;
  constructor(dados: DadosProfissional) {
    this.dados = dados;
  }
  aceitar<T>(visitante: VisitanteProjeto<T>): T {
    return visitante.visitarProfissional(this);
  }
}
export class Projeto {
  dados: DadosProjeto;
  private servicoAtual?: { chave: string; servico: ServicoProjeto };
  equipe: Equipe;
  profissionais: Profissional[];
  constructor(dados: DadosProjeto, equipe: Equipe, profissionais: Profissional[]) {
    this.dados = dados;
    this.equipe = equipe;
    this.profissionais = profissionais;
  }
  get servicoPrincipal(): ServicoProjeto {
    const chave = JSON.stringify(this.dados.servicoPrincipal ?? this.dados.requisitos);
    if (!this.servicoAtual || this.servicoAtual.chave !== chave)
      this.servicoAtual = { chave, servico: servicoDoProjeto(this.dados) };
    return this.servicoAtual.servico;
  }
  set servicoPrincipal(servico: ServicoProjeto) {
    servico.validar();
    this.dados.servicoPrincipal = servico.serializar();
    this.dados.requisitos = servico.requisitos();
    this.servicoAtual = { chave: JSON.stringify(this.dados.servicoPrincipal), servico };
  }
  protected copiarDados(): DadosProjeto {
    return structuredClone(this.dados.servicoPrincipal ? { ...this.dados,
      servicoPrincipal: this.servicoPrincipal.serializar(), requisitos: this.servicoPrincipal.requisitos(),
    } : this.dados);
  }
  calcularCustoTotal(): number { return this.servicoPrincipal.calcularCusto(); }
  aceitar<T>(visitante: VisitanteProjeto<T>): T {
    return visitante.visitarProjeto(this);
  }
  clonar(): Projeto {
    return new Projeto(
      this.copiarDados(),
      structuredClone(this.equipe),
      this.profissionais.map((p) => new Profissional(structuredClone(p.dados))),
    );
  }
}
export function validarProjeto(p: DadosProjeto): void {
  if (p.servicoPrincipal) normalizarServicos(p);
  if (
    !p.requisitos.length || p.requisitos.length > PAPEIS.length ||
    p.requisitos.some((r) => !PAPEIS.includes(r.papel) || !Number.isFinite(r.peso) || r.peso <= 0) ||
    new Set(p.requisitos.map((r) => r.papel)).size !== p.requisitos.length
  )
    throw new ErroDominio('Informe papéis obrigatórios sem repetição.');
  if (!Number.isSafeInteger(p.orcamento) || p.orcamento <= 0 || p.inicio > p.prazo)
    throw new ErroDominio('Orçamento ou cronograma inválido.');
  if (
    p.parametros.tecnico < 0 ||
    p.parametros.historico < 0 ||
    p.parametros.tecnico + p.parametros.historico <= 0
  )
    throw new ErroDominio('Os pesos do algoritmo precisam ter soma positiva.');
}
export function validarProfissional(p: DadosProfissional): void {
  if (
    p.precoMinimo > p.precoMedio ||
    p.precoMedio > p.precoMaximo ||
    p.disponivelDe > p.disponivelAte
  )
    throw new ErroDominio('Faixa de preço ou disponibilidade inválida.');
}
