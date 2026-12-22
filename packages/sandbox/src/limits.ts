// The words and types for a stopped call. The package's own types come from here, not realm.ts: QuickJS's types need a
// newer `lib` than a designer's game sets.
export type FaultCode = 'cpu' | 'memory' | 'stack' | 'error';
export type Outcome = { ok: true; value: string } | { ok: false; code: FaultCode; message: string };
export type Limits = { memoryBytes: number; stackBytes: number };

const MiB = 1024 * 1024;
export const limitMessage = (code: FaultCode | 'crash', ms: number, { memoryBytes, stackBytes }: Limits) =>
  code === 'cpu' ? `The game's rules ran past their ${ms} ms time limit and were stopped.`
  : code === 'memory' ? `The game's rules used more than their ${Math.round(memoryBytes / MiB)} MiB memory limit and were stopped.`
  : code === 'stack' ? `The game's rules nested calls past their ${Math.round(stackBytes / 1024)} KiB stack limit and were stopped.`
  : `The game's rules crashed their sandbox and were stopped.`;
