export function orderReference(id: string): string {
  return id.startsWith("demo-")
    ? `INT-${id.toUpperCase()}`
    : `INT-${id.replaceAll("-", "").slice(0, 6).toUpperCase()}`;
}

/** An assistance request is not a dossier: its own prefix, never « INT- ». */
export function supportReference(id: string): string {
  return `AST-${id.replaceAll("-", "").slice(0, 6).toUpperCase()}`;
}

export function parseOrderReference(input: string): string | null {
  const match = /^(?:INT-)?([A-F0-9]{6})$/i.exec(input.trim());
  return match ? `INT-${match[1].toUpperCase()}` : null;
}

/** Quote reference shown everywhere (screens, documents, invoice PDF): DEV- + 6 first hex characters. */
export function quoteReference(id: string): string {
  return id.startsWith("quote-")
    ? `DEV-${id.slice(6).toUpperCase()}`
    : `DEV-${id.replaceAll("-", "").slice(0, 6).toUpperCase()}`;
}
