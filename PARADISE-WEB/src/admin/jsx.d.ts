// The website has no @types/react installed (it builds with esbuild, which does not type-check). This lets `tsc`
// accept React's `key` prop on components; it adds no runtime code.
declare namespace JSX {
  interface IntrinsicAttributes {
    key?: string | number | null;
  }
}
