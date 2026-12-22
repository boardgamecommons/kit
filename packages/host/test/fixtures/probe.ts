// Runs calls on the hosted rules sandbox and says what they cost. Tests only.
import { freshRules, rulesSandbox, runRules } from '../../src/rules.ts';

type Call = Parameters<typeof runRules>[0];

// Every engine this Worker makes, counted by the memory made for it.
let engines = 0;
/** How many of the next ones fail. */
let noMemory = 0;
WebAssembly.Memory = new Proxy(WebAssembly.Memory, {
  construct(target, args: [WebAssembly.MemoryDescriptor]) {
    if (noMemory-- > 0) throw new RangeError('no memory for an engine');
    engines++;
    return new target(...args);
  },
});

export default {
  async fetch(req: Request): Promise<Response> {
    const { pathname } = new URL(req.url);
    const body = (await req.json()) as any;
    if (pathname === '/calls') {
      const results = [];
      for (const call of body as Call[]) results.push(await runRules(call));
      return Response.json(results);
    }
    if (pathname === '/fresh') {
      const run = freshRules(body.bundle);
      const before = engines;
      // Made together, as admission asks for every seat's view at once.
      const results = await Promise.all((body.calls as Call[]).map((call) => run(call.op, call.argsJson, call.cpuMs)));
      return Response.json({ results, engines: engines - before });
    }
    // /storage: the SANDBOX contract over storage that fails `failures` times before it answers. `allow` is a limit
    // for all the calls together.
    let { failures, rules, version, times = 2, allow } = body;
    if (body.noMemory) {
      // Runs this isolate's engine out of memory, so that the next call needs a new one.
      await runRules({ digest: 'end', bundle: `globalThis.__bgc = () => { for (;;) new Array(1e6).fill(0); };`, op: '', argsJson: '', cpuMs: 1 });
      noMemory = body.noMemory;
    }
    const sandbox = rulesSandbox({
      async get() {
        if (failures-- > 0) throw new Error('storage is down');
        return rules === null ? null : { text: async () => rules };
      },
    });
    if (allow) sandbox.allow(allow);
    const answers = [];
    for (let i = 0; i < times; i++) {
      const res = await sandbox.fetch('http://sandbox/run', { body: JSON.stringify({ version, op: 'x', args: '{}' }) });
      answers.push({ status: res.status, ...((await res.json()) as object) });
    }
    return Response.json(answers);
  },
};
