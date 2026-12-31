import type { NextConfig } from 'next';

const config: NextConfig = {
  // Stops `next dev` from writing its own instruction file into the project root.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // A returning reader has the fonts at once. After a week the browser looks for a new version, but still shows the old one that time.
  headers: async () => [{ source: '/fonts/:file*', headers: [{ key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=31536000' }] }],
};

export default config;
