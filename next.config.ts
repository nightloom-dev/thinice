import type { NextConfig } from 'next';

const config: NextConfig = {
  // Stops `next dev` from writing its own instruction file into the project root.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // A returning reader has the fonts at once. A new version under the same name arrives in a week at most.
  headers: async () => [{ source: '/fonts/:file*', headers: [{ key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=31536000' }] }],
};

export default config;
