export type HealthState = "S" | "I" | "R" | "Q";

export interface Agent {
  id: number;
  x: number;
  y: number;
  heading: number;
  state: HealthState;
  infectedFor: number;
}

export interface SimulationParams {
  nAgents: number;
  nInitialInfected: number;
  boxSize: number;
  speed: number;
  moveInterval: number;
  infectionRadius: number;
  infectionProb: number;
  recoveryTime: number;
  quarantineProb: number;
  quarantineCompliance: number;
  seed: number;
}

export interface Counts {
  S: number;
  I: number;
  R: number;
  Q: number;
}

export interface HistoryPoint extends Counts {
  tick: number;
}

export interface SimulationSnapshot {
  tick: number;
  agents: Agent[];
  history: HistoryPoint[];
  counts: Counts;
  finished: boolean;
}

export const DEFAULT_PARAMS: SimulationParams = {
  nAgents: 300,
  nInitialInfected: 3,
  boxSize: 100,
  speed: 1.5,
  moveInterval: 10,
  infectionRadius: 3,
  infectionProb: 0.15,
  recoveryTime: 150,
  quarantineProb: 0,
  quarantineCompliance: 0.5,
  seed: 3301,
};

const MAX_AGENTS = 2000;
const MAX_SEED = 2_147_483_647;

export function validateParams(params: SimulationParams): string[] {
  const errors: string[] = [];

  if (!Number.isInteger(params.nAgents) || params.nAgents < 1 || params.nAgents > MAX_AGENTS) {
    errors.push(`Population must be a whole number from 1 to ${MAX_AGENTS}.`);
  }
  if (
    !Number.isInteger(params.nInitialInfected) ||
    params.nInitialInfected < 0 ||
    params.nInitialInfected > params.nAgents
  ) {
    errors.push("Initial infected must be a whole number between zero and the population.");
  }
  if (!Number.isFinite(params.boxSize) || params.boxSize < 1 || params.boxSize > 500) {
    errors.push("Box size must be from 1 to 500.");
  }
  if (!Number.isFinite(params.speed) || params.speed < 0 || params.speed > 20) {
    errors.push("Movement speed must be between zero and 20.");
  }
  if (!Number.isInteger(params.moveInterval) || params.moveInterval < 1 || params.moveInterval > 1000) {
    errors.push("Direction-change interval must be a whole number from 1 to 1,000.");
  }
  if (
    !Number.isFinite(params.infectionRadius) ||
    params.infectionRadius < 0 ||
    params.infectionRadius > params.boxSize
  ) {
    errors.push("Infection radius must be between zero and the box size.");
  }
  if (!isProbability(params.infectionProb)) {
    errors.push("Infection probability must be between zero and one.");
  }
  if (!Number.isInteger(params.recoveryTime) || params.recoveryTime < 1 || params.recoveryTime > 10000) {
    errors.push("Recovery time must be a whole number from 1 to 10,000 ticks.");
  }
  if (!isProbability(params.quarantineProb)) {
    errors.push("Quarantine probability must be between zero and one.");
  }
  if (!isProbability(params.quarantineCompliance)) {
    errors.push("Quarantine compliance must be between zero and one.");
  }
  if (!Number.isInteger(params.seed) || params.seed < 0 || params.seed > MAX_SEED) {
    errors.push(`Seed must be a whole number from 0 to ${MAX_SEED}.`);
  }

  return errors;
}

