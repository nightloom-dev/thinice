import type { NextConfig } from 'next';

// Stops `next dev` from writing its own instruction file into the project root.
const config: NextConfig = {
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
