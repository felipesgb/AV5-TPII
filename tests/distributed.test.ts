import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Mensageria } from '../src/distributed/mq.ts';
import { criarPool } from '../src/distributed/db.ts';
import { evento, ErroDominio } from '../src/domain/model.ts';
import { projetoDemo, produtorDemo, profissionaisDemo } from '../src/infrastructure/seed.ts';
import type { Recomendacao } from '../src/domain/model.ts';

test('AV4: integração real AMQP, bancos isolados, concorrência e idempotência', { skip: process.env.AV4_INTEGRATION !== '1' }, async t => {
  const mq = new Mensageria();
  await mq.iniciar(process.env.AMQP_URL ?? 'amqp://guest:guest@127.0.0.1:5672?heartbeat=5');
  const bancos = [5434,5432,5433,5435].map((p,i) => criarPool(`postgres://cinebridge:${process.env.DB_PASSWORD ?? 'cinebridge'}@127.0.0.1:${p}/${['recomendacoes','profissionais','projetos','notificacoes'][i]}`));
  t.after(async () => { await mq.fechar(); await Promise.all(bancos.map(b => b.end())); });
  const [rec,prof,proj,not] = bancos;
  async function chamar(path: string, body?: unknown, ator = produtorDemo) {
    return fetch(`http://127.0.0.1:3000${path}`, { method: body ? 'POST' : 'GET', headers: { 'content-type':'application/json','x-ator-id':ator }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) });
  }
  async function aguardar(f: () => Promise<boolean>) { for(let i=0;i<80;i++) { if(await f()) return; await new Promise(r=>setTimeout(r,250)); } throw new Error('Processamento assíncrono excedeu 20s.'); }
  await t.test('cada banco contém somente tabelas do domínio proprietário', async () => {
    for (const [b,tabela,ausente] of [[rec,'recomendacoes','profissionais'],[prof,'profissionais','projetos'],[proj,'projetos','notificacoes'],[not,'notificacoes','recomendacoes']] as const) {
      const r=await b!.query('SELECT to_regclass($1) AS propria,to_regclass($2) AS alheia',[tabela,ausente]);
      assert.equal(r.rows[0].propria,tabela); assert.equal(r.rows[0].alheia,null);
    }
  });
  await t.test('20 consultas paralelas correlacionam respostas e consultam o seed persistido', async () => {
    const listas = await Promise.all(Array.from({length:20},()=>mq.consultar('consulta-profissionais',{acao:'listar'})));
    for(const lista of listas) assert.ok(lista.some((p:any)=>p.id===profissionaisDemo[0]!.id));
  });
  await t.test('timeout encerra consulta sem resposta e preserva a conexão',async()=> {
    await assert.rejects(mq.consultar('fila-inexistente-test',{acao:'teste'},30), (e:any)=> e instanceof ErroDominio && e.status===503);
    assert.equal(await mq.saudavel(),true);
  });
  const id = randomUUID();
  let estado: Recomendacao;
  await t.test('API recomenda profissionais via MQ e sincroniza o projeto',async()=> {
    const r=await chamar('/projetos',{...projetoDemo,id,inicio:'2028-08-01',prazo:'2028-08-10'}); assert.equal(r.status,201);
    estado=await r.json() as Recomendacao; assert.equal(estado.equipe.membros.length,2);
    await aguardar(async()=>!!(await proj!.query('SELECT 1 FROM projetos WHERE id=$1',[id])).rowCount);
  });
  await t.test('atualizações concorrentes: uma vence e a versão antiga recebe 409',async()=> {
    const body={versao:estado.versao,papel:estado.equipe.membros[0]!.papel,acao:'aceitar'};
    const respostas=await Promise.all([chamar(`/projetos/${id}/membros`,body),chamar(`/projetos/${id}/membros`,body)]);
    assert.deepEqual(respostas.map(r=>r.status).sort(),[200,409]);
    estado=await (await chamar(`/projetos/${id}`)).json() as Recomendacao;
  });
  await t.test('projeto recebido fora de ordem não regride',async()=> {
    await aguardar(async()=> (await proj!.query('SELECT versao FROM projetos WHERE id=$1',[id])).rows[0]?.versao===estado.versao);
    await mq.consultar('consulta-projetos',{acao:'sincronizar',estado:{...estado,versao:1},eventos:[]});
    assert.equal((await proj!.query('SELECT versao FROM projetos WHERE id=$1',[id])).rows[0].versao,estado.versao);
  });
  await t.test('entrega duplicada gera somente duas notificações, uma por canal',async()=> {
    const ev=evento('TESTE_IDEMPOTENCIA',{atorId:produtorDemo,destinatarios:[produtorDemo],projetoId:id});
    await mq.publicar('eventos-projetos',ev);await mq.publicar('eventos-projetos',ev);
    await aguardar(async()=> Number((await not!.query('SELECT count(*) FROM notificacoes WHERE evento_id=$1',[ev.id])).rows[0].count)===2);
    await new Promise(r=>setTimeout(r,300));
    assert.equal(Number((await not!.query('SELECT count(*) FROM notificacoes WHERE evento_id=$1',[ev.id])).rows[0].count),2);
  });
  await t.test('confirmação e reservas impedem profissional em dois projetos sobrepostos',async()=> {
    const confirmada={...estado,equipe:{...estado.equipe,status:'CONFIRMADA',dataFormacao:new Date().toISOString(),membros:estado.equipe.membros.map(m=>({...m,aceitoProdutor:true,aceitoProfissional:true}))}};
    try {
      await mq.consultar('consulta-profissionais',{acao:'reservar',estado:confirmada});
      await mq.consultar('consulta-profissionais',{acao:'reservar',estado:confirmada});
      await assert.rejects(mq.consultar('consulta-profissionais',{acao:'reservar',estado:{...confirmada,projeto:{...confirmada.projeto,id:randomUUID()}}}),(e:any)=>e.status===409);
    } finally { await prof!.query('DELETE FROM reservas WHERE projeto_id=$1',[id]); }
  });
  await t.test('Abstract Factory conserva a notificação específica da família',async()=> {
    const ev=evento('EQUIPE_CONFIRMADA',{atorId:produtorDemo,destinatarios:[produtorDemo],projetoId:id,tipoProjeto:'animacao'});
    await mq.publicar('eventos-projetos',ev);
    await aguardar(async()=>!!(await not!.query("SELECT 1 FROM notificacoes WHERE evento_id=$1 AND canal='notificador-projeto'",[ev.id])).rowCount);
    const r=await not!.query("SELECT mensagem FROM notificacoes WHERE evento_id=$1 AND canal='notificador-projeto'",[ev.id]);
    assert.equal(r.rows[0].mensagem.dados.notificacao.titulo,'Equipe de animação');
  });
});
