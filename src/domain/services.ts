import { ErroDominio, PAPEIS } from './model.ts';
import type { Candidato, DadosProfissional, DadosProjeto, Papel, Requisito } from './model.ts';
import type { RecomendacaoStrategy } from './strategies.ts';

export type DadosServico =
  | { tipo: 'atomico'; nome: string; custo: number; prazo: number; requisito: Requisito }
  | { tipo: 'pacote'; nome: string; servicos: DadosServico[] };

export interface ServicoProjeto {
  calcularCusto(): number;
  listarSubservicos(): ServicoProjeto[];
  obterPrazo(): number;
  validar(): void;
  requisitos(): Requisito[];
  disponivel(profissionais: DadosProfissional[], inicio: string, fim: string): boolean;
  recomendar(p: DadosProjeto, profissionais: DadosProfissional[], estrategia: RecomendacaoStrategy): Map<Papel, Candidato[]>;
  serializar(): DadosServico;
}

export class ServicoAtomico implements ServicoProjeto {
  private dados: Extract<DadosServico, { tipo: 'atomico' }>;
  constructor(dados: Extract<DadosServico, { tipo: 'atomico' }>) { this.dados = structuredClone(dados); }
  calcularCusto() { return this.dados.custo; }
  listarSubservicos(): ServicoProjeto[] { return []; }
  obterPrazo() { return this.dados.prazo; }
  requisitos() { return [structuredClone(this.dados.requisito)]; }
  validar() {
    const d = this.dados, r = d.requisito;
    if (!d.nome?.trim() || !Number.isSafeInteger(d.custo) || d.custo < 0 ||
        !Number.isInteger(d.prazo) || d.prazo < 1 || !r || !PAPEIS.includes(r.papel) ||
        !Number.isFinite(r.peso) || r.peso <= 0 || !r.competencias ||
        !Object.keys(r.competencias).length || Object.values(r.competencias).some(n => !Number.isFinite(n) || n < 0 || n > 10))
      throw new ErroDominio('Serviço atômico com custo, prazo ou papel inválido.');
  }
  disponivel(fs: DadosProfissional[], inicio: string, fim: string) {
    return fs.some(f => f.ativo && f.papeis.includes(this.dados.requisito.papel) && f.disponivelDe <= inicio && f.disponivelAte >= fim);
  }
  recomendar(p: DadosProjeto, fs: DadosProfissional[], estrategia: RecomendacaoStrategy) {
    return estrategia.recomendar({ ...p, requisitos: this.requisitos() }, fs);
  }
  serializar() { return structuredClone(this.dados); }
}

export class PacoteServico implements ServicoProjeto {
  private nome: string;
  private filhos: ServicoProjeto[];
  constructor(nome: string, filhos: ServicoProjeto[] = []) { this.nome = nome; this.filhos = [...filhos]; }
  adicionar(servico: ServicoProjeto): void {
    const contem = (s: ServicoProjeto): boolean => s === this || s.listarSubservicos().some(contem);
    if (contem(servico)) throw new ErroDominio('Um pacote não pode conter ciclos.');
    this.filhos.push(servico);
  }
  remover(servico: ServicoProjeto) { this.filhos = this.filhos.filter(s => s !== servico); }
  listarSubservicos() { return [...this.filhos]; }
  calcularCusto() { return this.filhos.reduce((s, f) => s + f.calcularCusto(), 0); }
  // Serviços executam em paralelo: o prazo do pacote é o maior prazo dos filhos.
  obterPrazo() { return Math.max(0, ...this.filhos.map(f => f.obterPrazo())); }
  requisitos(): Requisito[] { return this.filhos.flatMap(f => f.requisitos()); }
  validar() {
    if (!this.nome.trim() || !this.filhos.length) throw new ErroDominio('Pacote precisa de nome e serviços.');
    this.filhos.forEach(f => f.validar());
    const rs = this.requisitos();
    if (new Set(rs.map(r => r.papel)).size !== rs.length) throw new ErroDominio('Papéis repetidos na hierarquia de serviços.');
    if (!Number.isSafeInteger(this.calcularCusto())) throw new ErroDominio('Custo total excede o limite inteiro.');
  }
  disponivel(fs: DadosProfissional[], inicio: string, fim: string) {
    if (!this.filhos.every(f => f.disponivel(fs, inicio, fim))) return false;
    const requisitos = this.requisitos();
    const ocupados = new Map<string, number>();
    // Reatribui escolhas anteriores quando necessário, em vez de usar seleção gulosa.
    const alocar = (indice: number, visitados: Set<string>): boolean => {
      for (const f of fs) {
        if (visitados.has(f.id) || !f.ativo || !f.papeis.includes(requisitos[indice]!.papel) ||
            f.disponivelDe > inicio || f.disponivelAte < fim) continue;
        visitados.add(f.id);
        const anterior = ocupados.get(f.id);
        if (anterior === undefined || alocar(anterior, visitados)) {
          ocupados.set(f.id, indice); return true;
        }
      }
      return false;
    };
    return requisitos.every((_, indice) => alocar(indice, new Set()));
  }
  recomendar(p: DadosProjeto, fs: DadosProfissional[], estrategia: RecomendacaoStrategy): Map<Papel, Candidato[]> {
    return new Map(this.filhos.flatMap(f => [...f.recomendar(p, fs, estrategia)]));
  }
  serializar(): DadosServico { return { tipo: 'pacote', nome: this.nome, servicos: this.filhos.map(f => f.serializar()) }; }
}

export function lerServico(d: DadosServico, profundidade = 0, limite = { nos: 0 }): ServicoProjeto {
  if (!d || profundidade > 16 || ++limite.nos > 100) throw new ErroDominio('Hierarquia excede 16 níveis ou 100 serviços.');
  if (d.tipo === 'atomico') return new ServicoAtomico(d);
  if (d.tipo === 'pacote' && Array.isArray(d.servicos))
    return new PacoteServico(d.nome, d.servicos.map(f => lerServico(f, profundidade + 1, limite)));
  throw new ErroDominio('Tipo de serviço inválido.');
}
export function servicoDoProjeto(p: DadosProjeto): ServicoProjeto {
  return p.servicoPrincipal ? lerServico(p.servicoPrincipal) : new PacoteServico('Serviços do projeto',
    p.requisitos.map(r => new ServicoAtomico({ tipo: 'atomico', nome: r.papel, custo: 0, prazo: 1, requisito: r })));
}
export function normalizarServicos(p: DadosProjeto): DadosProjeto {
  if (!p.servicoPrincipal) {
    if (!Array.isArray(p.requisitos)) throw new ErroDominio('Informe serviços ou requisitos.');
    return p;
  }
  const servico = lerServico(p.servicoPrincipal);
  servico.validar();
  const dias = (Date.parse(p.prazo) - Date.parse(p.inicio)) / 86400000 + 1;
  if (!Number.isFinite(dias) || servico.obterPrazo() > dias) throw new ErroDominio('Prazo dos serviços excede o cronograma do projeto.');
  if (servico.calcularCusto() > p.orcamento) throw new ErroDominio('Custo dos serviços excede o orçamento do projeto.');
  return { ...p, requisitos: servico.requisitos(), servicoPrincipal: servico.serializar() };
}
