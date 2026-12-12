declare const katex: {
  renderToString(
    source: string,
    options?: {
      displayMode?: boolean;
      trust?: boolean;
      maxSize?: number;
      maxExpand?: number;
      throwOnError?: boolean;
      strict?: string | boolean;
    },
  ): string;
};
export default katex;
