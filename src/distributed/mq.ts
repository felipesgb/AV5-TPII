import { SpanKind } from '@opentelemetry/api';
import { span, headersTrace, log } from '../observability/telemetry.ts';
import amqp from 'amqplib';
import type { ChannelModel, ConfirmChannel, ConsumeMessage, Options } from 'amqplib';
import { randomUUID } from 'node:crypto';
import { ErroDominio } from '../domain/model.ts';

export const filas = ['consulta-profissionais', 'consulta-projetos', 'consulta-notificacoes', 'eventos-projetos'];
export class Mensageria {
  private conexao!: ChannelModel;
  private canal!: ConfirmChannel;
  private retorno = `respostas-${randomUUID()}`;
  private aguardando = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  pronta = false;
  async iniciar(url: string) {
    this.conexao = await amqp.connect(url, { timeout: 5000 });
    this.conexao.on('error', () => { this.pronta = false; });
    this.conexao.on('close', () => {
      this.pronta = false;
      for (const p of this.aguardando.values()) { clearTimeout(p.timer); p.reject(new ErroDominio('RabbitMQ desconectado.', 503)); }
      this.aguardando.clear();
    });
    this.canal = await this.conexao.createConfirmChannel();
    this.canal.on('error', () => { this.pronta = false; });
    this.canal.on('close', () => { this.pronta = false; });
    await this.canal.prefetch(10);
    await this.canal.assertQueue('mensagens-invalidas', { durable: true });
    for (const fila of filas) await this.canal.assertQueue(fila, { durable: true, arguments: { 'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': 'mensagens-invalidas' } });
    await this.canal.assertQueue(this.retorno, { durable: true, arguments: { 'x-expires': 60000, 'x-message-ttl': 30000 } });
    await this.canal.consume(this.retorno, m => {
      if (!m) return;
      const p = this.aguardando.get(m.properties.correlationId ?? '');
      if (p) {
        clearTimeout(p.timer); this.aguardando.delete(m.properties.correlationId);
        try { const r = JSON.parse(m.content.toString()); r.erro ? p.reject(new ErroDominio(r.erro, r.status ?? 503)) : p.resolve(r.valor); }
        catch { p.reject(new ErroDominio('Resposta inválida do serviço.', 503)); }
      }
      this.canal.ack(m);
    });
    this.pronta = true;
  }
  async publicar(fila: string, valor: unknown, props: Options.Publish = {}) {
    if (!this.pronta) throw new ErroDominio('RabbitMQ indisponível.', 503);
    await span(`AMQP publish ${fila.startsWith("respostas-") ? "respostas" : fila}`, () => new Promise<void>((resolve, reject) => {
      this.canal.sendToQueue(fila, Buffer.from(JSON.stringify(valor)), { persistent: true, contentType: 'application/json', ...props, headers: { ...headersTrace(), ...props.headers } }, e => e ? reject(e) : resolve());
    }), undefined, SpanKind.PRODUCER);
  }
  async consultar<T = any>(fila: string, valor: unknown, prazo = 5000): Promise<T> {
    const id = randomUUID();
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.aguardando.delete(id); reject(new ErroDominio('Tempo de consulta excedido.', 503)); }, prazo);
      this.aguardando.set(id, { resolve, reject, timer });
      void this.publicar(fila, valor, { correlationId: id, replyTo: this.retorno, expiration: String(prazo) }).catch(e => {
        clearTimeout(timer); this.aguardando.delete(id); reject(e);
      });
    });
  }
  async consumir(fila: string, tratar: (v: any) => Promise<unknown>, rpc = true) {
    await this.canal.consume(fila, m => { if (m) void span(`AMQP consume ${fila}`, () => this.processar(m, tratar, rpc), m.properties.headers, SpanKind.CONSUMER); });
  }
  private async processar(m: ConsumeMessage, tratar: (v: any) => Promise<unknown>, rpc: boolean) {
    try {
      let entrada: unknown;
      try { entrada = JSON.parse(m.content.toString()); }
      catch { this.canal.nack(m, false, false); return; }
      if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) { this.canal.nack(m, false, false); return; }
      let resposta: unknown;
      try { resposta = { valor: await tratar(entrada) }; }
      catch (e) {
        if (!(e instanceof ErroDominio) || e.status >= 500) throw e;
        if (!rpc) { this.canal.nack(m, false, false); return; }
        resposta = { erro: e.message, status: e.status };
      }
      if (rpc && m.properties.replyTo?.startsWith('respostas-'))
        await this.publicar(m.properties.replyTo, resposta, { correlationId: m.properties.correlationId, expiration: '30000' });
      this.canal.ack(m);
    } catch (e) {
      log.error({ err: e }, 'Falha temporária ao consumir mensagem');
      // Não confirma a entrega: após falha de infraestrutura o container é reiniciado
      // e RabbitMQ recoloca mensagens não confirmadas na fila, sem ciclo de reentrega.
      this.pronta = false;
      await this.conexao.close().catch(() => {});
    }
  }
  async configuracoes(nome: string, tratar: (v: any) => Promise<void>) {
    await this.canal.assertExchange('cinebridge-config', 'fanout', { durable: true });
    const q = await this.canal.assertQueue('', { exclusive: true });
    await this.canal.bindQueue(q.queue, 'cinebridge-config', '');
    await this.consumir(q.queue, tratar, false);
  }
  async transmitir(valor: unknown) {
    await this.canal.assertExchange('cinebridge-config', 'fanout', { durable: true });
    await new Promise<void>((resolve,reject) => this.canal.publish('cinebridge-config','',Buffer.from(JSON.stringify(valor)),
      { persistent: true, contentType: 'application/json', headers: headersTrace() }, e => e ? reject(e) : resolve()));
  }
  async saudavel() {
    if (!this.pronta) return false;
    try { await this.canal.checkQueue('eventos-projetos'); return true; } catch { return false; }
  }
  async fechar() {
    this.pronta = false;
    for (const p of this.aguardando.values()) { clearTimeout(p.timer); p.reject(new Error('Serviço encerrado.')); }
    this.aguardando.clear();
    await this.conexao.close().catch(() => {});
  }
}
