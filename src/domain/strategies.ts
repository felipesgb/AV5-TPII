import type {
  Candidato,
  DadosProfissional,
  DadosProjeto,
  Papel,
  Requisito,
  Vetor,
  Algoritmo,
} from './model.ts';

export function cosseno(a: Vetor, b: Vetor): number {
  let produto = 0,
    normaA = 0,
    normaB = 0;
  for (const [chave, valor] of Object.entries(a)) {
    normaA += valor * valor;
    produto += valor * (Object.hasOwn(b, chave) ? b[chave]! : 0);
  }
  for (const valor of Object.values(b)) normaB += valor * valor;
  return normaA && normaB ? produto / Math.sqrt(normaA * normaB) : 0;
}
export function adequacao(exigidas: Vetor, existentes: Vetor): number {
  let solicitado = 0,
    atendido = 0,
    produto = 0,
    normaExigida = 0,
    normaAtendida = 0;
  for (const [nome, nivel] of Object.entries(exigidas)) {
    const real = Object.hasOwn(existentes, nome) ? existentes[nome]! : 0;
    const coberto = Math.min(nivel, real);
    solicitado += nivel;
    atendido += coberto;
    produto += nivel * coberto;
    normaExigida += nivel * nivel;
    normaAtendida += coberto * coberto;
  }
  return solicitado && normaAtendida
    ? Math.min(1, ((produto / Math.sqrt(normaExigida * normaAtendida)) * atendido) / solicitado)
    : 0;
}

// O histórico influencia o contexto; não transforma experiência em uma
// competência técnica inexistente. Sem dados, a pontuação técnica é preservada.
function contexto(p: DadosProjeto, r: Requisito, f: DadosProfissional): number | null {
  const genero = p.genero.trim().toLocaleLowerCase('pt-BR');
  let total = 0,
    quantidade = 0;
  for (const h of f.historico)
    if (h.papel === r.papel) {
      total += Number(h.genero.trim().toLocaleLowerCase('pt-BR') === genero);
      quantidade++;
    }
  for (const a of f.avaliacoes)
    if (a.genero.trim().toLocaleLowerCase('pt-BR') === genero) {
      total += a.nota / 5;
      quantidade++;
    }
  return quantidade ? total / quantidade : null;
}

function tecnicaComContexto(p: DadosProjeto, r: Requisito, f: DadosProfissional): number {
  const tecnica = adequacao(r.competencias, f.competencias);
  const historico = contexto(p, r, f);
  const influencia =
    (0.25 * p.parametros.historico) / (p.parametros.tecnico + p.parametros.historico);
  return historico === null ? tecnica : tecnica * (1 - influencia + influencia * historico);
}
export interface RecomendacaoStrategy {
  recomendar(projeto: DadosProjeto, profissionais: DadosProfissional[]): Map<Papel, Candidato[]>;
}
abstract class EstrategiaBase implements RecomendacaoStrategy {
  abstract pontuar(
    p: DadosProjeto,
    r: Requisito,
    profissional: DadosProfissional,
    todos: DadosProfissional[],
  ): number;
  custo(p: DadosProfissional): number {
    return p.precoMedio;
  }
  recomendar(p: DadosProjeto, profissionais: DadosProfissional[]): Map<Papel, Candidato[]> {
    return new Map(
      p.requisitos.map((r) => [
        r.papel,
        profissionais
          .filter((f) => f.papeis.includes(r.papel))
          .map((f) => ({
            profissional: f,
            nota: this.pontuar(p, r, f, profissionais),
            custo: this.custo(f),
          }))
          .sort(
            (a, b) =>
              b.nota - a.nota ||
              a.custo - b.custo ||
              a.profissional.id.localeCompare(b.profissional.id),
          ),
      ]),
    );
  }
}
export class SimilaridadeCosseno extends EstrategiaBase {
  pontuar(p: DadosProjeto, r: Requisito, f: DadosProfissional): number {
    return tecnicaComContexto(p, r, f);
  }
}
export class FiltragemColaborativa extends EstrategiaBase {
  // Vizinhança item-item: profissionais com avaliações dos mesmos produtores.
  override recomendar(
    p: DadosProjeto,
    profissionais: DadosProfissional[],
  ): Map<Papel, Candidato[]> {
    this.perfis = new Map();
    this.alvo = {};
    this.somaNotas = {};
    this.somaPesos = {};
    for (const f of profissionais) {
      const perfil: Vetor = {};
      const contagens: Record<string, number> = {};
      for (const a of f.avaliacoes) {
        perfil[a.produtorId] = (perfil[a.produtorId] ?? 0) + a.nota / 5;
        contagens[a.produtorId] = (contagens[a.produtorId] ?? 0) + 1;
      }
      for (const produtor of Object.keys(perfil))
        perfil[produtor] = perfil[produtor]! / contagens[produtor]!;
      this.perfis.set(f.id, perfil);
      if (perfil[p.produtorId] !== undefined) this.alvo[f.id] = perfil[p.produtorId]!;
    }
    // A soma dos cossenos pode ser fatorada. Evita comparar cada candidato
    // novamente com os mesmos vizinhos para cada papel do projeto.
    for (const [id, nota] of Object.entries(this.alvo)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(0, 100)) {
      const perfil = this.perfis.get(id)!;
      const norma = Math.sqrt(Object.values(perfil).reduce((s, n) => s + n * n, 0));
      if (!norma) continue;
      for (const [produtor, valor] of Object.entries(perfil)) {
        this.somaNotas[produtor] = (this.somaNotas[produtor] ?? 0) + (valor / norma) * nota;
        this.somaPesos[produtor] = (this.somaPesos[produtor] ?? 0) + valor / norma;
      }
    }
    return super.recomendar(p, profissionais);
  }
  private perfis = new Map<string, Vetor>();
  private alvo: Vetor = {};
  private somaNotas: Vetor = {};
  private somaPesos: Vetor = {};
  pontuar(p: DadosProjeto, r: Requisito, f: DadosProfissional): number {
    const perfil = this.perfis.get(f.id) ?? {};
    let soma = 0,
      pesos = 0;
    for (const [produtor, nota] of Object.entries(perfil)) {
      soma += nota * (this.somaNotas[produtor] ?? 0);
      pesos += nota * (this.somaPesos[produtor] ?? 0);
    }
    const previsao = perfil[p.produtorId] ?? (pesos ? soma / pesos : 0.5);
    const experiencia = contexto(p, r, f);
    const historico = experiencia === null ? previsao : 0.8 * previsao + 0.2 * experiencia;
    const parametros = p.parametros;
    return (
      (parametros.tecnico * adequacao(r.competencias, f.competencias) +
        parametros.historico * historico) /
      (parametros.tecnico + parametros.historico)
    );
  }
}
export class RegrasOrcamento extends EstrategiaBase {
  override custo(p: DadosProfissional): number {
    return p.precoMinimo;
  }
  pontuar(p: DadosProjeto, r: Requisito, f: DadosProfissional): number {
    const economia = 1 - Math.min(1, f.precoMinimo / p.orcamento);
    return 0.3 * tecnicaComContexto(p, r, f) + 0.7 * economia;
  }
}
export function estrategia(nome: Algoritmo): RecomendacaoStrategy {
  if (nome === 'colaborativa') return new FiltragemColaborativa();
  if (nome === 'orcamento') return new RegrasOrcamento();
  return new SimilaridadeCosseno();
}
