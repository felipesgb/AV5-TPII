import { ErroDominio, validarProjeto } from './model.ts';
import type { DadosProjeto, DadosProfissional, Projeto, Papel, Vetor } from './model.ts';
import { ValidadorConsistencia, GeradorRelatorio } from './visitors.ts';
import { adequacao } from './strategies.ts';
import { RecomendadorBase } from './decorators.ts';
import type { RecomendacaoStrategy } from './strategies.ts';

export interface ValidadorProjeto extends ValidadorConsistencia {
  validarDados(dados: DadosProjeto): void;
}
export class ValidadorPadrao extends ValidadorConsistencia implements ValidadorProjeto {
  validarDados(p: DadosProjeto): void { validarProjeto(p); }
}
export abstract class ValidadorFamilia extends ValidadorPadrao {
  abstract readonly tipo: string;
  protected abstract readonly papeisEssenciais: readonly Papel[];
  protected abstract errosEspecificos(p: DadosProjeto): string[];
  override validarDados(p: DadosProjeto): void {
    super.validarDados(p);
    if (p.tipo !== this.tipo) throw new ErroDominio(`Família incompatível: esperado ${this.tipo}.`);
    const erros = this.errosEspecificos(p);
    if (!p.requisitos.some((r) => this.papeisEssenciais.includes(r.papel)))
      erros.push(`Projeto ${this.tipo} exige pelo menos um destes papéis: ${this.papeisEssenciais.join(', ')}.`);
    const competencias = p.restricoes?.competenciasObrigatorias ?? {};
    if (Object.entries(competencias).some(([nome, nivel]) => !nome.trim() || !Number.isFinite(nivel) || nivel < 0 || nivel > 10))
      erros.push('Competências obrigatórias devem estar entre 0 e 10.');
    if (erros.length) throw new ErroDominio(erros.join(' '));
  }
  override visitarProjeto(p: Projeto): string[] {
    const erros = super.visitarProjeto(p);
    try { this.validarDados(p.dados); } catch (e) { erros.push((e as Error).message); }
    for (const f of p.profissionais)
      if (p.equipe.membros.some((m) => m.profissionalId === f.dados.id) && !atendeRestricoes(p.dados, f.dados))
        erros.push(`Competências obrigatórias não atendidas: ${f.dados.id}.`);
    return [...new Set(erros)];
  }
}
export class ValidadorDocumentario extends ValidadorFamilia {
  readonly tipo = 'documentario';
  protected readonly papeisEssenciais: readonly Papel[] = ['EDITOR'];
  protected errosEspecificos(p: DadosProjeto): string[] {
    const e = p.especificacoes;
    const erros: string[] = [];
    if (!e?.tema?.trim()) erros.push('Documentário exige tema.');
    if (!Array.isArray(e?.entrevistados) || e.entrevistados.some((nome) => !nome.trim()))
      erros.push('Documentário exige lista de entrevistados com nomes válidos (pode ser vazia).');
    if (p.captacao !== 'documentario') erros.push('Documentário exige captação documentario.');
    return erros;
  }
}
export class ValidadorAnimacao extends ValidadorFamilia {
  readonly tipo = 'animacao';
  protected readonly papeisEssenciais: readonly Papel[] = ['ANIMADOR', 'EFEITOS_VISUAIS'];
  protected errosEspecificos(p: DadosProjeto): string[] {
    const e = p.especificacoes;
    const erros: string[] = [];
    if (!e || !['2D', '3D'].includes(e.tecnica ?? '') || !e.software?.trim())
      erros.push('Animação exige técnica 2D/3D e software.');
    if (!Number.isInteger(e?.framesPorSegundo) || e!.framesPorSegundo! < 1 || e!.framesPorSegundo! > 120)
      erros.push('Frames por segundo devem estar entre 1 e 120.');
    if (!Number.isFinite(e?.segundosRenderPorFrame) || e!.segundosRenderPorFrame! <= 0)
      erros.push('Informe tempo de renderização por frame positivo.');
    if (p.captacao !== 'animacao') erros.push('Animação exige captação animacao.');
    return erros;
  }
}
export class ValidadorPublicitario extends ValidadorFamilia {
  readonly tipo = 'publicitario';
  protected readonly papeisEssenciais: readonly Papel[] = ['REDATOR', 'DIRETOR_ARTE'];
  protected errosEspecificos(p: DadosProjeto): string[] {
    const e = p.especificacoes;
    const erros: string[] = [];
    if (!e?.marca?.trim() || !e.publicoAlvo?.trim()) erros.push('Publicidade exige marca e público-alvo.');
    if (!Number.isFinite(e?.duracaoMaxima) || e!.duracaoMaxima! <= 0 || p.duracao > e!.duracaoMaxima!)
      erros.push('Duração publicitária excede o limite ou limite é inválido.');
    return erros;
  }
}

