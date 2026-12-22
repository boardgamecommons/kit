// Which item the pointer or keyboard focus is on. Kept out of React state, so pointing at 121 cells never re-renders the table.
export interface Pointer {
  readonly id: string | null;
  set(id: string | null): void;
  listen(f: () => void): () => void;
}

export function makePointer(): Pointer {
  let id: string | null = null;
  const heard = new Set<() => void>();
  return {
    get id() {
      return id;
    },
    set(next) {
      if (next === id) return;
      id = next;
      for (const f of heard) f();
    },
    listen(f) {
      heard.add(f);
      return () => void heard.delete(f);
    },
  };
}
