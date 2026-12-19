import { pathToFileURL } from 'node:url';
import { compose, loadConfig } from './compose.js';

export async function createApp() {
  const { http } = await compose(loadConfig());
  return http;
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (import.meta.url === entry) {
  const { port } = loadConfig();
  const app = await createApp();
  app.listen(port, () => {
    console.log(`Aula 07 - notificações rodando em http://localhost:${port}`);
  });
}
