import { build } from 'esbuild';
await build({ entryPoints: ['src/distributed/main.ts'], outfile: 'dist/main.js', bundle: true, packages: 'external', platform: 'node', format: 'esm', target: 'node18', sourcemap: true });

await build({ entryPoints: ['src/governance/main.ts'], outfile: 'dist/governance.js', bundle: true, packages: 'external', platform: 'node', format: 'esm', target: 'node24', sourcemap: true });

await build({ entryPoints: ['scripts/verify-governance.ts'], outfile: 'dist/verify-governance.js', bundle: true, packages: 'external', platform: 'node', format: 'esm', target: 'node24' });

await build({ entryPoints: ['scripts/cleanup-replicas.ts'], outfile: 'dist/cleanup-replicas.js', bundle: true, packages: 'external', platform: 'node', format: 'esm', target: 'node24' });
