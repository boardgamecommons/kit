/** Runs its jobs one after another. With `turnMs`, one that never settles gives up its turn after that long. */
export function queue(turnMs?: number) {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(job: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      last = last.then(() => {
        const done = job();
        done.then(resolve, reject);
        const settled = done.then(() => {}, () => {});
        if (turnMs === undefined) return settled;
        let timer: ReturnType<typeof setTimeout>;
        return Promise.race([settled, new Promise<void>((next) => (timer = setTimeout(next, turnMs)))]).finally(() => clearTimeout(timer));
      });
    });
}
