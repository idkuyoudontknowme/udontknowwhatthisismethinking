import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, AlertTriangle, ArrowDownToLine, Check, CircleHelp, Clock3, FastForward, Pause, Play, RotateCcw, SkipForward, SlidersHorizontal, Users } from 'lucide-react';
import { ThemeToggle } from '@/components/theme-toggle';
import { DEFAULT_PARAMS, EpidemicSimulation, validateParams, type Agent, type HealthState, type HistoryPoint, type SimulationParams, type SimulationSnapshot } from '@/lib/simulation';

type ParamKey = keyof SimulationParams;
type ParamSpec = {
  key: ParamKey;
  label: string;
  detail: string;
  min: number;
  max: number;
  step: number;
  group: 'Population' | 'Movement' | 'Transmission' | 'Intervention' | 'Reproducibility';
  format?: 'percent';
};

const PARAMS: ParamSpec[] = [
  { key: 'nAgents', label: 'Population size', detail: 'Maximum: 2000', min: 1, max: 2000, step: 1, group: 'Population' },
  { key: 'nInitialInfected', label: 'Initial infections', detail: 'Maximum: 2000', min: 0, max: 2000, step: 1, group: 'Population' },
  { key: 'boxSize', label: 'Room to move', detail: 'Maximum: 500', min: 1, max: 500, step: 1, group: 'Movement' },
  { key: 'speed', label: 'Movement speed', detail: 'Maximum: 20', min: 0, max: 20, step: 0.1, group: 'Movement' },
  { key: 'moveInterval', label: 'Direction change', detail: 'Maximum: 1000', min: 1, max: 1000, step: 1, group: 'Movement' },
  { key: 'infectionRadius', label: 'Contact radius', detail: 'Maximum: 500', min: 0, max: 500, step: 0.5, group: 'Transmission' },
  { key: 'infectionProb', label: 'Transmission chance', detail: 'Maximum: 1', min: 0, max: 1, step: 0.01, group: 'Transmission', format: 'percent' },
  { key: 'recoveryTime', label: 'Infectious duration', detail: 'Maximum: 10000', min: 1, max: 10000, step: 1, group: 'Transmission' },
  { key: 'quarantineProb', label: 'Detection chance', detail: 'Maximum: 1', min: 0, max: 1, step: 0.01, group: 'Intervention', format: 'percent' },
  { key: 'quarantineCompliance', label: 'Isolation compliance', detail: 'Maximum: 1', min: 0, max: 1, step: 0.01, group: 'Intervention', format: 'percent' },
  { key: 'seed', label: 'Random seed', detail: 'Fixed seed makes any run reproducible', min: 0, max: 2147483647, step: 1, group: 'Reproducibility' },
];

const GROUPS: ParamSpec['group'][] = ['Population', 'Movement', 'Transmission', 'Intervention', 'Reproducibility'];
const PARAM_ERROR_TERMS: Record<ParamKey, string[]> = {
  nAgents: ['population must'],
  nInitialInfected: ['initial infected'],
  boxSize: ['box size'],
  speed: ['movement speed'],
  moveInterval: ['direction-change interval'],
  infectionRadius: ['infection radius'],
  infectionProb: ['infection probability'],
  recoveryTime: ['recovery time'],
  quarantineProb: ['quarantine probability'],
  quarantineCompliance: ['quarantine compliance'],
  seed: ['seed must'],
};
const STATE_META: Record<HealthState, { label: string; color: string; swatch: string }> = {
  S: { label: 'Susceptible', color: '#78918a', swatch: '#78918a' },
  I: { label: 'Infected', color: '#d7634d', swatch: '#d7634d' },
  R: { label: 'Recovered', color: '#43836b', swatch: '#43836b' },
  Q: { label: 'Quarantined', color: '#6686a1', swatch: '#6686a1' },
};
const SPEEDS = [0.5, 1, 2, 4, 8];

function sameParams(a: SimulationParams, b: SimulationParams) {
  return (Object.keys(a) as ParamKey[]).every((key) => Object.is(a[key], b[key]));
}

