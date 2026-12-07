import {
  analyzeBuffer, audioBufferToWav, buildWaveformLevels, createGainProcessor, decodeFile,
  drawWaveform, formatBytes, formatTime, gainAtTime, renderBuffer, safeBaseName, scaleBuffer,
} from "./audio-engine.js";

const $ = (id) => document.getElementById(id);
const els = {
  audioInput: $("audioInput"), dropzone: $("dropzone"), importStatus: $("importStatus"), fileMetaRow: $("fileMetaRow"),
  fileName: $("fileName"), fileDetails: $("fileDetails"), queueCount: $("queueCount"), queueList: $("queueList"),
  analyzeButton: $("analyzeButton"), removeFile: $("removeFile"), editorPanel: $("editorPanel"), waveform: $("waveform"),
  waveStage: $("waveStage"), playhead: $("playhead"), selectionOverlay: $("selectionOverlay"), selectionLabel: $("selectionLabel"),
  gainHandle: $("gainHandle"), selectionReadout: $("selectionReadout"), regionGain: $("regionGain"), gainValue: $("gainValue"),
  playButton: $("playButton"), currentTime: $("currentTime"), duration: $("duration"), back15: $("back15"), forward15: $("forward15"),
  loopButton: $("loopButton"), zoomIn: $("zoomIn"), zoomOut: $("zoomOut"), scrollTrack: $("scrollTrack"), scrollThumb: $("scrollThumb"),
  waveformRuler: $("waveRuler"), undoButton: $("undoButton"), redoButton: $("redoButton"), resetRegion: $("resetRegion"),
  resetAll: $("resetAll"), showOriginal: $("showOriginal"), transitionLength: $("transitionLength"), levelMatched: $("levelMatched"),
  compareButton: $("compareButton"), meterL: $("meterL"), meterR: $("meterR"), metricLufs: $("metricLufs"), metricTruePeak: $("metricTruePeak"),
  metricSamplePeak: $("metricSamplePeak"), metricLra: $("metricLra"), loudnessNote: $("loudnessNote"), truePeakNote: $("truePeakNote"),
  loudnessChart: $("loudnessChart"), chartEmpty: $("chartEmpty"), chartAxis: $("chartAxis"), targetLoudness: $("targetLoudness"),
  customTargetWrap: $("customTargetWrap"), customTarget: $("customTarget"), peakLimit: $("peakLimit"), processButton: $("processButton"),
  processProgress: $("processProgress"), progressLabel: $("progressLabel"), progressBar: $("progressBar"), cancelButton: $("cancelButton"),
  compressorThreshold: $("compressorThreshold"), compressorRatio: $("compressorRatio"), compressorAttack: $("compressorAttack"),
  compressorRelease: $("compressorRelease"), masterAdvanced: $("masterAdvanced"), targetHint: $("targetHint"), reportSummary: $("reportSummary"),
  reportOriginalLufs: $("reportOriginalLufs"), reportProcessedLufs: $("reportProcessedLufs"), reportTargetLufs: $("reportTargetLufs"),
  reportOriginalPeak: $("reportOriginalPeak"), reportProcessedPeak: $("reportProcessedPeak"), reportTargetPeak: $("reportTargetPeak"),
  reportOriginalLra: $("reportOriginalLra"), reportProcessedLra: $("reportProcessedLra"), readyBadge: $("readyBadge"),
  exportFormat: $("exportFormat"), bitDepth: $("bitDepth"), exportSampleRate: $("exportSampleRate"), exportFileName: $("exportFileName"),
  downloadButton: $("downloadButton"), downloadAllButton: $("downloadAllButton"), saveProject: $("saveProject"), projectInput: $("projectInput"),
  saveStatus: $("saveStatus"), themeToggle: $("themeToggle"), toast: $("toast"), reviewNotes: $("reviewNotes"),
};

const app = {
  entries: [], currentIndex: -1, buffer: null, waveLevels: null, processedBuffer: null,
  selection: null, regions: [], view: { zoom: 1, start: 0 }, position: 0, playing: false, loop: false,
  listenMode: "preview", playbackEngine: null, player: null, playFrame: 0, drag: null,
  undo: [], redo: [], analysis: null, processedAnalysis: null, cancelRequested: false,
  dirty: false, pendingProject: null, toastTimer: 0, context: null, isApplyingSlider: false,
};

const active = () => app.currentIndex >= 0 ? app.entries[app.currentIndex] : null;
const mode = () => document.querySelector('input[name="mode"]:checked')?.value || "analyze";
const isDark = () => document.body.classList.contains("dark");

function ensureContext() {
  if (!app.context) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error("This browser does not support Web Audio.");
    app.context = new AudioContextClass({ latencyHint: "interactive" });
  }
  return app.context;
}

function showToast(message, duration = 4200) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  window.clearTimeout(app.toastTimer);
  app.toastTimer = window.setTimeout(() => { els.toast.hidden = true; }, duration);
}

function setStatus(message, error = false) {
  els.importStatus.textContent = message;
  els.importStatus.classList.toggle("error", error);
}

function setDirty(value = true) {
  app.dirty = value;
  const entry = active();
  if (entry) entry.dirty = value;
}

function dBText(value, unit = "dB") {
  if (!Number.isFinite(value)) return "—";
  return `${value < 0 ? "−" : "+"}${Math.abs(value).toFixed(1)} ${unit}`;
}

function lufsText(value) { return Number.isFinite(value) ? `${value < 0 ? "−" : "+"}${Math.abs(value).toFixed(1)}` : "—"; }
function peakText(value) { return Number.isFinite(value) ? `${value < 0 ? "−" : "+"}${Math.abs(value).toFixed(1)} dBTP` : "—"; }
function currentTarget() {
  if (mode() === "easy") return -16;
  if (els.targetLoudness.value === "custom") return Number(els.customTarget.value);
  return Number(els.targetLoudness.value);
}

function snapshotRegions() {
  return app.regions.map((region) => ({ ...region }));
}

function invalidateProcessed(message = "Settings changed. Process again to update the quality check.") {
  app.processedAnalysis = null;
  app.processedBuffer = null;
  const entry = active();
  if (entry) { entry.processedBlob = null; entry.processedAnalysis = null; entry.exportName = null; }
  if (app.playing && app.listenMode === "processed") stopPlayback();
  app.listenMode = "preview";
  els.compareButton.textContent = "Play processed";
  els.downloadButton.disabled = true;
  els.downloadAllButton.hidden = !app.entries.some((item) => item.processedBlob);
  updateReport(message);
  updateExportName();
}

