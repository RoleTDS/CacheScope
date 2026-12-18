
import { describe, expect, it } from "vitest";

import { CacheSimulator } from "./CacheSimulator";

const createSimulator = () =>
  new CacheSimulator({
    memorySizeBytes: 256,
    cacheSizeBytes: 64,
    blockSizeBytes: 4,
  });

describe("CacheSimulator", () => {
  it("calculates the correct cache geometry", () => {
    const simulator = createSimulator();

    expect(simulator.geometry).toEqual({
      memorySizeBytes: 256,
      cacheSizeBytes: 64,
      blockSizeBytes: 4,
      addressBits: 8,
      offsetBits: 2,
      indexBits: 4,
      tagBits: 2,
      lineCount: 16,
    });
  });

  it("correctly decodes a memory address", () => {
    const simulator = createSimulator();

    expect(simulator.decodeAddress(0x2C)).toEqual({
      address: 0x2C,
      blockNumber: 11,
      lineIndex: 11,
      tag: 0,
      offset: 0,
    });
  });

  it("detects hits and misses correctly", () => {
    const simulator = createSimulator();

    const results = [
      simulator.read(0x2C),
      simulator.read(0x2D),
      simulator.read(0x30),
      simulator.read(0x2C),
    ];

    expect(results.map(result => result.hit)).toEqual([
      false,
      true,
      false,
      true,
    ]);

    expect(simulator.getStatistics()).toEqual({
      accesses: 4,
      hits: 2,
      misses: 2,
      evictions: 0,
      memoryReads: 2,
      memoryWrites: 0,
      hitRate: 0.5,
      missRate: 0.5,
    });
  });

  it("evicts a block when two addresses map to the same line", () => {
    const simulator = createSimulator();

    simulator.read(0x00);

    const secondAccess = simulator.read(0x40);

    expect(secondAccess.hit).toBe(false);
    expect(secondAccess.evictedBlockNumber).toBe(0);

    const thirdAccess = simulator.read(0x00);

    expect(thirdAccess.hit).toBe(false);
    expect(simulator.getStatistics().evictions).toBe(2);
  });

  it("writes through to main memory and reads back the value", () => {
    const simulator = createSimulator();

    const writeResult = simulator.write(0x0A, 173);

    expect(writeResult.hit).toBe(false);
    expect(writeResult.value).toBe(173);

    expect(simulator.inspectMemoryByte(0x0A)).toBe(173);

    const readResult = simulator.read(0x0A);

    expect(readResult.hit).toBe(true);
    expect(readResult.value).toBe(173);

    expect(simulator.getStatistics().memoryWrites).toBe(1);
  });

  it("rejects invalid cache configurations", () => {
    expect(
      () =>
        new CacheSimulator({
          memorySizeBytes: 256,
          cacheSizeBytes: 60,
          blockSizeBytes: 4,
        })
    ).toThrow();
  });

  it("rejects an address outside main memory", () => {
    const simulator = createSimulator();

    expect(() => simulator.read(256)).toThrow(RangeError);
  });

  it("rejects values that cannot fit in one byte", () => {
    const simulator = createSimulator();

    expect(() => simulator.write(0, 256)).toThrow(RangeError);

    expect(simulator.getStatistics().accesses).toBe(0);
  });
});