function lineFor(history: HistoryPoint[], key: HealthState, width: number, height: number, max: number) {
  if (!history.length) return '';
  const points = history.map((point, index) => {
    const x = history.length === 1 ? 0 : (index / (history.length - 1)) * width;
    const y = height - (point[key] / max) * height;
    return `${index === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  return points.join(' ');
}

function SeriesChart({ history }: { history: HistoryPoint[] }) {
  const width = 680;
  const height = 180;
  const max = Math.max(1, ...history.map((point) => point.S + point.I + point.R + point.Q));
  const last = history[history.length - 1];
  const ticks = history.length > 1 ? [history[0].tick, Math.round((history[0].tick + last.tick) / 2), last.tick] : [0];
  return (
    <div data-testid="chart-timeseries" className="mt-5">
      <div className="relative h-[190px] w-full">
        <div className="absolute inset-0 flex flex-col justify-between pointer-events-none">
          {[100, 50, 0].map((tick) => (
            <div className="flex items-center gap-2" key={tick}>
              <span className="mono w-7 text-right text-[9px] text-[var(--c-8b958c)]">{Math.round(max * tick / 100)}</span>
              <div className="h-px flex-1 border-t border-dashed border-[var(--c-e7e2d8)]" />
            </div>
          ))}
        </div>
        <svg className="absolute left-9 top-0 h-[180px] w-[calc(100%-36px)] overflow-visible" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="Population by health state over simulation ticks">
          {(['S', 'I', 'R', 'Q'] as HealthState[]).map((key) => {
            const path = lineFor(history, key, width, height, max);
            return <path key={key} className="chart-line" d={path} stroke={STATE_META[key].color} />;
          })}
        </svg>
      </div>
      <div className="ml-9 mt-1 flex justify-between">
        {ticks.map((tick, i) => <span className="mono text-[9px] text-[var(--c-8b958c)]" key={`${tick}-${i}`}>tick {tick}</span>)}
      </div>
      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2">
        {(['S', 'I', 'R', 'Q'] as HealthState[]).map((key) => (
          <span className="inline-flex items-center gap-2 text-[11px] text-[var(--c-627169)]" key={key} data-testid={`legend-${key}`}>
            <i className="h-[7px] w-[7px] rounded-full" style={{ backgroundColor: STATE_META[key].color }} />
            {STATE_META[key].label}
          </span>
        ))}
      </div>
    </div>
  );
}

function AgentMap({ agents, size }: { agents: Agent[]; size: number }) {
  return (
    <div className="relative aspect-square max-h-[410px] overflow-hidden rounded-lg border border-[var(--c-dfdacf)] map-grid" data-testid="agent-map" role="img" aria-label="Live agent map">
      <div className="absolute inset-3 rounded border border-[var(--c-b8c2b9)]/80" />
      <div className="absolute left-4 top-4 eyebrow">FIELD / 01</div>
      <div className="absolute bottom-3 left-4 mono text-[9px] text-[var(--c-9aa39a)]">0</div>
      <div className="absolute bottom-3 right-4 mono text-[9px] text-[var(--c-9aa39a)]">{size}</div>
      {agents.map((agent) => (
        <span
          key={agent.id}
          data-testid={`agent-${agent.id}`}
          className="map-dot absolute block rounded-full"
          title={`Agent ${agent.id}: ${STATE_META[agent.state].label}`}
          style={{
            width: agents.length > 500 ? 4 : 6,
            height: agents.length > 500 ? 4 : 6,
            left: `${Math.max(1, Math.min(99, (agent.x / size) * 100))}%`,
            top: `${Math.max(1, Math.min(99, (agent.y / size) * 100))}%`,
            backgroundColor: STATE_META[agent.state].color,
            opacity: agent.state === 'S' ? .72 : 1,
            boxShadow: agent.state === 'I' ? '0 0 0 2px rgba(215,99,77,.16)' : 'none',
          }}
        />
      ))}
      {agents.length === 0 && <div className="absolute inset-0 grid place-items-center text-sm text-[var(--c-78857c)]">Preparing population…</div>}
    </div>
  );
}

function ParameterEditor({
  params, errors, update,
}: {
  params: SimulationParams;
  errors: string[];
  update: (key: ParamKey, value: number) => void;
}) {
  const probabilityInputsAreValid =
    Number.isFinite(params.quarantineProb) &&
    params.quarantineProb >= 0 &&
    params.quarantineProb <= 1 &&
    Number.isFinite(params.quarantineCompliance) &&
    params.quarantineCompliance >= 0 &&
    params.quarantineCompliance <= 1 &&
    Number.isInteger(params.recoveryTime) &&
    params.recoveryTime >= 1;
  const perTickIsolationChance = params.quarantineProb * params.quarantineCompliance;
  const cumulativeIsolationChance = probabilityInputsAreValid
    ? (1 - (1 - perTickIsolationChance) ** params.recoveryTime) * 100
    : null;

  return (
    <section className="panel p-5" data-testid="panel-parameters">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="panel-heading mt-1 text-[18px] font-bold">Model parameters</h2>
        </div>
        <SlidersHorizontal size={17} strokeWidth={1.7} className="text-[var(--c-718078)]" />
      </div>
      <div className="max-h-[670px] overflow-y-auto pr-1">
        {GROUPS.map((group) => (
          <div className="mb-4" key={group}>
            <div className="mb-2 flex items-center gap-2">
              <span className="eyebrow">{group}</span><span className="h-px flex-1 bg-[var(--c-e9e5dc)]" />
            </div>
            {PARAMS.filter((item) => item.group === group).map((item) => {
              const value = params[item.key];
              const fieldError = errors.some((error) =>
                PARAM_ERROR_TERMS[item.key].some((term) => error.toLowerCase().startsWith(term)),
              );
              const isProbability = item.format === 'percent';
              const sliderMax =
                item.key === 'nInitialInfected'
                  ? params.nAgents
                  : item.key === 'infectionRadius'
                    ? Math.min(params.boxSize, item.max)
                    : item.max;
              return (
                <div className="parameter-row py-3" key={item.key}>
                  <div className="flex items-start justify-between gap-2">
                    <label htmlFor={`param-${item.key}`} className="min-w-0">
                      <span className="block text-[12px] font-semibold text-[var(--c-34483e)]">{item.label}</span>
                      <span className="mt-0.5 block text-[10px] leading-4 text-[var(--c-829087)]">{item.detail}</span>
                    </label>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <input
                        id={`param-${item.key}`}
                        data-testid={`input-param-${item.key}`}
                         className={`field-number mono text-[11px] ${item.key === 'seed' ? 'field-number-wide' : ''} ${fieldError ? 'invalid' : ''}`}
                        type="number"
                        value={Number.isFinite(value) ? value : ''}
                        step={item.step}
                        onChange={(event) => update(item.key, event.target.value === '' ? Number.NaN : Number(event.target.value))}
                        aria-invalid={fieldError}
                      />
                      {isProbability && <span className="mono text-[9px] text-[var(--c-7d8a80)]">0–1</span>}
                    </div>
                  </div>
                  <input
                    aria-label={`${item.label} slider`}
                    data-testid={`slider-param-${item.key}`}
                    className="mt-2 h-1.5 w-full cursor-pointer"
                    type="range"
                    min={item.min}
                    max={sliderMax}
                    step={item.step}
                    value={Number.isFinite(value) ? Math.max(item.min, Math.min(sliderMax, value)) : item.min}
                    onChange={(event) => update(item.key, Number(event.target.value))}
                  />
                </div>
              );
            })}
            {group === 'Intervention' && (
              <div
                className="mt-3 rounded-lg border border-[var(--c-dce3d9)] bg-[var(--c-eef2eb)] px-3 py-2.5 text-[10px] leading-4 text-[var(--c-627368)]"
                data-testid="text-quarantine-probability-explanation"
              >
                {cumulativeIsolationChance === null ? (
                  'Enter valid detection, compliance, and recovery values to estimate cumulative quarantine chance.'
                ) : (
                  <>
                    Chance repeats every tick: {(params.quarantineProb * 100).toFixed(1)}% detection ×{' '}
                    {(params.quarantineCompliance * 100).toFixed(1)}% compliance ={' '}
                    {(perTickIsolationChance * 100).toFixed(2)}% isolation chance per tick. Over{' '}
                    {params.recoveryTime} ticks, the chance an infected agent ever enters Q is about{' '}
                    <strong className="text-[var(--c-385d4a)]">{cumulativeIsolationChance.toFixed(1)}%</strong>.
                  </>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {errors.length > 0 && (
        <div className="mt-2 rounded-lg border border-[var(--c-e7c7bd)] bg-[var(--c-fbf0ec)] px-3 py-2.5" role="alert" data-testid="validation-errors">
          <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--c-a64e3e)]"><AlertTriangle size={13} /> Review parameters</div>
          <ul className="space-y-1 pl-4 text-[10px] leading-4 text-[var(--c-895347)]">{errors.map((error, index) => <li key={`${error}-${index}`}>{error}</li>)}</ul>
        </div>
      )}
    </section>
  );
}

function App() {
  const [params, setParams] = useState<SimulationParams>({ ...DEFAULT_PARAMS });
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const [snapshot, setSnapshot] = useState<SimulationSnapshot>(() => new EpidemicSimulation(DEFAULT_PARAMS).snapshot());
  const simRef = useRef<EpidemicSimulation>(new EpidemicSimulation(DEFAULT_PARAMS));
  const committedRef = useRef<SimulationParams>({ ...DEFAULT_PARAMS });
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [runSerial, setRunSerial] = useState(1);
  const paramsValid = useMemo(() => validateParams(params), [params]);
  const errors = paramsValid;
  const valid = errors.length === 0;
  const dirty = !sameParams(params, committedRef.current);
  const peak = useMemo(() => snapshot.history.reduce((best, point) => Math.max(best, point.I + point.Q), 0), [snapshot.history]);

  const updateParam = useCallback((key: ParamKey, value: number) => {
    setParams((current) => ({ ...current, [key]: value }));
  }, []);

  const startFresh = useCallback(() => {
    if (!valid) return false;
    const next = new EpidemicSimulation({ ...paramsRef.current });
    simRef.current = next;
    committedRef.current = { ...paramsRef.current };
    const initial = next.snapshot();
    setSnapshot(initial);
    setRunSerial((serial) => serial + 1);
    return true;
  }, [valid]);

  const run = useCallback(() => {
    if (!valid) return;
    const changed = !sameParams(paramsRef.current, committedRef.current);
    if (changed) startFresh();
    if (snapshot.finished && !changed) return;
    setRunning(true);
  }, [valid, snapshot.finished, startFresh]);

  const pause = useCallback(() => setRunning(false), []);

  const stepOnce = useCallback(() => {
    if (!valid) return;
    setRunning(false);
    if (!sameParams(paramsRef.current, committedRef.current)) startFresh();
    const nextSnapshot = simRef.current.step();
    setSnapshot(nextSnapshot);
  }, [valid, startFresh]);

  const reset = useCallback(() => {
    setRunning(false);
    if (!valid) return;
    startFresh();
  }, [valid, startFresh]);

  useEffect(() => {
    if (!running) return;
    const delay = Math.max(28, 500 / speed);
    const timer = window.setInterval(() => {
      const next = simRef.current.step();
      setSnapshot(next);
      if (next.finished) setRunning(false);
    }, delay);
    return () => window.clearInterval(timer);
  }, [running, speed, runSerial]);

  const exportCsv = useCallback(() => {
    const rows = ['tick,S,I,R,Q', ...snapshot.history.map(({ tick, S, I, R, Q }) => `${tick},${S},${I},${R},${Q}`)];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `sirq-run-seed-${committedRef.current.seed}-tick-${snapshot.tick}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }, [snapshot]);

  const statusLabel = snapshot.finished ? 'Run complete' : running ? 'Simulation running' : snapshot.tick === 0 ? 'Ready to run' : 'Paused';

  return (
    <main className="lab-shell">
      <header className="topbar sticky top-0 z-20">
        <div className="mx-auto flex max-w-[1540px] items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 place-items-center rounded-lg bg-[var(--c-244e40)] text-[var(--c-f3f0e7)]">
              <Activity size={19} strokeWidth={1.8} />
            </div>
            <div>
              <div className="eyebrow mt-0.5 hidden sm:block">Biology honours project</div>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-4">
            <div className="hidden items-center gap-2 rounded-full border border-[var(--c-ded9cd)] bg-[var(--c-f6f4ed)] px-3 py-1.5 sm:flex">
              <span className={`h-1.5 w-1.5 rounded-full ${running ? 'bg-[var(--c-d7634d)] animate-pulse' : snapshot.finished ? 'bg-[var(--c-43836b)]' : 'bg-[var(--c-99a29a)]'}`} />
              <span className="mono text-[10px] text-[var(--c-65746b)]" data-testid="status-run">{statusLabel}</span>
            </div>
            <button data-testid="button-export-csv" onClick={exportCsv} className="button-secondary inline-flex items-center gap-2 rounded-md px-3 py-2 text-[11px] font-semibold">
              <ArrowDownToLine size={14} /> <span className="hidden sm:inline">Export CSV</span><span className="sm:hidden">CSV</span>
            </button>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1540px] px-4 pb-10 pt-6 sm:px-6 lg:px-8">
        <section className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div className="fade-in">
            <h1 className="display text-[30px] font-extrabold leading-tight tracking-[-.055em] text-[var(--c-203b31)] sm:text-[38px]">Epidemic Simulator</h1>
            <p className="mt-1.5 max-w-xl text-[13px] leading-5 text-[var(--c-68766e)]">Small-world epidemic simulation with user-specified variables.</p>
          </div>
          <div className={`flex w-fit items-center gap-2 rounded-md px-3 py-2 text-[10px] ${dirty ? 'bg-[var(--c-f6e7d6)] text-[var(--c-916238)]' : 'bg-[var(--c-e7eee7)] text-[var(--c-52735e)]'}`} data-testid="status-configuration">
            {dirty ? <Clock3 size={13} /> : <Check size={13} />}
            {dirty ? 'Draft changed · next run starts fresh' : 'Configuration matches current run'}
          </div>
        </section>

        <section className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Run summary">
          {[
            { label: 'Population', value: snapshot.counts.S + snapshot.counts.I + snapshot.counts.R + snapshot.counts.Q, suffix: 'agents', icon: Users, id: 'population' },
            { label: 'Peak infected', value: peak, suffix: 'agents', icon: Activity, id: 'peak-infected' },
            { label: 'Elapsed', value: snapshot.tick, suffix: 'ticks', icon: Clock3, id: 'elapsed-tick' },
            { label: 'Run state', value: snapshot.finished ? 'Complete' : running ? 'Live' : snapshot.tick > 0 ? 'Paused' : 'Ready', suffix: '', icon: Check, id: 'completion-state' },
          ].map(({ label, value, suffix, icon: Icon, id }) => (
            <div key={id} className="panel flex min-h-[82px] items-center gap-3 px-4 py-3" data-testid={`metric-${id}`}>
              <div className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-[var(--c-edf0e8)] text-[var(--c-527260)]"><Icon size={15} /></div>
              <div className="min-w-0">
                <div className="eyebrow !text-[9px]">{label}</div>
                <div className="mt-0.5 flex items-baseline gap-1.5">
                  <span className="mono text-[20px] font-medium leading-none text-[var(--c-253f34)]" data-testid={`value-${id}`}>{value}</span>
                  {suffix && <span className="text-[10px] text-[var(--c-849087)]">{suffix}</span>}
                </div>
              </div>
            </div>
          ))}
        </section>

        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_368px]">
          <div className="min-w-0 space-y-5">
            <section className="panel overflow-hidden p-4 sm:p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="eyebrow">Live population</div>
                  <h2 className="panel-heading mt-1 text-[18px] font-bold">Agent field</h2>
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                  {(['S', 'I', 'R', 'Q'] as HealthState[]).map((key) => (
                    <span className="flex items-center gap-1.5 text-[10px] text-[var(--c-6d7a70)]" key={key} data-testid={`map-legend-${key}`}>
                      <i className="h-2 w-2 rounded-full" style={{ backgroundColor: STATE_META[key].swatch }} />{key}
                    </span>
                  ))}
                </div>
              </div>
              <div className="grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(190px,.75fr)]">
                <AgentMap agents={snapshot.agents} size={committedRef.current.boxSize} />
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
                  {(['S', 'I', 'R', 'Q'] as HealthState[]).map((key) => (
                    <div key={key} className="flex items-center justify-between rounded-lg border border-[var(--c-e8e4da)] bg-[var(--c-f8f6ef)] px-3 py-3" data-testid={`count-card-${key}`}>
                      <div className="flex items-center gap-2.5">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: STATE_META[key].swatch }} />
                        <div><div className="text-[11px] font-semibold text-[var(--c-45584d)]">{STATE_META[key].label}</div><div className="mono mt-0.5 text-[9px] text-[var(--c-8b958d)]">{key}</div></div>
                      </div>
                      <span className="mono text-[21px] text-[var(--c-2d493b)]" data-testid={`count-${key}`}>{snapshot.counts[key]}</span>
                    </div>
                  ))}
                  <div className="hidden rounded-lg border border-dashed border-[var(--c-d7d4c8)] px-3 py-3 text-[10px] leading-4 text-[var(--c-7c897f)] lg:block">
                    <span className="mb-1 block font-semibold text-[var(--c-51695b)]">Having trouble understanding what you're seeing?</span>
                    Each point represents one agent. Close proximity creates a possible transmission event.
                  </div>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--c-ebe7de)] pt-4">
                <div className="flex flex-wrap items-center gap-2">
                  {!running ? (
                    <button data-testid="button-run" onClick={run} disabled={!valid || snapshot.finished} className="button-primary inline-flex items-center gap-2 rounded-md px-4 py-2.5 text-[12px] font-semibold">
                      <Play size={14} fill="currentColor" /> {snapshot.tick > 0 ? 'Resume' : 'Run'}
                    </button>
                  ) : (
                    <button data-testid="button-pause" onClick={pause} className="button-primary inline-flex items-center gap-2 rounded-md px-4 py-2.5 text-[12px] font-semibold">
                      <Pause size={14} fill="currentColor" /> Pause
                    </button>
                  )}
                  <button data-testid="button-step" onClick={stepOnce} disabled={!valid || snapshot.finished} className="button-secondary inline-flex items-center gap-2 rounded-md px-3 py-2.5 text-[11px] font-semibold">
                    <SkipForward size={14} /> Step
                  </button>
                  <button data-testid="button-reset" onClick={reset} disabled={!valid} className="button-secondary inline-flex items-center gap-2 rounded-md px-3 py-2.5 text-[11px] font-semibold">
                    <RotateCcw size={13} /> Reset
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <span className="eyebrow !text-[9px]">Playback</span>
                  <select data-testid="select-speed" aria-label="Playback speed" value={speed} onChange={(event) => setSpeed(Number(event.target.value))} className="rounded-md border border-[var(--c-d9d5c9)] bg-[var(--c-f8f6ef)] px-2 py-2 text-[11px] text-[var(--c-41584b)] outline-none focus:border-[var(--c-6b8b77)]">
                    {SPEEDS.map((option) => <option key={option} value={option}>{option}×</option>)}
                  </select>
                  <FastForward size={14} className="text-[var(--c-87938a)]" />
                </div>
              </div>
              {!valid && <p className="mt-2 text-[10px] text-[var(--c-a64e3e)]" data-testid="text-actions-disabled">Correct the parameter errors to enable the simulation.</p>}
            </section>

            <section className="panel p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="eyebrow">Population over time</div>
                  <h2 className="panel-heading mt-1 text-[18px] font-bold">Health-state trajectories</h2>
                </div>
                <div className="mono rounded-md bg-[var(--c-f0eee6)] px-2.5 py-1.5 text-[10px] text-[var(--c-77847a)]" data-testid="text-history-points">{snapshot.history.length} observations</div>
              </div>
              <SeriesChart history={snapshot.history} />
            </section>
            <section className="flex gap-3 rounded-lg border border-[var(--c-dfdbd0)] bg-[var(--c-eeece3)] px-4 py-3.5" data-testid="panel-limitations">
              <CircleHelp size={16} className="mt-0.5 shrink-0 text-[var(--c-718275)]" />
              <div>
                <h3 className="text-[11px] font-semibold text-[var(--c-41564a)]">Hi, Mr. Bernknopf!</h3>
                <p className="mt-1 text-[10px] leading-[1.65] text-[var(--c-758178)]">This website is hosted by a parent site, so I did not entirely design it myself... I'm actually terrible with HTML. All of the Python, however, was mine! :)</p>
              </div>
            </section>
          </div>

          <aside className="min-w-0 xl:sticky xl:top-[82px]">
            <ParameterEditor params={params} errors={errors} update={updateParam} />
          </aside>
        </div>
        <footer className="mt-7 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--c-ddd8cb)] pt-4">
          <div className="mono text-[9px] text-[var(--c-929b91)]" data-testid="text-seed">RUN SEED {committedRef.current.seed} <span className="mx-1">/</span> TICK {snapshot.tick}</div>
        </footer>
      </div>
    </main>
  );
}

export default App;
