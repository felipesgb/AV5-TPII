import type { EventoRecomendacao } from './model.ts';
import type { Observador } from '../application/events.ts';

export type EntregarNotificacao = (evento: EventoRecomendacao, observador: string, signal?: AbortSignal) => Promise<void>;
abstract class NotificadorFamilia implements Observador {
  abstract readonly nome: string;
  protected abstract readonly titulo: string;
  private entregar: EntregarNotificacao;
  constructor(entregar: EntregarNotificacao) { this.entregar = entregar; }
  async atualizar(evento: EventoRecomendacao, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    await this.entregar({ ...evento, dados: { ...evento.dados,
      notificacao: { titulo: this.titulo, mensagem: `${this.titulo}: ${evento.tipo}`, projetoId: evento.dados.projetoId },
    } }, this.nome, signal);
  }
}
export class NotificadorDocumentario extends NotificadorFamilia {
  readonly nome = 'projeto:documentario';
  protected readonly titulo = 'Equipe de documentário';
}
export class NotificadorAnimacao extends NotificadorFamilia {
  readonly nome = 'projeto:animacao';
  protected readonly titulo = 'Equipe de animação';
}
export class NotificadorPublicitario extends NotificadorFamilia {
  readonly nome = 'projeto:publicitario';
  protected readonly titulo = 'Equipe de campanha publicitária';
}
export class NotificadorPadrao extends NotificadorFamilia {
  readonly nome = 'projeto:padrao';
  protected readonly titulo = 'Equipe audiovisual';
}