function isProbability(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function reflectCoordinate(position: number, heading: number, axis: "x" | "y", boxSize: number) {
  if (position >= 0 && position <= boxSize) {
    return { position, heading };
  }

  const period = boxSize * 2;
  const folded = ((position % period) + period) % period;
  const reflectedPosition = folded <= boxSize ? folded : period - folded;
  const segment = Math.floor(position / boxSize);
  const crossedOddSegment = Math.abs(segment % 2) === 1;

  if (!crossedOddSegment) {
    return { position: reflectedPosition, heading };
  }

  const reflectedHeading =
    axis === "x"
      ? Math.atan2(Math.sin(heading), -Math.cos(heading))
      : Math.atan2(-Math.sin(heading), Math.cos(heading));
  return { position: reflectedPosition, heading: reflectedHeading };
}

export class EpidemicSimulation {
  private readonly params: SimulationParams;
  private readonly random: () => number;
  private agents: Agent[];
  private history: HistoryPoint[];
  private tick = 0;

  constructor(params: SimulationParams) {
    const errors = validateParams(params);
    if (errors.length) {
      throw new Error(errors.join(" "));
    }

    this.params = { ...params };
    this.random = createRandom(params.seed);
    this.agents = Array.from({ length: params.nAgents }, (_, id) => ({
      id,
      x: this.random() * params.boxSize,
      y: this.random() * params.boxSize,
      heading: this.random() * Math.PI * 2,
      state: "S" as HealthState,
      infectedFor: 0,
    }));

    const infectionOrder = Array.from({ length: params.nAgents }, (_, index) => index);
    for (let index = infectionOrder.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(this.random() * (index + 1));
      [infectionOrder[index], infectionOrder[swapIndex]] = [
        infectionOrder[swapIndex],
        infectionOrder[index],
      ];
    }
    for (const index of infectionOrder.slice(0, params.nInitialInfected)) {
      this.agents[index].state = "I";
    }

    this.history = [this.makeHistoryPoint()];
  }

  snapshot(): SimulationSnapshot {
    const counts = this.counts();
    return {
      tick: this.tick,
      agents: this.agents.map((agent) => ({ ...agent })),
      history: this.history.slice(),
      counts,
      finished: counts.I + counts.Q === 0,
    };
  }

  step(): SimulationSnapshot {
    const currentCounts = this.counts();
    if (currentCounts.I + currentCounts.Q === 0) {
      return this.snapshot();
    }

    const { boxSize, moveInterval, speed } = this.params;

    if (this.tick % moveInterval === 0) {
      for (const agent of this.agents) {
        if (agent.state !== "Q") {
          agent.heading = this.random() * Math.PI * 2;
        }
      }
    }

    for (const agent of this.agents) {
      if (agent.state === "Q") continue;

      const nextX = agent.x + Math.cos(agent.heading) * speed;
      const nextY = agent.y + Math.sin(agent.heading) * speed;
      const reflectedX = reflectCoordinate(nextX, agent.heading, "x", boxSize);
      const reflectedY = reflectCoordinate(nextY, reflectedX.heading, "y", boxSize);
      agent.x = reflectedX.position;
      agent.y = reflectedY.position;
      agent.heading = reflectedY.heading;
    }

    this.spreadInfection();
    this.quarantineInfected();
    this.progressRecovery();

    this.tick += 1;
    this.history.push(this.makeHistoryPoint());
    return this.snapshot();
  }

  private spreadInfection() {
    const { infectionProb, infectionRadius } = this.params;
    if (infectionProb === 0) return;

    const cellSize = Math.max(infectionRadius, this.params.boxSize / 1_000_000);
    const infectiousCells = new Map<string, Agent[]>();
    for (const agent of this.agents) {
      if (agent.state !== "I") continue;
      const key = this.cellKey(agent.x, agent.y, cellSize);
      const cell = infectiousCells.get(key);
      if (cell) cell.push(agent);
      else infectiousCells.set(key, [agent]);
    }

    const newlyInfected: Agent[] = [];
    const radiusSquared = infectionRadius * infectionRadius;

    for (const susceptible of this.agents) {
      if (susceptible.state !== "S") continue;

      const cellX = Math.floor(susceptible.x / cellSize);
      const cellY = Math.floor(susceptible.y / cellSize);
      let neighbors = 0;
      for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
        for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
          const cell = infectiousCells.get(`${cellX + offsetX},${cellY + offsetY}`);
          if (!cell) continue;
          for (const infected of cell) {
            const dx = susceptible.x - infected.x;
            const dy = susceptible.y - infected.y;
            if (dx * dx + dy * dy <= radiusSquared) neighbors += 1;
          }
        }
      }

      if (neighbors === 0) continue;
      const probability = 1 - (1 - infectionProb) ** neighbors;
      if (this.random() < probability) newlyInfected.push(susceptible);
    }

    for (const agent of newlyInfected) {
      agent.state = "I";
      agent.infectedFor = 0;
    }
  }

  private quarantineInfected() {
    const { quarantineProb, quarantineCompliance } = this.params;
    if (quarantineProb === 0 || quarantineCompliance === 0) return;

    for (const agent of this.agents) {
      if (agent.state !== "I" || this.random() >= quarantineProb) continue;
      if (this.random() < quarantineCompliance) {
        agent.state = "Q";
      }
    }
  }

  private progressRecovery() {
    const { recoveryTime } = this.params;
    for (const agent of this.agents) {
      if (agent.state !== "I" && agent.state !== "Q") continue;
      agent.infectedFor += 1;
      if (agent.infectedFor >= recoveryTime) {
        agent.state = "R";
      }
    }
  }

  private counts(): Counts {
    const counts: Counts = { S: 0, I: 0, R: 0, Q: 0 };
    for (const agent of this.agents) counts[agent.state] += 1;
    return counts;
  }

  private makeHistoryPoint(): HistoryPoint {
    return { tick: this.tick, ...this.counts() };
  }

  private cellKey(x: number, y: number, cellSize: number): string {
    return `${Math.floor(x / cellSize)},${Math.floor(y / cellSize)}`;
  }
}
