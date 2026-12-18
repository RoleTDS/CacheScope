import { describe, expect, it } from "vitest";

import { parseAccessSequence } from "./traceParser";

describe("parseAccessSequence", () => {
  it("parses valid decimal and hexadecimal read/write operations", () => {
    const input = `
      R 0x00
      r 4
      W 0x10 255
      w 32 0x2A
    `;

    const result = parseAccessSequence(input, 256);

    expect(result).toEqual({
      ok: true,
      operations: [
        { lineNumber: 2, operation: "read", address: 0, raw: "R 0x00" },
        { lineNumber: 3, operation: "read", address: 4, raw: "r 4" },
        { lineNumber: 4, operation: "write", address: 16, value: 255, raw: "W 0x10 255" },
        { lineNumber: 5, operation: "write", address: 32, value: 42, raw: "w 32 0x2A" },
      ],
    });
  });

  it("rejects empty or whitespace-only sequences", () => {
    expect(parseAccessSequence("   \n\n  ", 256)).toEqual({
      ok: false,
      errors: ["Sequence is empty. Enter at least one R or W operation."],
    });
  });

  it("validates the entire sequence and reports all line errors", () => {
    const input = [
      "R 0x00",
      "X 0x04",
      "R 0x08 extra",
      "W 256 10",
      "W 0x10 256",
      "W 0x10 -1",
      "R 1.5",
    ].join("\n");

    const result = parseAccessSequence(input, 256);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toHaveLength(6);
      expect(result.errors[0]).toContain("Line 2");
      expect(result.errors[1]).toContain("Line 3");
      expect(result.errors[2]).toContain("Line 4");
      expect(result.errors[3]).toContain("Line 5");
      expect(result.errors[4]).toContain("Line 6");
      expect(result.errors[5]).toContain("Line 7");
    }
  });

  it("rejects write operations missing a byte value", () => {
    const result = parseAccessSequence("W 0x04", 256);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toContain("Line 1");
    }
  });
});
