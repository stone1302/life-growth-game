'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULTS,
  SCENARIOS,
  createRng,
  createSimulation
} = require('../ecosystem.js');

function close(actual, expected, epsilon = 1e-5) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`
  );
}

function isolated(cols, rows, options = {}) {
  const sim = createSimulation({
    cols,
    rows,
    rng: options.rng || (() => 0.5),
    immigration: options.immigration === true,
    config: Object.assign({
      baseMortality: 0,
      senescenceRate: 0
    }, options.config || {})
  });
  sim.startScenario('uniform', Object.assign({
    density: 0,
    initialResource: 0,
    supply: 0,
    diffusion: 0,
    baseMortality: 0,
    senescenceRate: 0
  }, options.overrides || {}));
  return sim;
}

function add(sim, index, energy, age = 1) {
  assert.equal(sim.inoculate(index), true);
  sim.energy[index] = energy;
  sim.age[index] = age;
  return index;
}

function sum(values) {
  let total = 0;
  for (let i = 0; i < values.length; i++) total += values[i];
  return total;
}

function aliveIndexes(sim) {
  const out = [];
  for (let i = 0; i < sim.alive.length; i++) if (sim.alive[i]) out.push(i);
  return out;
}

test('createRng is deterministic and different seeds diverge', () => {
  const a = createRng(123456);
  const b = createRng(123456);
  const c = createRng(654321);
  const seqA = Array.from({ length: 12 }, () => a());
  const seqB = Array.from({ length: 12 }, () => b());
  const seqC = Array.from({ length: 12 }, () => c());
  assert.deepEqual(seqA, seqB);
  assert.notDeepEqual(seqA, seqC);
  for (const value of seqA) assert.ok(value >= 0 && value < 1);
});

test('createSimulation accepts a custom random function', () => {
  const sim = createSimulation({
    cols: 4,
    rows: 4,
    rng: () => 0.25,
    immigration: false,
    config: { founderEnergy: 0.41 }
  });
  const initial = sim.startScenario('uniform', {
    density: 0.3,
    supply: 0,
    diffusion: 0
  });
  assert.equal(initial.population, 16);
  assert.equal(sim.population, 16);
  assert.ok(Array.from(sim.energy).every((value) => Math.abs(value - 0.41) < 1e-6));
});

test('state arrays, toroidal indexing, reset, and instance isolation', () => {
  const a = createSimulation({ cols: 5, rows: 4, rng: createRng(7), immigration: false });
  const b = createSimulation({ cols: 5, rows: 4, rng: createRng(7), immigration: false });
  a.startScenario('uniform', { density: 0 });
  b.startScenario('uniform', { density: 0 });

  assert.equal(a.alive.length, 20);
  assert.equal(a.age.length, 20);
  assert.equal(a.energy.length, 20);
  assert.equal(a.resource.length, 20);
  assert.equal(a.cellIndex(-1, -1), 19);
  assert.equal(a.cellIndex(4, 5), 0);
  assert.equal(a.cellIndex(3, 4), 19);

  add(a, 3, 0.9, 12);
  a.resource[0] = 0.123;
  assert.equal(a.population, 1);
  assert.equal(b.population, 0);
  assert.ok(Math.abs(b.resource[0] - 0.8) < 1e-6);
  assert.equal(b.alive[3], 0);

  a.step();
  a.startScenario('uniform', { density: 0 });
  assert.equal(a.round, 0);
  assert.equal(a.population, 0);
  assert.equal(a.lastBirths, 0);
  assert.equal(a.lastDeaths, 0);
  assert.equal(a.emptyRounds, 0);
  assert.ok(Array.from(a.alive).every((value) => value === 0));
  assert.ok(Array.from(a.age).every((value) => value === 0));
  assert.ok(Array.from(a.energy).every((value) => value === 0));
  assert.ok(Array.from(a.resource).every((value) => Math.abs(value - 0.8) < 1e-6));
});

test('module exports are frozen and expose all six scenario keys', () => {
  assert.ok(Object.isFrozen(DEFAULTS));
  assert.ok(Object.isFrozen(SCENARIOS));
  assert.deepEqual(
    Object.keys(SCENARIOS).sort(),
    ['cluster', 'fertile', 'oligotrophic', 'pioneer', 'random', 'uniform']
  );
  assert.equal(typeof createRng, 'function');
  assert.equal(typeof createSimulation, 'function');
});

test('resources recover toward one and never exceed the bound', () => {
  const sim = isolated(4, 4, {
    overrides: { initialResource: 0, supply: 0.028, diffusion: 0 }
  });
  sim.step();
  for (const value of sim.resource) close(value, 0.028);
  sim.step();
  for (const value of sim.resource) close(value, 0.028 + 0.028 * (1 - 0.028));

  sim.startScenario('uniform', {
    density: 0,
    initialResource: 0.9,
    supply: 1,
    diffusion: 0
  });
  sim.step();
  for (const value of sim.resource) assert.ok(value <= 1 && value >= 0.99999);

  sim.startScenario('uniform', {
    density: 0,
    initialResource: 0.37,
    supply: 0,
    diffusion: 0
  });
  sim.step();
  for (const value of sim.resource) close(value, 0.37, 1e-6);
});

test('diffusion conserves resource without supply and wraps across edges', () => {
  const sim = isolated(5, 5, {
    overrides: { initialResource: 0, supply: 0, diffusion: 0.25 }
  });
  const rich = sim.cellIndex(0, 0);
  const neighbor = sim.cellIndex(1, 1);
  const wrappedDiagonal = sim.cellIndex(4, 4);
  const far = sim.cellIndex(2, 2);
  sim.resource[rich] = 1;
  const before = sum(sim.resource);
  sim.step();
  const after = sum(sim.resource);

  close(before, 1);
  close(after, 1, 1e-5);
  close(sim.resource[rich], 0.75);
  close(sim.resource[neighbor], 0.03125);
  close(sim.resource[wrappedDiagonal], 0.03125);
  close(sim.resource[far], 0);

  sim.startScenario('uniform', {
    density: 0,
    initialResource: 0.4,
    supply: 0,
    diffusion: 0.25
  });
  sim.step();
  for (const value of sim.resource) close(value, 0.4, 1e-6);
});

test('feeding uses assimilation, respects available resource, and stops at capacity', () => {
  const abundant = isolated(5, 5, { overrides: { ingestionMax: 0.14 } });
  const i = abundant.cellIndex(2, 2);
  abundant.resource[i] = 1;
  add(abundant, i, 0.2);
  abundant.step();
  close(abundant.resource[i], 1 - 0.14);
  close(abundant.energy[i], 0.2 + 0.14 * 0.85 - 0.035);

  const scarce = isolated(5, 5);
  scarce.resource[i] = 0.05;
  add(scarce, i, 0.2);
  scarce.step();
  close(scarce.resource[i], 0);
  close(scarce.energy[i], 0.2 + 0.05 * 0.85 - 0.035);

  const nearlyFull = isolated(5, 5);
  nearlyFull.resource[i] = 1;
  add(nearlyFull, i, 1.19);
  // 填满八邻，避免摄食封顶后触发繁殖而扣掉亲代能量
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      add(nearlyFull, nearlyFull.cellIndex(2 + dx, 2 + dy), 0.2);
    }
  }
  nearlyFull.step();
  const consumed = 1 - nearlyFull.resource[i];
  close(nearlyFull.energy[i], 1.2, 2e-5);
  assert.ok(consumed > 0 && consumed < DEFAULTS.ingestionMax);
  close(consumed, (1.2 - 1.19 + 0.035) / 0.85, 2e-5);
});

test('maintenance drains energy and starvation removes the organism', () => {
  const survives = isolated(5, 5);
  const i = survives.cellIndex(2, 2);
  add(survives, i, 0.5);
  const first = survives.step();
  assert.equal(survives.alive[i], 1);
  close(survives.energy[i], 0.465);
  assert.equal(first.deaths, 0);
  assert.equal(first.births, 0);

  const starves = isolated(5, 5);
  add(starves, i, 0.03);
  const event = starves.step();
  assert.equal(starves.alive[i], 0);
  assert.equal(starves.population, 0);
  assert.equal(event.deaths, 1);
  assert.equal(event.starved, 1);
  assert.equal(starves.lastStarved, 1);
  close(starves.resource[i], DEFAULTS.structuralReturn);
});

test('age increases, caps at the Uint16 limit, and raises mortality risk', () => {
  const aging = isolated(5, 5);
  const i = aging.cellIndex(2, 2);
  add(aging, i, 1.2, 1);
  aging.step();
  assert.equal(aging.age[i], 2);
  aging.age[i] = 65535;
  aging.step();
  assert.equal(aging.age[i], 65535);
  assert.equal(aging.alive[i], 1);

  const hazard = isolated(5, 5, {
    rng: () => 0.005,
    overrides: {
      baseMortality: 0.001,
      senescenceAge: 45,
      senescenceRate: 0.006
    }
  });
  add(hazard, i, 0.3, 1);
  hazard.step();
  assert.equal(hazard.alive[i], 1);
  assert.equal(hazard.age[i], 2);
  hazard.age[i] = 45;
  const event = hazard.step();
  assert.equal(hazard.alive[i], 0);
  assert.equal(event.senescent, 1);
  assert.equal(event.starved, 0);
});

test('death returns only part of biomass and decomposition is capped', () => {
  const partial = isolated(5, 5, {
    rng: () => 0.5,
    overrides: { baseMortality: 1 }
  });
  const i = partial.cellIndex(2, 2);
  add(partial, i, 0.8);
  const event = partial.step();
  const remainingEnergy = 0.8 - DEFAULTS.maintenance;
  const expectedReturn = DEFAULTS.structuralReturn
    + remainingEnergy * DEFAULTS.energyReturnFraction;
  assert.equal(event.deaths, 1);
  assert.equal(event.backgroundDeaths, 1);
  close(partial.resource[i], expectedReturn, 2e-5);
  assert.ok(partial.resource[i] < remainingEnergy + DEFAULTS.structuralReturn);

  const capped = isolated(5, 5, {
    rng: () => 0.5,
    overrides: { baseMortality: 1 }
  });
  capped.resource[i] = 1;
  add(capped, i, 0.8);
  capped.step();
  assert.equal(capped.alive[i], 0);
  assert.ok(capped.resource[i] <= 1);
  close(capped.resource[i], 1, 1e-6);
});

test('reproduction requires both threshold energy and an empty neighbor', () => {
  const low = isolated(3, 3, { rng: () => 0 });
  const center = low.cellIndex(1, 1);
  add(low, center, 0.3);
  const lowEvent = low.step();
  assert.equal(lowEvent.births, 0);
  assert.equal(aliveIndexes(low).length, 1);

  const full = isolated(3, 3, { rng: () => 0 });
  for (let cell = 0; cell < 9; cell++) add(full, cell, 0.8);
  const fullEvent = full.step();
  assert.equal(fullEvent.births, 0);
  assert.equal(fullEvent.deaths, 0);
  assert.equal(aliveIndexes(full).length, 9);

  const oneGap = isolated(3, 3, { rng: () => 0 });
  for (let cell = 0; cell < 8; cell++) add(oneGap, cell, 0.8);
  const gapEvent = oneGap.step();
  assert.equal(gapEvent.births, 1);
  assert.equal(gapEvent.deaths, 0);
  assert.equal(oneGap.alive[8], 1);
  assert.equal(oneGap.age[8], 1);
  close(oneGap.energy[8], DEFAULTS.birthReserve);
});

test('reproduction charges the parent, dissipates the difference, and skips newborn metabolism', () => {
  const sim = isolated(3, 3, { rng: () => 0 });
  const target = 8;
  for (let cell = 0; cell < target; cell++) add(sim, cell, 0.8);
  sim.resource[target] = 1;
  const totalEnergyBefore = sum(sim.energy);
  const event = sim.step();
  const parent = aliveIndexes(sim).find((index) => index !== target);

  assert.equal(event.births, 1);
  assert.equal(event.deaths, 0);
  assert.equal(event.population, 9);
  close(sim.energy[target], DEFAULTS.birthReserve);
  close(sim.resource[target], 1, 1e-6);
  assert.ok(sim.energy[parent] >= 0);

  const single = isolated(5, 5, { rng: () => 0 });
  const source = single.cellIndex(2, 2);
  add(single, source, 0.8);
  single.step();
  const newborn = aliveIndexes(single).find((index) => index !== source);
  const parentEnergy = single.energy[source];
  close(parentEnergy, 0.8 - DEFAULTS.maintenance - DEFAULTS.birthCost);
  close(single.energy[newborn], DEFAULTS.birthReserve);
  assert.ok(DEFAULTS.birthCost > DEFAULTS.birthReserve);
  close(
    parentEnergy + single.energy[newborn],
    0.8 - DEFAULTS.maintenance - (DEFAULTS.birthCost - DEFAULTS.birthReserve),
    2e-5
  );
  close(sum(single.resource), 0, 1e-6);

  const totalEnergyAfter = sum(single.energy);
  assert.ok(totalEnergyBefore > 0);
  assert.ok(totalEnergyAfter < 0.8);
});

test('a death in the same round opens a neighbor for reproduction', () => {
  const sim = isolated(3, 3, { rng: () => 0 });
  const center = 4;
  const dying = 5;
  for (let cell = 0; cell < 9; cell++) add(sim, cell, cell === dying ? 0.01 : 0.1);
  sim.energy[center] = 0.8;
  const event = sim.step();

  assert.equal(event.starved, 1);
  assert.equal(event.deaths, 1);
  assert.equal(event.births, 1);
  assert.equal(sim.alive[dying], 1);
  assert.equal(sim.age[dying], 1);
  close(sim.energy[dying], DEFAULTS.birthReserve);
  for (let cell = 0; cell < 9; cell++) {
    if (cell !== center && cell !== dying) close(sim.energy[cell], 0.065, 2e-5);
  }
});

test('an earlier birth blocks another parent from using the same cell', () => {
  const sim = isolated(3, 3, { rng: () => 0 });
  for (let cell = 0; cell < 8; cell++) add(sim, cell, 0.8);
  const event = sim.step();
  assert.equal(event.births, 1);
  assert.equal(aliveIndexes(sim).length, 9);
  assert.equal(sim.age[8], 1);
  assert.equal(sim.round, 1);
});

test('closed empty tanks never generate life and immigration waits for its threshold', () => {
  const closed = isolated(6, 5, {
    immigration: false,
    overrides: { density: 0, initialResource: 0.37, supply: 0, diffusion: 0 }
  });
  for (let round = 0; round < 20; round++) {
    const event = closed.step();
    assert.equal(event.population, 0);
    assert.equal(event.immigrated, 0);
    assert.equal(closed.emptyRounds, 0);
  }

  const open = createSimulation({
    cols: 6,
    rows: 5,
    rng: createRng(9),
    config: { founderEnergy: 0.38 }
  });
  open.startScenario('uniform', {
    density: 0,
    initialResource: 0.37,
    supply: 0,
    diffusion: 0,
    immigrationDelay: 12,
    immigrationCount: 8
  });
  for (let round = 1; round <= 11; round++) {
    const event = open.step();
    assert.equal(event.immigrated, 0);
    assert.equal(open.emptyRounds, round);
  }
  const arrival = open.step();
  assert.equal(arrival.immigrated, 8);
  assert.equal(arrival.births, 0);
  assert.equal(arrival.deaths, 0);
  assert.equal(arrival.population, 8);
  assert.equal(open.emptyRounds, 0);
  assert.equal(aliveIndexes(open).length, 8);
  assert.ok(aliveIndexes(open).every((i) => open.age[i] === 1 && Math.abs(open.energy[i] - 0.38) < 1e-6));
  for (const value of open.resource) close(value, 0.37, 1e-6);
});

test('living populations prevent immigration and toggling restarts the empty count', () => {
  const living = isolated(6, 5, { overrides: { initialResource: 1, supply: 0 } });
  add(living, living.cellIndex(2, 2), 1.2);
  for (let round = 0; round < 3; round++) {
    const event = living.step();
    assert.equal(event.immigrated, 0);
    assert.equal(living.emptyRounds, 0);
    assert.ok(event.population > 0);
  }

  const toggled = createSimulation({ cols: 6, rows: 5, rng: createRng(4) });
  toggled.startScenario('uniform', {
    density: 0,
    initialResource: 0,
    supply: 0,
    diffusion: 0,
    immigrationDelay: 12
  });
  for (let i = 0; i < 5; i++) toggled.step();
  assert.equal(toggled.emptyRounds, 5);
  toggled.setImmigration(false);
  assert.equal(toggled.emptyRounds, 0);
  for (let i = 0; i < 4; i++) toggled.step();
  assert.equal(toggled.emptyRounds, 0);
  toggled.setImmigration(true);
  for (let i = 0; i < 11; i++) toggled.step();
  assert.equal(toggled.population, 0);
  const event = toggled.step();
  assert.equal(event.immigrated, 8);
});

test('step events match committed arrays and replace per-round statistics', () => {
  const sim = createSimulation({ cols: 12, rows: 10, rng: createRng(21), immigration: false });
  sim.startScenario('uniform');
  const seen = [];
  for (let i = 0; i < 8; i++) {
    const event = sim.step();
    seen.push(event);
    assert.equal(event.round, sim.round);
    assert.equal(event.round, i + 1);
    assert.equal(event.births, sim.lastBirths);
    assert.equal(event.deaths, sim.lastDeaths);
    assert.equal(event.population, sim.population);
    assert.equal(event.population, sum(sim.alive));
    close(event.resourceAverage, sum(sim.resource) / sim.resource.length, 2e-5);
    if (event.population) {
      close(event.energyAverage, sum(sim.energy) / event.population, 2e-5);
    }
  }
  assert.ok(seen.some((event) => event.births > 0));
  assert.ok(seen.some((event, index) => index > 0 && event.births !== seen[index - 1].births));
});

test('manual inoculation and removal are external interventions', () => {
  const sim = isolated(5, 5);
  const i = sim.cellIndex(2, 2);
  sim.resource[i] = 0.33;
  const resourceBefore = Array.from(sim.resource);

  assert.equal(sim.inoculate(i), true);
  assert.equal(sim.inoculate(i), false);
  assert.equal(sim.alive[i], 1);
  assert.equal(sim.age[i], 1);
  close(sim.energy[i], DEFAULTS.founderEnergy);
  assert.deepEqual(Array.from(sim.resource), resourceBefore);
  sim.energy[i] = 1.1;
  sim.age[i] = 30;
  sim.inoculate(i);
  close(sim.energy[i], 1.1);
  assert.equal(sim.age[i], 30);
  assert.equal(sim.round, 0);
  assert.equal(sim.lastBirths, 0);

  assert.equal(sim.remove(i), true);
  assert.equal(sim.remove(i), false);
  assert.equal(sim.alive[i], 0);
  assert.equal(sim.energy[i], 0);
  assert.equal(sim.age[i], 0);
  assert.equal(sim.population, 0);
  assert.equal(sim.lastDeaths, 0);
  assert.equal(sim.round, 0);
  assert.deepEqual(Array.from(sim.resource), resourceBefore);
});

test('clear removes organisms and counters while preserving every resource cell', () => {
  const sim = isolated(5, 5, { overrides: { supply: 0 } });
  const i = sim.cellIndex(2, 2);
  sim.resource[0] = 0.11;
  sim.resource[1] = 0.87;
  add(sim, i, 1.2, 17);
  sim.step();
  assert.equal(sim.round, 1);
  const resources = Array.from(sim.resource);

  sim.clear();
  assert.equal(sim.round, 0);
  assert.equal(sim.population, 0);
  assert.equal(sim.lastBirths, 0);
  assert.equal(sim.lastDeaths, 0);
  assert.equal(sim.emptyRounds, 0);
  assert.ok(Array.from(sim.alive).every((value) => value === 0));
  assert.ok(Array.from(sim.energy).every((value) => value === 0));
  assert.ok(Array.from(sim.age).every((value) => value === 0));
  assert.deepEqual(Array.from(sim.resource), resources);
});

test('random and uniform scenarios reproduce the seeded 8 percent inoculation', () => {
  const cols = 56;
  const rows = 40;
  const seed = 99;
  function expected() {
    const rng = createRng(seed);
    let count = 0;
    for (let i = 0; i < cols * rows; i++) if (rng() < 0.08) count++;
    return count;
  }

  const random = createSimulation({ cols, rows, rng: createRng(seed), immigration: false });
  const randomResult = random.startScenario('random');
  assert.equal(random.population, expected());
  assert.equal(randomResult.population, random.population);
  assert.equal(random.config.density, 0.08);
  close(random.resourceAverage, 0.8, 1e-6);
  assert.equal(random.config.supply, 0.028);

  const uniform = createSimulation({ cols, rows, rng: createRng(seed), immigration: false });
  uniform.startScenario('uniform');
  assert.equal(uniform.population, expected());
  assert.equal(uniform.config.density, 0.08);
  close(uniform.resourceAverage, 0.8, 1e-6);
});

test('pioneer, cluster, fertile, and oligotrophic scenarios match their definitions', () => {
  const seed = 123;
  const pioneer = createSimulation({ cols: 56, rows: 40, rng: createRng(seed) });
  pioneer.startScenario('pioneer');
  const pioneerRng = createRng(seed);
  let pioneerExpected = 0;
  for (let i = 0; i < 2240; i++) if (pioneerRng() < 0.015) pioneerExpected++;
  assert.equal(pioneer.population, pioneerExpected);
  assert.equal(pioneer.config.density, 0.015);
  assert.ok(pioneer.config.initialResource > 0.8);
  close(pioneer.resourceAverage, 0.9, 1e-6);

  const cluster = createSimulation({ cols: 20, rows: 16, rng: createRng(31) });
  cluster.startScenario('cluster');
  assert.equal(cluster.population, 24);
  const centerCols = 6;
  const centerRows = 6;
  const startRow = 5;
  const startCol = 7;
  assert.equal(aliveIndexes(cluster).length, 24);
  for (const index of aliveIndexes(cluster)) {
    const row = Math.floor(index / 20);
    const col = index % 20;
    assert.ok(row >= startRow && row < startRow + centerRows);
    assert.ok(col >= startCol && col < startCol + centerCols);
    assert.equal(cluster.age[index], 1);
    close(cluster.energy[index], DEFAULTS.founderEnergy);
  }

  const fertile = createSimulation({ cols: 20, rows: 16, rng: createRng(42) });
  fertile.startScenario('fertile');
  const poor = createSimulation({ cols: 20, rows: 16, rng: createRng(42) });
  poor.startScenario('oligotrophic');
  assert.ok(fertile.config.initialResource > poor.config.initialResource);
  assert.ok(fertile.config.supply > poor.config.supply);
  assert.ok(fertile.resourceAverage > poor.resourceAverage);
  assert.equal(fertile.population, poor.population);
});

test('long runs keep bounded state and show growth, crash, recovery, and carrying capacity', () => {
  function run(cols, rows, scenario, seed, steps) {
    const sim = createSimulation({ cols, rows, rng: createRng(seed), immigration: false });
    sim.startScenario(scenario);
    const populations = [];
    const resources = [];
    for (let round = 0; round < steps; round++) {
      const event = sim.step();
      populations.push(event.population);
      resources.push(event.resourceAverage);
      assert.ok(event.population >= 0 && event.population <= cols * rows);
      assert.ok(Number.isFinite(event.resourceAverage));
      for (let i = 0; i < sim.resource.length; i++) {
        assert.ok(Number.isFinite(sim.resource[i]));
        assert.ok(sim.resource[i] >= 0 && sim.resource[i] <= 1);
        assert.ok(Number.isFinite(sim.energy[i]));
        assert.ok(sim.energy[i] >= 0 && sim.energy[i] <= DEFAULTS.energyMax + 1e-4);
        if (sim.alive[i]) {
          assert.ok(sim.age[i] >= 1 && sim.age[i] <= 65535);
          assert.ok(sim.energy[i] > 0);
        } else {
          assert.equal(sim.energy[i], 0);
          assert.equal(sim.age[i], 0);
        }
      }
    }
    const peak = Math.max(...populations);
    const peakIndex = populations.indexOf(peak);
    const afterPeak = populations.slice(peakIndex + 1);
    const trough = afterPeak.length ? Math.min(...afterPeak) : peak;
    return {
      populations,
      resources,
      peak,
      peakIndex,
      trough,
      finalPopulation: populations[populations.length - 1],
      finalResource: resources[resources.length - 1],
      minimumResource: Math.min(...resources)
    };
  }

  for (const seed of [1, 2, 3]) {
    const result = run(56, 40, 'uniform', seed, 1200);
    assert.ok(result.peak > result.populations[0] * 3);
    assert.ok(result.trough < result.peak * 0.25);
    assert.ok(result.finalPopulation > result.trough * 2.5);
    assert.ok(result.finalResource > 0.25);
    assert.ok(result.minimumResource < 0.2);
  }

  for (const seed of [1, 2]) {
    const result = run(34, 26, 'uniform', seed, 1200);
    assert.ok(result.peak > result.populations[0] * 3);
    assert.ok(result.trough < result.peak * 0.25);
    assert.ok(result.finalPopulation > result.trough * 2.5);
    assert.ok(result.finalResource > 0.2);
  }

  const fertileResults = [1, 2].map((seed) => run(56, 40, 'fertile', seed, 1200));
  const poorResults = [1, 2].map((seed) => run(56, 40, 'oligotrophic', seed, 1200));
  for (let i = 0; i < fertileResults.length; i++) {
    assert.ok(fertileResults[i].finalPopulation > poorResults[i].finalPopulation * 2.5);
    assert.ok(fertileResults[i].finalPopulation > 1000);
    assert.ok(poorResults[i].finalPopulation > 100 && poorResults[i].finalPopulation < 800);
  }
});

test('the same seed and actions replay exactly and instances never cross-contaminate', () => {
  function trace(seed) {
    const sim = createSimulation({ cols: 24, rows: 18, rng: createRng(seed), immigration: true });
    sim.startScenario('uniform');
    const events = [];
    for (let round = 0; round < 90; round++) {
      if (round === 6) sim.remove(sim.cellIndex(8, 8));
      if (round === 9) sim.inoculate(sim.cellIndex(2, 2));
      if (round === 12) sim.clear();
      if (round === 13) sim.startScenario('pioneer');
      events.push(sim.step());
    }
    return {
      events,
      alive: Array.from(sim.alive),
      age: Array.from(sim.age),
      energy: Array.from(sim.energy),
      resource: Array.from(sim.resource)
    };
  }

  const first = trace(77);
  const second = trace(77);
  const different = trace(78);
  assert.deepEqual(first, second);
  assert.notDeepEqual(first.alive, different.alive);

  const a = createSimulation({ cols: 20, rows: 16, rng: createRng(5) });
  const b = createSimulation({ cols: 20, rows: 16, rng: createRng(6) });
  a.startScenario('uniform');
  b.startScenario('fertile');
  const bBefore = {
    alive: Array.from(b.alive),
    resource: Array.from(b.resource),
    round: b.round
  };
  for (let i = 0; i < 20; i++) a.step();
  a.startScenario('oligotrophic');
  assert.deepEqual(Array.from(b.alive), bBefore.alive);
  assert.deepEqual(Array.from(b.resource), bBefore.resource);
  assert.equal(b.round, bBefore.round);
});
