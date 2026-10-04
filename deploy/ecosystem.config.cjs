// pm2 process file (works on Windows, Linux and macOS):
//   npm i -g pm2
//   npm run build
//   pm2 start deploy/ecosystem.config.cjs --env production
//   pm2 save          (and on Windows: npm i -g pm2-windows-startup && pm2-startup install)
// Secrets come from the .env file in the repository root (or set them in the service's environment); never commit them.
module.exports = {
  apps: [
    {
      name: 'support-api',
      script: 'dist/api/main.mjs',
      cwd: __dirname + '/..',
      instances: 1,                 // SQLite: keep one writer process. With PostgreSQL you may run several (see docs/deployment.md)
      exec_mode: 'fork',
      max_memory_restart: '600M',
      kill_timeout: 20000,          // the API drains in-flight requests on SIGTERM
      env: { NODE_ENV: 'development' },
      env_production: { NODE_ENV: 'production', PORT: 4000, HOST: '127.0.0.1', TRUST_PROXY: '1' },
    },
    {
      name: 'support-web',
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3100 -H 127.0.0.1',
      cwd: __dirname + '/../apps/web',
      env_production: { NODE_ENV: 'production' },
    },
  ],
};
