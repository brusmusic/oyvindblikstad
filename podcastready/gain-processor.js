class PodcastReadyGain extends AudioWorkletProcessor {
  constructor() {
    super();
    this.automations = [];
    this.bypass = false;
    this.constantDb = 0;
    this.startAt = 0;
    this.offset = 0;
    this.playing = false;
    this.port.onmessage = ({ data }) => {
      if (data.type === "configure") {
        if (data.automations) this.automations = data.automations;
        if (typeof data.bypass === "boolean") this.bypass = data.bypass;
        if (Number.isFinite(data.constantDb)) this.constantDb = data.constantDb;
      }
      if (data.type === "start") { this.startAt = data.startAt; this.offset = data.offset; this.playing = true; }
      if (data.type === "stop") this.playing = false;
    };
  }

  gainAt(time) {
    if (this.bypass) return 10 ** (this.constantDb / 20);
    let db = 0;
    for (const region of this.automations) {
      if (time < region.start || time > region.end) continue;
      const fade = Math.max(0.02, Number(region.fade) || 0.25);
      const incoming = Math.min(1, Math.max(0, (time - region.start) / fade));
      const outgoing = Math.min(1, Math.max(0, (region.end - time) / fade));
      const smooth = (value) => value * value * (3 - 2 * value);
      db += (Number(region.db) || 0) * Math.min(smooth(incoming), smooth(outgoing));
    }
    return 10 ** (db / 20);
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input.length || !output || !output.length) return true;
    const now = currentTime;
    for (let channel = 0; channel < output.length; channel += 1) {
      const source = input[channel] || input[0];
      const target = output[channel];
      for (let i = 0; i < target.length; i += 1) {
        const absoluteTime = now + i / sampleRate;
        if (!this.playing || absoluteTime < this.startAt) { target[i] = source[i]; continue; }
        const mediaTime = this.offset + absoluteTime - this.startAt;
        target[i] = source[i] * this.gainAt(mediaTime);
      }
    }
    return true;
  }
}

registerProcessor("podcastready-gain", PodcastReadyGain);
