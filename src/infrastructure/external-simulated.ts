import { randomUUID } from 'node:crypto';
import { ErroDominio } from '../domain/model.ts';
import type { Avaliacao, DadosProfissional } from '../domain/model.ts';

// APIs deliberadamente distintas, executadas apenas em memória.
export class S3Simulado {
  private objetos = new Map<string, Buffer>();
  async putObject(input: { Key: string; Body: Buffer }) { this.objetos.set(input.Key, Buffer.from(input.Body)); return { ETag: input.Key }; }
  async getObject(input: { Key: string }) { const Body = this.objetos.get(input.Key); if (!Body) throw new ErroDominio('Arquivo não encontrado.', 404); return { Body: Buffer.from(Body) }; }
  async listObjectsV2(input: { Prefix: string }) { return { Contents: [...this.objetos.keys()].filter(k => k.startsWith(input.Prefix)).map(Key => ({ Key })) }; }
}
export class GoogleCloudSimulado {
  private arquivos = new Map<string, string>();
  async upload(nome: string, base64: string) { this.arquivos.set(nome, base64); return nome; }
  async download(nome: string) { const data = this.arquivos.get(nome); if (data === undefined) throw new ErroDominio('Arquivo não encontrado.', 404); return data; }
  async files(pasta: string) { return [...this.arquivos.keys()].filter(k => k.startsWith(pasta)); }
}
export class StripeSimulado {
  private cobrancas = new Map<string, { amount: number; source: string; destination: string; status: string }>();
  async charge(input: { amount: number; source: string; destination: string }) {
    const id = `ch_${randomUUID()}`; this.cobrancas.set(id, { ...input, status: 'succeeded' }); return { id };
  }
  async retrieve(id: string) { const c = this.cobrancas.get(id); if (!c) throw new ErroDominio('Pagamento não encontrado.', 404); return { ...c }; }
  async refund(id: string) { const c = await this.retrieve(id); if (c.status === 'refunded') return false; this.cobrancas.set(id, { ...c, status: 'refunded' }); return true; }
}
export class PagSeguroSimulado {
  private transacoes = new Map<string, { centavos: number; estado: 'PAGA' | 'ESTORNADA' }>();
  async pagar(reais: string, _contas: { remetente: string; recebedor: string }) {
    const codigo = randomUUID(); const [inteiro, centavos] = reais.split('.');
    this.transacoes.set(codigo, { centavos: Number(inteiro) * 100 + Number(centavos), estado: 'PAGA' }); return codigo;
  }
  async consultar(codigo: string) { const t = this.transacoes.get(codigo); if (!t) throw new ErroDominio('Pagamento não encontrado.', 404); return { ...t }; }
  async estornar(codigo: string) { const t = await this.consultar(codigo); if (t.estado === 'ESTORNADA') return false; this.transacoes.set(codigo, { ...t, estado: 'ESTORNADA' }); return true; }
}
export interface PerfilLinkedIn { urn: string; fullName: string; contact: string; attributes: Omit<DadosProfissional, 'id' | 'nome' | 'email'>; }
export class LinkedInSimulado {
  private perfis: PerfilLinkedIn[];
  constructor(perfis: PerfilLinkedIn[] = []) { this.perfis = structuredClone(perfis); }
  async search(filters: { role?: string }) { return structuredClone(this.perfis.filter(p => !filters.role || p.attributes.papeis.includes(filters.role as never))); }
  async profile(urn: string) { const p = this.perfis.find(p => p.urn === urn); if (!p) throw new ErroDominio('Profissional não encontrado.', 404); return structuredClone(p); }
  async endorse(urn: string, review: Avaliacao) { const p = this.perfis.find(p => p.urn === urn); if (!p) throw new ErroDominio('Profissional não encontrado.', 404); p.attributes.avaliacoes.push(structuredClone(review)); }
}
