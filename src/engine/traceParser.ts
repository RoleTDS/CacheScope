export interface MemoryAccessOp {
  lineNumber: number;
  operation: "read" | "write";
  address: number;
  value?: number;
  raw: string;
}

export type TraceParseResult =
  | { ok: true; operations: MemoryAccessOp[] }
  | { ok: false; errors: string[] };

function parseNonNegativeInt(token: string): number | null {
  if (/^0x[0-9a-f]+$/i.test(token)) {
    const parsed = Number.parseInt(token, 16);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }

  if (/^\d+$/.test(token)) {
    const parsed = Number.parseInt(token, 10);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }

  return null;
}

export function parseAccessSequence(
  input: string,
  memorySizeBytes: number
): TraceParseResult {
  const lines = input.split(/\r?\n/);
  const operations: MemoryAccessOp[] = [];
  const errors: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      continue;
    }

    const lineNumber = i + 1;
    const parts = trimmed.split(/\s+/);
    const opcode = parts[0].toUpperCase();

    if (opcode === "R") {
      if (parts.length !== 2) {
        errors.push(`Line ${lineNumber}: Read syntax must be "R <address>".`);
        continue;
      }

      const address = parseNonNegativeInt(parts[1]);
      if (address === null || address < 0 || address >= memorySizeBytes) {
        errors.push(
          `Line ${lineNumber}: Address "${parts[1]}" must be an integer in 0..${memorySizeBytes - 1} (decimal or 0x hex).`
        );
        continue;
      }

      operations.push({
        lineNumber,
        operation: "read",
        address,
        raw: trimmed,
      });
    } else if (opcode === "W") {
      if (parts.length !== 3) {
        errors.push(
          `Line ${lineNumber}: Write syntax must be "W <address> <byteValue>".`
        );
        continue;
      }

      const address = parseNonNegativeInt(parts[1]);
      if (address === null || address < 0 || address >= memorySizeBytes) {
        errors.push(
          `Line ${lineNumber}: Address "${parts[1]}" must be an integer in 0..${memorySizeBytes - 1} (decimal or 0x hex).`
        );
        continue;
      }

      const value = parseNonNegativeInt(parts[2]);
      if (value === null || value < 0 || value > 255) {
        errors.push(
          `Line ${lineNumber}: Write value "${parts[2]}" must be a byte (0–255).`
        );
        continue;
      }

      operations.push({
        lineNumber,
        operation: "write",
        address,
        value,
        raw: trimmed,
      });
    } else {
      errors.push(
        `Line ${lineNumber}: Unknown operation "${parts[0]}". Use "R" or "W".`
      );
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  if (operations.length === 0) {
    return {
      ok: false,
      errors: ["Sequence is empty. Enter at least one R or W operation."],
    };
  }

  return { ok: true, operations };
}
