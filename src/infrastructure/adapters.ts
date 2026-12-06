import { profissionaisDemo, profissionaisFamiliasDemo } from './seed.ts';
import { randomUUID } from 'node:crypto';
import { ErroDominio, evento, validarProfissional } from '../domain/model.ts';
import type { Avaliacao } from '../domain/model.ts';
import type { Adaptadores, AdaptadorArmazenamento, AdaptadorPagamento, AdaptadorProfissional } from '../application/adapters.ts';
import type { Repositorio } from '../application/ports.ts';
import { S3Simulado, GoogleCloudSimulado, StripeSimulado, PagSeguroSimulado, LinkedInSimulado } from './external-simulated.ts';
import type { PerfilLinkedIn } from './external-simulated.ts';

function chave(meta: Record<string, string>) {
  if (!meta.projetoId || !/^[a-zA-Z0-9-]+$/.test(meta.projetoId)) throw new ErroDominio('Projeto obrigatório no arquivo.');
  return `${meta.projetoId}/${randomUUID()}`;
}
export class AdaptadorS3 implements AdaptadorArmazenamento {
  private api: S3Simulado;
  constructor(api: S3Simulado) { this.api = api; }
  async salvarArquivo(conteudo: Buffer, meta: Record<string, string>) { const Key = chave(meta); await this.api.putObject({ Key, Body: conteudo }); return Key; }
  async recuperarArquivo(id: string) { return (await this.api.getObject({ Key: id })).Body; }
  async listarArquivos(prefixo: string) { return (await this.api.listObjectsV2({ Prefix: prefixo })).Contents.map(o => o.Key); }
}
export class AdaptadorGoogleCloud implements AdaptadorArmazenamento {
  private api: GoogleCloudSimulado;
  constructor(api: GoogleCloudSimulado) { this.api = api; }
  async salvarArquivo(conteudo: Buffer, meta: Record<string, string>) { return this.api.upload(chave(meta), conteudo.toString('base64')); }
  async recuperarArquivo(id: string) { return Buffer.from(await this.api.download(id), 'base64'); }
  async listarArquivos(prefixo: string) { return this.api.files(prefixo); }
}
function conferirValor(valor: number) { if (!Number.isSafeInteger(valor) || valor <= 0) throw new ErroDominio('Pagamento deve ser em centavos inteiros positivos.'); }
export class AdaptadorStripe implements AdaptadorPagamento {
  private api: StripeSimulado;
  constructor(api: StripeSimulado) { this.api = api; }
  async efetuarPagamento(valor: number, origem: string, destino: string) { conferirValor(valor); return (await this.api.charge({ amount: valor, source: origem, destination: destino })).id; }
  async cancelarPagamento(id: string) { return this.api.refund(id); }
  async verificarPagamento(id: string) { return (await this.api.retrieve(id)).status === 'succeeded' ? 'PAGO' : 'CANCELADO'; }
}
export class AdaptadorPagSeguro implements AdaptadorPagamento {
  private api: PagSeguroSimulado;
  constructor(api: PagSeguroSimulado) { this.api = api; }
  async efetuarPagamento(valor: number, origem: string, destino: string) { conferirValor(valor); return this.api.pagar(`${Math.floor(valor / 100)}.${String(valor % 100).padStart(2, '0')}`, { remetente: origem, recebedor: destino }); }
  async cancelarPagamento(id: string) { return this.api.estornar(id); }
  async verificarPagamento(id: string) { return (await this.api.consultar(id)).estado === 'PAGA' ? 'PAGO' : 'CANCELADO'; }
}
export class AdaptadorLinkedIn implements AdaptadorProfissional {
  private api: LinkedInSimulado;
  constructor(api: LinkedInSimulado) { this.api = api; }
  private traduzir(p: PerfilLinkedIn) {
    const f = { ...p.attributes, id: p.urn.replace(/^urn:li:person:/, ''), nome: p.fullName, email: p.contact };
    validarProfissional(f); return f;
  }
  async listarProfissionais(criterios: { papel?: string } = {}) { return (await this.api.search({ role: criterios.papel })).map(p => this.traduzir(p)); }
  async detalharProfissional(id: string) { return this.traduzir(await this.api.profile(`urn:li:person:${id}`)); }
  async registrarAvaliacao(id: string, avaliacao: Avaliacao) { await this.api.endorse(`urn:li:person:${id}`, avaliacao); }
}
export class AdaptadorInterno implements AdaptadorProfissional {
  private repo: Repositorio;
  constructor(repo: Repositorio) { this.repo = repo; }
  async listarProfissionais(criterios: { papel?: string } = {}) { return (await this.repo.profissionais()).filter(f => !criterios.papel || f.papeis.includes(criterios.papel as never)); }
  async detalharProfissional(id: string) { const p = (await this.repo.profissionais()).find(f => f.id === id); if (!p) throw new ErroDominio('Profissional não encontrado.', 404); return p; }
  async registrarAvaliacao(id: string, avaliacao: Avaliacao) {
    const p = await this.detalharProfissional(id); p.avaliacoes.push(structuredClone(avaliacao));
    await this.repo.salvarProfissional(p, evento('PROFISSIONAL_AVALIADO', { atorId: avaliacao.produtorId, destinatarios: [id] }));
  }
}
export function criarAdaptadores(repo: Repositorio, armazenamento = process.env.ARMAZENAMENTO ?? 's3', pagamento = process.env.PAGAMENTO ?? 'stripe', fonte = process.env.FONTE_PROFISSIONAIS ?? 'interno'): Adaptadores {
  if (!['s3', 'google'].includes(armazenamento) || !['stripe', 'pagseguro'].includes(pagamento) || !['interno', 'linkedin'].includes(fonte)) throw new ErroDominio('Provedor configurado inválido.');
  return { armazenamento: armazenamento === 'google' ? new AdaptadorGoogleCloud(new GoogleCloudSimulado()) : new AdaptadorS3(new S3Simulado()),
    pagamento: pagamento === 'pagseguro' ? new AdaptadorPagSeguro(new PagSeguroSimulado()) : new AdaptadorStripe(new StripeSimulado()),
    profissional: fonte === 'interno' ? new AdaptadorInterno(repo) : new AdaptadorLinkedIn(new LinkedInSimulado([...profissionaisDemo, ...profissionaisFamiliasDemo].map(({ id, nome, email, ...attributes }) => ({ urn: `urn:li:person:${id}`, fullName: nome, contact: email, attributes })))) };
}
