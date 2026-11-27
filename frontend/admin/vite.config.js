import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const { VITE_SUKOON_API_URL } = loadEnv(mode, process.cwd(), 'VITE_');
  const api = VITE_SUKOON_API_URL || (process.env.VERCEL === '1' ? 'https://sukoon-6fnt.onrender.com' : '');
  if (api) {
    const origin = new URL(api);
    if (origin.protocol !== 'https:' || origin.origin !== api.replace(/\/$/, '')) {
      throw new Error('VITE_SUKOON_API_URL must be an HTTPS origin without a path, credentials, query, or fragment.');
    }
  }
  return {
    base: api ? '/' : '/console/',
    define: { __SUKOON_API_URL__: JSON.stringify(api) },
    server: { host: '127.0.0.1', proxy: { '/admin': 'http://127.0.0.1:8001' } },
  };
});
