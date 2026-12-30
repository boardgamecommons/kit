// Which item the pointer or keyboard focus is on, and where on it a finger or mouse is. Kept out of React state, so pointing at 121 cells never
// re-renders the table.

/** Where a finger or a mouse is, in scene units. */
export interface Finger {
  /** The item it is on. */
  id: string;
  x: number;
  y: number;
  /** Pressing, not only passing over. */
  down: boolean;
}

export interface Pointer {
  readonly id: string | null;
  set(id: string | null): void;
  listen(f: () => void): () => void;
  /** Tells whoever follows the finger where it is now. `at` is only asked when somebody does. */
  touch(at: () => Finger | null): void;
  follow(f: (finger: Finger | null) => void): () => void;
}

export function makePointer(): Pointer {
  let id: string | null = null;
  const heard = new Set<() => void>();
  const followed = new Set<(finger: Finger | null) => void>();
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
    touch(at) {
      if (!followed.size) return;
      const finger = at();
      for (const f of followed) f(finger);
    },
    follow(f) {
      followed.add(f);
      return () => void followed.delete(f);
    },
  };
}
