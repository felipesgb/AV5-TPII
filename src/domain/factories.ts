import { randomUUID } from 'node:crypto';
import { ErroDominio, Projeto, Profissional } from './model.ts';
import type { DadosProjeto, Equipe } from './model.ts';
import type { RecomendacaoStrategy } from './strategies.ts';
import { RecomendadorBase } from './decorators.ts';
import type { Observador } from '../application/events.ts';
import type { EntregarNotificacao } from './notifications.ts';
import { NotificadorAnimacao, NotificadorDocumentario, NotificadorPublicitario, NotificadorPadrao } from './notifications.ts';
import { ProjetoAnimacao, ProjetoDocumentario, ProjetoPublicitario, RegistroPrototipos, equipeVazia } from './projects.ts';
import { GeradorRelatorio } from './visitors.ts';
import {
  ValidadorAnimacao, ValidadorDocumentario, ValidadorPublicitario, ValidadorPadrao,
  RecomendadorAnimacao, RecomendadorDocumentario, RecomendadorPublicitario,
  RelatorioAnimacao, RelatorioDocumentario, RelatorioPublicitario,
} from './family-products.ts';
import type { ValidadorProjeto } from './family-products.ts';

// Abstract Factory: o cliente conhece os contratos, não os produtos concretos.
export interface FabricaProjeto {
  readonly tipo: string;
  criarProjeto(dados: DadosProjeto, equipe?: Equipe, profissionais?: Profissional[]): Projeto;
  criarValidador(): ValidadorProjeto;
  criarRecomendador(base?: RecomendacaoStrategy): RecomendacaoStrategy;
  criarNotificador(entregar: EntregarNotificacao): Observador;
  criarRelatorio(): GeradorRelatorio;
}

export abstract class FabricaPrototipo implements FabricaProjeto {
  abstract readonly tipo: string;
  private prototipo: Projeto;
  constructor(prototipo: Projeto) { this.prototipo = prototipo.clonar(); }
  criarProjeto(dados: DadosProjeto, equipe = equipeVazia(), profissionais: Profissional[] = []): Projeto {
    if (dados.tipo !== undefined && dados.tipo !== this.tipo)
      throw new ErroDominio(`Fábrica ${this.tipo} não cria projetos ${dados.tipo}.`);
    const p = this.prototipo.clonar();
    p.dados = { ...p.dados, ...structuredClone(dados), tipo: this.tipo,
      especificacoes: { ...p.dados.especificacoes, ...structuredClone(dados.especificacoes ?? {}) },
      restricoes: { ...p.dados.restricoes, ...structuredClone(dados.restricoes ?? {}) },
    };
    p.equipe = structuredClone(equipe);
    p.profissionais = profissionais.map((f) => new Profissional(structuredClone(f.dados)));
    return p;
  }
  abstract criarValidador(): ValidadorProjeto;
  abstract criarRecomendador(base?: RecomendacaoStrategy): RecomendacaoStrategy;
  abstract criarNotificador(entregar: EntregarNotificacao): Observador;
  criarRelatorio(): GeradorRelatorio { return new GeradorRelatorio(); }
}