function updateButtons() {
  const hasBuffer = Boolean(app.buffer);
  els.analyzeButton.disabled = !hasBuffer;
  els.analyzeButton.hidden = Boolean(app.analysis);
  els.processButton.disabled = !hasBuffer;
  els.regionGain.disabled = !app.selection || !hasBuffer;
  els.resetRegion.disabled = !app.selection || !app.regions.some((region) => sameRange(region, app.selection));
  els.resetAll.disabled = app.regions.length === 0;
  els.undoButton.disabled = app.undo.length === 0;
  els.redoButton.disabled = app.redo.length === 0;
  els.compareButton.disabled = !hasBuffer || !app.processedBuffer;
  els.saveProject.disabled = !active();
  els.downloadButton.disabled = !active()?.processedBlob;
  els.queueCount.textContent = `${app.entries.length} ${app.entries.length === 1 ? "episode" : "episodes"} in queue`;
  els.downloadAllButton.hidden = app.entries.filter((item) => item.processedBlob).length < 2;
  document.querySelectorAll(".workflow-step").forEach((step, index) => step.classList.toggle("active", index === (hasBuffer ? 1 : 0)));
}

function sameRange(a, b) { return Math.abs(a.start - b.start) < 0.025 && Math.abs(a.end - b.end) < 0.025; }

function renderQueue() {
  els.queueList.replaceChildren();
  app.entries.forEach((entry, index) => {
    const row = document.createElement("div");
    row.className = `queue-item${index === app.currentIndex ? " active" : ""}`;
    row.setAttribute("role", "button");
    row.setAttribute("tabindex", "0");
    const icon = document.createElement("span"); icon.className = "file-icon"; icon.textContent = "♫";
    const name = document.createElement("strong"); name.textContent = entry.file.name;
    const status = document.createElement("small");
    status.textContent = entry.processedBlob ? "Ready to download" : entry.analysis ? "Analyzed" : `${formatBytes(entry.file.size)} · Waiting`;
    const remove = document.createElement("button"); remove.type = "button"; remove.setAttribute("aria-label", `Remove ${entry.file.name}`); remove.textContent = "×";
    remove.addEventListener("click", (event) => { event.stopPropagation(); removeEntry(index); });
    row.append(icon, name, status, remove);
    row.addEventListener("click", () => selectEntry(index));
    row.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectEntry(index); } });
    els.queueList.append(row);
  });
  updateButtons();
}

function makeEntry(file) {
  return { id: crypto.randomUUID(), file, buffer: null, waveLevels: null, regions: [], analysis: null, processedAnalysis: null,
    processedBlob: null, processedBuffer: null, dirty: false, settings: {}, exportName: null };
}

async function addFiles(fileList) {
  const files = [...fileList].filter((file) => /\.(wav|mp3|m4a|aac|flac)$/i.test(file.name) || file.type.startsWith("audio/"));
  if (!files.length) { showToast("Choose an audio file in WAV, MP3, M4A, AAC or FLAC format."); return; }
  for (const file of files) {
    if (app.entries.some((entry) => entry.file.name === file.name && entry.file.size === file.size && entry.file.lastModified === file.lastModified)) continue;
    app.entries.push(makeEntry(file));
  }
  renderQueue();
  if (app.currentIndex < 0 && app.entries.length) await selectEntry(0);
  else setStatus("Episodes are queued. Each one keeps its own settings and analysis.");
  els.audioInput.value = "";
}

async function selectEntry(index) {
  if (index < 0 || index >= app.entries.length) return;
  if (index === app.currentIndex && app.buffer) return;
  stopPlayback();
  const previous = active();
  if (previous) { previous.buffer = null; previous.waveLevels = null; previous.processedBuffer = null; }
  app.currentIndex = index;
  app.buffer = null; app.waveLevels = null; app.processedBuffer = null; app.selection = null; app.position = 0;
  app.undo = []; app.redo = [];
  const entry = active();
  app.dirty = Boolean(entry.dirty);
  app.regions = entry.regions.map((region) => ({ ...region }));
  app.analysis = entry.analysis;
  app.processedAnalysis = entry.processedAnalysis;
  renderQueue();
  setStatus(`Opening ${entry.file.name} locally…`);
  try {
    if (!entry.buffer) {
      if (entry.file.size > 420 * 1024 * 1024) throw new Error("This file is too large to decode safely in a browser session. Try a smaller source file.");
      const context = ensureContext();
      entry.buffer = await decodeFile(entry.file, context);
    }
    if (entry.buffer.numberOfChannels > 2) throw new Error("PodcastReady V1 supports mono and stereo files.");
    app.buffer = entry.buffer;
    app.waveLevels = entry.waveLevels || buildWaveformLevels(app.buffer);
    entry.waveLevels = app.waveLevels;
    if (app.pendingProject) applyPendingProject(entry);
    els.fileMetaRow.hidden = false;
    els.fileName.textContent = entry.file.name;
    els.fileDetails.textContent = `${formatTime(app.buffer.duration)} · ${app.buffer.sampleRate.toLocaleString()} Hz · ${app.buffer.numberOfChannels === 1 ? "Mono" : "Stereo"} · ${formatBytes(entry.file.size)}`;
    els.duration.textContent = formatTime(app.buffer.duration);
    els.currentTime.textContent = "00:00";
    if (!entry.settings.target && app.targetLoudness == null) {
      els.targetLoudness.value = app.buffer.numberOfChannels === 1 ? "-19" : "-16";
    }
    if (entry.settings.target != null) setTargetValue(entry.settings.target);
    if (entry.settings.peakLimit != null) els.peakLimit.value = entry.settings.peakLimit;
    if (entry.settings.mode) {
      const restoredMode = entry.settings.mode === "normalize" ? "master" : entry.settings.mode;
      const modeControl = document.querySelector(`input[name="mode"][value="${restoredMode}"]`);
      if (modeControl) modeControl.checked = true;
    }
    updateModeCards();
    updateRegionUi();
    updateCanvas();
    updateMetrics(app.analysis);
    updateReport();
    updateExportName();
    setStatus("Original file stays unchanged. Drag across the waveform to select a region.");
  } catch (error) {
    entry.buffer = null; app.buffer = null;
    setStatus(error.message || "This audio format could not be opened by the current browser.", true);
    showToast(error.message || "The browser could not decode this file.", 6500);
  }
  updateButtons();
  renderQueue();
  if (!entry.analysis) {
    try { await analyzeSource(); }
    catch (error) {
      if (error.name !== "AbortError" && active()?.id === entry.id) {
        hideProgress();
        setStatus(error.message || "Audio analysis failed.", true);
        showToast(error.message || "Audio analysis failed.", 6500);
      }
    }
  }
}

