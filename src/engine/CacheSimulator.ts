
export type ReplacementPolicy = "FIFO" | "LRU";

export interface CacheConfig {
  memorySizeBytes: number;
  cacheSizeBytes: number;
  blockSizeBytes: number;
  associativity?: number;
  replacementPolicy?: ReplacementPolicy;
}

export interface CacheGeometry extends CacheConfig {
  addressBits: number;
  offsetBits: number;
  indexBits: number;
  tagBits: number;
  lineCount: number;
}

export interface AddressParts {
  address: number;
  blockNumber: number;
  lineIndex: number;
  tag: number;
  offset: number;
}

export interface CacheStatistics {
  accesses: number;
  hits: number;
  misses: number;
  evictions: number;
  memoryReads: number;
  memoryWrites: number;
}

export interface CacheAccessResult {
  operation: "read" | "write";
  address: number;
  value: number;
  hit: boolean;
  blockNumber: number;
  lineIndex: number;
  tag: number;
  offset: number;
  evictedBlockNumber: number | null;
  memoryRead: boolean;
  memoryWrite: boolean;
}

export interface CacheLineSnapshot {
  index: number;
  valid: boolean;
  tag: number | null;
  blockNumber: number | null;
  data: number[];
}

export interface CacheWaySnapshot {
  way: number;
  valid: boolean;
  tag: number | null;
  blockNumber: number | null;
  data: number[];
}

export interface CacheSetSnapshot {
  setIndex: number;
  ways: CacheWaySnapshot[];
}

interface InternalCacheLine {
  valid: boolean;
  tag: number | null;
  blockNumber: number | null;
  data: Uint8Array;
}

const createEmptyStatistics = (): CacheStatistics => ({
  accesses: 0,
  hits: 0,
  misses: 0,
  evictions: 0,
  memoryReads: 0,
  memoryWrites: 0,
});

function isPowerOfTwo(value: number): boolean {
  return (
    Number.isSafeInteger(value) &&
    value > 0 &&
    Number.isInteger(Math.log2(value))
  );
}

function validateConfig(config: CacheConfig): {
  geometry: CacheGeometry;
  associativity: number;
  setCount: number;
  replacementPolicy: ReplacementPolicy;
} {
  const { memorySizeBytes, cacheSizeBytes, blockSizeBytes } = config;
  const associativity = config.associativity ?? 1;
  const replacementPolicy = config.replacementPolicy ?? "FIFO";

  if (!isPowerOfTwo(memorySizeBytes)) {
    throw new Error("Memory size must be a positive power of two.");
  }

  if (!isPowerOfTwo(cacheSizeBytes)) {
    throw new Error("Cache size must be a positive power of two.");
  }

  if (!isPowerOfTwo(blockSizeBytes)) {
    throw new Error("Block size must be a positive power of two.");
  }

  if (!isPowerOfTwo(associativity)) {
    throw new Error("Associativity must be a positive power of two.");
  }

  if (replacementPolicy !== "FIFO" && replacementPolicy !== "LRU") {
    throw new Error('Replacement policy must be "FIFO" or "LRU".');
  }

  if (cacheSizeBytes > memorySizeBytes) {
    throw new Error("Cache capacity cannot exceed main memory capacity.");
  }

  if (blockSizeBytes > cacheSizeBytes) {
    throw new Error("Block size cannot exceed cache capacity.");
  }

  const lineCount = cacheSizeBytes / blockSizeBytes;

  if (associativity > lineCount) {
    throw new Error("Associativity cannot exceed total cache lines.");
  }

  const setCount = lineCount / associativity;

  const addressBits = Math.log2(memorySizeBytes);
  const offsetBits = Math.log2(blockSizeBytes);
  const indexBits = Math.log2(setCount);
  const tagBits = addressBits - offsetBits - indexBits;

  return {
    geometry: {
      memorySizeBytes,
      cacheSizeBytes,
      blockSizeBytes,
      addressBits,
      offsetBits,
      indexBits,
      tagBits,
      lineCount,
    },
    associativity,
    setCount,
    replacementPolicy,
  };
}

export class CacheSimulator {
  public readonly geometry: CacheGeometry;
  public readonly associativity: number;
  public readonly setCount: number;
  public readonly replacementPolicy: ReplacementPolicy;

  private readonly mainMemory: Uint8Array;
  private readonly cacheSets: InternalCacheLine[][];
  private readonly replacementQueues: number[][];

  private statistics: CacheStatistics = createEmptyStatistics();

  constructor(config: CacheConfig) {
    const validated = validateConfig(config);
    this.geometry = validated.geometry;
    this.associativity = validated.associativity;
    this.setCount = validated.setCount;
    this.replacementPolicy = validated.replacementPolicy;

    this.mainMemory = new Uint8Array(config.memorySizeBytes);

    this.cacheSets = Array.from({ length: this.setCount }, () =>
      Array.from({ length: this.associativity }, () => ({
        valid: false,
        tag: null,
        blockNumber: null,
        data: new Uint8Array(this.geometry.blockSizeBytes),
      }))
    );

    this.replacementQueues = Array.from({ length: this.setCount }, () => []);
  }

  private validateAddress(address: number): void {
    if (
      !Number.isSafeInteger(address) ||
      address < 0 ||
      address >= this.geometry.memorySizeBytes
    ) {
      throw new RangeError(
        `Address must be between 0 and ${
          this.geometry.memorySizeBytes - 1
        }.`
      );
    }
  }

