(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.EcoTank = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULTS = Object.freeze({
    resourceMax: 1,
    initialResource: 0.8,
    supply: 0.028,
    diffusion: 0.06,
    energyMax: 1.2,
    founderEnergy: 0.38,
    ingestionMax: 0.14,
    assimilation: 0.85,
    maintenance: 0.035,
    reproductionThreshold: 0.68,
    birthCost: 0.42,
    birthReserve: 0.26,
    baseMortality: 0.001,
    senescenceAge: 45,
    senescenceRate: 0.006,
    structuralReturn: 0.06,
    energyReturnFraction: 0.65,
    immigrationDelay: 12,
    immigrationCount: 8
  });

  const SCENARIOS = Object.freeze({
    random: Object.freeze({
      initialResource: 0.8,
      supply: 0.028,
      density: 0.08,
      distribution: 'uniform'
    }),
    uniform: Object.freeze({
      initialResource: 0.8,
      supply: 0.028,
      density: 0.08,
      distribution: 'uniform'
    }),
    pioneer: Object.freeze({
      initialResource: 0.9,
      supply: 0.028,
      density: 0.015,
      distribution: 'uniform'
    }),
    cluster: Object.freeze({
      initialResource: 0.8,
      supply: 0.028,
      density: 0,
      distribution: 'cluster',
      clusterCount: 24,
      clusterCols: 6,
      clusterRows: 6
    }),
    fertile: Object.freeze({
      initialResource: 0.95,
      supply: 0.04,
      density: 0.08,
      distribution: 'uniform'
    }),
    oligotrophic: Object.freeze({
      initialResource: 0.42,
      supply: 0.02,
      density: 0.08,
      distribution: 'uniform'
    })
  });

  function createRng(seed) {
    let state = (Number(seed) || 0) >>> 0;
    return function () {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createSimulation(options) {
    options = options || {};
    const cols = Math.max(1, Math.floor(Number(options.cols) || 56));
    const rows = Math.max(1, Math.floor(Number(options.rows) || 40));
    const N = cols * rows;
    const baseRng = typeof options.rng === 'function'
      ? options.rng
      : createRng(Math.floor(Math.random() * 4294967296));
    const baseConfig = Object.assign({}, DEFAULTS, options.config || {});
    let rng = baseRng;
    let config = Object.assign({}, baseConfig);

    const alive = new Uint8Array(N);
    const age = new Uint16Array(N);
    const energy = new Float32Array(N);
    const resource = new Float32Array(N);

    const availableResource = new Float32Array(N);
    const nextAlive = new Uint8Array(N);
    const nextAge = new Uint16Array(N);
    const nextEnergy = new Float32Array(N);
    const nextResource = new Float32Array(N);
    const order = new Int32Array(N);
    const candidates = new Int32Array(8);
    const immigrationPool = new Int32Array(N);

    let round = 0;
    let population = 0;
    let lastBirths = 0;
    let lastDeaths = 0;
    let lastStarved = 0;
    let lastSenescent = 0;
    let lastBackgroundDeaths = 0;
    let lastImmigration = 0;
    let resourceAverage = 0;
    let energyAverage = 0;
    let immigrationEnabled = options.immigration !== false;
    let emptyRounds = 0;

    function cellIndex(r, c) {
      return ((r % rows + rows) % rows) * cols + ((c % cols + cols) % cols);
    }

    function clamp(value, min, max) {
      return value < min ? min : value > max ? max : value;
    }

    function recount() {
      let count = 0;
      for (let i = 0; i < N; i++) count += alive[i];
      population = count;
    }

    function averageResource() {
      let total = 0;
      for (let i = 0; i < N; i++) total += resource[i];
      resourceAverage = N ? total / N : 0;
    }

    function averageEnergy() {
      let total = 0;
      for (let i = 0; i < N; i++) total += energy[i];
      energyAverage = population ? total / population : 0;
    }

    function placeOrganism(i, initialEnergy) {
      alive[i] = 1;
      age[i] = 1;
      energy[i] = initialEnergy;
    }

    function clearOrganisms() {
      alive.fill(0);
      age.fill(0);
      energy.fill(0);
      population = 0;
      energyAverage = 0;
    }

    function resetCounters() {
      round = 0;
      lastBirths = 0;
      lastDeaths = 0;
      lastStarved = 0;
      lastSenescent = 0;
      lastBackgroundDeaths = 0;
      lastImmigration = 0;
      emptyRounds = 0;
    }

    function seedCluster(cfg) {
      const width = Math.min(cols, Math.max(1, Math.floor(cfg.clusterCols || 6)));
      const height = Math.min(rows, Math.max(1, Math.floor(cfg.clusterRows || 6)));
      const startR = Math.floor((rows - height) / 2);
      const startC = Math.floor((cols - width) / 2);
      const pool = [];
      for (let r = 0; r < height; r++) {
        for (let c = 0; c < width; c++) {
          pool.push(cellIndex(startR + r, startC + c));
        }
      }
      const count = Math.min(Math.floor(cfg.clusterCount || 0), pool.length);
      for (let k = 0; k < count; k++) {
        const pick = k + Math.floor(rng() * (pool.length - k));
        const tmp = pool[k];
        pool[k] = pool[pick];
        pool[pick] = tmp;
        placeOrganism(pool[k], cfg.founderEnergy);
      }
    }

    function startScenario(name, overrides) {
      const key = SCENARIOS[name] ? name : 'uniform';
      config = Object.assign({}, baseConfig, SCENARIOS[key], overrides || {});

      clearOrganisms();
      resource.fill(config.initialResource);
      resetCounters();

      if (config.distribution === 'cluster') {
        seedCluster(config);
      } else {
        const density = clamp(Number(config.density) || 0, 0, 1);
        for (let i = 0; i < N; i++) {
          if (rng() < density) placeOrganism(i, config.founderEnergy);
        }
      }

      recount();
      averageResource();
      averageEnergy();
      return {
        scenario: key,
        population: population,
        resourceAverage: resourceAverage
      };
    }

    function collectCandidates(i) {
      const r = (i / cols) | 0;
      const c = i % cols;
      let count = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (!dr && !dc) continue;
          const j = cellIndex(r + dr, c + dc);
          if (!nextAlive[j]) candidates[count++] = j;
        }
      }
      return count;
    }

    function introduceImmigrants() {
      const count = Math.min(N, Math.max(0, Math.floor(config.immigrationCount)));
      for (let i = 0; i < N; i++) immigrationPool[i] = i;
      for (let k = 0; k < count; k++) {
        const pick = k + Math.floor(rng() * (N - k));
        const tmp = immigrationPool[k];
        immigrationPool[k] = immigrationPool[pick];
        immigrationPool[pick] = tmp;
        placeOrganism(immigrationPool[k], config.founderEnergy);
      }
      population += count;
      return count;
    }

    function step() {
      availableResource.set(resource);
      nextAlive.set(alive);
      nextAge.set(age);
      nextEnergy.set(energy);

      let born = 0;
      let died = 0;
      let starved = 0;
      let senescent = 0;
      let backgroundDeaths = 0;

      for (let i = 0; i < N; i++) {
        if (!alive[i]) {
          nextEnergy[i] = 0;
          continue;
        }

        const useful = Math.max(
          0,
          (config.energyMax - energy[i] + config.maintenance) / config.assimilation
        );
        const uptake = Math.min(availableResource[i], config.ingestionMax, useful);
        availableResource[i] -= uptake;

        const energyAfter = Math.min(
          config.energyMax,
          energy[i] + uptake * config.assimilation - config.maintenance
        );
        const ageAfter = Math.min(65535, age[i] + 1);
        const isStarving = energyAfter <= 0;
        let diedThisRound = isStarving;
        let deathCause = isStarving ? 'starved' : '';

        if (!diedThisRound) {
          const hazard = Math.min(
            1,
            config.baseMortality
              + Math.max(0, ageAfter - config.senescenceAge) * config.senescenceRate
          );
          if (hazard > 0 && rng() < hazard) {
            diedThisRound = true;
            deathCause = ageAfter > config.senescenceAge ? 'senescent' : 'background';
          }
        }

        if (diedThisRound) {
          nextAlive[i] = 0;
          nextAge[i] = 0;
          nextEnergy[i] = 0;
          const returned = Math.min(
            1 - availableResource[i],
            config.structuralReturn + Math.max(0, energyAfter) * config.energyReturnFraction
          );
          availableResource[i] = Math.min(1, availableResource[i] + Math.max(0, returned));
          died++;
          if (deathCause === 'starved') starved++;
          else if (deathCause === 'senescent') senescent++;
          else backgroundDeaths++;
        } else {
          nextEnergy[i] = energyAfter;
          nextAge[i] = ageAfter;
        }
      }

      let orderCount = 0;
      for (let i = 0; i < N; i++) {
        if (nextAlive[i]) order[orderCount++] = i;
      }
      for (let i = orderCount - 1; i > 0; i--) {
        const pick = Math.floor(rng() * (i + 1));
        const tmp = order[i];
        order[i] = order[pick];
        order[pick] = tmp;
      }

      for (let k = 0; k < orderCount; k++) {
        const i = order[k];
        if (nextEnergy[i] < config.reproductionThreshold) continue;
        const candidateCount = collectCandidates(i);
        if (!candidateCount) continue;
        const target = candidates[Math.floor(rng() * candidateCount)];
        nextAlive[target] = 1;
        nextAge[target] = 1;
        nextEnergy[target] = config.birthReserve;
        nextEnergy[i] = Math.max(0, nextEnergy[i] - config.birthCost);
        born++;
      }

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          let neighborTotal = 0;
          for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
              if (!dr && !dc) continue;
              neighborTotal += availableResource[cellIndex(r + dr, c + dc)];
            }
          }
          const neighborAverage = neighborTotal / 8;
          const recovered = availableResource[i]
            + config.supply * (config.resourceMax - availableResource[i]);
          const mixed = recovered + config.diffusion * (neighborAverage - availableResource[i]);
          nextResource[i] = clamp(mixed, 0, 1);
        }
      }

      alive.set(nextAlive);
      age.set(nextAge);
      energy.set(nextEnergy);
      resource.set(nextResource);

      round++;
      lastBirths = born;
      lastDeaths = died;
      lastStarved = starved;
      lastSenescent = senescent;
      lastBackgroundDeaths = backgroundDeaths;
      recount();

      let immigrated = 0;
      if (population === 0 && immigrationEnabled) {
        emptyRounds++;
        if (emptyRounds >= config.immigrationDelay) {
          immigrated = introduceImmigrants();
          emptyRounds = 0;
        }
      } else {
        emptyRounds = 0;
      }
      lastImmigration = immigrated;

      averageResource();
      averageEnergy();

      return {
        round: round,
        births: lastBirths,
        deaths: lastDeaths,
        starved: lastStarved,
        senescent: lastSenescent,
        backgroundDeaths: lastBackgroundDeaths,
        immigrated: immigrated,
        population: population,
        resourceAverage: resourceAverage,
        energyAverage: energyAverage
      };
    }

    function inoculate(index) {
      if (!Number.isInteger(index) || index < 0 || index >= N || alive[index]) return false;
      placeOrganism(index, config.founderEnergy);
      population++;
      averageEnergy();
      return true;
    }

    function remove(index) {
      if (!Number.isInteger(index) || index < 0 || index >= N || !alive[index]) return false;
      alive[index] = 0;
      age[index] = 0;
      energy[index] = 0;
      population--;
      averageEnergy();
      return true;
    }

    function clear() {
      clearOrganisms();
      round = 0;
      lastBirths = 0;
      lastDeaths = 0;
      lastStarved = 0;
      lastSenescent = 0;
      lastBackgroundDeaths = 0;
      lastImmigration = 0;
      emptyRounds = 0;
    }

    function setImmigration(enabled) {
      immigrationEnabled = Boolean(enabled);
      emptyRounds = 0;
    }

    return {
      cols: cols,
      rows: rows,
      cellIndex: cellIndex,
      startScenario: startScenario,
      step: step,
      inoculate: inoculate,
      remove: remove,
      clear: clear,
      setImmigration: setImmigration,
      get alive() { return alive; },
      get age() { return age; },
      get energy() { return energy; },
      get resource() { return resource; },
      get config() { return Object.assign({}, config); },
      get round() { return round; },
      get population() { return population; },
      get lastBirths() { return lastBirths; },
      get lastDeaths() { return lastDeaths; },
      get lastStarved() { return lastStarved; },
      get lastSenescent() { return lastSenescent; },
      get lastBackgroundDeaths() { return lastBackgroundDeaths; },
      get lastImmigration() { return lastImmigration; },
      get resourceAverage() { return resourceAverage; },
      get energyAverage() { return energyAverage; },
      get immigrationEnabled() { return immigrationEnabled; },
      get emptyRounds() { return emptyRounds; }
    };
  }

  return Object.freeze({
    DEFAULTS: DEFAULTS,
    SCENARIOS: SCENARIOS,
    createRng: createRng,
    createSimulation: createSimulation
  });
});
