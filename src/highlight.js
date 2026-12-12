import hljs from "highlight.js/lib/core";
import javascript from "highlight.js/lib/languages/javascript";
hljs.registerLanguage("javascript", javascript);
import typescript from "highlight.js/lib/languages/typescript";
hljs.registerLanguage("typescript", typescript);
import go from "highlight.js/lib/languages/go";
hljs.registerLanguage("go", go);
import python from "highlight.js/lib/languages/python";
hljs.registerLanguage("python", python);
import java from "highlight.js/lib/languages/java";
hljs.registerLanguage("java", java);
import c from "highlight.js/lib/languages/c";
hljs.registerLanguage("c", c);
import cpp from "highlight.js/lib/languages/cpp";
hljs.registerLanguage("cpp", cpp);
import rust from "highlight.js/lib/languages/rust";
hljs.registerLanguage("rust", rust);
import sql from "highlight.js/lib/languages/sql";
hljs.registerLanguage("sql", sql);
import json from "highlight.js/lib/languages/json";
hljs.registerLanguage("json", json);
import bash from "highlight.js/lib/languages/bash";
hljs.registerLanguage("bash", bash);
import xml from "highlight.js/lib/languages/xml";
hljs.registerLanguage("xml", xml);
import css from "highlight.js/lib/languages/css";
hljs.registerLanguage("css", css);
import yaml from "highlight.js/lib/languages/yaml";
hljs.registerLanguage("yaml", yaml);
import markdown from "highlight.js/lib/languages/markdown";
hljs.registerLanguage("markdown", markdown);
import lisp from "highlight.js/lib/languages/lisp";
hljs.registerLanguage("lisp", lisp);
import scheme from "highlight.js/lib/languages/scheme";
hljs.registerLanguage("scheme", scheme);
export function highlight(value, language) {
  if (!language || value.length > 100000 || !hljs.getLanguage(language))
    return null;
  try {
    return hljs.highlight(value, { language, ignoreIllegals: true }).value;
  } catch {
    return null;
  }
}
