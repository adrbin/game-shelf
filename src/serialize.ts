// JSON lives inside a script element, so escape HTML-significant characters.
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export function inlineScript(code: string): string {
  return code.replace(/<\/script/gi, '<\\/script');
}
