import { EventEmitter } from 'node:events';
import { comPrazo } from './timeout.ts';
import type { EventoRecomendacao } from '../domain/model.ts';
import type { Repositorio } from './ports.ts';
import { RegistroFabricas } from '../domain/factories.ts';

// Seleção tardia: só produz efeitos depois que a transação/outbox foi gravada.
export class NotificadorPorProjeto implements Observador {
  readonly nome = 'notificador-projeto';
  private repo: Repositorio;
  private fabricas: RegistroFabricas;
  constructor(repo: Repositorio, fabricas = new RegistroFabricas()) {
    this.repo = repo;
    this.fabricas = fabricas;
  }
  async atualizar(e: EventoRecomendacao, signal?: AbortSignal): Promise<void> {
    if (typeof e.dados.tipoProjeto !== 'string') return;
    const notificador = this.fabricas.obter(e.dados.tipoProjeto).criarNotificador(
      (evento, _nome, sinal) => this.repo.registrarEntrega(evento, this.nome, sinal),
    );
    await notificador.atualizar(e, signal);
  }
}

export interface Observador {
  nome: string;
  atualizar(evento: EventoRecomendacao, signal?: AbortSignal): Promise<void>;
}
export interface PublicadorEventos {
  publicar(evento: EventoRecomendacao, entregues: string[]): Promise<void>;
}
export class BarramentoEventos implements PublicadorEventos {
  private prazoMs: number;
  constructor(prazoMs = 1500) {
    if (!Number.isFinite(prazoMs) || prazoMs <= 0) throw new Error('Prazo inválido.');
    this.prazoMs = prazoMs;
  }
  private emitter = new EventEmitter();
  private nomes = new Set<string>();
  adicionarObservador(observador: Observador): void {
    if (this.nomes.has(observador.nome)) throw new Error('Observador duplicado.');
    this.nomes.add(observador.nome);
    this.emitter.on(
      'evento',
      (evento: EventoRecomendacao, entregues: string[], tarefas: Promise<void>[]) => {
        if (!entregues.includes(observador.nome))
          tarefas.push(comPrazo((signal) => observador.atualizar(evento, signal), this.prazoMs));
      },
    );
  }
  async publicar(evento: EventoRecomendacao, entregues: string[] = []): Promise<void> {
    const tarefas: Promise<void>[] = [];
    this.emitter.emit('evento', evento, entregues, tarefas);
    const resultados = await Promise.allSettled(tarefas);
    const falhas = resultados.filter((r) => r.status === 'rejected');
    if (falhas.length)
      throw new AggregateError(
        falhas.map((r) => r.reason),
        'Falha em observadores.',
      );
  }
}
abstract class ObservadorPersistente implements Observador {
  abstract nome: string;
  protected repo: Repositorio;
  constructor(repo: Repositorio) {
    this.repo = repo;
  }
  async atualizar(evento: EventoRecomendacao, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    await this.repo.registrarEntrega(evento, this.nome, signal);
  }
}
export class NotificadorInterno extends ObservadorPersistente {
  nome = 'interno';
}
// Caixa de saída de e-mail local. Não afirma que uma mensagem chegou a um SMTP.
export class NotificadorEmail extends ObservadorPersistente {
  nome = 'email';
}
export class AuditoriaRecomendacao extends ObservadorPersistente {
  nome = 'auditoria';
  private registrarLog: (evento: EventoRecomendacao) => void;
  constructor(repo: Repositorio, registrarLog: (evento: EventoRecomendacao) => void = () => {}) {
    super(repo);
    this.registrarLog = registrarLog;
  }
  override async atualizar(evento: EventoRecomendacao, signal?: AbortSignal): Promise<void> {
    await super.atualizar(evento, signal);
    this.registrarLog(evento);
  }
}
export class DespachanteEventos {
  private encerrando = false;
  private repo: Repositorio;
  private barramento: PublicadorEventos;
  private emAndamento: Promise<void> | null = null;
  constructor(repo: Repositorio, barramento: PublicadorEventos) {
    this.repo = repo;
    this.barramento = barramento;
  }
  executar(): Promise<void> {
    if (this.encerrando) return this.emAndamento ?? Promise.resolve();
    this.emAndamento ??= this.processar().finally(() => {
      this.emAndamento = null;
    });
    return this.emAndamento;
  }
  async fechar(): Promise<void> {
    this.encerrando = true;
    await this.emAndamento;
  }
  private async processar(): Promise<void> {
    const eventos = await this.repo.pendentes(50);
    for (const registro of eventos) {
      if (this.encerrando) break;
      try {
        await this.barramento.publicar(
          registro.evento,
          await this.repo.entregas(registro.evento.id),
        );
        await this.repo.concluir(registro.evento.id);
      } catch (e) {
        await this.repo.concluir(registro.evento.id, (e as Error).message);
      }
    }
  }
}
