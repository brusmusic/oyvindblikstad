const TP_FILTER = [
  [0.0017089843750, -0.0291748046875, -0.0189208984375, -0.0083007812500],
  [0.0109863281250, 0.0292968750000, 0.0330810546875, 0.0148925781250],
  [-0.0196533203125, -0.0517578125000, -0.0582275390625, -0.0266113281250],
  [0.0332031250000, 0.0891113281250, 0.1015625000000, 0.0476074218750],
  [-0.0594482421875, -0.1665039062500, -0.2003173828125, -0.1022949218750],
  [0.1373291015625, 0.4650878906250, 0.7797851562500, 0.9721679687500],
  [0.9721679687500, 0.7797851562500, 0.4650878906250, 0.1373291015625],
  [-0.1022949218750, -0.2003173828125, -0.1665039062500, -0.0594482421875],
  [0.0476074218750, 0.1015625000000, 0.0891113281250, 0.0332031250000],
  [-0.0266113281250, -0.0582275390625, -0.0517578125000, -0.0196533203125],
  [0.0148925781250, 0.0330810546875, 0.0292968750000, 0.0109863281250],
  [-0.0083007812500, -0.0189208984375, -0.0291748046875, 0.0017089843750],
];

let operation = null;

function loudnessFromEnergy(energy) {
  return energy > 0 ? -0.691 + 10 * Math.log10(energy) : -Infinity;
}

function filterCoefficients(sampleRate) {
  if (Math.abs(sampleRate - 48000) < 1) {
    return {
      shelf: { b0: 1.53512485958697, b1: -2.69169618940638, b2: 1.19839281085285, a1: -1.69065929318241, a2: 0.73248077421585 },
      highpass: { b0: 1, b1: -2, b2: 1, a1: -1.99004745483398, a2: 0.99007225036621 },
    };
  }
  const shelf = (frequency, gainDb, q, rate) => {
    const A = 10 ** (gainDb / 40);
    const w = 2 * Math.PI * frequency / rate;
    const cosine = Math.cos(w);
    const sine = Math.sin(w);
    const alpha = sine / (2 * q);
    const beta = 2 * Math.sqrt(A) * alpha;
    const a0 = (A + 1) - (A - 1) * cosine + beta;
    return {
      b0: A * ((A + 1) + (A - 1) * cosine + beta) / a0,
      b1: -2 * A * ((A - 1) + (A + 1) * cosine) / a0,
      b2: A * ((A + 1) + (A - 1) * cosine - beta) / a0,
      a1: 2 * ((A - 1) - (A + 1) * cosine) / a0,
      a2: ((A + 1) - (A - 1) * cosine - beta) / a0,
    };
  };
  const highpass = (frequency, q, rate) => {
    const w = 2 * Math.PI * frequency / rate;
    const cosine = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    return {
      b0: (1 + cosine) / (2 * a0), b1: -(1 + cosine) / a0, b2: (1 + cosine) / (2 * a0),
      a1: -2 * cosine / a0, a2: (1 - alpha) / a0,
    };
  };
  return {
    shelf: shelf(1681.974450955533, 4, 0.7071752369554196, sampleRate),
    highpass: highpass(38.13547087602444, 0.5003270373238773, sampleRate),
  };
}

function runBiquad(sample, coefficients, state) {
  const output = coefficients.b0 * sample + coefficients.b1 * state.x1 + coefficients.b2 * state.x2 - coefficients.a1 * state.y1 - coefficients.a2 * state.y2;
  state.x2 = state.x1; state.x1 = sample; state.y2 = state.y1; state.y1 = output;
  return output;
}

function initializeAnalysis(data) {
  if (data.channels > 2) throw new Error("PodcastReady V1 supports mono and stereo episodes.");
  const sampleRate = data.sampleRate;
  const block = Math.round(sampleRate * 0.4);
  const hop = Math.max(1, Math.round(sampleRate * 0.1));
  const shortWindow = Math.round(sampleRate * 3);
  const loudnessFilters = filterCoefficients(sampleRate);
  operation = {
    mode: "analyze", sampleRate, channels: data.channels, frames: data.frames, nextFrame: 0, block, hop, shortWindow,
    filterStates: Array.from({ length: data.channels }, () => ({ shelf: { x1: 0, x2: 0, y1: 0, y2: 0 }, highpass: { x1: 0, x2: 0, y1: 0, y2: 0 } })),
    loudnessFilters, ring400: new Float64Array(block), ring3s: new Float64Array(shortWindow), sum400: 0, sum3s: 0,
    samplePeak: 0, truePeak: 0, peakHistory: Array.from({ length: data.channels }, () => new Float64Array(12)),
    blocks: [], momentary: [], shortTerm: [],
  };
  self.postMessage({ kind: "ready" });
}