function applyPendingProject(entry) {
  const project = app.pendingProject;
  const source = project.source || {};
  if (source.name && (source.name !== entry.file.name || source.size !== entry.file.size || (source.lastModified && source.lastModified !== entry.file.lastModified))) {
    app.pendingProject = project;
    showToast(`This project references ${source.name}. Its source file did not match the selected episode.`, 6500);
    return;
  }
  app.pendingProject = null;
  entry.regions = Array.isArray(project.automation) ? project.automation : [];
  app.regions = entry.regions.map((region) => ({ ...region }));
  entry.settings = project.settings || {};
  if (entry.settings.target != null) setTargetValue(entry.settings.target);
  if (entry.settings.peakLimit != null) els.peakLimit.value = entry.settings.peakLimit;
  if (entry.settings.mode) {
    const restoredMode = entry.settings.mode === "normalize" ? "master" : entry.settings.mode;
    const modeControl = document.querySelector(`input[name="mode"][value="${restoredMode}"]`);
    if (modeControl) modeControl.checked = true;
  }
  if (entry.settings.bitDepth) els.bitDepth.value = String(entry.settings.bitDepth);
  if (entry.settings.sampleRate) els.exportSampleRate.value = entry.settings.sampleRate;
  if (entry.settings.format) els.exportFormat.value = entry.settings.format;
  if (entry.settings.compressor) {
    els.compressorThreshold.value = entry.settings.compressor.threshold ?? -10;
    els.compressorRatio.value = entry.settings.compressor.ratio ?? 3;
    els.compressorAttack.value = entry.settings.compressor.attack ?? 15;
    els.compressorRelease.value = entry.settings.compressor.release ?? 150;
  }
  updateModeCards();
  entry.analysis = null;
  entry.processedAnalysis = null;
  entry.processedBlob = null;
  setDirty(false);
  showToast("Project settings restored. Analyze the source again to refresh its measurements.");
}

function removeEntry(index) {
  const wasCurrent = index === app.currentIndex;
  if (wasCurrent) stopPlayback();
  app.entries.splice(index, 1);
  if (!app.entries.length) {
    app.currentIndex = -1; app.buffer = null; app.waveLevels = null; app.processedBuffer = null;
    app.regions = []; app.selection = null; app.analysis = null; app.processedAnalysis = null;
    els.fileMetaRow.hidden = true; els.duration.textContent = "00:00"; els.currentTime.textContent = "00:00";
    drawWaveform(els.waveform, null, null, [], null, app.view, 0, false, false);
    updateMetrics(null); updateReport();
  } else if (wasCurrent) {
    app.currentIndex = -1;
    selectEntry(Math.min(index, app.entries.length - 1));
  } else if (index < app.currentIndex) app.currentIndex -= 1;
  renderQueue();
}

function updateModeCards() {
  document.querySelectorAll(".mode-card").forEach((card) => {
    card.classList.toggle("selected", card.querySelector("input").checked);
  });
  const selectedMode = mode();
  const advanced = selectedMode === "master";
  els.masterAdvanced.hidden = !advanced;
  document.getElementById("advancedProcessSettings").hidden = !advanced;
  els.processButton.textContent = selectedMode === "analyze" ? "Analyze audio" : "Prepare podcast audio";
  els.targetHint.textContent = selectedMode === "easy"
    ? "Podcast target −16 LUFS · true peak at or below −1 dBTP."
    : advanced
      ? "The compressor and true-peak limiter run before final loudness verification."
      : "Podcast levels are common recommendations, not universal delivery requirements.";
}

function setTargetValue(value) {
  const preset = ["-16", "-19", "-14", "-23"].find((item) => Number(item) === Number(value));
  if (preset) els.targetLoudness.value = preset;
  else { els.targetLoudness.value = "custom"; els.customTarget.value = Number(value).toFixed(1); }
  els.customTargetWrap.hidden = els.targetLoudness.value !== "custom";
}

function saveEntrySettings() {
  const entry = active();
  if (!entry) return;
  entry.settings = {
    target: currentTarget(), peakLimit: Number(els.peakLimit.value), mode: mode(),
    bitDepth: Number(els.bitDepth.value), sampleRate: els.exportSampleRate.value,
    format: els.exportFormat.value,
    compressor: { threshold: Number(els.compressorThreshold.value), ratio: Number(els.compressorRatio.value), attack: Number(els.compressorAttack.value), release: Number(els.compressorRelease.value) },
  };
}

function updateCanvas() {
  drawWaveform(els.waveform, app.buffer, app.waveLevels, app.regions, app.selection, app.view, app.position, els.showOriginal.checked, false);
  updateTimelineOverlay();
}

function updateTimelineOverlay() {
  if (!app.buffer || !app.selection) { els.selectionOverlay.hidden = true; return; }
  const width = els.waveStage.clientWidth;
  const visibleDuration = Math.min(app.buffer.duration, app.buffer.duration / app.view.zoom);
  const start = Math.min(app.view.start, Math.max(0, app.buffer.duration - visibleDuration));
  const left = ((app.selection.start - start) / visibleDuration) * width;
  const right = ((app.selection.end - start) / visibleDuration) * width;
  const x1 = Math.max(0, Math.min(width, left));
  const x2 = Math.max(x1 + 3, Math.min(width, right));
  els.selectionOverlay.style.left = `${x1}px`;
  els.selectionOverlay.style.width = `${Math.max(3, x2 - x1)}px`;
  els.selectionOverlay.hidden = false;
  const region = app.regions.find((item) => sameRange(item, app.selection));
  els.selectionLabel.textContent = region ? `${dBText(region.db)} · drag ↕ to adjust` : "Selected region · drag ↕ to adjust";
}

function updateRegionUi() {
  if (!app.selection) {
    els.selectionReadout.textContent = "Select a section to adjust";
    els.regionGain.value = "0"; els.gainValue.textContent = "0.0 dB";
    els.selectionOverlay.hidden = true;
    updateButtons();
    return;
  }
  const region = app.regions.find((item) => sameRange(item, app.selection));
  const gain = region?.db || 0;
  els.regionGain.value = String(gain);
  els.gainValue.textContent = dBText(gain);
  els.selectionReadout.textContent = `${formatTime(app.selection.start)} – ${formatTime(app.selection.end)} · ${formatTime(app.selection.end - app.selection.start)}`;
  updateTimelineOverlay();
  updateButtons();
}

function updateRuler() {
  if (!app.buffer) { els.waveformRuler.innerHTML = "<span>00:00</span><span>—</span><span>—</span><span>—</span><span>END</span>"; return; }
  const duration = app.buffer.duration;
  const visible = Math.min(duration, duration / app.view.zoom);
  const start = Math.min(app.view.start, Math.max(0, duration - visible));
  [...els.waveformRuler.children].forEach((span, index) => {
    const value = start + visible * index / 4;
    span.textContent = index === 4 ? formatTime(Math.min(duration, value)) : formatTime(value);
  });
  const ratio = visible / duration;
  els.scrollThumb.style.width = `${Math.max(6, ratio * 100)}%`;
  els.scrollThumb.style.marginLeft = `${Math.max(0, Math.min(1 - ratio, start / duration)) * 100}%`;
}

function updateMetrics(result) {
  if (!result) {
    els.metricLufs.textContent = "—"; els.metricTruePeak.textContent = "—"; els.metricSamplePeak.textContent = "—"; els.metricLra.textContent = "—";
    els.loudnessNote.textContent = "Run analysis to see the episode level.";
    els.truePeakNote.textContent = "Inter-sample peak check";
    els.chartEmpty.hidden = false;
    drawLoudnessChart(null);
    return;
  }
  els.metricLufs.textContent = lufsText(result.integrated);
  els.metricTruePeak.textContent = peakText(result.truePeak);
  els.metricSamplePeak.textContent = Number.isFinite(result.samplePeak) ? dBText(result.samplePeak, "dBFS") : "—";
  els.metricLra.textContent = `${Number.isFinite(result.lra) ? result.lra.toFixed(1) : "0.0"} LU`;
  els.loudnessNote.textContent = "K-weighted, gated programme loudness";
  els.truePeakNote.textContent = `4× FIR oversampling · ${result.sampleRate.toLocaleString()} Hz source`;
  els.chartEmpty.hidden = Boolean(result.shortTerm?.length);
  drawLoudnessChart(result.shortTerm);
  updateReviewNotes(result);
}

