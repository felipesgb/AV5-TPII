import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Policy } from '../src/governance/policy.ts';
import type { Snapshot } from '../src/governance/policy.ts';
import { defaults } from '../src/observability/config.ts';
import { Docker } from '../src/governance/docker.ts';
import { Storage } from '../src/governance/storage.ts';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
const snapshot=(changes:Partial<Snapshot>={}):Snapshot=>({latency:null,cacheHit:null,cpu:{},...changes});
test('latência >2 segundos durante cinco minutos troca uma vez; limiar exato não dispara',()=>{
  const p=new Policy();
  for(let now=0;now<300000;now+=15000)assert.deepEqual(p.evaluate(snapshot({latency:2.1}),now,{}),[]);
  const d=p.evaluate(snapshot({latency:2.1}),300000,{});assert.equal(d[0]?.action,'strategy_budget');assert.equal(d[0]?.config?.strategy,'orcamento');
  assert.deepEqual(p.evaluate(snapshot({latency:3}),315000,{}),[]);
  const boundary=new Policy();for(let now=0;now<=360000;now+=15000)assert.deepEqual(boundary.evaluate(snapshot({latency:2}),now,{}),[]);
});
test('métrica ausente, queda abaixo do limiar e interrupção reiniciam contagem',()=>{
  for(const interruption of [snapshot(),snapshot({latency:1})]){
    const p=new Policy();for(let now=0;now<=285000;now+=15000)p.evaluate(snapshot({latency:3}),now,{});
    p.evaluate(interruption,300000,{});assert.deepEqual(p.evaluate(snapshot({latency:3}),315000,{}),[]);
  }
  const p=new Policy();p.evaluate(snapshot({latency:3}),0,{});assert.deepEqual(p.evaluate(snapshot({latency:3}),300000,{}),[]);
});
test('cache ajusta TTL com cooldown, limites, e não reage a ausência de amostras',()=>{
  const p=new Policy();assert.equal(p.evaluate(snapshot({cacheHit:.2}),0,{})[0]?.config?.cacheTtlMs,10000);
  assert.deepEqual(p.evaluate(snapshot({cacheHit:.2}),15000,{}),[]);
  assert.equal(p.evaluate(snapshot({cacheHit:.9}),300000,{})[0]?.config?.cacheTtlMs,5000);
  assert.deepEqual(p.evaluate(snapshot({cacheHit:null}),600000,{}),[]);
  const limit=new Policy({...defaults,cacheTtlMs:60000});assert.deepEqual(limit.evaluate(snapshot({cacheHit:.2}),0,{}),[]);
});
test('CPU alta exige dez minutos; máximo de uma extra, queda encerra apenas extras',()=>{
  const p=new Policy();for(let now=0;now<600000;now+=15000)assert.deepEqual(p.evaluate(snapshot({cpu:{profissionais:.71}}),now,{}),[]);
  assert.deepEqual(p.evaluate(snapshot({cpu:{profissionais:.71}}),600000,{}),[{action:'scale_up',service:'profissionais'}]);
  assert.deepEqual(p.evaluate(snapshot({cpu:{profissionais:.8}}),615000,{profissionais:1}),[]);
  assert.deepEqual(p.evaluate(snapshot({cpu:{profissionais:.2}}),915000,{profissionais:1}),[{action:'scale_down',service:'profissionais'}]);
  assert.deepEqual(p.evaluate(snapshot({cpu:{profissionais:.2}}),930000,{}),[]);
});
test('compressão reduz trabalho sob CPU alta e restaura o nível normal',()=>{
  const p=new Policy();assert.equal(p.evaluate(snapshot({cpu:{api:.8}}),0,{})[0]?.config?.compressionLevel,1);
  assert.equal(p.evaluate(snapshot({cpu:{api:.2}}),15000,{})[0]?.config?.compressionLevel,6);
});
test('Docker clona somente serviço autorizado, sem portas do host, e remove apenas extra',async()=>{
  const docker=new Docker('test');const calls:any[]=[];let extra=false;
  docker.request=async(path,method='GET',body?)=>{
    calls.push({path,method,body});
    if(path==='/containers/json?all=true')return [{Id:'original',State:'running',Labels:{'com.docker.compose.project':'test','com.docker.compose.service':'cinebridge-api'}},...(extra?[{Id:'extra',State:'running',Labels:{'cinebridge.project':'test','cinebridge.service':'api','cinebridge.extra':'true'}}]:[])];
    if(path==='/containers/original/json')return {Image:'sha256:image',Config:{Env:['SERVICO=api']},HostConfig:{LogConfig:{Type:'json-file'}},NetworkSettings:{Networks:{'test_cinebridge-net':{}}}};
    if(path.startsWith('/containers/create')){extra=true;return {Id:'extra'};}
  };
  await assert.rejects(docker.scale('banco',true),/não autorizado/);
  await docker.scale('api',true);const body=calls.find(c=>c.path.startsWith('/containers/create')).body;
  assert.equal(body.Image,'sha256:image');assert.equal(body.HostConfig.PortBindings,undefined);
  assert.deepEqual(body.NetworkingConfig.EndpointsConfig['test_cinebridge-net'].Aliases,['cinebridge-api']);
  await docker.scale('api',true);assert.equal(calls.filter(c=>c.path.startsWith('/containers/create')).length,1);
  await docker.scale('api',false);assert.ok(calls.some(c=>c.path==='/containers/extra' && c.method==='DELETE'));
  assert.ok(!calls.some(c=>c.path==='/containers/original' && c.method==='DELETE'));
});
test('auditoria é persistida e compactada por tamanho com conteúdo recuperável',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'cinebridge-av5-'));
  try{
    const s=new Storage(dir);await s.init();await s.save('config.json',{version:2});assert.deepEqual(await s.load('config.json'),{version:2});
    await s.audit({action:'cache_expand',trace_id:'abc'});await s.maintain(1);
    const archive=(await readdir(dir)).find(f=>f.endsWith('.gz'))!;
    const record=JSON.parse(gunzipSync(await readFile(join(dir,archive))).toString());assert.equal(record.action,'cache_expand');
    assert.equal(await readFile(join(dir,'audit.jsonl'),'utf8'),'');
  }finally{await rm(dir,{recursive:true,force:true});}
});
