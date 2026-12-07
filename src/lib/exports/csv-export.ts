function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  // Prevent CSV formula injection in Excel
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCsvDocument(
  metaLines: string[],
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>
): string {
  const lines: string[] = [];
  for (const m of metaLines) {
    lines.push(escapeCsvCell(m));
  }
  lines.push(headers.map((h) => escapeCsvCell(h)).join(","));
  for (const r of rows) {
    lines.push(r.map((cell) => escapeCsvCell(cell)).join(","));
  }
  return "\uFEFF" + lines.join("\r\n");
}
