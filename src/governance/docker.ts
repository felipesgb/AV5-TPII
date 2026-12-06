import http from 'node:http';
import { metrics } from '../observability/telemetry.ts';
import { services } from './policy.ts';

export class Docker {
  project: string;
  private previous = new Map<string, { cpu: number; system: number }>();
  constructor(project = process.env.COMPOSE_PROJECT_NAME ?? 'cinebridge-av5') { this.project = project; }
  async request(path: string, method = 'GET', body?: unknown): Promise<any> {
    return new Promise((resolve,reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const req = http.request({ socketPath: process.env.DOCKER_SOCKET ?? '/var/run/docker.sock', path: '/v1.45'+path, method,
        headers: data ? { 'content-type':'application/json', 'content-length':Buffer.byteLength(data) } : {}, timeout: 8000 }, res => {
        let result='';res.setEncoding('utf8');res.on('data',c=>result+=c);res.on('end',()=> {
          if ((res.statusCode ?? 500) >= 400) return reject(new Error(`Docker ${method} ${path}: ${res.statusCode} ${result}`));
          try { resolve(result ? JSON.parse(result) : undefined); } catch { resolve(result); }
        });
      });req.on('timeout',()=>req.destroy(new Error('Docker timeout')));req.on('error',reject);req.end(data);
    });
  }
  async containers() {
    const all: any[] = await this.request('/containers/json?all=true');
    return all.filter(c => c.Labels?.['com.docker.compose.project'] === this.project || c.Labels?.['cinebridge.project'] === this.project);
  }
  name(c: any): string { return c.Labels?.['cinebridge.service'] ?? c.Labels?.['com.docker.compose.service']?.replace(/^cinebridge-/, '') ?? 'infra'; }
  async counts() {
    const out: Record<string,number> = {};
    for (const c of await this.containers()) if(c.Labels?.['cinebridge.extra'] === 'true' && c.State === 'running') out[this.name(c)] = (out[this.name(c)] ?? 0)+1;
    return out;
  }
  async targets() {
    return (await this.containers()).filter(c => c.State === 'running' && services.includes(this.name(c) as any)).map(c=> {
      const name=this.name(c), port=3000+services.indexOf(name as any);
      return { targets: [`${c.Id.slice(0,12)}:${port}`], labels: { service: `cinebridge-${name}`, container: c.Names[0].replace(/^\//,'') } };
    });
  }
  async sample() {
    const list = (await this.containers()).filter(c=>c.State === 'running');
    metrics.dockerCpu.reset();metrics.dockerMemory.reset();
    await Promise.all(list.map(async c=> {
      const s = await this.request(`/containers/${c.Id}/stats?stream=false&one-shot=true`);
      const cpu=s.cpu_stats.cpu_usage.total_usage, system=s.cpu_stats.system_cpu_usage;
      const prev=this.previous.get(c.Id); this.previous.set(c.Id,{cpu,system});
      const labels={ container:c.Names[0].replace(/^\//,''), target_service:this.name(c) };
      if(prev && system>prev.system) metrics.dockerCpu.set(labels, Math.max(0,(cpu-prev.cpu)/(system-prev.system)*(s.cpu_stats.online_cpus ?? 1)));
      metrics.dockerMemory.set(labels, Math.max(0,(s.memory_stats.usage ?? 0)-(s.memory_stats.stats?.inactive_file ?? 0)));
    }));
    const counts = await this.counts(); for(const n of services) metrics.replicas.set({target_service:n},counts[n] ?? 0);
    const ids = new Set(list.map(c=>c.Id));for(const id of this.previous.keys()) if(!ids.has(id))this.previous.delete(id);
  }
  async scale(name: string, up: boolean) {
    if (!services.includes(name as any)) throw new Error('Serviço não autorizado para escalonamento.');
    const list = await this.containers();
    const extras=list.filter(c=>this.name(c)===name && c.Labels?.['cinebridge.extra']==='true');
    if(!up) { for(const c of extras) { if(c.State==='running') await this.request(`/containers/${c.Id}/stop?t=10`,'POST'); await this.request(`/containers/${c.Id}`,'DELETE'); }return; }
    if(extras.some(c=>c.State==='running'))return;
    for(const c of extras)await this.request(`/containers/${c.Id}`,'DELETE');
    const original=list.find(c=>this.name(c)===name && c.Labels?.['cinebridge.extra']!=='true' && c.State==='running');
    if(!original)throw new Error('Container original indisponível.');
    const spec=await this.request(`/containers/${original.Id}/json`);
    const network=Object.keys(spec.NetworkSettings.Networks).find(n=>n.endsWith('_cinebridge-net'));
    if(!network)throw new Error('Rede cinebridge-net não encontrada.');
    const containerName=`${this.project}-${name}-extra`;
    const { Id } = await this.request(`/containers/create?name=${containerName}`,'POST',{
      Image:spec.Image, Env:spec.Config.Env, Cmd:spec.Config.Cmd, Entrypoint:spec.Config.Entrypoint, User:spec.Config.User,
      WorkingDir:spec.Config.WorkingDir, Healthcheck:spec.Config.Healthcheck, ExposedPorts:spec.Config.ExposedPorts,
      Labels:{'cinebridge.project':this.project,'cinebridge.service':name,'cinebridge.extra':'true'},
      HostConfig:{ NetworkMode:network, Init:true, RestartPolicy:{Name:'unless-stopped'}, LogConfig:spec.HostConfig.LogConfig,
        Memory:536870912, NanoCpus:1000000000 },
      NetworkingConfig:{EndpointsConfig:{[network]:{Aliases:[`cinebridge-${name}`]}}},
    });
    try { await this.request(`/containers/${Id}/start`,'POST'); }
    catch(e) { await this.request(`/containers/${Id}`,'DELETE').catch(()=>{});throw e; }
  }
}
