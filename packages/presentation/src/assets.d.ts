// bgc's bundler turns imported audio into data: URIs (packages/cli/src/bundle.ts).
declare module '*.wav' {
  const src: string;
  export default src;
}
declare module '*.mp3' {
  const src: string;
  export default src;
}
declare module '*.ogg' {
  const src: string;
  export default src;
}

// A picture becomes a file beside main.js, and `src` its address, for `p.image(src)`.
declare module '*.webp' {
  const src: string;
  export default src;
}

// esbuild emits imported CSS as its own file (ui/main.css).
declare module '*.css';
