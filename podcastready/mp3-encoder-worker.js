importScripts("./lame.min.js");

let encoder = null;
let channels = 0;

function emitMp3(bytes) {
  if (!bytes?.length) return;
  const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  self.postMessage({ kind: "mp3-data", data }, [data]);
}

function toPcm16(samples) {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    pcm[i] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
  }
  return pcm;
}

self.onmessage = ({ data }) => {
  try {
    if (data.kind === "init") {
      channels = data.channels;
      encoder = new lamejs.Mp3Encoder(channels, data.sampleRate, data.bitRate);
      self.postMessage({ kind: "ready" });
      return;
    }
    if (data.kind === "chunk") {
      const left = toPcm16(data.channels[0]);
      const right = channels > 1 ? toPcm16(data.channels[1]) : null;
      const frameSize = 1152;
      for (let offset = 0; offset < left.length; offset += frameSize) {
        const end = Math.min(left.length, offset + frameSize);
        emitMp3(encoder.encodeBuffer(left.subarray(offset, end), right?.subarray(offset, end)));
      }
      self.postMessage({ kind: "chunk-done", nextOffset: data.nextOffset });
      return;
    }
    if (data.kind === "finish") {
      emitMp3(encoder.flush());
      self.postMessage({ kind: "finished" });
    }
  } catch (error) {
    self.postMessage({ kind: "error", message: error?.message || "MP3 encoding failed." });
  }
};