  public decodeAddress(address: number): AddressParts {
    this.validateAddress(address);

    const blockNumber = Math.floor(
      address / this.geometry.blockSizeBytes
    );

    const lineIndex = blockNumber % this.setCount;

    const offset = address % this.geometry.blockSizeBytes;

    const tag = Math.floor(blockNumber / this.setCount);

    return {
      address,
      blockNumber,
      lineIndex,
      tag,
      offset,
    };
  }

  public read(address: number): CacheAccessResult {
    return this.performAccess("read", address);
  }

  public write(address: number, value: number): CacheAccessResult {
    if (
      !Number.isSafeInteger(value) ||
      value < 0 ||
      value > 255
    ) {
      throw new RangeError("Write value must be a byte (0–255).");
    }

    return this.performAccess("write", address, value);
  }

  private selectTargetLine(setIndex: number, tag: number): {
    line: InternalCacheLine;
    way: number;
    hit: boolean;
  } {
    const set = this.cacheSets[setIndex];

    const hitWay = set.findIndex(
      (candidate) => candidate.valid && candidate.tag === tag
    );
    if (hitWay !== -1) {
      return { line: set[hitWay], way: hitWay, hit: true };
    }

    const emptyWay = set.findIndex((candidate) => !candidate.valid);
    if (emptyWay !== -1) {
      return { line: set[emptyWay], way: emptyWay, hit: false };
    }

    const victimWay = this.replacementQueues[setIndex].shift()!;
    return { line: set[victimWay], way: victimWay, hit: false };
  }

  private updateRecencyOnHit(setIndex: number, way: number): void {
    if (this.replacementPolicy !== "LRU") {
      return;
    }

    const queue = this.replacementQueues[setIndex];
    const currentPos = queue.indexOf(way);
    if (currentPos !== -1) {
      queue.splice(currentPos, 1);
      queue.push(way);
    }
  }

  private performAccess(
    operation: "read" | "write",
    address: number,
    writeValue?: number
  ): CacheAccessResult {
    const parts = this.decodeAddress(address);
    const { line, way, hit } = this.selectTargetLine(
      parts.lineIndex,
      parts.tag
    );

    let evictedBlockNumber: number | null = null;
    let memoryRead = false;
    let memoryWrite = false;

    if (hit) {
      this.updateRecencyOnHit(parts.lineIndex, way);
    } else {
      if (line.valid) {
        evictedBlockNumber = line.blockNumber;
        this.statistics.evictions++;
      }

      const blockStart =
        parts.blockNumber * this.geometry.blockSizeBytes;

      for (
        let i = 0;
        i < this.geometry.blockSizeBytes;
        i++
      ) {
        line.data[i] = this.mainMemory[blockStart + i];
      }

      line.valid = true;
      line.tag = parts.tag;
      line.blockNumber = parts.blockNumber;

      this.replacementQueues[parts.lineIndex].push(way);

      memoryRead = true;
      this.statistics.memoryReads++;
    }

    let value: number;

    if (operation === "read") {
      value = line.data[parts.offset];
    } else {
      value = writeValue!;

      // Update the cached byte.
      line.data[parts.offset] = value;

      // Write-through: immediately update main memory.
      this.mainMemory[address] = value;

      memoryWrite = true;
      this.statistics.memoryWrites++;
    }

    this.statistics.accesses++;

    if (hit) {
      this.statistics.hits++;
    } else {
      this.statistics.misses++;
    }

    return {
      operation,
      address,
      value,
      hit,
      blockNumber: parts.blockNumber,
      lineIndex: parts.lineIndex,
      tag: parts.tag,
      offset: parts.offset,
      evictedBlockNumber,
      memoryRead,
      memoryWrite,
    };
  }

  public getStatistics(): CacheStatistics & {
    hitRate: number;
    missRate: number;
  } {
    const { accesses, hits, misses } = this.statistics;

    return {
      ...this.statistics,
      hitRate: accesses === 0 ? 0 : hits / accesses,
      missRate: accesses === 0 ? 0 : misses / accesses,
    };
  }

  public getCacheSnapshot(): CacheLineSnapshot[] {
    return this.cacheSets.flatMap((set, setIndex) =>
      set.map((line, way) => ({
        index: setIndex * this.associativity + way,
        valid: line.valid,
        tag: line.tag,
        blockNumber: line.blockNumber,
        data: line.valid ? Array.from(line.data) : [],
      }))
    );
  }

  public getSetsSnapshot(): CacheSetSnapshot[] {
    return this.cacheSets.map((set, setIndex) => ({
      setIndex,
      ways: set.map((line, way) => ({
        way,
        valid: line.valid,
        tag: line.tag,
        blockNumber: line.blockNumber,
        data: line.valid ? Array.from(line.data) : [],
      })),
    }));
  }

  // Inspect main memory without causing a cache access.
  public inspectMemoryByte(address: number): number {
    this.validateAddress(address);
    return this.mainMemory[address];
  }

  // Clear the cache and counters, preserving main memory contents.
  public clearCache(): void {
    for (const set of this.cacheSets) {
      for (const line of set) {
        line.valid = false;
        line.tag = null;
        line.blockNumber = null;
        line.data.fill(0);
      }
    }

    for (const queue of this.replacementQueues) {
      queue.length = 0;
    }

    this.statistics = createEmptyStatistics();
  }
}