function analyzeChunk(data) {
  const state = operation;
  const sampleLength = data.channels[0]?.length || 0;
  const { sampleRate, channels: channelCount, block, hop, shortWindow } = state;
  for (let local = 0; local < sampleLength; local += 1) {
    const frame = data.offset + local;
    let weightedPower = 0;
    for (let channel = 0; channel < channelCount; channel += 1) {
      const input = data.channels[channel][local];
      const absolute = Math.abs(input);
      if (absolute > state.samplePeak) state.samplePeak = absolute;
      const filterState = state.filterStates[channel];
      const filtered = runBiquad(runBiquad(input, state.loudnessFilters.shelf, filterState.shelf), state.loudnessFilters.highpass, filterState.highpass);
      weightedPower += filtered * filtered;
      const history = state.peakHistory[channel];
      for (let i = history.length - 1; i > 0; i -= 1) history[i] = history[i - 1];
      history[0] = input;
      for (let phase = 0; phase < 4; phase += 1) {
        let interpolated = 0;
        for (let tap = 0; tap < 12; tap += 1) interpolated += TP_FILTER[tap][phase] * history[tap];
        state.truePeak = Math.max(state.truePeak, Math.abs(interpolated));
      }
    }
    const index400 = frame % block;
    state.sum400 += weightedPower - state.ring400[index400];
    state.ring400[index400] = weightedPower;
    const index3s = frame % shortWindow;
    state.sum3s += weightedPower - state.ring3s[index3s];
    state.ring3s[index3s] = weightedPower;
    const seen = frame + 1;
    if (seen >= block && (seen - block) % hop === 0) {
      const energy = state.sum400 / block;
      const loudness = loudnessFromEnergy(energy);
      state.blocks.push({ energy, loudness });
      state.momentary.push({ time: seen / sampleRate, loudness });
    }
    if (seen >= shortWindow && seen % sampleRate < 1) {
      const energy = state.sum3s / shortWindow;
      state.shortTerm.push({ time: seen / sampleRate, loudness: loudnessFromEnergy(energy) });
    }
  }
  state.nextFrame += sampleLength;
  self.postMessage({ kind: "progress", progress: state.nextFrame / state.frames });
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index);
  const fraction = index - lower;
  return sorted[lower] * (1 - fraction) + (sorted[Math.min(sorted.length - 1, lower + 1)] || sorted[lower]) * fraction;
}

function finishAnalysis() {
  const state = operation;
  const absolute = state.blocks.filter((block) => block.loudness > -70);
  const prelimEnergy = absolute.length ? absolute.reduce((sum, block) => sum + block.energy, 0) / absolute.length : 0;
  const relativeGate = loudnessFromEnergy(prelimEnergy) - 10;
  const gated = absolute.filter((block) => block.loudness > -70 && block.loudness > relativeGate);
  const integratedEnergy = gated.length ? gated.reduce((sum, block) => sum + block.energy, 0) / gated.length : 0;
  const integrated = loudnessFromEnergy(integratedEnergy);
  const lraBlocks = state.shortTerm.map((point) => point.loudness).filter((value) => Number.isFinite(value) && value > Math.max(-70, integrated - 20)).sort((a, b) => a - b);
  const p10 = percentile(lraBlocks, 0.1);
  const p95 = percentile(lraBlocks, 0.95);
  const lowSections = state.shortTerm.filter((point) => Number.isFinite(point.loudness) && point.loudness < integrated - 8).slice(0, 5);
  const loudSections = state.shortTerm.filter((point) => Number.isFinite(point.loudness) && point.loudness > integrated + 5).slice(0, 5);
  const result = {
    integrated, lra: p10 == null || p95 == null ? 0 : p95 - p10,
    samplePeak: state.samplePeak > 0 ? 20 * Math.log10(state.samplePeak) : -Infinity,
    truePeak: state.truePeak > 0 ? 20 * Math.log10(state.truePeak) : -Infinity,
    momentary: state.momentary, shortTerm: state.shortTerm,
    lowSections, loudSections, sampleRate: state.sampleRate,
    algorithm: "ITU-R BS.1770-5 K-weighting and gating; Annex 2 4-phase oversampling FIR",
  };
  self.postMessage({ kind: "result", result });
  operation = null;
}

