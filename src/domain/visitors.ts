import type { Projeto, Profissional, VisitanteProjeto } from './model.ts';
import { validarProfissional, validarProjeto } from './model.ts';
import { adequacao } from './strategies.ts';
import { formatarServicos } from './service-report.ts';

export class ValidadorConsistencia implements VisitanteProjeto<string[]> {
  visitarProfissional(p: Profissional): string[] {
    try {
      validarProfissional(p.dados);
      return [];
    } catch (e) {
      return [(e as Error).message];
    }
  }
  visitarProjeto(p: Projeto): string[] {
    const erros: string[] = [];
    try {
      validarProjeto(p.dados);
    } catch (e) {
      erros.push((e as Error).message);
    }
    if (p.equipe.membros.reduce((s, m) => s + m.custo, 0) > p.dados.orcamento)
      erros.push('Orçamento excedido.');
    for (const r of p.dados.requisitos)
      if (!p.equipe.membros.some((m) => m.papel === r.papel))
        erros.push(`Papel sem profissional: ${r.papel}.`);
    if (new Set(p.equipe.membros.map((m) => m.profissionalId)).size !== p.equipe.membros.length)
      erros.push('Profissional repetido.');
    for (const m of p.equipe.membros) {
      const f = p.profissionais.find((f) => f.dados.id === m.profissionalId);
      if (!f) {
        erros.push(`Profissional ausente: ${m.profissionalId}.`);
        continue;
      }
      if (
        !f.dados.ativo ||
        !f.dados.papeis.includes(m.papel) ||
        f.dados.disponivelDe > p.dados.inicio ||
        f.dados.disponivelAte < p.dados.prazo
      )
        erros.push(`Profissional incompatível: ${m.profissionalId}.`);
      if (
        !f.dados.remoto &&
        f.dados.localizacao.trim().toLowerCase() !== p.dados.localizacao.trim().toLowerCase()
      )
        erros.push(`Localização incompatível: ${m.profissionalId}.`);
      if (m.custo < f.dados.precoMinimo || m.custo > f.dados.precoMaximo)
        erros.push(`Preço desatualizado: ${m.profissionalId}.`);
    }
    return [...erros, ...p.profissionais.flatMap((f) => f.aceitar(this))];
  }
}
export class CalculadorCompatibilidade implements VisitanteProjeto<number> {
  visitarProfissional(p: Profissional): number {
    const notas = p.dados.avaliacoes;
    return notas.length ? notas.reduce((s, a) => s + a.nota, 0) / (notas.length * 5) : 0;
  }
  visitarProjeto(p: Projeto): number {
    const total = p.dados.requisitos.reduce((s, r) => s + r.peso, 0);
    return (
      p.dados.requisitos.reduce((s, r) => {
        const m = p.equipe.membros.find((m) => m.papel === r.papel);
        const f = p.profissionais.find((f) => f.dados.id === m?.profissionalId);
        return s + (f ? adequacao(r.competencias, f.dados.competencias) * r.peso : 0);
      }, 0) / total
    );
  }
}
export class GeradorRelatorio implements VisitanteProjeto<string> {
  visitarProfissional(p: Profissional): string {
    return `${p.dados.nome} — ${p.dados.papeis.join(', ')}`;
  }
  visitarProjeto(p: Projeto): string {
    const custo = p.equipe.membros.reduce((s, m) => s + m.custo, 0);
    return [
      `Projeto ${p.dados.id} (${p.dados.genero})`,
      `Equipe: ${p.equipe.status}`,
      `Custo: R$ ${(custo / 100).toFixed(2)}`,
      ...(p.dados.servicoPrincipal ? [
        `Custo previsto dos serviços: R$ ${(p.calcularCustoTotal() / 100).toFixed(2)}`,
        `Prazo dos serviços em paralelo: ${p.servicoPrincipal.obterPrazo()} dias`,
        ...formatarServicos(p),
      ] : []),
      `Compatibilidade: ${(p.aceitar(new CalculadorCompatibilidade()) * 100).toFixed(1)}%`,
      ...p.profissionais.map((f) => f.aceitar(this)),
      ...p.aceitar(new ValidadorConsistencia()),
    ].join('\n');
  }
}
