import { comPrazo } from './timeout.ts';
import type { DadosProfissional, EventoRecomendacao, Recomendacao } from '../domain/model.ts';
export interface Alteracao {
  estado: Recomendacao;
  eventos: EventoRecomendacao[];
}
export interface RegistroEvento {
  evento: EventoRecomendacao;
  tentativas: number;
  proxima: number;
  concluido: boolean;
  erro: string | null;
}
export interface Repositorio {
  profissionais(): Promise<DadosProfissional[]>;
  salvarProfissional(p: DadosProfissional, evento: EventoRecomendacao): Promise<void>;
  obter(id: string): Promise<Recomendacao | null>;
  alterar(
    id: string,
    operacao: (atual: Recomendacao | null) => Promise<Alteracao>,
  ): Promise<Recomendacao>;
  pendentes(limite: number): Promise<RegistroEvento[]>;
  registrarEntrega(
    evento: EventoRecomendacao,
    observador: string,
    signal?: AbortSignal,
  ): Promise<void>;
  entregas(eventoId: string): Promise<string[]>;
  concluir(eventoId: string, erro?: string): Promise<void>;
  notificacoes(destinatario: string): Promise<unknown[]>;
  convites(profissionalId: string): Promise<unknown[]>;
  auditar(atorId: string): Promise<unknown[]>;
  metricas(
    produtorId: string,
  ): Promise<{ convites: number; aceitos: number; recusados: number; taxaAceitacao: number }>;
  saudavel(): Promise<boolean>;
}
export interface Catalogo {
  listar(): Promise<{ profissionais: DadosProfissional[]; degradado: boolean }>;
  invalidar?(): void;
}
export class CatalogoResiliente implements Catalogo {
  private repositorio: Pick<Repositorio, 'profissionais'>;
  private cache: DadosProfissional[] | null = null;
  private atualizado = 0;
  private emAndamento: Promise<DadosProfissional[]> | null = null;
  private agora: () => number;
  private prazoMs: number;
  private geracao = 0;
  private fresco = false;
  constructor(repositorio: Pick<Repositorio, 'profissionais'>, agora = Date.now, prazoMs = 800) {
    this.repositorio = repositorio;
    this.agora = agora;
    if (!Number.isFinite(prazoMs) || prazoMs <= 0) throw new Error('Prazo inválido.');
    this.prazoMs = prazoMs;
  }
  async listar(): Promise<{ profissionais: DadosProfissional[]; degradado: boolean }> {
    if (this.fresco && this.cache && this.agora() - this.atualizado < 5_000)
      return { profissionais: this.cache, degradado: false };
    const geracao = this.geracao;
    try {
      if (!this.emAndamento) {
        const consulta = comPrazo(() => this.repositorio.profissionais(), this.prazoMs)
          .then((dados) => {
            if (geracao === this.geracao) {
              this.cache = dados;
              this.atualizado = this.agora();
              this.fresco = true;
            }
            return dados;
          })
          .finally(() => {
            if (this.emAndamento === consulta) this.emAndamento = null;
          });
        this.emAndamento = consulta;
      }
      const profissionais = await this.emAndamento;
      if (geracao !== this.geracao) return this.listar();
      return { profissionais, degradado: false };
    } catch {
      return {
        profissionais: this.cache && this.agora() - this.atualizado < 300_000 ? this.cache : [],
        degradado: true,
      };
    }
  }
  invalidar(): void {
    this.geracao++;
    this.fresco = false;
    this.emAndamento = null;
  }
}
