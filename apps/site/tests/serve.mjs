import { CODE, serve } from './fixtures.mjs';

const server = await serve({ port: Number(process.argv[2] ?? 8080) });
const page = `http://localhost:${server.address().port}`;
console.log(`${page}/\n${page}/i/#s=wss://relais.exemple.net&c=${CODE}&h=Alice&g=Bob`);