function drawLoudnessChart(points) {
  const canvas = els.loudnessChart;
  const rect = canvas.getBoundingClientRect();
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.max(1, Math.floor(rect.width * ratio));
  canvas.height = Math.max(1, Math.floor(rect.height * ratio));
  const ctx = canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  const width = rect.width; const height = rect.height;
  ctx.clearRect(0, 0, width, height);
  const colorLine = isDark() ? "rgba(233,238,233,.12)" : "rgba(23,32,29,.1)";
  const values = (points || []).filter((point) => Number.isFinite(point.loudness));
  const min = Math.min(-35, ...values.map((point) => point.loudness)) - 2;
  const max = Math.max(-8, ...values.map((point) => point.loudness)) + 2;
  ctx.font = "9px DM Mono, monospace";
  ctx.strokeStyle = colorLine;
  ctx.fillStyle = isDark() ? "#9ea9a1" : "#929b93";
  ctx.textAlign = "left";
  for (let i = 0; i < 4; i += 1) {
    const y = 8 + i * (height - 16) / 3;
    ctx.beginPath(); ctx.moveTo(30, y); ctx.lineTo(width, y); ctx.stroke();
    const labelValue = max - i * (max - min) / 3;
    ctx.fillText(`${labelValue.toFixed(0)}`, 1, y + 3);
  }
  if (!values.length || !app.buffer) { updateChartAxis(); return; }
  const duration = app.buffer.duration;
  ctx.strokeStyle = isDark() ? "#7db39e" : "#4f8874";
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  values.forEach((point, index) => {
    const x = 30 + (point.time / duration) * (width - 34);
    const y = 8 + ((max - point.loudness) / (max - min)) * (height - 16);
    if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.lineTo(width, height - 8); ctx.lineTo(30, height - 8); ctx.closePath();
  ctx.fillStyle = isDark() ? "rgba(125,179,158,.1)" : "rgba(79,136,116,.09)"; ctx.fill();
  updateChartAxis();
}

function updateChartAxis() {
  const duration = app.buffer?.duration || 0;
  [...els.chartAxis.children].forEach((span, index) => { span.textContent = index === 4 ? formatTime(duration) : formatTime(duration * index / 4); });
}

function updateReviewNotes(result) {
  if (!result) {
    const paragraph = document.createElement("p"); paragraph.textContent = "Quiet and loud sections are suggestions for review, not automatic errors. A level check cannot judge editorial or subjective audio quality.";
    const icon = document.createElement("span"); icon.className = "review-icon"; icon.textContent = "i";
    els.reviewNotes.replaceChildren(icon, paragraph);
    return;
  }
  const sections = [];
  if (result.lowSections?.length) sections.push(`Quieter section near ${formatTime(result.lowSections[0].time - 3)} may merit a listen.`);
  if (result.loudSections?.length) sections.push(`Louder section near ${formatTime(result.loudSections[0].time - 3)} may merit a listen.`);
  const message = sections.length ? `${sections.join(" ")} These are suggestions, not errors.` : "Quiet and loud sections are suggestions for review, not automatic errors. A level check cannot judge editorial or subjective audio quality.";
  const paragraph = document.createElement("p"); paragraph.textContent = message;
  const icon = document.createElement("span"); icon.className = "review-icon"; icon.textContent = "i";
  els.reviewNotes.replaceChildren(icon, paragraph);
}

function updateReport(message) {
  const original = app.analysis;
  const processed = app.processedAnalysis;
  const target = currentTarget();
  const limit = Number(els.peakLimit.value);
  els.reportOriginalLufs.textContent = original ? `${lufsText(original.integrated)} LUFS` : "—";
  els.reportProcessedLufs.textContent = processed ? `${lufsText(processed.integrated)} LUFS` : "—";
  els.reportTargetLufs.textContent = `${target.toFixed(1)} LUFS`;
  els.reportOriginalPeak.textContent = original ? peakText(original.truePeak) : "—";
  els.reportProcessedPeak.textContent = processed ? peakText(processed.truePeak) : "—";
  els.reportTargetPeak.textContent = `≤ ${limit.toFixed(1)} dBTP`;
  els.reportOriginalLra.textContent = original ? `${original.lra.toFixed(1)} LU` : "—";
  els.reportProcessedLra.textContent = processed ? `${processed.lra.toFixed(1)} LU` : "—";
  els.readyBadge.className = "ready-badge";
  if (!processed) {
    els.readyBadge.textContent = original && mode() === "analyze" ? "Analysis only" : "Not checked";
    els.reportSummary.innerHTML = `<span class="report-status muted"><i></i> ${original ? "Original analyzed" : "Awaiting analysis"}</span><p>${message || (original ? "Choose a processing mode and prepare an export to verify its final encoded levels." : "Analyze your audio to compare its original and processed levels.")}</p>`;
    return;
  }
  const loudnessPass = Number.isFinite(processed.integrated) && Math.abs(processed.integrated - target) <= 0.5;
  const peakPass = Number.isFinite(processed.truePeak) && processed.truePeak <= limit + 0.1;
  const passes = loudnessPass && peakPass;
  els.readyBadge.textContent = passes ? "Ready to publish" : "Review levels";
  els.readyBadge.classList.toggle("pass", passes);
  els.readyBadge.classList.toggle("fail", !passes);
  const reasons = [];
  if (!loudnessPass) reasons.push(`level is ${lufsText(processed.integrated)} LUFS against ${target.toFixed(1)} LUFS`);
  if (!peakPass) reasons.push(`true peak is ${peakText(processed.truePeak)} against ${limit.toFixed(1)} dBTP`);
  const statusText = passes ? "Selected technical levels pass" : "Technical target needs review";
  const explanation = passes ? "The actual encoded output meets the selected loudness and true-peak targets." : `The exported audio ${reasons.join(" and ")}.`;
  els.reportSummary.innerHTML = `<span class="report-status ${passes ? "pass" : "warn"}"><i></i> ${statusText}</span><p>${explanation}</p>`;
}

function updateExportName() {
  const entry = active();
  const extension = els.exportFormat.value === "mp3" ? "mp3" : "wav";
  els.bitDepth.closest("label").hidden = els.exportFormat.value === "mp3";
  const name = entry ? `${safeBaseName(entry.file.name)}_podcastready.${extension}` : `episode_podcastready.${extension}`;
  els.exportFileName.textContent = name;
  if (entry) entry.exportName = name;
}

function updatePlaybackPosition(position) {
  if (!app.buffer) return;
  app.position = Math.max(0, Math.min(app.buffer.duration, position));
  els.currentTime.textContent = formatTime(app.position);
  const visible = Math.min(app.buffer.duration, app.buffer.duration / app.view.zoom);
  const x = ((app.position - app.view.start) / visible) * els.waveStage.clientWidth;
  els.playhead.style.left = `${Math.max(0, Math.min(els.waveStage.clientWidth, x))}px`;
  updateCanvas();
}

function stopPlayback() {
  if (app.player) {
    app.player.cancelled = true;
    if (app.player.source) { app.player.source.onended = null; try { app.player.source.stop(); } catch {} }
    app.playbackEngine?.close();
  }
  app.player = null; app.playbackEngine = null; app.playing = false;
  cancelAnimationFrame(app.playFrame);
  els.playButton.textContent = "▶"; els.playButton.setAttribute("aria-label", "Play");
  els.meterL.style.width = "0%"; els.meterR.style.width = "0%";
}

async function startPlayback(position = app.position) {
  if (!app.buffer) return;
  stopPlayback();
  const context = ensureContext();
  await context.resume();
  const original = app.listenMode !== "processed" || !app.processedBuffer;
  const buffer = original ? app.buffer : app.processedBuffer;
  let constantDb = 0;
  // Preview uses the region automation even before an export exists. Only the
  // explicit "Play original" comparison should bypass those edits.
  const bypass = app.listenMode === "original";
  if (app.listenMode === "original" && els.levelMatched.checked && app.analysis && app.processedAnalysis) constantDb = app.processedAnalysis.integrated - app.analysis.integrated;
  app.playbackEngine = createGainProcessor(context, app.regions, (left, right) => {
    const toPercent = (peak) => `${Math.max(0, Math.min(100, 20 * Math.log10(Math.max(peak, 1e-6)) + 60) / 60 * 100)}%`;
    els.meterL.style.width = toPercent(left); els.meterR.style.width = toPercent(right);
  });
  const started = await app.playbackEngine.start(buffer, position, { bypass, constantDb });
  app.player = { source: started.source, startAt: started.startAt, offset: position, cancelled: false };
  app.playing = true;
  els.playButton.textContent = "Ⅱ"; els.playButton.setAttribute("aria-label", "Pause");
  const tick = () => {
    if (!app.playing || !app.player) return;
    const elapsed = Math.max(0, context.currentTime - app.player.startAt);
    const current = app.player.offset + elapsed;
    if (app.loop && app.selection && current >= app.selection.end) { startPlayback(app.selection.start); return; }
    updatePlaybackPosition(Math.min(buffer.duration, current));
    if (current >= buffer.duration) { stopPlayback(); updatePlaybackPosition(0); return; }
    app.playFrame = requestAnimationFrame(tick);
  };
  app.player.source.onended = () => {
    if (app.player?.cancelled) return;
    const wasPlaying = app.playing;
    app.playing = false;
    app.playbackEngine?.close(); app.playbackEngine = null; app.player = null;
    els.playButton.textContent = "▶"; els.playButton.setAttribute("aria-label", "Play");
    if (wasPlaying) updatePlaybackPosition(0);
  };
  app.playFrame = requestAnimationFrame(tick);
}

async function togglePlayback() {
  if (app.playing) { stopPlayback(); return; }
  // The main play button always previews the current edits; A/B buttons set
  // their explicit original/processed mode when they call startPlayback.
  app.listenMode = "preview";
  await startPlayback(app.position);
}

function updateView() {
  if (app.buffer) app.view.start = Math.max(0, Math.min(app.view.start, app.buffer.duration * (1 - 1 / app.view.zoom)));
  updateRuler(); updateCanvas();
}

function setSelection(start, end) {
  if (!app.buffer) return;
  const minLength = 0.05;
  let left = Math.max(0, Math.min(start, end));
  let right = Math.min(app.buffer.duration, Math.max(start, end));
  if (right - left < minLength) right = Math.min(app.buffer.duration, left + minLength);
  if (right <= left) return;
  app.selection = { start: left, end: right };
  updateRegionUi(); updateCanvas();
}

function timeFromX(clientX) {
  const rect = els.waveStage.getBoundingClientRect();
  const fraction = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  const visible = Math.min(app.buffer.duration, app.buffer.duration / app.view.zoom);
  return Math.max(0, Math.min(app.buffer.duration, app.view.start + fraction * visible));
}

function pushUndo() {
  app.undo.push(snapshotRegions());
  if (app.undo.length > 100) app.undo.shift();
  app.redo = [];
  updateButtons();
}

function storeRegions() {
  const entry = active();
  if (entry) entry.regions = snapshotRegions();
  if (app.playing && app.listenMode === "preview") app.playbackEngine?.update(app.regions);
  app.waveLevels = active()?.waveLevels || app.waveLevels;
  updateCanvas(); updateRegionUi();
  invalidateProcessed();
  setDirty(true);
  saveEntrySettings(); renderQueue();
}

function setRegionDb(value, commit = false) {
  if (!app.selection || !app.buffer) return;
  if (commit) pushUndo();
  const next = Math.max(-24, Math.min(24, Number(value) || 0));
  const current = app.regions.find((region) => sameRange(region, app.selection));
  const fade = Math.max(0.05, Math.min(5, Number(els.transitionLength.value) || 0.25));
  if (current) { current.db = next; current.fade = fade; }
  else if (Math.abs(next) > 0.05) app.regions.push({ id: crypto.randomUUID(), start: app.selection.start, end: app.selection.end, db: next, fade });
  app.regions = app.regions.filter((region) => Math.abs(region.db) > 0.05);
  els.gainValue.textContent = dBText(next);
  storeRegions();
}

function resetSelectedRegion() {
  if (!app.selection) return;
  const found = app.regions.some((region) => sameRange(region, app.selection));
  if (!found) return;
  pushUndo(); app.regions = app.regions.filter((region) => !sameRange(region, app.selection));
  storeRegions(); els.regionGain.value = "0"; els.gainValue.textContent = "0.0 dB";
}

function resetAllAutomation() {
  if (!app.regions.length) return;
  pushUndo(); app.regions = []; storeRegions();
  els.regionGain.value = "0"; els.gainValue.textContent = "0.0 dB";
}

function undo() {
  if (!app.undo.length) return;
  app.redo.push(snapshotRegions()); app.regions = app.undo.pop();
  const entry = active(); if (entry) entry.regions = snapshotRegions();
  updateRegionUi(); invalidateProcessed(); updateCanvas(); setDirty(true); updateButtons(); renderQueue();
}

function redo() {
  if (!app.redo.length) return;
  app.undo.push(snapshotRegions()); app.regions = app.redo.pop();
  const entry = active(); if (entry) entry.regions = snapshotRegions();
  updateRegionUi(); invalidateProcessed(); updateCanvas(); setDirty(true); updateButtons(); renderQueue();
}

function showProgress(label, progress = 0) {
  els.processProgress.hidden = false;
  els.progressLabel.textContent = label;
  els.progressBar.style.width = `${Math.max(0, Math.min(100, progress * 100))}%`;
}

function hideProgress() { els.processProgress.hidden = true; els.progressBar.style.width = "0%"; }

async function analyzeSource() {
  if (!app.buffer) throw new Error("Import an episode first.");
  const entry = active();
  if (app.analysis) return app.analysis;
  if (entry?.analysis) { app.analysis = entry.analysis; updateMetrics(entry.analysis); updateReport(); updateButtons(); return entry.analysis; }
  if (entry?.analysisPromise) return entry.analysisPromise;
  const sourceBuffer = app.buffer;
  app.cancelRequested = false;
  els.processButton.disabled = true;
  setStatus(`Analyzing ${entry?.file.name || "audio"} locally…`);
  showProgress("Measuring LUFS, loudness range and true peak…", 0);
  const analysisPromise = analyzeBuffer(sourceBuffer, (progress) => {
    showProgress("Measuring locally in your browser…", progress * 0.48);
  }, () => app.cancelRequested || active()?.id !== entry?.id);
  if (entry) entry.analysisPromise = analysisPromise;
  try {
    const result = await analysisPromise;
    if (active()?.id !== entry?.id) return result;
    app.analysis = result;
    if (entry) entry.analysis = result;
    updateMetrics(result); updateReport(); renderQueue();
    setStatus("Analysis complete. Your audio has not been modified.");
    return result;
  } finally {
    if (entry?.analysisPromise === analysisPromise) entry.analysisPromise = null;
    if (active()?.id === entry?.id) { hideProgress(); updateButtons(); }
  }
}

async function resampleIfNeeded(buffer) {
  const rateValue = els.exportSampleRate.value;
  const mp3Rates = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];
  const targetRate = rateValue === "original"
    ? (els.exportFormat.value === "mp3" && !mp3Rates.includes(buffer.sampleRate) ? 44100 : buffer.sampleRate)
    : Number(rateValue);
  if (targetRate === buffer.sampleRate) return buffer;
  if (buffer.duration > 45 * 60 && !confirm("Resampling a long episode requires another full audio buffer in memory. Continue?")) throw new DOMException("Cancelled", "AbortError");
  showProgress(`Resampling to ${targetRate.toLocaleString()} Hz…`, 0.55);
  const offline = new OfflineAudioContext(buffer.numberOfChannels, Math.ceil(buffer.duration * targetRate), targetRate);
  const source = offline.createBufferSource(); source.buffer = buffer; source.connect(offline.destination); source.start();
  return offline.startRendering();
}

async function encodeMp3(buffer) {
  return await new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./mp3-encoder-worker.js", import.meta.url));
    const parts = [];
    const chunkFrames = buffer.sampleRate * 6;
    let offset = 0;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      worker.terminate();
      reject(error);
    };
    const sendNextChunk = () => {
      if (app.cancelRequested) { fail(new DOMException("Cancelled", "AbortError")); return; }
      if (offset >= buffer.length) { worker.postMessage({ kind: "finish" }); return; }
      const end = Math.min(buffer.length, offset + chunkFrames);
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel).subarray(offset, end).slice());
      worker.postMessage({ kind: "chunk", channels, nextOffset: end }, channels.map((channel) => channel.buffer));
    };
    worker.onmessage = ({ data }) => {
      if (data.kind === "ready") sendNextChunk();
      else if (data.kind === "mp3-data") parts.push(data.data);
      else if (data.kind === "chunk-done") {
        offset = data.nextOffset;
        showProgress("Encoding MP3 locally…", 0.64 + 0.06 * offset / buffer.length);
        sendNextChunk();
      } else if (data.kind === "finished") {
        settled = true;
        worker.terminate();
        resolve(new Blob(parts, { type: "audio/mpeg" }));
      } else if (data.kind === "error") fail(new Error(data.message || "MP3 encoding failed."));
    };
    worker.onerror = (event) => fail(new Error(event.message || "The MP3 encoder worker failed."));
    worker.postMessage({ kind: "init", channels: buffer.numberOfChannels, sampleRate: buffer.sampleRate, bitRate: buffer.numberOfChannels === 1 ? 128 : 192 });
  });
}

