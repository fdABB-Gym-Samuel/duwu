// Runs scripts/eval/cli.ts through Vite's module loader (no extra dependencies).
// Usage: node scripts/eval/run.mjs <command> [args…]   (see cli.ts)
import { createServer } from 'vite';

const server = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
try {
	const cli = await server.ssrLoadModule('/scripts/eval/cli.ts');
	await cli.main(process.argv.slice(2));
} catch (e) {
	console.error(e instanceof Error ? e.message : e);
	process.exitCode = 1;
} finally {
	await server.close();
}