export function atendeRestricoes(p: DadosProjeto, f: DadosProfissional): boolean {
  return Object.entries(p.restricoes?.competenciasObrigatorias ?? {}).every(
    ([nome, nivel]) => Object.hasOwn(f.competencias, nome) && f.competencias[nome]! >= nivel,
  );
}

abstract class RecomendadorFamilia implements RecomendacaoStrategy {
  private base?: RecomendacaoStrategy;
  constructor(base?: RecomendacaoStrategy) { this.base = base; }
  protected abstract competencias(p: DadosProjeto): Vetor;
  recomendar(p: DadosProjeto, profissionais: DadosProfissional[]) {
    const ranking = (this.base ?? new RecomendadorBase()).recomendar(
      p, profissionais.filter((f) => atendeRestricoes(p, f)),
    );
    const preferidas = this.competencias(p);
    for (const candidatos of ranking.values()) {
      for (const c of candidatos) c.nota = 0.8 * c.nota + 0.2 * adequacao(preferidas, c.profissional.competencias);
      candidatos.sort((a, b) => b.nota - a.nota || a.custo - b.custo || a.profissional.id.localeCompare(b.profissional.id));
    }
    return ranking;
  }
}
export class RecomendadorDocumentario extends RecomendadorFamilia {
  protected competencias(): Vetor { return { pesquisa: 10, entrevista: 10 }; }
}
export class RecomendadorAnimacao extends RecomendadorFamilia {
  protected competencias(p: DadosProjeto): Vetor {
    return { [p.especificacoes?.tecnica === '3D' ? 'modelagem_3d' : 'animacao_2d']: 10,
      [p.especificacoes?.software?.trim().toLowerCase() ?? 'blender']: 10 };
  }
}
export class RecomendadorPublicitario extends RecomendadorFamilia {
  protected competencias(): Vetor { return { publicidade: 10, storytelling: 10 }; }
}

export class RelatorioAnimacao extends GeradorRelatorio {
  override visitarProjeto(p: Projeto): string {
    const e = p.dados.especificacoes;
    const frames = p.dados.duracao * 60 * (e?.framesPorSegundo ?? 0);
    const horas = frames * (e?.segundosRenderPorFrame ?? 0) / 3600;
    return `${super.visitarProjeto(p)}\nAnimação ${e?.tecnica}; software: ${e?.software}\nFrames estimados: ${frames}\nRenderização estimada (1 worker): ${horas.toFixed(2)} h`;
  }
}
export class RelatorioDocumentario extends GeradorRelatorio {
  override visitarProjeto(p: Projeto): string {
    return `${super.visitarProjeto(p)}\nTema: ${p.dados.especificacoes?.tema}\nEntrevistados: ${p.dados.especificacoes?.entrevistados?.join(', ') || 'Nenhum previsto'}`;
  }
}
export class RelatorioPublicitario extends GeradorRelatorio {
  override visitarProjeto(p: Projeto): string {
    return `${super.visitarProjeto(p)}\nMarca: ${p.dados.especificacoes?.marca}\nPúblico-alvo: ${p.dados.especificacoes?.publicoAlvo}`;
  }
}
