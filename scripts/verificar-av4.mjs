import { spawnSync } from 'node:child_process';
const r = spawnSync(process.execPath,['--test','tests/distributed.test.ts'],{stdio:'inherit',env:{...process.env,AV4_INTEGRATION:'1'}});
process.exitCode=r.status??1;
