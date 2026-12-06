import { Docker } from '../src/governance/docker.ts';
import { services } from '../src/governance/policy.ts';
const docker=new Docker();
for(const service of services)await docker.scale(service,false);
console.log('Réplicas extras desta stack removidas; serviços originais preservados.');