async function encodeBuffer(buffer) {
  const exportBuffer = await resampleIfNeeded(buffer);
  if (els.exportFormat.value === "mp3") return await encodeMp3(exportBuffer);
  return audioBufferToWav(exportBuffer, Number(els.bitDepth.value));
}

async function verifyAndEncode(buffer, targetDb, peakLimit) {
  let outputBuffer = buffer;
  let blob = null;
  let result = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    showProgress(attempt ? "Rechecking encoded output after peak headroom adjustment…" : "Encoding and checking the actual export…", 0.64 + attempt * 0.1);
    blob = await encodeBuffer(outputBuffer);
    const context = ensureContext();
    const decoded = await context.decodeAudioData((await blob.arrayBuffer()).slice(0));
    result = await analyzeBuffer(decoded, (progress) => showProgress("Rechecking the encoded export…", 0.7 + progress * 0.28), () => app.cancelRequested);
    outputBuffer = decoded;
    if (Number.isFinite(result.truePeak) && result.truePeak <= peakLimit + 0.02) break;
    const correction = peakLimit - result.truePeak - 0.08;
    if (!Number.isFinite(correction) || correction >= 0) break;
    scaleBuffer(outputBuffer, correction);
  }
  return { buffer: outputBuffer, blob, result };
}

async function processCurrent() {
  if (!app.buffer) return;
  const selectedMode = mode();
  app.cancelRequested = false;
  els.processButton.disabled = true;
  try {
    const original = await analyzeSource();
    if (selectedMode === "analyze") {
      hideProgress(); setStatus("Analysis complete. No audio was modified.");
      return;
    }
    if (!Number.isFinite(original.integrated)) throw new Error("The source is silent or too quiet to measure reliably.");
    const peakLimit = selectedMode === "easy" ? -1 : Number(els.peakLimit.value);
    let target = currentTarget();
    let globalDb = target - original.integrated;
    if (selectedMode === "normalize") {
      const maximumGain = peakLimit - original.truePeak - 0.12;
      if (globalDb > maximumGain) {
        const achievable = original.integrated + maximumGain;
        const useLowerTarget = confirm(`This recording would exceed the ${peakLimit.toFixed(1)} dBTP peak limit at ${target.toFixed(1)} LUFS. Its highest safer level is about ${achievable.toFixed(1)} LUFS. Lower the target to ${achievable.toFixed(1)} LUFS and continue?`);
        if (!useLowerTarget) { hideProgress(); return; }
        target = achievable;
        setTargetValue(achievable);
      }
      globalDb = Math.max(-36, Math.min(24, globalDb));
    }
    const dynamicsMode = selectedMode === "master" || selectedMode === "easy";
    if (dynamicsMode) globalDb = Math.max(-36, Math.min(24, globalDb));
    const compressorCandidates = selectedMode === "easy"
      ? [3, 4, 5].map((ratio) => {
        const peakAtTarget = Math.max(original.truePeak, original.samplePeak) + globalDb;
        const compressorCeiling = peakLimit - 0.4;
        const threshold = peakAtTarget > compressorCeiling
          ? Math.max(-36, Math.min(0, (ratio * compressorCeiling - peakAtTarget) / (ratio - 1)))
          : 0;
        return { threshold, ratio, attack: 15, release: 150 };
      })
      : [{ threshold: Number(els.compressorThreshold.value), ratio: Number(els.compressorRatio.value), attack: Number(els.compressorAttack.value), release: Number(els.compressorRelease.value) }];
    let processed;
    let measured;
    let candidateSucceeded = false;
    for (let candidate = 0; candidate < compressorCandidates.length && !candidateSucceeded; candidate += 1) {
      for (let pass = 0; pass < (dynamicsMode ? 4 : 1); pass += 1) {
        showProgress(selectedMode === "easy" ? `Finding a light touch (${candidate + 1}/${compressorCandidates.length})…` : pass ? "Matching the selected loudness target…" : "Applying your region changes…", 0.02 + candidate * 0.18 + pass * 0.035);
        processed = await renderBuffer(app.buffer, {
          mode: dynamicsMode ? "master" : selectedMode, regions: app.regions, globalDb, peakLimit,
          ...compressorCandidates[candidate],
        }, (progress) => showProgress(dynamicsMode ? "Balancing dynamics and peaks…" : "Adjusting overall volume…", 0.12 + candidate * 0.18 + pass * 0.035 + progress * 0.04), () => app.cancelRequested);
        if (!dynamicsMode) break;
        measured = await analyzeBuffer(processed, (progress) => showProgress("Measuring the adjusted audio…", 0.35 + candidate * 0.18 + progress * 0.04), () => app.cancelRequested);
        const error = target - measured.integrated;
        const loudnessPass = Number.isFinite(error) && Math.abs(error) <= 0.15;
        const peakPass = Number.isFinite(measured.truePeak) && measured.truePeak <= peakLimit + 0.02;
        if (loudnessPass && peakPass) { candidateSucceeded = true; break; }
        if (error > 0 && measured.truePeak >= peakLimit - 0.15) break;
        if (Math.abs(error) <= 0.1) break;
        globalDb = Math.max(-36, Math.min(24, globalDb + error));
      }
    }
    const checked = await verifyAndEncode(processed, target, peakLimit);
    const entry = active();
    entry.processedBlob = checked.blob;
    entry.processedAnalysis = checked.result;
    entry.processedBuffer = checked.buffer;
    app.processedBuffer = checked.buffer;
    app.processedAnalysis = checked.result;
    updateMetrics(app.analysis); updateReport(); updateExportName();
    els.downloadButton.disabled = false;
    setStatus(`Export checked locally: ${entry.exportName}.`);
    if (Math.abs(checked.result.integrated - target) > 0.2) {
      showToast(`The export is ${checked.result.integrated.toFixed(1)} LUFS; it could not meet the ${target.toFixed(1)} LUFS target and peak limit at the same time.`, 7000);
    }
    setDirty(true);
    renderQueue();
  } catch (error) {
    if (error.name !== "AbortError") { showToast(error.message || "Audio processing failed.", 6500); setStatus(error.message || "Audio processing failed.", true); }
  } finally {
    hideProgress();
    els.processButton.disabled = !app.buffer;
    updateButtons();
  }
}

