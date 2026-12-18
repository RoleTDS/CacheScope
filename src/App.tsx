import { useState } from "react";
import "./App.css";
import {
  CacheSimulator,
  type CacheAccessResult,
  type CacheSetSnapshot,
  type ReplacementPolicy,
} from "./engine/CacheSimulator";
import {
  parseAccessSequence,
  type MemoryAccessOp,
} from "./engine/traceParser";

type AssociativityMode = "direct" | "2-way" | "4-way" | "full";

interface UiConfig {
  memorySizeBytes: number;
  cacheSizeBytes: number;
  blockSizeBytes: number;
  associativityMode: AssociativityMode;
  replacementPolicy: ReplacementPolicy;
}

interface HistoryEntry extends CacheAccessResult {
  step: number;
}

const MEMORY_SIZE_OPTIONS = [64, 128, 256, 512, 1024, 2048, 4096];

const DEFAULT_SEQUENCE = [
  "R 0x00",
  "R 0x04",
  "R 0x08",
  "R 0x00",
  "W 0x10 255",
  "R 0x04",
].join("\n");

const INITIAL_CONFIG: UiConfig = {
  memorySizeBytes: 256,
  cacheSizeBytes: 64,
  blockSizeBytes: 4,
  associativityMode: "2-way",
  replacementPolicy: "LRU",
};

function powersOfTwoInRange(min: number, max: number): number[] {
  const values: number[] = [];
  for (let v = min; v <= max; v *= 2) {
    values.push(v);
  }
  return values;
}

function resolveAssociativity(
  mode: AssociativityMode,
  lineCount: number
): number {
  switch (mode) {
    case "direct":
      return 1;
    case "2-way":
      return Math.min(2, lineCount);
    case "4-way":
      return Math.min(4, lineCount);
    case "full":
      return lineCount;
  }
}

function normalizeConfig(next: UiConfig): UiConfig {
  const memorySizeBytes = next.memorySizeBytes;
  const cacheSizeBytes = Math.min(next.cacheSizeBytes, memorySizeBytes);
  const blockSizeBytes = Math.min(next.blockSizeBytes, cacheSizeBytes);
  const lineCount = cacheSizeBytes / blockSizeBytes;

  let associativityMode = next.associativityMode;
  if (associativityMode === "4-way" && lineCount < 4) {
    associativityMode = lineCount >= 2 ? "2-way" : "direct";
  } else if (associativityMode === "2-way" && lineCount < 2) {
    associativityMode = "direct";
  }

  return {
    memorySizeBytes,
    cacheSizeBytes,
    blockSizeBytes,
    associativityMode,
    replacementPolicy: next.replacementPolicy,
  };
}

function createEngine(config: UiConfig): CacheSimulator {
  const lineCount = config.cacheSizeBytes / config.blockSizeBytes;
  return new CacheSimulator({
    memorySizeBytes: config.memorySizeBytes,
    cacheSizeBytes: config.cacheSizeBytes,
    blockSizeBytes: config.blockSizeBytes,
    associativity: resolveAssociativity(config.associativityMode, lineCount),
    replacementPolicy: config.replacementPolicy,
  });
}

function formatHex(value: number, minWidth = 2): string {
  return `0x${value.toString(16).toUpperCase().padStart(minWidth, "0")}`;
}

