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

// esbuild emits imported CSS as its own file (ui/main.css).
declare module '*.css';