function initializeRender(data) {
  const cfg = data.config;
  operation = {
    mode: "render", sampleRate: data.sampleRate, channels: data.channels, frames: data.frames, nextFrame: 0, config: cfg,
    envelope: 0, compressorGain: 1, limiterGain: 1,
    attackCoeff: Math.exp(-1 / (data.sampleRate * Math.max(0.001, (cfg.attack || 15) / 1000))),
    releaseCoeff: Math.exp(-1 / (data.sampleRate * Math.max(0.005, (cfg.release || 150) / 1000))),
    limiterRelease: Math.exp(-1 / (data.sampleRate * 0.05)),
  };
  self.postMessage({ kind: "ready" });
}

function automationGain(time, regions) {
  let db = 0;
  for (const region of regions || []) {
    if (time < region.start || time > region.end) continue;
    const fade = Math.max(0.02, Number(region.fade) || 0.25);
    const incoming = Math.min(1, Math.max(0, (time - region.start) / fade));
    const outgoing = Math.min(1, Math.max(0, (region.end - time) / fade));
    const smooth = (value) => value * value * (3 - 2 * value);
    db += (Number(region.db) || 0) * Math.min(smooth(incoming), smooth(outgoing));
  }
  return 10 ** (db / 20);
}

function renderChunk(data) {
  const state = operation;
  const cfg = state.config;
  const frames = data.channels[0]?.length || 0;
  const output = Array.from({ length: state.channels }, () => new Float32Array(frames));
  const configuredThreshold = Number(cfg.threshold);
  const threshold = 10 ** ((Number.isFinite(configuredThreshold) ? configuredThreshold : -18) / 20);
  const ratio = Math.max(1, Number(cfg.ratio) || 2.5);
  const peakLimitDb = Number.isFinite(Number(cfg.peakLimit)) ? Number(cfg.peakLimit) : -1;
  const targetLimit = 10 ** (peakLimitDb / 20);
  const globalGain = 10 ** ((Number(cfg.globalDb) || 0) / 20);
  for (let i = 0; i < frames; i += 1) {
    const time = (data.offset + i) / state.sampleRate;
    const automation = automationGain(time, cfg.regions) * globalGain;
    let detector = 0;
    for (let channel = 0; channel < state.channels; channel += 1) detector = Math.max(detector, Math.abs(data.channels[channel][i] * automation));
    let compressionGain = 1;
    if (cfg.mode === "master") {
      const coefficient = detector > state.envelope ? state.attackCoeff : state.releaseCoeff;
      state.envelope = coefficient * state.envelope + (1 - coefficient) * detector;
      if (state.envelope > threshold) {
        const desired = (threshold + (state.envelope - threshold) / ratio) / Math.max(state.envelope, 1e-9);
        const compCoefficient = desired < state.compressorGain ? state.attackCoeff : state.releaseCoeff;
        state.compressorGain = compCoefficient * state.compressorGain + (1 - compCoefficient) * desired;
      } else {
        state.compressorGain = state.releaseCoeff * state.compressorGain + (1 - state.releaseCoeff);
      }
      compressionGain = state.compressorGain;
    }
    let linkedPeak = 0;
    for (let channel = 0; channel < state.channels; channel += 1) {
      const value = data.channels[channel][i] * automation * compressionGain;
      output[channel][i] = value;
      linkedPeak = Math.max(linkedPeak, Math.abs(value));
    }
    let limiter = 1;
    if (cfg.mode === "master" && linkedPeak > targetLimit) limiter = targetLimit / linkedPeak;
    if (limiter < state.limiterGain) state.limiterGain = limiter;
    else state.limiterGain = state.limiterRelease * state.limiterGain + (1 - state.limiterRelease);
    for (let channel = 0; channel < state.channels; channel += 1) {
      output[channel][i] = Math.max(-0.999999, Math.min(0.999999, output[channel][i] * state.limiterGain));
    }
  }
  state.nextFrame += frames;
  self.postMessage({ kind: "rendered-chunk", offset: data.offset, channels: output, progress: state.nextFrame / state.frames }, output.map((channel) => channel.buffer));
}

self.onmessage = ({ data }) => {
  try {
    if (data.kind === "init-analysis") initializeAnalysis(data);
    else if (data.kind === "chunk" && operation?.mode === "analyze") analyzeChunk(data);
    else if (data.kind === "finish" && operation?.mode === "analyze") finishAnalysis();
    else if (data.kind === "init-render") initializeRender(data);
    else if (data.kind === "render-chunk" && operation?.mode === "render") renderChunk(data);
    else if (data.kind === "finish-render" && operation?.mode === "render") { operation = null; self.postMessage({ kind: "render-result" }); }
  } catch (error) {
    operation = null;
    self.postMessage({ kind: "error", message: error?.message || "Audio processing failed." });
  }
};
