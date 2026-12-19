import { pathToFileURL } from 'node:url';
import { DomainError } from './domain.js';
import type { AppConfig } from './compose.js';
import { compose, loadConfig } from './compose.js';

export async function runCli(argv: string[], config: AppConfig = loadConfig()): Promise<number> {
  const contactId = flag(argv, '--contactId');
  const channelsArg = flag(argv, '--channels') ?? flag(argv, '--channel');
  const message = flag(argv, '--message');
  const subject = flag(argv, '--subject');
  const channels = channelsArg ? channelsArg.split(',').map((channel) => channel.trim()).filter(Boolean) : [];
  const { application, shutdown } = await compose(config);
  try {
    const notifications = await application.sendNotification.execute({
      contactId: contactId === undefined ? undefined : Number(contactId),
      channels,
      message,
      subject,
    });
    console.log(JSON.stringify(notifications.map((notification) => notification.toProps()), null, 2));
    return 0;
  } catch (error) {
    console.error(error instanceof DomainError ? error.message : 'erro interno');
    return 1;
  } finally {
    await shutdown();
  }
}

function flag(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (import.meta.url === entry) {
  process.exitCode = await runCli(process.argv);
}
