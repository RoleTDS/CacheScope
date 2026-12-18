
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

  it("defaults associativity to 1 with setCount equal to lineCount", () => {
    const simulator = createSimulator();

    expect(simulator.associativity).toBe(1);
    expect(simulator.setCount).toBe(16);
    expect(simulator.getSetsSnapshot()).toHaveLength(16);
  });

  it("supports 2-way set-associative geometry, decoding, and FIFO eviction", () => {
    // 256B memory, 64B cache, 4B blocks, 2-way -> 16 lines, 8 sets, indexBits=3, tagBits=3
    const simulator = new CacheSimulator({
      memorySizeBytes: 256,
      cacheSizeBytes: 64,
      blockSizeBytes: 4,
      associativity: 2,
    });

    expect(simulator.associativity).toBe(2);
    expect(simulator.setCount).toBe(8);
    expect(simulator.geometry).toMatchObject({
      addressBits: 8,
      offsetBits: 2,
      indexBits: 3,
      tagBits: 3,
      lineCount: 16,
    });

    // 0x2C = 44 -> block 11 -> setIndex = 11 % 8 = 3, tag = floor(11 / 8) = 1, offset = 0
    expect(simulator.decodeAddress(0x2C)).toEqual({
      address: 0x2C,
      blockNumber: 11,
      lineIndex: 3,
      tag: 1,
      offset: 0,
    });

    // Three blocks mapping to set 0: block 0 (0x00), block 8 (0x20), block 16 (0x40)
    expect(simulator.read(0x00).hit).toBe(false);
    expect(simulator.read(0x20).hit).toBe(false);
    expect(simulator.read(0x00).hit).toBe(true);
    expect(simulator.read(0x20).hit).toBe(true);

    // 3rd distinct block in set 0 evicts block 0 (oldest in FIFO)
    const evictResult = simulator.read(0x40);
    expect(evictResult.hit).toBe(false);
    expect(evictResult.evictedBlockNumber).toBe(0);
    expect(simulator.read(0x20).hit).toBe(true);
    expect(simulator.read(0x00).hit).toBe(false);
  });

  it("supports 4-way set-associative geometry, decoding, and FIFO eviction", () => {
    // 256B memory, 64B cache, 4B blocks, 4-way -> 16 lines, 4 sets, indexBits=2, tagBits=4
    const simulator = new CacheSimulator({
      memorySizeBytes: 256,
      cacheSizeBytes: 64,
      blockSizeBytes: 4,
      associativity: 4,
    });

    expect(simulator.associativity).toBe(4);
    expect(simulator.setCount).toBe(4);
    expect(simulator.geometry).toMatchObject({
      addressBits: 8,
      offsetBits: 2,
      indexBits: 2,
      tagBits: 4,
      lineCount: 16,
    });

    // 0x2C = 44 -> block 11 -> setIndex = 11 % 4 = 3, tag = floor(11 / 4) = 2, offset = 0
    expect(simulator.decodeAddress(0x2C)).toEqual({
      address: 0x2C,
      blockNumber: 11,
      lineIndex: 3,
      tag: 2,
      offset: 0,
    });

    // Fill all 4 ways of set 1: blocks 1 (0x04), 5 (0x14), 9 (0x24), 13 (0x34)
    expect(simulator.read(0x04).hit).toBe(false);
    expect(simulator.read(0x14).hit).toBe(false);
    expect(simulator.read(0x24).hit).toBe(false);
    expect(simulator.read(0x34).hit).toBe(false);
    expect(simulator.getStatistics().evictions).toBe(0);

    // All 4 remain resident
    expect(simulator.read(0x04).hit).toBe(true);
    expect(simulator.read(0x14).hit).toBe(true);
    expect(simulator.read(0x24).hit).toBe(true);
    expect(simulator.read(0x34).hit).toBe(true);

    // 5th distinct block in set 1 (block 17 = 0x44) evicts block 1
    const fifth = simulator.read(0x44);
    expect(fifth.hit).toBe(false);
    expect(fifth.evictedBlockNumber).toBe(1);
  });

  it("supports fully associative caching with zero index bits and FIFO eviction", () => {
    // 64B memory, 16B cache, 4B blocks, 4-way -> 4 lines, 1 set, indexBits=0, tagBits=4
    const simulator = new CacheSimulator({
      memorySizeBytes: 64,
      cacheSizeBytes: 16,
      blockSizeBytes: 4,
      associativity: 4,
    });

    expect(simulator.setCount).toBe(1);
    expect(simulator.geometry).toMatchObject({
      addressBits: 6,
      offsetBits: 2,
      indexBits: 0,
      tagBits: 4,
      lineCount: 4,
    });

    // Every block maps to set 0 with tag === blockNumber
    expect(simulator.decodeAddress(0x1B)).toEqual({
      address: 0x1B,
      blockNumber: 6,
      lineIndex: 0,
      tag: 6,
      offset: 3,
    });

    simulator.read(0x00); // block 0
    simulator.read(0x04); // block 1
    simulator.read(0x08); // block 2
    simulator.read(0x0C); // block 3

    const fifth = simulator.read(0x10); // block 4 -> evicts block 0
    expect(fifth.hit).toBe(false);
    expect(fifth.evictedBlockNumber).toBe(0);

    const sixth = simulator.read(0x14); // block 5 -> evicts block 1
    expect(sixth.hit).toBe(false);
    expect(sixth.evictedBlockNumber).toBe(1);
  });

  it("does not refresh FIFO insertion order on read or write hits", () => {
    const simulator = new CacheSimulator({
      memorySizeBytes: 256,
      cacheSizeBytes: 64,
      blockSizeBytes: 4,
      associativity: 2,
    });

    // Fill set 0 with block 0 (0x00) then block 8 (0x20)
    simulator.read(0x00);
    simulator.read(0x20);

    // Both read hit and write hit on oldest block (block 0) must NOT refresh its FIFO position
    expect(simulator.read(0x00).hit).toBe(true);
    expect(simulator.write(0x01, 0xCC).hit).toBe(true);

    // Next miss in set 0 (block 16 = 0x40) must still evict block 0, not block 8
    const eviction = simulator.read(0x40);
    expect(eviction.hit).toBe(false);
    expect(eviction.evictedBlockNumber).toBe(0);

    // Block 8 remains cached; block 0 reloads with written byte intact
    expect(simulator.read(0x20).hit).toBe(true);
    const reloaded = simulator.read(0x01);
    expect(reloaded.hit).toBe(false);
    expect(reloaded.value).toBe(0xCC);
  });

  it("maintains independent FIFO queues per set and resets them on clearCache", () => {
    const simulator = new CacheSimulator({
      memorySizeBytes: 256,
      cacheSizeBytes: 64,
      blockSizeBytes: 4,
      associativity: 2,
    });

    // Set 0: block 0 (0x00), block 8 (0x20)
    // Set 1: block 1 (0x04), block 9 (0x24)
    simulator.read(0x00);
    simulator.read(0x04);
    simulator.read(0x20);
    simulator.read(0x24);

    // Evict twice in set 0 (block 16 = 0x40, block 24 = 0x60); set 1 must be untouched
    expect(simulator.read(0x40).evictedBlockNumber).toBe(0);
    expect(simulator.read(0x60).evictedBlockNumber).toBe(8);
    expect(simulator.read(0x04).hit).toBe(true);
    expect(simulator.read(0x24).hit).toBe(true);

    // Clearing cache resets FIFO queues cleanly
    simulator.clearCache();
    simulator.read(0x20); // inserted first in set 0 after clear
    simulator.read(0x00); // inserted second in set 0 after clear
    expect(simulator.read(0x40).evictedBlockNumber).toBe(8);
  });

  it("exposes structured set/way snapshots with defensive data copies", () => {
    const simulator = new CacheSimulator({
      memorySizeBytes: 256,
      cacheSizeBytes: 64,
      blockSizeBytes: 4,
      associativity: 2,
    });

    simulator.write(0x05, 0x42); // block 1 -> set 1, way 0
    simulator.write(0x26, 0x84); // block 9 -> set 1, way 1

    const sets = simulator.getSetsSnapshot();
    expect(sets).toHaveLength(8);
    expect(sets[1]).toEqual({
      setIndex: 1,
      ways: [
        { way: 0, valid: true, tag: 0, blockNumber: 1, data: [0, 0x42, 0, 0] },
        { way: 1, valid: true, tag: 1, blockNumber: 9, data: [0, 0, 0x84, 0] },
      ],
    });

    sets[1].ways[0].data[1] = 0xFF;
    expect(simulator.read(0x05).value).toBe(0x42);
  });

  it("rejects invalid associativity configurations", () => {
    const invalidAssociativities = [0, -2, 3, 1.5, Number.NaN, 32];

    for (const associativity of invalidAssociativities) {
      expect(
        () =>
          new CacheSimulator({
            memorySizeBytes: 256,
            cacheSizeBytes: 64,
            blockSizeBytes: 4,
            associativity,
          })
      ).toThrow();
    }
  });

  it('defaults replacementPolicy to "FIFO" and rejects invalid policies', () => {
    const defaultSim = createSimulator();
    expect(defaultSim.replacementPolicy).toBe("FIFO");

    const invalidPolicies = ["LFU", "RANDOM", "lru", ""];
    for (const policy of invalidPolicies) {
      expect(
        () =>
          new CacheSimulator({
            memorySizeBytes: 256,
            cacheSizeBytes: 64,
            blockSizeBytes: 4,
            associativity: 2,
            replacementPolicy: policy as "FIFO",
          })
      ).toThrow();
    }
  });

  it("diverges between FIFO and LRU on the same access sequence", () => {
    const baseConfig = {
      memorySizeBytes: 256,
      cacheSizeBytes: 64,
      blockSizeBytes: 4,
      associativity: 2,
    };

    const fifoSim = new CacheSimulator({ ...baseConfig, replacementPolicy: "FIFO" });
    const lruSim = new CacheSimulator({ ...baseConfig, replacementPolicy: "LRU" });

    const sequence = [0x00, 0x20, 0x00, 0x40];
    const fifoResults = sequence.map(addr => fifoSim.read(addr));
    const lruResults = sequence.map(addr => lruSim.read(addr));

    expect(fifoResults[3].evictedBlockNumber).toBe(0);
    expect(lruResults[3].evictedBlockNumber).toBe(8);

    // Block 0 remains a hit in LRU, but misses in FIFO
    expect(lruSim.read(0x00).hit).toBe(true);
    expect(fifoSim.read(0x00).hit).toBe(false);
  });

  it("evicts the least recently used block after read hits in fully associative mode", () => {
    const simulator = new CacheSimulator({
      memorySizeBytes: 64,
      cacheSizeBytes: 16,
      blockSizeBytes: 4,
      associativity: 4,
      replacementPolicy: "LRU",
    });

    simulator.read(0x00); // block 0 (MRU order: 0)
    simulator.read(0x04); // block 1 (MRU order: 0, 1)
    simulator.read(0x08); // block 2 (MRU order: 0, 1, 2)
    simulator.read(0x0C); // block 3 (MRU order: 0, 1, 2, 3)

    // Refresh blocks 0 and 1 via read hits -> LRU is now block 2
    expect(simulator.read(0x00).hit).toBe(true);
    expect(simulator.read(0x04).hit).toBe(true);

    const fifth = simulator.read(0x10); // block 4 -> evicts block 2
    expect(fifth.hit).toBe(false);
    expect(fifth.evictedBlockNumber).toBe(2);

    // Next miss -> LRU is now block 3
    const sixth = simulator.read(0x14); // block 5 -> evicts block 3
    expect(sixth.hit).toBe(false);
    expect(sixth.evictedBlockNumber).toBe(3);
  });

  it("updates LRU recency on write hits", () => {
    const simulator = new CacheSimulator({
      memorySizeBytes: 256,
      cacheSizeBytes: 64,
      blockSizeBytes: 4,
      associativity: 2,
      replacementPolicy: "LRU",
    });

    simulator.read(0x00); // block 0 in set 0
    simulator.read(0x20); // block 8 in set 0 (LRU = block 0)

    // Write hit on block 0 promotes it to MRU; block 8 becomes LRU
    const writeHit = simulator.write(0x01, 0xAB);
    expect(writeHit.hit).toBe(true);

    const eviction = simulator.read(0x40); // block 16 in set 0 -> evicts block 8
    expect(eviction.hit).toBe(false);
    expect(eviction.evictedBlockNumber).toBe(8);

    const retained = simulator.read(0x01);
    expect(retained.hit).toBe(true);
    expect(retained.value).toBe(0xAB);
  });

  it("maintains independent LRU replacement order across sets", () => {
    const simulator = new CacheSimulator({
      memorySizeBytes: 256,
      cacheSizeBytes: 64,
      blockSizeBytes: 4,
      associativity: 2,
      replacementPolicy: "LRU",
    });

    // Set 0: block 0 (0x00), block 8 (0x20)
    // Set 1: block 1 (0x04), block 9 (0x24)
    simulator.read(0x00);
    simulator.read(0x04);
    simulator.read(0x20);
    simulator.read(0x24);

    // Refresh block 0 in set 0 only; set 1's LRU must remain block 1
    expect(simulator.read(0x00).hit).toBe(true);

    expect(simulator.read(0x40).evictedBlockNumber).toBe(8);
    expect(simulator.read(0x44).evictedBlockNumber).toBe(1);
  });

  it("resets LRU replacement history on clearCache", () => {
    const simulator = new CacheSimulator({
      memorySizeBytes: 256,
      cacheSizeBytes: 64,
      blockSizeBytes: 4,
      associativity: 2,
      replacementPolicy: "LRU",
    });

    simulator.read(0x00); // block 0
    simulator.read(0x20); // block 8
    simulator.read(0x00); // promote block 0

    simulator.clearCache();

    // Insert in reverse order after clear: block 8 first, then block 0
    simulator.read(0x20);
    simulator.read(0x00);

    // Without hit promotion after clear, block 8 is LRU and must be evicted
    expect(simulator.read(0x40).evictedBlockNumber).toBe(8);
  });
});
