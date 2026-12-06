import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Executar somente na stack local desta AV. Não remove containers nem volumes.
function docker(...args) {
  const r=spawnSync('docker',['compose',...args],{stdio:'inherit'});
  assert.equal(r.status,0,`docker compose ${args.join(' ')}`);
}
async function aguardar(f, tentativas=120) {
  for(let i=0;i<tentativas;i++) { try { if(await f()) return; } catch {} await new Promise(r=>setTimeout(r,500)); }
  throw new Error('Tempo excedido aguardando recuperação.');
}
async function saudaveis() {
  return (await Promise.all([3000,3001,3002,3003].map(async p=>(await fetch(`http://127.0.0.1:${p}/health`,{signal:AbortSignal.timeout(3000)})).ok))).every(Boolean);
}
const ator='00000000-0000-4000-8000-000000000002';
const headers={'content-type':'application/json','x-ator-id':ator};
const id=randomUUID();
let mqParado=false,notParado=false;
try {
  await aguardar(saudaveis);
  docker('stop','cinebridge-notificacoes'); notParado=true;
  const r=await fetch('http://127.0.0.1:3000/projetos/modelos/animacao',{method:'POST',headers,body:JSON.stringify({id,produtorId:ator,inicio:'2028-06-01',prazo:'2028-06-20',orcamento:300000,localizacao:'São Paulo'})});
  assert.equal(r.status,201);const estado=await r.json();assert.equal(estado.equipe.membros.length,2);
  console.log('Projeto recomendado com consumidor de notificações parado.');
  docker('start','cinebridge-notificacoes');notParado=false;
  await aguardar(async()=> {
    const r=await fetch('http://127.0.0.1:3003/notificacoes',{headers});
    return r.ok && (await r.json()).some(n=>n.mensagem.dados.projetoId===id);
  });
  console.log('Mensagens acumuladas entregues após retorno do consumidor.');
  docker('stop','cinebridge-mq');mqParado=true;
  await aguardar(async()=> {
    try {const r=await fetch('http://127.0.0.1:3000/health',{signal:AbortSignal.timeout(2000)});return !r.ok;} catch {return true;}
  });
  console.log('Health check detectou indisponibilidade do RabbitMQ.');
  docker('start','cinebridge-mq');mqParado=false;
  await aguardar(saudaveis,240);
  console.log('Quatro serviços reconectados automaticamente após reinício do RabbitMQ.');
  docker('restart','recomendacoes-db','profissionais-db','projetos-db','notificacoes-db');
  await aguardar(saudaveis);
  const recuperado=await fetch(`http://127.0.0.1:3000/projetos/${id}`,{headers});assert.equal(recuperado.status,200);assert.equal((await recuperado.json()).projeto.id,id);
  const projeto=await fetch(`http://127.0.0.1:3002/projetos/${id}`,{headers});assert.equal(projeto.status,200);
  const notificacoes=await fetch('http://127.0.0.1:3003/notificacoes',{headers});assert.ok((await notificacoes.json()).some(n=>n.mensagem.dados.projetoId===id));
  console.log('Recomendação, projeto, profissionais e notificações persistiram após reinício dos quatro bancos.');
  const mq=await fetch('http://127.0.0.1:15672/api/queues',{headers:{authorization:'Basic '+Buffer.from(`${process.env.MQ_USER??'guest'}:${process.env.MQ_PASSWORD??'guest'}`).toString('base64')}});
  assert.equal(mq.status,200);const filas=await mq.json();
  for(const nome of ['consulta-profissionais','consulta-projetos','eventos-projetos']) assert.equal(filas.find(f=>f.name===nome)?.durable,true);
  console.log('Interface RabbitMQ acessível; filas duráveis verificadas. RECUPERAÇÃO: APROVADA.');
} finally {
  if(mqParado) docker('start','cinebridge-mq');
  if(notParado) docker('start','cinebridge-notificacoes');
}