function App() {
  const [config, setConfig] = useState<UiConfig>(INITIAL_CONFIG);
  const [sequenceText, setSequenceText] = useState<string>(DEFAULT_SEQUENCE);
  const [parseErrors, setParseErrors] = useState<string[]>([]);

  const [simulator, setSimulator] = useState<CacheSimulator>(() =>
    createEngine(INITIAL_CONFIG)
  );

  const [loadedOps, setLoadedOps] = useState<MemoryAccessOp[]>(() => {
    const initial = parseAccessSequence(
      DEFAULT_SEQUENCE,
      INITIAL_CONFIG.memorySizeBytes
    );
    return initial.ok ? initial.operations : [];
  });
  const [stepIndex, setStepIndex] = useState<number>(0);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [setsSnapshot, setSetsSnapshot] = useState<CacheSetSnapshot[]>(() =>
    simulator.getSetsSnapshot()
  );
  const [statistics, setStatistics] = useState(() =>
    simulator.getStatistics()
  );

  const syncViewFromSimulator = (sim: CacheSimulator) => {
    setSetsSnapshot(sim.getSetsSnapshot());
    setStatistics(sim.getStatistics());
  };

  const resetEngineWithConfig = (targetConfig: UiConfig) => {
    const nextSim = createEngine(targetConfig);
    setSimulator(nextSim);
    setStepIndex(0);
    setHistory([]);
    syncViewFromSimulator(nextSim);
  };

  const handleConfigChange = (patch: Partial<UiConfig>) => {
    const updated = normalizeConfig({ ...config, ...patch });
    setConfig(updated);
    resetEngineWithConfig(updated);

    const parsed = parseAccessSequence(sequenceText, updated.memorySizeBytes);
    if (parsed.ok) {
      setLoadedOps(parsed.operations);
      setParseErrors([]);
    } else {
      setLoadedOps([]);
      setParseErrors(parsed.errors);
    }
  };

  const handleLoadSequence = () => {
    const parsed = parseAccessSequence(sequenceText, config.memorySizeBytes);
    if (!parsed.ok) {
      setParseErrors(parsed.errors);
      return;
    }

    setParseErrors([]);
    setLoadedOps(parsed.operations);
    resetEngineWithConfig(config);
  };

  const executeOperation = (op: MemoryAccessOp): CacheAccessResult => {
    return op.operation === "read"
      ? simulator.read(op.address)
      : simulator.write(op.address, op.value!);
  };

  const handleStep = () => {
    if (stepIndex >= loadedOps.length) {
      return;
    }

    const op = loadedOps[stepIndex];
    const result = executeOperation(op);
    const nextStep = stepIndex + 1;

    setHistory((prev) => [...prev, { ...result, step: nextStep }]);
    setStepIndex(nextStep);
    syncViewFromSimulator(simulator);
  };

  const handleRunAll = () => {
    if (stepIndex >= loadedOps.length) {
      return;
    }

    const newEntries: HistoryEntry[] = [];
    for (let i = stepIndex; i < loadedOps.length; i++) {
      const result = executeOperation(loadedOps[i]);
      newEntries.push({ ...result, step: i + 1 });
    }

    setHistory((prev) => [...prev, ...newEntries]);
    setStepIndex(loadedOps.length);
    syncViewFromSimulator(simulator);
  };

  const handleReset = () => {
    resetEngineWithConfig(config);
  };

  const cacheSizeOptions = powersOfTwoInRange(
    config.blockSizeBytes,
    config.memorySizeBytes
  );
  const blockSizeOptions = powersOfTwoInRange(1, config.cacheSizeBytes);
  const lineCount = config.cacheSizeBytes / config.blockSizeBytes;
  const lastEntry = history.length > 0 ? history[history.length - 1] : null;
  const nextOp = stepIndex < loadedOps.length ? loadedOps[stepIndex] : null;
  const addressHexDigits = Math.max(
    2,
    Math.ceil(simulator.geometry.addressBits / 4)
  );

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1>CacheScope</h1>
          <p className="app-subtitle">
            Interactive Memory &amp; Cache Architecture Simulator (Write-Through,
            Write-Allocate)
          </p>
        </div>
        <div className="geometry-summary" aria-label="Cache geometry">
          <span className="geometry-chip">
            Addr: {simulator.geometry.addressBits}b
          </span>
          <span className="geometry-chip">
            Tag: {simulator.geometry.tagBits}b
          </span>
          <span className="geometry-chip">
            Index: {simulator.geometry.indexBits}b
          </span>
          <span className="geometry-chip">
            Offset: {simulator.geometry.offsetBits}b
          </span>
          <span className="geometry-chip">
            Sets: {simulator.setCount} × {simulator.associativity}-way
          </span>
        </div>
      </header>

      <section className="panel" aria-labelledby="config-heading">
        <div className="panel-header">
          <h2 id="config-heading">Cache Configuration</h2>
        </div>
        <div className="config-grid">
          <label className="field">
            <span>Main Memory Size</span>
            <select
              value={config.memorySizeBytes}
              onChange={(e) =>
                handleConfigChange({ memorySizeBytes: Number(e.target.value) })
              }
            >
              {MEMORY_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>
                  {size} B
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>Cache Size</span>
            <select
              value={config.cacheSizeBytes}
              onChange={(e) =>
                handleConfigChange({ cacheSizeBytes: Number(e.target.value) })
              }
            >
              {cacheSizeOptions.map((size) => (
                <option key={size} value={size}>
                  {size} B
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>Block Size</span>
            <select
              value={config.blockSizeBytes}
              onChange={(e) =>
                handleConfigChange({ blockSizeBytes: Number(e.target.value) })
              }
            >
              {blockSizeOptions.map((size) => (
                <option key={size} value={size}>
                  {size} B
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>Associativity</span>
            <select
              value={config.associativityMode}
              onChange={(e) =>
                handleConfigChange({
                  associativityMode: e.target.value as AssociativityMode,
                })
              }
            >
              <option value="direct">Direct-mapped (1-way)</option>
              {lineCount >= 2 && <option value="2-way">2-way set-associative</option>}
              {lineCount >= 4 && <option value="4-way">4-way set-associative</option>}
              <option value="full">
                Fully associative ({lineCount}-way)
              </option>
            </select>
          </label>

          <label className="field">
            <span>Replacement Policy</span>
            <select
              value={config.replacementPolicy}
              onChange={(e) =>
                handleConfigChange({
                  replacementPolicy: e.target.value as ReplacementPolicy,
                })
              }
            >
              <option value="FIFO">FIFO</option>
              <option value="LRU">LRU</option>
            </select>
          </label>
        </div>
      </section>

      <div className="workspace-grid">
        <section className="panel" aria-labelledby="sequence-heading">
          <div className="panel-header">
            <h2 id="sequence-heading">Memory Access Sequence</h2>
          </div>

          <textarea
            className="sequence-input"
            aria-label="Memory access sequence"
            value={sequenceText}
            onChange={(e) => setSequenceText(e.target.value)}
            spellCheck={false}
          />
          <p className="help-text">
            One operation per line: <code>R &lt;addr&gt;</code> or{" "}
            <code>W &lt;addr&gt; &lt;0–255&gt;</code>. Decimal or{" "}
            <code>0x</code> hex addresses.
          </p>

          <div className="controls-row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleLoadSequence}
            >
              Load Sequence
            </button>
            <button
              type="button"
              className="btn"
              onClick={handleStep}
              disabled={stepIndex >= loadedOps.length}
            >
              Step
            </button>
            <button
              type="button"
              className="btn"
              onClick={handleRunAll}
              disabled={stepIndex >= loadedOps.length}
            >
              Run All
            </button>
            <button type="button" className="btn" onClick={handleReset}>
              Reset
            </button>
          </div>

          <div className="progress-bar">
            <span>
              Progress:{" "}
              <strong>
                {stepIndex} / {loadedOps.length}
              </strong>
            </span>
            <span className="mono">
              {nextOp
                ? `Next: ${nextOp.raw}`
                : loadedOps.length > 0
                  ? "Completed"
                  : "No sequence loaded"}
            </span>
          </div>

          {parseErrors.length > 0 && (
            <div className="error-box" role="alert">
              <strong>Sequence validation failed:</strong>
              <ul>
                {parseErrors.map((err) => (
                  <li key={err}>{err}</li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <div className="results-column">
          <section className="panel" aria-labelledby="stats-heading">
            <div className="panel-header">
              <h2 id="stats-heading">Performance Statistics</h2>
            </div>
            <div className="stats-grid">
              <div className="stat-card">
                <div className="stat-label">Accesses</div>
                <div className="stat-value">{statistics.accesses}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Hits</div>
                <div className="stat-value">{statistics.hits}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Misses</div>
                <div className="stat-value">{statistics.misses}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Evictions</div>
                <div className="stat-value">{statistics.evictions}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Hit Rate</div>
                <div className="stat-value">
                  {(statistics.hitRate * 100).toFixed(1)}%
                </div>
              </div>
            </div>
          </section>

          <section className="panel" aria-labelledby="cache-heading">
            <div className="panel-header">
              <h2 id="cache-heading">Cache Contents (by Set &amp; Way)</h2>
            </div>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Set</th>
                    <th>Way</th>
                    <th>Valid</th>
                    <th>Tag</th>
                    <th>Block</th>
                    <th>Data (Hex)</th>
                  </tr>
                </thead>
                <tbody>
                  {setsSnapshot.flatMap((set) =>
                    set.ways.map((way) => {
                      const isRecent =
                        lastEntry !== null &&
                        lastEntry.lineIndex === set.setIndex &&
                        lastEntry.blockNumber === way.blockNumber &&
                        way.valid;

                      return (
                        <tr
                          key={`${set.setIndex}-${way.way}`}
                          className={isRecent ? "row-highlight" : undefined}
                        >
                          <td className="mono">{set.setIndex}</td>
                          <td className="mono">{way.way}</td>
                          <td>
                            <span
                              className={`badge ${
                                way.valid ? "badge-hit" : "badge-muted"
                              }`}
                            >
                              {way.valid ? "1" : "0"}
                            </span>
                          </td>
                          <td className="mono">
                            {way.tag !== null ? formatHex(way.tag, 1) : "—"}
                          </td>
                          <td className="mono">
                            {way.blockNumber !== null ? way.blockNumber : "—"}
                          </td>
                          <td className="mono">
                            {way.valid
                              ? way.data
                                  .map((b) =>
                                    b.toString(16).toUpperCase().padStart(2, "0")
                                  )
                                  .join(" ")
                              : "—"}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel" aria-labelledby="history-heading">
            <div className="panel-header">
              <h2 id="history-heading">Access History</h2>
            </div>
            {history.length === 0 ? (
              <p className="empty-state">
                Click <strong>Step</strong> or <strong>Run All</strong> to
                execute loaded memory accesses.
              </p>
            ) : (
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Op</th>
                      <th>Address</th>
                      <th>Value</th>
                      <th>Result</th>
                      <th>Set</th>
                      <th>Tag</th>
                      <th>Evicted</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((entry) => (
                      <tr key={entry.step}>
                        <td className="mono">{entry.step}</td>
                        <td className="mono">
                          {entry.operation === "read" ? "R" : "W"}
                        </td>
                        <td className="mono">
                          {formatHex(entry.address, addressHexDigits)} (
                          {entry.address})
                        </td>
                        <td className="mono">{entry.value}</td>
                        <td>
                          <span
                            className={`badge ${
                              entry.hit ? "badge-hit" : "badge-miss"
                            }`}
                          >
                            {entry.hit ? "HIT" : "MISS"}
                          </span>
                        </td>
                        <td className="mono">{entry.lineIndex}</td>
                        <td className="mono">{formatHex(entry.tag, 1)}</td>
                        <td className="mono">
                          {entry.evictedBlockNumber !== null
                            ? `Block ${entry.evictedBlockNumber}`
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

export default App;
