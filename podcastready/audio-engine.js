export function formatTime(seconds) {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}` : `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value.toFixed(unit ? 1 : 0)} ${units[unit]}`;
}

export function safeBaseName(name) {
  return (name || "episode").replace(/\.[^.]+$/, "").normalize("NFKD").replace(/[^\w.-]+/g, "_").replace(/^[_ .-]+|[_ .-]+$/g, "") || "episode";
}

export function gainAtTime(time, regions) {
  let db = 0;
  for (const region of regions || []) {
    if (time < region.start || time > region.end) continue;
    const fade = Math.max(0.02, Number(region.fade) || 0.25);
    const inProgress = Math.min(1, Math.max(0, (time - region.start) / fade));
    const outProgress = Math.min(1, Math.max(0, (region.end - time) / fade));
    const smooth = (x) => x * x * (3 - 2 * x);
    db += (Number(region.db) || 0) * Math.min(smooth(inProgress), smooth(outProgress));
  }
  return 10 ** (db / 20);
}

export async function decodeFile(file, context) {
  const bytes = await file.arrayBuffer();
  return context.decodeAudioData(bytes.slice(0));
}

export function buildWaveformLevels(buffer, baseFrames = 256) {
  const levels = [];
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  let bucket = baseFrames;
  while (bucket <= buffer.length * 2) {
    const count = Math.ceil(buffer.length / bucket);
    const minimum = Array.from({ length: channels.length }, () => new Float32Array(count));
    const maximum = Array.from({ length: channels.length }, () => new Float32Array(count));
    for (let channel = 0; channel < channels.length; channel += 1) {
      const samples = channels[channel];
      for (let bin = 0; bin < count; bin += 1) {
        const from = bin * bucket;
        const to = Math.min(samples.length, from + bucket);
        let low = 1;
        let high = -1;
        for (let i = from; i < to; i += 1) {
          const value = samples[i];
          if (value < low) low = value;
          if (value > high) high = value;
        }
        minimum[channel][bin] = low;
        maximum[channel][bin] = high;
      }
    }
    levels.push({ framesPerBin: bucket, minimum, maximum });
    bucket *= 2;
  }
  return levels;
}

function deviceScale(canvas) {
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  const width = Math.max(1, Math.floor(canvas.clientWidth * ratio));
  const height = Math.max(1, Math.floor(canvas.clientHeight * ratio));
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { ctx, width: canvas.clientWidth, height: canvas.clientHeight };
}

export function drawWaveform(canvas, buffer, levels, regions, selection, view, position, showOriginal, preview) {
  const { ctx, width, height } = deviceScale(canvas);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = document.body.classList.contains("dark") ? "#19211d" : "#fcfbf7";
  ctx.fillRect(0, 0, width, height);
  if (!buffer) {
    ctx.fillStyle = "#a0a79f";
    ctx.font = "13px Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Import an episode to see its waveform", width / 2, height / 2);
    return;
  }
  const lanes = buffer.numberOfChannels > 1 ? 2 : 1;
  const laneGap = 10;
  const laneHeight = (height - laneGap * (lanes - 1)) / lanes;
  const duration = buffer.duration;
  const visibleDuration = Math.min(duration, duration / view.zoom);
  const startTime = Math.min(Math.max(0, view.start), Math.max(0, duration - visibleDuration));
  const samples = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const frameSpan = Math.max(1, Math.floor(buffer.sampleRate * visibleDuration / width));
  const level = levels?.filter((item) => item.framesPerBin <= frameSpan).at(-1) || levels?.[0];
  const framesPerPx = buffer.sampleRate * visibleDuration / width;
  const colorOriginal = document.body.classList.contains("dark") ? "rgba(205,215,207,.28)" : "rgba(95,113,102,.27)";
  const colorProcessed = document.body.classList.contains("dark") ? "#7db39e" : "#4f8874";
  for (let channel = 0; channel < lanes; channel += 1) {
    const yTop = channel * (laneHeight + laneGap);
    const center = yTop + laneHeight / 2;
    ctx.strokeStyle = document.body.classList.contains("dark") ? "rgba(233,238,233,.1)" : "rgba(23,32,29,.09)";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, center); ctx.lineTo(width, center); ctx.stroke();
    ctx.fillStyle = document.body.classList.contains("dark") ? "rgba(233,238,233,.35)" : "rgba(23,32,29,.38)";
    ctx.font = "9px DM Mono, monospace";
    ctx.fillText(lanes === 2 ? (channel === 0 ? "L" : "R") : "MONO", 7, yTop + 13);
    for (let x = 0; x < Math.ceil(width); x += 1) {
      const sampleFrom = Math.max(0, Math.floor((startTime + x * visibleDuration / width) * buffer.sampleRate));
      const sampleTo = Math.min(buffer.length, Math.max(sampleFrom + 1, Math.ceil(sampleFrom + framesPerPx)));
      let low = 1; let high = -1;
      if (level && framesPerPx >= level.framesPerBin) {
        const a = Math.floor(sampleFrom / level.framesPerBin);
        const b = Math.min(level.minimum[channel].length - 1, Math.ceil(sampleTo / level.framesPerBin));
        for (let j = a; j <= b; j += 1) { low = Math.min(low, level.minimum[channel][j]); high = Math.max(high, level.maximum[channel][j]); }
      } else {
        for (let j = sampleFrom; j < sampleTo; j += 1) { low = Math.min(low, samples[channel][j]); high = Math.max(high, samples[channel][j]); }
      }
      const t = startTime + ((x + .5) / width) * visibleDuration;
      const gain = gainAtTime(t, regions);
      const amp = (laneHeight * .39);
      const originalTop = center - high * amp;
      const originalBottom = center - low * amp;
      if (showOriginal && regions?.length) {
        ctx.strokeStyle = colorOriginal;
        ctx.beginPath(); ctx.moveTo(x + .5, originalTop); ctx.lineTo(x + .5, originalBottom); ctx.stroke();
      }
      ctx.strokeStyle = colorProcessed;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x + .5, center - high * gain * amp); ctx.lineTo(x + .5, center - low * gain * amp); ctx.stroke();
    }
  }
  if (selection && selection.end > selection.start) {
    const x1 = (selection.start - startTime) / visibleDuration * width;
    const x2 = (selection.end - startTime) / visibleDuration * width;
    ctx.fillStyle = "rgba(79,136,116,.07)";
    ctx.fillRect(Math.max(0, x1), 0, Math.min(width, x2) - Math.max(0, x1), height);
  }
  if (preview) {
    ctx.fillStyle = "rgba(79,136,116,.045)";
    ctx.fillRect(0, 0, width, height);
  }
  const playX = (position - startTime) / visibleDuration * width;
  if (playX >= 0 && playX <= width) {
    ctx.strokeStyle = "rgba(185,109,79,.55)";
    ctx.setLineDash([2, 4]);
    ctx.beginPath(); ctx.moveTo(playX, 0); ctx.lineTo(playX, height); ctx.stroke();
    ctx.setLineDash([]);
  }
}

export function makeAnalysisWorker() {
  return new Worker(new URL("./dsp-worker.js", import.meta.url), { type: "module" });
}

export function analyzeBuffer(buffer, onProgress = () => {}, isCancelled = () => false) {
  return new Promise((resolve, reject) => {
    const worker = makeAnalysisWorker();
    const framesPerChunk = Math.max(buffer.sampleRate * 8, Math.floor(buffer.sampleRate * 20));
    let offset = 0;
    const sendChunk = () => {
      if (isCancelled()) { worker.terminate(); reject(new DOMException("Cancelled", "AbortError")); return; }
      if (offset >= buffer.length) { worker.postMessage({ kind: "finish" }); return; }
      const end = Math.min(buffer.length, offset + framesPerChunk);
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index).slice(offset, end));
      worker.postMessage({ kind: "chunk", offset, channels }, channels.map((channel) => channel.buffer));
      offset = end;
    };
    worker.onmessage = ({ data }) => {
      if (data.kind === "ready") sendChunk();
      else if (data.kind === "progress") { onProgress(data.progress); sendChunk(); }
      else if (data.kind === "result") { onProgress(1); worker.terminate(); resolve(data.result); }
      else if (data.kind === "error") { worker.terminate(); reject(new Error(data.message)); }
    };
    worker.onerror = (event) => { worker.terminate(); reject(new Error(event.message || "Audio analysis worker failed.")); };
    worker.postMessage({ kind: "init-analysis", sampleRate: buffer.sampleRate, channels: buffer.numberOfChannels, frames: buffer.length });
  });
}

export function renderBuffer(buffer, config, onProgress = () => {}, isCancelled = () => false) {
  return new Promise((resolve, reject) => {
    const worker = makeAnalysisWorker();
    const output = new AudioBuffer({ length: buffer.length, numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
    const framesPerChunk = Math.max(buffer.sampleRate * 4, Math.floor(buffer.sampleRate * 10));
    let offset = 0;
    const sendChunk = () => {
      if (isCancelled()) { worker.terminate(); reject(new DOMException("Cancelled", "AbortError")); return; }
      if (offset >= buffer.length) { worker.postMessage({ kind: "finish-render" }); return; }
      const end = Math.min(buffer.length, offset + framesPerChunk);
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index).slice(offset, end));
      worker.postMessage({ kind: "render-chunk", offset, channels }, channels.map((channel) => channel.buffer));
      offset = end;
    };
    worker.onmessage = ({ data }) => {
      if (data.kind === "ready") sendChunk();
      else if (data.kind === "rendered-chunk") {
        data.channels.forEach((channel, index) => output.getChannelData(index).set(channel, data.offset));
        onProgress(data.progress);
        sendChunk();
      } else if (data.kind === "render-result") { worker.terminate(); resolve(output); }
      else if (data.kind === "error") { worker.terminate(); reject(new Error(data.message)); }
    };
    worker.onerror = (event) => { worker.terminate(); reject(new Error(event.message || "Audio render worker failed.")); };
    worker.postMessage({ kind: "init-render", sampleRate: buffer.sampleRate, channels: buffer.numberOfChannels, frames: buffer.length, config });
  });
}

export function scaleBuffer(buffer, db) {
  const multiplier = 10 ** (db / 20);
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < data.length; i += 1) data[i] *= multiplier;
  }
}

export function audioBufferToWav(buffer, bitDepth = 24) {
  const channels = buffer.numberOfChannels;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = channels * bytesPerSample;
  const dataSize = buffer.length * blockAlign;
  const bytes = new ArrayBuffer(44 + dataSize);
  const view = new DataView(bytes);
  const writeText = (offset, text) => { for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i)); };
  writeText(0, "RIFF"); view.setUint32(4, 36 + dataSize, true); writeText(8, "WAVE");
  writeText(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true); view.setUint32(28, buffer.sampleRate * blockAlign, true); view.setUint16(32, blockAlign, true); view.setUint16(34, bitDepth, true);
  writeText(36, "data"); view.setUint32(40, dataSize, true);
  const channelData = Array.from({ length: channels }, (_, index) => buffer.getChannelData(index));
  let index = 44;
  for (let frame = 0; frame < buffer.length; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const sample = Math.max(-1, Math.min(1, channelData[channel][frame]));
      if (bitDepth === 16) {
        view.setInt16(index, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
        index += 2;
      } else {
        const pcm24 = sample < 0 ? Math.round(sample * 0x800000) : Math.round(sample * 0x7fffff);
        view.setUint8(index, pcm24 & 0xff);
        view.setUint8(index + 1, (pcm24 >> 8) & 0xff);
        view.setUint8(index + 2, (pcm24 >> 16) & 0xff);
        index += 3;
      }
    }
  }
  return new Blob([bytes], { type: "audio/wav" });
}

export function createGainProcessor(context, automations, onMeter) {
  const gainNode = context.createGain();
  const splitter = context.createChannelSplitter(2);
  const leftAnalyser = context.createAnalyser(); leftAnalyser.fftSize = 2048;
  const rightAnalyser = context.createAnalyser(); rightAnalyser.fftSize = 2048;
  const leftMeter = new Float32Array(leftAnalyser.fftSize);
  const rightMeter = new Float32Array(rightAnalyser.fftSize);
  gainNode.connect(context.destination);
  gainNode.connect(splitter);
  splitter.connect(leftAnalyser, 0);
  splitter.connect(rightAnalyser, 1);
  const drawMeter = () => {
    leftAnalyser.getFloatTimeDomainData(leftMeter);
    rightAnalyser.getFloatTimeDomainData(rightMeter);
    let leftPeak = 0; let rightPeak = 0;
    for (const value of leftMeter) leftPeak = Math.max(leftPeak, Math.abs(value));
    for (const value of rightMeter) rightPeak = Math.max(rightPeak, Math.abs(value));
    onMeter(leftPeak, rightPeak || leftPeak);
  };
  let meterFrame = 0;
  let source = null;
  let playOffset = 0;
  let playStartAt = 0;
  let bypass = false;
  let constantDb = 0;
  const scheduleGain = (mediaPosition, contextTime) => {
    const param = gainNode.gain;
    param.cancelScheduledValues(contextTime);
    const fixedGain = bypass ? 10 ** (constantDb / 20) : null;
    if (fixedGain !== null) { param.setValueAtTime(fixedGain, contextTime); return; }
    param.setValueAtTime(gainAtTime(mediaPosition, automations), contextTime);
    const points = new Set([mediaPosition]);
    for (const region of automations || []) {
      if (region.end <= mediaPosition || !(region.end > region.start)) continue;
      const fade = Math.max(0.02, Number(region.fade) || 0.25);
      const from = Math.max(mediaPosition, region.start);
      const to = region.end;
      points.add(from); points.add(to);
      points.add(Math.min(to, region.start + fade));
      points.add(Math.max(from, region.end - fade));
      for (let time = from + 0.02; time < to; time += 0.02) points.add(time);
    }
    for (const time of [...points].sort((a, b) => a - b)) {
      if (time <= mediaPosition) continue;
      param.linearRampToValueAtTime(gainAtTime(time, automations), contextTime + time - mediaPosition);
    }
  };
  const start = async (buffer, position, options = {}) => {
    if (source) { try { source.stop(); } catch {} source.disconnect(); source = null; }
    source = context.createBufferSource();
    source.buffer = buffer;
    bypass = Boolean(options.bypass);
    constantDb = Number(options.constantDb) || 0;
    playOffset = position;
    playStartAt = context.currentTime + 0.025;
    scheduleGain(position, playStartAt);
    source.connect(gainNode);
    source.start(playStartAt, position);
    source.onended = () => { source = null; };
    cancelAnimationFrame(meterFrame);
    const tick = () => { drawMeter(); meterFrame = requestAnimationFrame(tick); };
    meterFrame = requestAnimationFrame(tick);
    return { source, startAt: playStartAt };
  };
  const stop = () => {
    cancelAnimationFrame(meterFrame);
    if (source) { try { source.stop(); } catch {} try { source.disconnect(); } catch {} source = null; }
    try { gainNode.gain.cancelScheduledValues(context.currentTime); } catch {}
  };
  const update = (nextAutomations) => {
    automations = nextAutomations;
    if (source) {
      const now = context.currentTime;
      const position = playOffset + Math.max(0, now - playStartAt);
      scheduleGain(position, now);
    }
  };
  const close = () => { stop(); gainNode.disconnect(); leftAnalyser.disconnect(); rightAnalyser.disconnect(); splitter.disconnect(); };
  return { start, stop, update, close };
}
