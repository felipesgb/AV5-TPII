import type { DadosProfissional, Avaliacao } from '../domain/model.ts';
export interface AdaptadorArmazenamento {
  salvarArquivo(conteudo: Buffer, metadados: Record<string, string>): Promise<string>;
  recuperarArquivo(id: string): Promise<Buffer>;
  listarArquivos(prefixo: string): Promise<string[]>;
}
export interface AdaptadorPagamento {
  efetuarPagamento(valor: number, origem: string, destino: string): Promise<string>;
  cancelarPagamento(id: string): Promise<boolean>;
  verificarPagamento(id: string): Promise<string>;
}
export interface AdaptadorProfissional {
  listarProfissionais(criterios?: { papel?: string }): Promise<DadosProfissional[]>;
  detalharProfissional(id: string): Promise<DadosProfissional>;
  registrarAvaliacao(id: string, avaliacao: Avaliacao): Promise<void>;
}
export interface Adaptadores {
  armazenamento: AdaptadorArmazenamento;
  pagamento: AdaptadorPagamento;
  profissional: AdaptadorProfissional;
}
