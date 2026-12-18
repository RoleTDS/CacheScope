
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

  it("decodes addresses with non-zero tags and offsets", () => {
    const simulator = createSimulator();

    expect(simulator.decodeAddress(0xDB)).toEqual({
      address: 0xDB,
      blockNumber: 54,
      lineIndex: 6,
      tag: 3,
      offset: 3,
    });
  });

  it("handles write hits without reading main memory", () => {
    const simulator = createSimulator();

    simulator.read(0x08);
    const writeHit = simulator.write(0x09, 0xAB);

    expect(writeHit).toEqual({
      operation: "write",
      address: 0x09,
      value: 0xAB,
      hit: true,
      blockNumber: 2,
      lineIndex: 2,
      tag: 0,
      offset: 1,
      evictedBlockNumber: null,
      memoryRead: false,
      memoryWrite: true,
    });

    expect(simulator.inspectMemoryByte(0x09)).toBe(0xAB);
    expect(simulator.read(0x09).value).toBe(0xAB);

    expect(simulator.getStatistics()).toEqual({
      accesses: 3,
      hits: 2,
      misses: 1,
      evictions: 0,
      memoryReads: 1,
      memoryWrites: 1,
      hitRate: 2 / 3,
      missRate: 1 / 3,
    });
  });

  it("evicts an existing block on a write miss", () => {
    const simulator = createSimulator();

    simulator.read(0x04);
    const writeMiss = simulator.write(0x45, 0x5A);

    expect(writeMiss).toEqual({
      operation: "write",
      address: 0x45,
      value: 0x5A,
      hit: false,
      blockNumber: 17,
      lineIndex: 1,
      tag: 1,
      offset: 1,
      evictedBlockNumber: 1,
      memoryRead: true,
      memoryWrite: true,
    });

    expect(simulator.inspectMemoryByte(0x45)).toBe(0x5A);
    expect(simulator.getStatistics()).toEqual({
      accesses: 2,
      hits: 0,
      misses: 2,
      evictions: 1,
      memoryReads: 2,
      memoryWrites: 1,
      hitRate: 0,
      missRate: 1,
    });
  });

  it("preserves written block data across eviction and reload", () => {
    const simulator = createSimulator();

    simulator.write(0x00, 0x11);
    simulator.write(0x02, 0x22);

    // Maps to line 0, evicting block 0.
    simulator.write(0x41, 0x33);

    // Reload block 0 and verify both written and untouched offsets.
    const reloadFirst = simulator.read(0x00);
    const reloadUntouched = simulator.read(0x01);
    const reloadThird = simulator.read(0x02);

    expect(reloadFirst.hit).toBe(false);
    expect(reloadFirst.evictedBlockNumber).toBe(16);
    expect(reloadFirst.value).toBe(0x11);
    expect(reloadUntouched.hit).toBe(true);
    expect(reloadUntouched.value).toBe(0x00);
    expect(reloadThird.hit).toBe(true);
    expect(reloadThird.value).toBe(0x22);

    // Reload block 16 and verify its written byte was also preserved.
    const reloadEvicted = simulator.read(0x41);
    expect(reloadEvicted.hit).toBe(false);
    expect(reloadEvicted.value).toBe(0x33);
  });

  it("returns accurate cache snapshots and defensive copies", () => {
    const simulator = createSimulator();

    const emptySnapshot = simulator.getCacheSnapshot();
    expect(emptySnapshot).toHaveLength(16);
    expect(emptySnapshot.every(line => !line.valid && line.data.length === 0)).toBe(true);

    simulator.write(0x05, 0x7F);

    const snapshot = simulator.getCacheSnapshot();
    expect(snapshot[1]).toEqual({
      index: 1,
      valid: true,
      tag: 0,
      blockNumber: 1,
      data: [0, 0x7F, 0, 0],
    });

    // Mutate snapshot data to ensure internal cache state is not affected.
    snapshot[1].data[1] = 0xFF;
    snapshot[1].data.push(0xAA);

    expect(simulator.read(0x05).value).toBe(0x7F);
    expect(simulator.getCacheSnapshot()[1].data).toEqual([0, 0x7F, 0, 0]);
  });

  it("clears cache lines and statistics while preserving main memory", () => {
    const simulator = createSimulator();

    simulator.write(0x12, 0x99);
    simulator.clearCache();

    expect(simulator.getStatistics()).toEqual({
      accesses: 0,
      hits: 0,
      misses: 0,
      evictions: 0,
      memoryReads: 0,
      memoryWrites: 0,
      hitRate: 0,
      missRate: 0,
    });

    const clearedSnapshot = simulator.getCacheSnapshot();
    expect(
      clearedSnapshot.every(
        line =>
          !line.valid &&
          line.tag === null &&
          line.blockNumber === null &&
          line.data.length === 0
      )
    ).toBe(true);

    expect(simulator.inspectMemoryByte(0x12)).toBe(0x99);

    const postClearRead = simulator.read(0x12);
    expect(postClearRead.hit).toBe(false);
    expect(postClearRead.memoryRead).toBe(true);
    expect(postClearRead.value).toBe(0x99);
  });

  it("reports zeroed statistics before any memory accesses", () => {
    const simulator = createSimulator();

    expect(simulator.getStatistics()).toEqual({
      accesses: 0,
      hits: 0,
      misses: 0,
      evictions: 0,
      memoryReads: 0,
      memoryWrites: 0,
      hitRate: 0,
      missRate: 0,
    });
  });

  it("supports boundary geometries with zero-width tag, index, or offset fields", () => {
    const zeroTagSim = new CacheSimulator({
      memorySizeBytes: 64,
      cacheSizeBytes: 64,
      blockSizeBytes: 4,
    });
    expect(zeroTagSim.geometry).toMatchObject({
      addressBits: 6,
      offsetBits: 2,
      indexBits: 4,
      tagBits: 0,
      lineCount: 16,
    });
    expect(zeroTagSim.decodeAddress(0x3F)).toEqual({
      address: 0x3F,
      blockNumber: 15,
      lineIndex: 15,
      tag: 0,
      offset: 3,
    });

    const zeroIndexSim = new CacheSimulator({
      memorySizeBytes: 64,
      cacheSizeBytes: 16,
      blockSizeBytes: 16,
    });
    expect(zeroIndexSim.geometry).toMatchObject({
      addressBits: 6,
      offsetBits: 4,
      indexBits: 0,
      tagBits: 2,
      lineCount: 1,
    });
    expect(zeroIndexSim.decodeAddress(0x25)).toEqual({
      address: 0x25,
      blockNumber: 2,
      lineIndex: 0,
      tag: 2,
      offset: 5,
    });

    const zeroOffsetSim = new CacheSimulator({
      memorySizeBytes: 16,
      cacheSizeBytes: 4,
      blockSizeBytes: 1,
    });
    expect(zeroOffsetSim.geometry).toMatchObject({
      addressBits: 4,
      offsetBits: 0,
      indexBits: 2,
      tagBits: 2,
      lineCount: 4,
    });
    expect(zeroOffsetSim.decodeAddress(0x0B)).toEqual({
      address: 0x0B,
      blockNumber: 11,
      lineIndex: 3,
      tag: 2,
      offset: 0,
    });
  });

  it("handles the first and last valid memory addresses and boundary byte values", () => {
    const simulator = createSimulator();

    const firstWrite = simulator.write(0, 0);
    const lastWrite = simulator.write(255, 255);

    expect(firstWrite).toMatchObject({
      address: 0,
      blockNumber: 0,
      lineIndex: 0,
      tag: 0,
      offset: 0,
      value: 0,
      hit: false,
    });

    expect(lastWrite).toMatchObject({
      address: 255,
      blockNumber: 63,
      lineIndex: 15,
      tag: 3,
      offset: 3,
      value: 255,
      hit: false,
    });

    expect(simulator.read(0)).toMatchObject({ hit: true, value: 0 });
    expect(simulator.read(255)).toMatchObject({ hit: true, value: 255 });
  });

  it("rejects invalid cache configurations", () => {
    const invalidConfigs = [
      { memorySizeBytes: 256, cacheSizeBytes: 60, blockSizeBytes: 4 },
      { memorySizeBytes: 100, cacheSizeBytes: 32, blockSizeBytes: 4 },
      { memorySizeBytes: 256, cacheSizeBytes: 64, blockSizeBytes: 3 },
      { memorySizeBytes: 0, cacheSizeBytes: 64, blockSizeBytes: 4 },
      { memorySizeBytes: 256, cacheSizeBytes: -64, blockSizeBytes: 4 },
      { memorySizeBytes: 256, cacheSizeBytes: 64, blockSizeBytes: 1.5 },
      { memorySizeBytes: Number.NaN, cacheSizeBytes: 64, blockSizeBytes: 4 },
      { memorySizeBytes: Number.POSITIVE_INFINITY, cacheSizeBytes: 64, blockSizeBytes: 4 },
      { memorySizeBytes: 32, cacheSizeBytes: 64, blockSizeBytes: 4 },
      { memorySizeBytes: 64, cacheSizeBytes: 16, blockSizeBytes: 32 },
    ];

    for (const config of invalidConfigs) {
      expect(() => new CacheSimulator(config)).toThrow();
    }
  });

  it("rejects invalid addresses and invalid byte values without mutating statistics", () => {
    const simulator = createSimulator();

    const invalidAddresses = [-1, 256, 1.5, Number.NaN, Number.POSITIVE_INFINITY];
    for (const address of invalidAddresses) {
      expect(() => simulator.read(address)).toThrow(RangeError);
      expect(() => simulator.write(address, 0)).toThrow(RangeError);
      expect(() => simulator.decodeAddress(address)).toThrow(RangeError);
      expect(() => simulator.inspectMemoryByte(address)).toThrow(RangeError);
    }

    const invalidBytes = [-1, 256, 12.5, Number.NaN, Number.POSITIVE_INFINITY];
    for (const byte of invalidBytes) {
      expect(() => simulator.write(0, byte)).toThrow(RangeError);
    }

    expect(simulator.getStatistics().accesses).toBe(0);
    expect(simulator.getStatistics().memoryWrites).toBe(0);
  });
});
