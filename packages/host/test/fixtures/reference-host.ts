// The Reference host in a process of its own, so a test can read everything it writes to its terminal.
import { startStack } from '@boardgamecommons/runtime';

const stack = await startStack({ dataDir: process.argv[2], logLevel: 'info', chatCheck: { key: process.argv[3], url: process.argv[4] } });
process.send!({ url: stack.apiUrl });
process.once('message', async () => {
  await stack.stop();
  process.disconnect?.();
});
