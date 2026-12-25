// Escape HTML-significant characters and JavaScript line separators.
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export function gameDataScript(value: unknown): string {
  return `window.gameShelfData = ${scriptJson(value)};\n`;
}
