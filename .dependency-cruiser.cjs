// A module is lib/<name>.ts and lib/<name>/. The files of the api module put the other modules together.
const API_LIB = '^lib/(cache|http|resolve|card)\\.ts$';
const CODE = '^(src|lib|app|components|tools)/';
// Clients with keys and heavy SDKs, kept out of the browser bundle. node_modules can be a symlink, so the path isn't anchored.
const SERVER_NPM = '(^|/)node_modules/(@upstash/redis|@anthropic-ai/sdk|@cetusprotocol/aggregator-sdk|@modelcontextprotocol/server)/';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-cross-module',
      comment: 'A module imports only src/contracts, lib/thresholds.ts and npm; app/api and tools put modules together',
      severity: 'error',
      from: { path: '^lib/([^/.]+)', pathNot: API_LIB },
      to: { path: '^(lib|app|components|tools)/', pathNot: '^lib/(thresholds\\.ts$|$1(\\.ts$|/))' },
    },
    {
      name: 'no-deep-lib',
      comment: 'From outside, a module is only lib/<name>.ts',
      severity: 'error',
      from: { path: ['^(app|components|tools)/', API_LIB] },
      to: { path: '^lib/[^/]+/' },
    },
    {
      name: 'contracts-are-leaves',
      comment: 'Contracts do not depend on modules',
      severity: 'error',
      from: { path: '^src/contracts/' },
      to: { path: '^(lib|app|components|tools)/' },
    },
    {
      name: 'web-no-server',
      comment: 'Screens get data through routes; only pure modules and readCard on /v/[id] are imported directly',
      severity: 'error',
      from: { path: '^(components|app)/', pathNot: '^app/api/' },
      to: { path: ['^(lib|app/api|tools)/', SERVER_NPM], pathNot: '^lib/((curve|verdict)\\.ts$|thresholds\\.ts$|card\\.ts$)' },
    },
    {
      name: 'card-only-on-card-page',
      comment: 'lib/card.ts reads Redis: only the server page /v/[id] may use it',
      severity: 'error',
      from: { path: '^(components|app)/', pathNot: '^app/(api|v)/' },
      to: { path: '^lib/card\\.ts$' },
    },
    {
      name: 'no-jsonrpc',
      comment: 'Reads go through GraphQL, sending through gRPC (ADR-0004)',
      severity: 'error',
      from: { path: CODE },
      to: { path: '@mysten/sui/(dist/)?jsonRpc' },
    },
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-test-imports-in-src',
      comment: 'Production code does not import tests',
      severity: 'error',
      from: { path: CODE },
      to: { path: '^(tests|e2e)/' },
    },
    {
      name: 'not-to-unresolvable',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['import', 'types', 'node', 'default'] },
  },
};
