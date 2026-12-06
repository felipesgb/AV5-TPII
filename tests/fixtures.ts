import { randomUUID } from 'node:crypto';
import type {
  DadosProfissional,
  DadosProjeto,
  EventoRecomendacao,
  Recomendacao,
} from '../src/domain/model.ts';
import type { Alteracao, RegistroEvento, Repositorio } from '../src/application/ports.ts';
export const produtorId = '00000000-0000-4000-8000-000000000002';
export const profissionalId = '00000000-0000-4000-8000-000000000003';
export function projeto(overrides: Partial<DadosProjeto> = {}): DadosProjeto {
  return {
    id: randomUUID(),
    produtorId,
    genero: 'drama',
    duracao: 90,
    orcamento: 200000,
    inicio: '2027-01-01',
    prazo: '2027-02-01',
    captacao: 'ficcao',
    localizacao: 'São Paulo',
    requisitos: [
      { papel: 'DIRETOR', peso: 2, competencias: { direcao: 10 } },
      { papel: 'EDITOR', peso: 1, competencias: { edicao: 10 } },
    ],
    estrategia: 'cosseno',
    parametros: { tecnico: 1, historico: 3 },
    ...overrides,
  };
}
export function profissional(overrides: Partial<DadosProfissional> = {}): DadosProfissional {
  return {
    id: randomUUID(),
    nome: 'Ana',
    email: `${randomUUID()}@example.com`,
    papeis: ['DIRETOR'],
    competencias: { direcao: 10 },
    precoMinimo: 30000,
    precoMedio: 50000,
    precoMaximo: 70000,
    disponivelDe: '2026-01-01',
    disponivelAte: '2028-12-31',
    localizacao: 'São Paulo',
    remoto: false,
    ativo: true,
    avaliacoes: [],
    historico: [],
    ...overrides,
  };
}
export function catalogo(): DadosProfissional[] {
  return [
    profissional({ id: profissionalId }),
    profissional({
      nome: 'Bruno',
      competencias: { direcao: 8, edicao: 6 },
      precoMinimo: 10000,
      precoMedio: 20000,
      avaliacoes: [
        { produtorId, genero: 'drama', nota: 5, comentario: 'Ótimo trabalho', data: '2026-01-01' },
      ],
    }),
    profissional({ nome: 'Carla', papeis: ['EDITOR'], competencias: { edicao: 10 } }),
  ];
}
export class Memoria implements Repositorio {
  pessoas = catalogo();
  projetos = new Map<string, Recomendacao>();
  eventos = new Map<string, RegistroEvento>();
  entregues = new Map<string, Set<string>>();
  mensagens: { destinatario: string; canal: string; evento: EventoRecomendacao }[] = [];
  auditoria: EventoRecomendacao[] = [];
  private fila: Promise<unknown> = Promise.resolve();
  falharCatalogo = false;
  async profissionais() {
    if (this.falharCatalogo) throw new Error('offline');
    return structuredClone(this.pessoas);
  }
  async salvarProfissional(p: DadosProfissional, e: EventoRecomendacao) {
    this.pessoas = [...this.pessoas.filter((f) => f.id !== p.id), p];
    this.adicionar(e);
  }
  async obter(id: string) {
    return structuredClone(this.projetos.get(id) ?? null);
  }
  async alterar(id: string, operacao: (atual: Recomendacao | null) => Promise<Alteracao>) {
    const trabalho = this.fila.then(async () => {
      const { estado, eventos } = await operacao(await this.obter(id));
      this.projetos.set(id, structuredClone(estado));
      for (const e of eventos) this.adicionar(e);
      return estado;
    });
    this.fila = trabalho.catch(() => {});
    return trabalho;
  }
  adicionar(e: EventoRecomendacao) {
    this.eventos.set(e.id, { evento: e, tentativas: 0, proxima: 0, concluido: false, erro: null });
  }
  async pendentes(limite: number) {
    return [...this.eventos.values()]
      .filter((e) => !e.concluido && e.proxima <= Date.now())
      .slice(0, limite);
  }
  async entregas(id: string) {
    return [...(this.entregues.get(id) ?? [])];
  }
  async registrarEntrega(e: EventoRecomendacao, observador: string) {
    const existentes = this.entregues.get(e.id) ?? new Set();
    if (existentes.has(observador)) return;
    existentes.add(observador);
    this.entregues.set(e.id, existentes);
    if (observador === 'auditoria') this.auditoria.push(e);
    else
      for (const destinatario of new Set(e.dados.destinatarios))
        this.mensagens.push({ destinatario, canal: observador, evento: e });
  }
  async concluir(id: string, erro?: string) {
    const r = this.eventos.get(id)!;
    if (erro) {
      r.erro = erro;
      r.proxima = Date.now() + 1000;
      r.tentativas++;
    } else {
      r.concluido = true;
      r.erro = null;
    }
  }
  async notificacoes(destinatario: string) {
    return this.mensagens.filter((m) => m.destinatario === destinatario);
  }
  async convites(id: string) {
    return [...this.projetos.values()].flatMap((p) =>
      p.convites
        .filter((c) => c.profissionalId === id && c.status === 'PENDENTE')
        .map((convite) => ({ convite, versao: p.versao })),
    );
  }
  async auditar(id: string) {
    return this.auditoria.filter((e) => e.dados.atorId === id);
  }
  async metricas(produtor: string) {
    const convites = [...this.projetos.values()]
      .filter((p) => p.projeto.produtorId === produtor)
      .flatMap((p) => p.convites);
    const aceitos = convites.filter((c) => c.status === 'ACEITO').length;
    const recusados = convites.filter((c) => c.status === 'RECUSADO').length;
    return {
      convites: convites.length,
      aceitos,
      recusados,
      taxaAceitacao: aceitos + recusados ? aceitos / (aceitos + recusados) : 0,
    };
  }
  async saudavel() {
    return !this.falharCatalogo;
  }
}
