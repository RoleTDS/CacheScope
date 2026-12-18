
export interface CacheConfig {
  memorySizeBytes: number;
  cacheSizeBytes: number;
  blockSizeBytes: number;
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

function validateConfig(config: CacheConfig): CacheGeometry {
  const { memorySizeBytes, cacheSizeBytes, blockSizeBytes } = config;

  if (!isPowerOfTwo(memorySizeBytes)) {
    throw new Error("Memory size must be a positive power of two.");
  }

  if (!isPowerOfTwo(cacheSizeBytes)) {
    throw new Error("Cache size must be a positive power of two.");
  }

  if (!isPowerOfTwo(blockSizeBytes)) {
    throw new Error("Block size must be a positive power of two.");
  }

  if (cacheSizeBytes > memorySizeBytes) {
    throw new Error("Cache capacity cannot exceed main memory capacity.");
  }

  if (blockSizeBytes > cacheSizeBytes) {
    throw new Error("Block size cannot exceed cache capacity.");
  }

  if (cacheSizeBytes % blockSizeBytes !== 0) {
    throw new Error("Cache size must be divisible by block size.");
  }

  const lineCount = cacheSizeBytes / blockSizeBytes;

  const addressBits = Math.log2(memorySizeBytes);
  const offsetBits = Math.log2(blockSizeBytes);
  const indexBits = Math.log2(lineCount);
  const tagBits = addressBits - offsetBits - indexBits;

  return {
    memorySizeBytes,
    cacheSizeBytes,
    blockSizeBytes,
    addressBits,
    offsetBits,
    indexBits,
    tagBits,
    lineCount,
  };
}

export class CacheSimulator {
  public readonly geometry: CacheGeometry;

  private readonly mainMemory: Uint8Array;
  private readonly cacheLines: InternalCacheLine[];

  private statistics: CacheStatistics = createEmptyStatistics();

  constructor(config: CacheConfig) {
    this.geometry = validateConfig(config);

    this.mainMemory = new Uint8Array(config.memorySizeBytes);

    this.cacheLines = Array.from(
      { length: this.geometry.lineCount },
      () => ({
        valid: false,
        tag: null,
        blockNumber: null,
        data: new Uint8Array(this.geometry.blockSizeBytes),
      })
    );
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

    const lineIndex = blockNumber % this.geometry.lineCount;

    const offset = address % this.geometry.blockSizeBytes;

    const tag = Math.floor(
      blockNumber / this.geometry.lineCount
    );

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

  private performAccess(
    operation: "read" | "write",
    address: number,
    writeValue?: number
  ): CacheAccessResult {
    const parts = this.decodeAddress(address);

    const line = this.cacheLines[parts.lineIndex];

    const hit = line.valid && line.tag === parts.tag;

    let evictedBlockNumber: number | null = null;
    let memoryRead = false;
    let memoryWrite = false;

    if (!hit) {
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
    return this.cacheLines.map((line, index) => ({
      index,
      valid: line.valid,
      tag: line.tag,
      blockNumber: line.blockNumber,
      data: line.valid ? Array.from(line.data) : [],
    }));
  }

  // Inspect main memory without causing a cache access.
  public inspectMemoryByte(address: number): number {
    this.validateAddress(address);
    return this.mainMemory[address];
  }

  // Clear the cache and counters, preserving main memory contents.
  public clearCache(): void {
    for (const line of this.cacheLines) {
      line.valid = false;
      line.tag = null;
      line.blockNumber = null;
      line.data.fill(0);
    }

    this.statistics = createEmptyStatistics();
  }
}
