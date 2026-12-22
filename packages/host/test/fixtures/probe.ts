// Runs calls on the hosted rules sandbox and says what they cost. Tests only.
import { freshRules, rulesSandbox, runRules } from '../../src/rules.ts';

type Call = Parameters<typeof runRules>[0];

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
      const results = [];
      for (const call of body.calls as Call[]) results.push(await run(call.op, call.argsJson, call.cpuMs));
      return Response.json(results);
    }
    // /storage: the SANDBOX contract over storage that fails `failures` times before it answers.
    let { failures, rules, version } = body;
    const sandbox = rulesSandbox({
      async get() {
        if (failures-- > 0) throw new Error('storage is down');
        return rules === null ? null : { text: async () => rules };
      },
    });
    const answers = [];
    for (let i = 0; i < 2; i++) {
      const res = await sandbox.fetch('http://sandbox/run', { body: JSON.stringify({ version, op: 'x', args: '{}' }) });
      answers.push({ status: res.status, ...((await res.json()) as object) });
    }
    return Response.json(answers);
  },
};
