// Архитектурные границы. Имена правил — это check: depcruise:<имя> в INVARIANTS.md.
// Новое правило = ADR + строка в INVARIANTS.md.
// Модули — lib/<имя>.ts и lib/<имя>/. Файлы модуля api (cache, http, resolve, card) собирают остальные модули.
const API_LIB = '^lib/(cache|http|resolve|card)\\.ts$';
const CODE = '^(src|lib|app|components|tools)/';
// Клиенты с ключами и тяжёлые SDK: в сборку браузера не попадают. node_modules бывает ссылкой — путь не с начала.
const SERVER_NPM = '(^|/)node_modules/(@upstash/redis|@anthropic-ai/sdk|@cetusprotocol/aggregator-sdk|@modelcontextprotocol/server)/';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-cross-module',
      comment: 'Модуль импортирует только src/contracts, lib/thresholds.ts и npm; собирают модули app/api и tools',
      severity: 'error',
      from: { path: '^lib/([^/.]+)', pathNot: API_LIB },
      to: { path: '^(lib|app|components|tools)/', pathNot: '^lib/(thresholds\\.ts$|$1(\\.ts$|/))' },
    },
    {
      name: 'no-deep-lib',
      comment: 'Снаружи модуль виден только через lib/<имя>.ts',
      severity: 'error',
      from: { path: ['^(app|components|tools)/', API_LIB] },
      to: { path: '^lib/[^/]+/' },
    },
    {
      name: 'contracts-are-leaves',
      comment: 'Контракты не зависят от модулей',
      severity: 'error',
      from: { path: '^src/contracts/' },
      to: { path: '^(lib|app|components|tools)/' },
    },
    {
      name: 'web-no-server',
      comment: 'Экраны берут данные через маршруты; напрямую — только чистые модули и readCard на /v/[id]',
      severity: 'error',
      from: { path: '^(components|app)/', pathNot: '^app/api/' },
      to: { path: ['^(lib|app/api|tools)/', SERVER_NPM], pathNot: '^lib/((curve|verdict)\\.ts$|thresholds\\.ts$|card\\.ts$)' },
    },
    {
      name: 'card-only-on-card-page',
      comment: 'lib/card.ts читает Redis: только серверная страница /v/[id]',
      severity: 'error',
      from: { path: '^(components|app)/', pathNot: '^app/(api|v)/' },
      to: { path: '^lib/card\\.ts$' },
    },
    {
      name: 'no-jsonrpc',
      comment: 'Чтение — GraphQL, отправка — gRPC (ADR-0004)',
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
      comment: 'Прод-код не импортирует тесты',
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
