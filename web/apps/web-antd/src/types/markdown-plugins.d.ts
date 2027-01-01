declare module 'markdown-it-task-lists' {
  import type { MarkdownIt } from 'markdown-it';

  const taskLists: (parser: MarkdownIt) => void;
  export default taskLists;
}

declare module 'markdown-it-mark' {
  import type { MarkdownIt } from 'markdown-it';
  const mark: (parser: MarkdownIt) => void;
  export default mark;
}

declare module 'markdown-it-sub' {
  import type { MarkdownIt } from 'markdown-it';
  const sub: (parser: MarkdownIt) => void;
  export default sub;
}

declare module 'markdown-it-sup' {
  import type { MarkdownIt } from 'markdown-it';
  const sup: (parser: MarkdownIt) => void;
  export default sup;
}

declare module 'markdown-it-footnote' {
  import type { MarkdownIt } from 'markdown-it';
  const footnote: (parser: MarkdownIt) => void;
  export default footnote;
}
