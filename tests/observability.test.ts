import { test } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { instrument, registry } from '../src/observability/telemetry.ts';
import { applyConfig, runtime, defaults } from '../src/observability/config.ts';
import { PoliticaDecoradores } from '../src/domain/decorators.ts';
import { projetoDemo, profissionaisDemo } from '../src/infrastructure/seed.ts';
import { collectBusiness } from '../src/observability/business.ts';
test('endpoint Prometheus registra erro e usa rota normalizada sem UUID como label',async()=>{
  const app=Fastify();instrument(app);app.get('/items/:id',async(_r,reply)=>reply.code(500).send({erro:'teste'}));
  try{await app.inject('/items/unique-id');const metrics=await app.inject('/metrics');assert.equal(metrics.statusCode,200);assert.match(metrics.body,/route="\/items\/:id"/);assert.doesNotMatch(metrics.body,/unique-id/);assert.match(metrics.body,/status="500"/);}finally{await app.close();}
});
test('configuração valida limites e rejeita versões antigas sem sobrescrever decisão nova',()=>{
  runtime.config={...defaults};assert.equal(applyConfig({...defaults,version:3,cacheTtlMs:10000}),true);
  assert.equal(applyConfig({...defaults,version:2}),false);assert.equal(runtime.config.cacheTtlMs,10000);
  assert.throws(()=>applyConfig({...defaults,version:4,cacheMax:100000}),/inválida/);
  runtime.enabled=false;runtime.config={...defaults};
});
test('alterações de cache são usadas pelo recomendador e preservam cópias do ranking',()=>{
  runtime.enabled=true;runtime.config={...defaults,cacheTtlMs:12000,cacheMax:200};let calls=0;
  const policy=new PoliticaDecoradores();const p={...projetoDemo};
  const strategy=policy.aplicar({recomendar(){calls++;return new Map();}},[]);
  strategy.recomendar(p,profissionaisDemo);strategy.recomendar({...p,id:'other'},profissionaisDemo);
  assert.equal(calls,1);assert.equal(policy.metricas(p.produtorId).ttlMs,12000);assert.equal(policy.metricas(p.produtorId).acertos,1);
  runtime.config={...runtime.config,cacheEnabled:false};policy.aplicar({recomendar(){calls++;return new Map();}},['cache']).recomendar(p,profissionaisDemo);assert.equal(calls,2);
  runtime.enabled=false;runtime.config={...defaults};
});
test('negócio mantém convites recusados em zero quando há apenas aceitos',async()=>{
  const db={query:async(sql:string)=>({rows:sql.includes('jsonb_array_elements(estado->\'convites\')')?[{status:'ACEITO',n:3}]:sql.includes('seconds')?[{seconds:120,n:2}]:[{n:100000}]})};
  await collectBusiness(db as any,'api');
  const text=await registry.metrics();assert.match(text,/cinebridge_invitations\{status="RECUSADO",service="cinebridge-api"\} 0/);
  assert.match(text,/cinebridge_invitations\{status="ACEITO",service="cinebridge-api"\} 3/);
});