export function dadosModelo(tipo: string): DadosProjeto {
  return { id: randomUUID(), produtorId: randomUUID(), tipo, genero: tipo,
    duracao: 1, orcamento: 200000, inicio: '2027-01-01', prazo: '2027-02-01',
    captacao: 'ficcao', localizacao: 'São Paulo', estrategia: 'cosseno',
    parametros: { tecnico: 3, historico: 1 },
    requisitos: [{ papel: 'DIRETOR', peso: 1, competencias: { direcao: 10 } }],
  };
}
function modeloDocumentario(): ProjetoDocumentario {
  return new ProjetoDocumentario({ ...dadosModelo('documentario'), captacao: 'documentario',
    especificacoes: { tema: 'Memórias locais', entrevistados: [] },
    requisitos: [
      { papel: 'DIRETOR', peso: 2, competencias: { direcao: 10, pesquisa: 10 } },
      { papel: 'EDITOR', peso: 1, competencias: { edicao: 10 } },
    ],
  }, equipeVazia(), []);
}
function modeloAnimacao(): ProjetoAnimacao {
  return new ProjetoAnimacao({ ...dadosModelo('animacao'), captacao: 'animacao',
    especificacoes: { tecnica: '3D', software: 'blender', framesPorSegundo: 24, segundosRenderPorFrame: 2 },
    requisitos: [
      { papel: 'ANIMADOR', peso: 2, competencias: { animacao_3d: 10 } },
      { papel: 'MODELADOR_3D', peso: 1, competencias: { modelagem_3d: 10 } },
    ],
  }, equipeVazia(), []);
}
function modeloPublicitario(): ProjetoPublicitario {
  return new ProjetoPublicitario({ ...dadosModelo('publicitario'),
    especificacoes: { marca: 'Marca demonstrativa', publicoAlvo: 'Público geral', duracaoMaxima: 3 },
    requisitos: [
      { papel: 'DIRETOR_ARTE', peso: 2, competencias: { publicidade: 10 } },
      { papel: 'REDATOR', peso: 1, competencias: { storytelling: 10 } },
    ],
  }, equipeVazia(), []);
}
export class FabricaDocumentario extends FabricaPrototipo {
  readonly tipo = 'documentario';
  constructor(prototipo: ProjetoDocumentario = modeloDocumentario()) { super(prototipo); }
  criarValidador() { return new ValidadorDocumentario(); }
  criarRecomendador(base?: RecomendacaoStrategy) { return new RecomendadorDocumentario(base); }
  criarNotificador(entregar: EntregarNotificacao) { return new NotificadorDocumentario(entregar); }
  override criarRelatorio() { return new RelatorioDocumentario(); }
}
export class FabricaAnimacao extends FabricaPrototipo {
  readonly tipo = 'animacao';
  constructor(prototipo: ProjetoAnimacao = modeloAnimacao()) { super(prototipo); }
  criarValidador() { return new ValidadorAnimacao(); }
  criarRecomendador(base?: RecomendacaoStrategy) { return new RecomendadorAnimacao(base); }
  criarNotificador(entregar: EntregarNotificacao) { return new NotificadorAnimacao(entregar); }
  override criarRelatorio() { return new RelatorioAnimacao(); }
}
export class FabricaPublicitario extends FabricaPrototipo {
  readonly tipo = 'publicitario';
  constructor(prototipo: ProjetoPublicitario = modeloPublicitario()) { super(prototipo); }
  criarValidador() { return new ValidadorPublicitario(); }
  criarRecomendador(base?: RecomendacaoStrategy) { return new RecomendadorPublicitario(base); }
  criarNotificador(entregar: EntregarNotificacao) { return new NotificadorPublicitario(entregar); }
  override criarRelatorio() { return new RelatorioPublicitario(); }
}

// Adaptador do contrato da ATVI, sem regras novas impostas a cadastros antigos.
export class FabricaPadrao implements FabricaProjeto {
  readonly tipo: string = 'padrao';
  criarProjeto(dados: DadosProjeto, equipe = equipeVazia(), profissionais: Profissional[] = []): Projeto {
    return new Projeto(dados, equipe, profissionais).clonar();
  }
  criarValidador() { return new ValidadorPadrao(); }
  criarRecomendador(base?: RecomendacaoStrategy): RecomendacaoStrategy {
    return base ?? new RecomendadorBase();
  }
  criarNotificador(entregar: EntregarNotificacao): Observador { return new NotificadorPadrao(entregar); }
  criarRelatorio() { return new GeradorRelatorio(); }
}
export class RegistroFabricas {
  private fabricas = new Map<string, FabricaProjeto>();
  constructor(fabricas: FabricaProjeto[] = [new FabricaPadrao(), new FabricaDocumentario(), new FabricaAnimacao(), new FabricaPublicitario()]) {
    for (const fabrica of fabricas) this.registrar(fabrica);
  }
  registrar(fabrica: FabricaProjeto): void {
    if (!fabrica.tipo.trim() || this.fabricas.has(fabrica.tipo)) throw new ErroDominio('Tipo de fábrica vazio ou duplicado.');
    this.fabricas.set(fabrica.tipo, fabrica);
  }
  obter(tipo = 'padrao'): FabricaProjeto {
    const fabrica = this.fabricas.get(tipo);
    if (!fabrica) throw new ErroDominio(`Tipo de projeto não suportado: ${tipo}.`);
    return fabrica;
  }
}

export function criarModelosPadrao(): RegistroPrototipos {
  const modelos = new RegistroPrototipos();
  for (const projeto of [modeloDocumentario(), modeloAnimacao(), modeloPublicitario()])
    modelos.registrar(projeto.dados.tipo!, projeto);
  return modelos;
}
