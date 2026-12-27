# CacheScope (https://cachescope.vercel.app/)

An interactive **Memory & Cache Architecture Simulator** built with React, TypeScript, and Vite. CacheScope lets you configure CPU cache geometry, run step-by-step memory access traces, and inspect live cache state, address bit breakdowns, evictions, and hit/miss statistics.

## Features

- **Configurable Cache Geometry**
  - **Main Memory Size:** Power-of-two sizes from `64 B` to `4096 B` (default `256 B`).
  - **Cache Size & Block Size:** Any valid power-of-two sizes within memory/cache bounds.
  - **Associativity:** Direct-mapped (`1-way`), `2-way`, `4-way` set-associative, or fully associative.
  - **Replacement Policy:** `LRU` (Least Recently Used) or `FIFO` (First-In, First-Out).
- **Write-Through, Write-Allocate Semantics**
  - Reads load the target block from main memory into the cache on a miss.
  - Writes update the cached byte (loading the block first on a miss) and immediately write through to main memory.
- **Live Address Breakdown**
  - Automatically computes and displays `Addr`, `Tag`, `Index`, and `Offset` bit widths alongside the active set/way layout.
- **Interactive Trace Execution**
  - Load custom memory access sequences and execute them one instruction at a time (**Step**), all at once (**Run All**), or **Reset** the simulation.
- **Real-Time Visualization & Metrics**
  - **Cache State Table:** View every Set and Way with Valid bit, Tag, Block number, and hex Data bytes (highlighting the most recently accessed entry).
  - **Access History:** Inspect each step's operation, address, value, `HIT`/`MISS` outcome, target set/tag, and any evicted block.
  - **Statistics:** Tracks total accesses, hits, misses, hit/miss rates, evictions, memory reads, and memory writes.

## Trace Syntax

Enter one operation per line in the sequence editor (blank lines are ignored). Addresses can be decimal (`0` to `memorySizeBytes - 1`) or hexadecimal (`0x...`):

- **Read:** `R <address>`
- **Write:** `W <address> <byteValue>` (where `byteValue` is an integer from `0` to `255`)

Example:

```text
R 0x00
R 0x04
R 0x08
R 0x00
W 0x10 255
R 0x04
```

## Getting Started

### Prerequisites

- Node.js (with `npm`)

### Installation & Development

```bash
npm install
npm run dev
```

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server with HMR |
| `npm run build` | Type-check (`tsc -b`) and build for production |
| `npm run preview` | Preview the production build locally |
| `npm test` | Run unit tests with Vitest (`vitest run`) |
| `npm run lint` | Lint the codebase with ESLint |

## Project Structure

```text
src/
├── App.tsx                       # Interactive simulator UI, controls, and tables
├── App.css                       # Application styles
├── main.tsx                      # React entry point
└── engine/
    ├── CacheSimulator.ts         # Core cache & memory simulation engine
    ├── CacheSimulator.test.ts    # Unit tests for CacheSimulator
    ├── traceParser.ts            # R/W memory trace parser & validator
    └── traceParser.test.ts       # Unit tests for traceParser
```

## Tech Stack

- **UI:** React 19, TypeScript
- **Build Tool:** Vite
- **Testing:** Vitest
- **Linting:** ESLint
