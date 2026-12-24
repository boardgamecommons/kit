// The Reference host in a process of its own, so a test can read everything it writes to its terminal.
import { startStack } from '@boardgamecommons/runtime';

const stack = await startStack({ dataDir: process.argv[2], logLevel: 'info' });
process.send!({ url: stack.apiUrl });
process.once('message', async () => {
  await stack.stop();
  process.disconnect?.();
});