function downloadEntry(entry) {
  if (!entry?.processedBlob) return;
  const url = URL.createObjectURL(entry.processedBlob);
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = entry.exportName || `${safeBaseName(entry.file.name)}_podcastready.wav`;
  document.body.append(anchor); anchor.click(); anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function downloadAll() {
  const ready = app.entries.filter((entry) => entry.processedBlob);
  ready.forEach((entry, index) => window.setTimeout(() => downloadEntry(entry), index * 350));
  if (ready.length) showToast(`Preparing ${ready.length} separate episode downloads.`);
}

function saveProject() {
  const entry = active();
  if (!entry) return;
  saveEntrySettings();
  const project = {
    format: "podcastready-project", version: 1, savedAt: new Date().toISOString(),
    source: { name: entry.file.name, size: entry.file.size, lastModified: entry.file.lastModified, type: entry.file.type || "" },
    automation: snapshotRegions(), settings: entry.settings,
  };
  const blob = new Blob([JSON.stringify(project, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = `${safeBaseName(entry.file.name)}.podcastready`;
  document.body.append(anchor); anchor.click(); anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  setDirty(false); els.saveStatus.textContent = "Project saved. Reconnect the original audio when you reopen it.";
}

async function openProject(file) {
  try {
    const project = JSON.parse(await file.text());
    if (project.format !== "podcastready-project" || project.version !== 1) throw new Error("This project file version is not supported.");
    app.pendingProject = project;
    els.saveStatus.textContent = `Project ready. Select ${project.source?.name || "the source audio"} to reconnect.`;
    if (active() && app.buffer && project.source?.name === active().file.name && project.source?.size === active().file.size) applyPendingProject(active());
    else showToast(`Now select the source file ${project.source?.name || "for this project"} to reconnect it.`, 6000);
  } catch (error) { showToast(error.message || "Could not open that project file."); }
}

function invalidateForSettings() {
  saveEntrySettings();
  if (active()) active().settings = { ...active().settings };
  invalidateProcessed("Settings changed. Process again to verify the final export.");
  setDirty(true); updateExportName(); renderQueue();
}

function setZoom(direction) {
  if (!app.buffer) return;
  const oldDuration = app.buffer.duration / app.view.zoom;
  const center = app.view.start + oldDuration / 2;
  app.view.zoom = Math.min(120, Math.max(1, app.view.zoom * (direction > 0 ? 1.4 : 1 / 1.4)));
  const nextDuration = app.buffer.duration / app.view.zoom;
  app.view.start = Math.max(0, Math.min(app.buffer.duration - nextDuration, center - nextDuration / 2));
  updateView();
}

function drawMetersOff() { els.meterL.style.width = "0%"; els.meterR.style.width = "0%"; }

els.audioInput.addEventListener("change", (event) => addFiles(event.target.files));
els.dropzone.addEventListener("dragover", (event) => { event.preventDefault(); els.dropzone.classList.add("dragging"); });
els.dropzone.addEventListener("dragleave", () => els.dropzone.classList.remove("dragging"));
els.dropzone.addEventListener("drop", (event) => { event.preventDefault(); els.dropzone.classList.remove("dragging"); addFiles(event.dataTransfer.files); });
els.removeFile.addEventListener("click", () => { if (app.currentIndex >= 0) removeEntry(app.currentIndex); });
els.analyzeButton.addEventListener("click", async () => {
  try { await analyzeSource(); setStatus("Analysis complete. Your audio has not been modified."); }
  catch (error) { if (error.name !== "AbortError") showToast(error.message); }
  finally { hideProgress(); updateButtons(); }
});
els.processButton.addEventListener("click", processCurrent);
els.cancelButton.addEventListener("click", () => { app.cancelRequested = true; setStatus("Cancelling after the current local processing step…"); });
els.playButton.addEventListener("click", togglePlayback);
els.back15.addEventListener("click", () => updatePlaybackPosition(Math.max(0, app.position - 15)));
els.forward15.addEventListener("click", () => updatePlaybackPosition(Math.min(app.buffer?.duration || 0, app.position + 15)));
els.loopButton.addEventListener("click", () => { app.loop = !app.loop; els.loopButton.setAttribute("aria-pressed", String(app.loop)); });
els.zoomIn.addEventListener("click", () => setZoom(1)); els.zoomOut.addEventListener("click", () => setZoom(-1));
els.scrollTrack.addEventListener("click", (event) => {
  if (!app.buffer) return;
  const rect = els.scrollTrack.getBoundingClientRect();
  const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  app.view.start = Math.max(0, Math.min(app.buffer.duration * (1 - 1 / app.view.zoom), fraction * app.buffer.duration - app.buffer.duration / app.view.zoom / 2));
  updateView();
});
els.waveStage.addEventListener("pointerdown", (event) => {
  if (!app.buffer || event.target === els.gainHandle) return;
  const start = timeFromX(event.clientX);
  app.drag = { pointerId: event.pointerId, start, x: event.clientX, moved: false };
  els.waveStage.setPointerCapture(event.pointerId);
});
els.waveStage.addEventListener("pointermove", (event) => {
  if (!app.drag || app.drag.pointerId !== event.pointerId) return;
  if (Math.abs(event.clientX - app.drag.x) > 4) app.drag.moved = true;
  if (app.drag.moved) setSelection(app.drag.start, timeFromX(event.clientX));
});
els.waveStage.addEventListener("pointerup", (event) => {
  if (!app.drag || app.drag.pointerId !== event.pointerId) return;
  if (!app.drag.moved) { app.selection = null; updateRegionUi(); updatePlaybackPosition(timeFromX(event.clientX)); }
  else if (app.selection) { updateRegionUi(); }
  app.drag = null;
});
els.waveStage.addEventListener("pointercancel", () => { app.drag = null; });
els.gainHandle.addEventListener("pointerdown", (event) => {
  if (!app.selection) return;
  event.preventDefault(); event.stopPropagation();
  const existing = app.regions.find((region) => sameRange(region, app.selection));
  pushUndo();
  app.drag = { kind: "gain", pointerId: event.pointerId, startY: event.clientY, initialDb: existing?.db || 0, changed: false };
  els.gainHandle.setPointerCapture(event.pointerId);
});
els.gainHandle.addEventListener("pointermove", (event) => {
  if (!app.drag || app.drag.kind !== "gain" || app.drag.pointerId !== event.pointerId) return;
  const db = Math.max(-24, Math.min(24, app.drag.initialDb + (app.drag.startY - event.clientY) * 0.1));
  if (Math.abs(db - app.drag.initialDb) > 0.01) app.drag.changed = true;
  setRegionDb(db, false);
});
els.gainHandle.addEventListener("pointerup", (event) => {
  if (app.drag?.kind === "gain" && app.drag.pointerId === event.pointerId) { app.drag = null; }
});
els.regionGain.addEventListener("pointerdown", () => { if (app.selection) pushUndo(); });
els.regionGain.addEventListener("input", () => setRegionDb(Number(els.regionGain.value), false));
els.regionGain.addEventListener("change", () => setRegionDb(Number(els.regionGain.value), false));
els.resetRegion.addEventListener("click", resetSelectedRegion); els.resetAll.addEventListener("click", resetAllAutomation);
els.undoButton.addEventListener("click", undo); els.redoButton.addEventListener("click", redo);
els.showOriginal.addEventListener("change", updateCanvas);
els.transitionLength.addEventListener("change", () => { if (!app.selection) return; const region = app.regions.find((item) => sameRange(item, app.selection)); if (region) { pushUndo(); region.fade = Math.max(.05, Math.min(5, Number(els.transitionLength.value) || .25)); storeRegions(); } });
els.compareButton.addEventListener("click", async () => {
  if (!app.processedBuffer && active()?.processedBlob) app.processedBuffer = await ensureContext().decodeAudioData((await active().processedBlob.arrayBuffer()).slice(0));
  if (!app.processedBuffer) { showToast("Process this episode first to create an adjusted version for A/B listening."); return; }
  app.listenMode = app.listenMode === "processed" ? "original" : "processed";
  els.compareButton.textContent = app.listenMode === "processed" ? "Play original" : "Play processed";
  if (app.playing) await startPlayback(app.position);
  updateButtons();
});
els.targetLoudness.addEventListener("change", () => { els.customTargetWrap.hidden = els.targetLoudness.value !== "custom"; invalidateForSettings(); updateReport(); });
els.customTarget.addEventListener("input", () => { invalidateForSettings(); updateReport(); });
[els.peakLimit, els.compressorThreshold, els.compressorRatio, els.compressorAttack, els.compressorRelease, els.bitDepth, els.exportSampleRate, els.exportFormat].forEach((control) => {
  control.addEventListener("change", () => { invalidateForSettings(); updateReport(); });
});
document.querySelectorAll('input[name="mode"]').forEach((radio) => radio.addEventListener("change", () => { updateModeCards(); invalidateForSettings(); updateReport(); }));
els.downloadButton.addEventListener("click", () => downloadEntry(active()));
els.downloadAllButton.addEventListener("click", downloadAll);
els.saveProject.addEventListener("click", saveProject);
els.projectInput.addEventListener("change", (event) => { const file = event.target.files?.[0]; if (file) openProject(file); event.target.value = ""; });
els.themeToggle.addEventListener("click", () => { document.body.classList.toggle("dark"); localStorage.setItem("podcastready-theme", isDark() ? "dark" : "light"); updateCanvas(); if (app.analysis) drawLoudnessChart(app.analysis.shortTerm); });
els.loudnessChart.addEventListener("click", (event) => {
  if (!app.analysis?.shortTerm?.length || !app.buffer) return;
  const rect = els.loudnessChart.getBoundingClientRect();
  const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left - 30) / (rect.width - 34)));
  updatePlaybackPosition(fraction * app.buffer.duration);
});
window.addEventListener("resize", () => { updateCanvas(); if (app.analysis) drawLoudnessChart(app.analysis.shortTerm); });
window.addEventListener("keydown", (event) => {
  const target = event.target;
  const isTyping = target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(target.tagName));
  if (isTyping) return;
  if (event.code === "Space") { event.preventDefault(); togglePlayback(); }
  else if (event.key === "ArrowLeft") { event.preventDefault(); updatePlaybackPosition(Math.max(0, app.position - 15)); }
  else if (event.key === "ArrowRight") { event.preventDefault(); updatePlaybackPosition(Math.min(app.buffer?.duration || 0, app.position + 15)); }
  else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") { event.preventDefault(); event.shiftKey ? redo() : undo(); }
});
window.addEventListener("beforeunload", (event) => {
  if (app.entries.some((entry) => entry.dirty)) { event.preventDefault(); event.returnValue = ""; }
});

if (localStorage.getItem("podcastready-theme") === "dark") document.body.classList.add("dark");
els.exportFormat.addEventListener("change", updateExportName);
updateModeCards(); updateRuler(); updateButtons(); updateReport();
drawWaveform(els.waveform, null, null, [], null, app.view, 0, false, false);
drawMetersOff();
