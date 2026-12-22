// Runs AudioWorklet processor classes on the YouTube frame's own thread, through a ScriptProcessorNode.
//
// YouTube's embed page sends a Content-Security-Policy whose script-src allows no blob: URLs, so
// audioWorklet.addModule(blob URL) is refused there ("a dependency or cross-origin script failed to
// load") and neither the key change nor the AI vocal cut could start. This file comes first in the
// injected script, so the processors that Signalsmith Stretch and youtube-embed.js register land in
// `kumaProcessors` instead of a worklet scope. Nothing is loaded and the page's policy is untouched.
//
// `sampleRate`, `currentTime`, `AudioWorkletProcessor` and `registerProcessor` are the names a
// worklet scope provides; they are only visible inside the injected script.

let sampleRate = 44100;
let currentTime = 0;
const kumaProcessors = new Map();
// Frames per ScriptProcessorNode callback: one block of delay, about 46 ms at 44.1 kHz. The frame's
// thread may be held up that long before the sound breaks up; at 1024 it did (2026-12-22).
const KUMA_SCRIPT_BLOCK = 2048;
// Worklet processors expect 128-frame render quanta.
const KUMA_QUANTUM = 128;

class AudioWorkletProcessor {
  constructor() {
    const channel = new MessageChannel();
    this.port = channel.port1;
    this.kumaOuterPort = channel.port2;
  }
}

function registerProcessor(name, processorClass) {
  kumaProcessors.set(name, processorClass);
}

// Stands in for `new AudioWorkletNode(context, name, options)`. The returned node has the same
// `port` and connects like any other node; `kumaLatency` is the delay it adds, in seconds.
function kumaProcessorNode(context, name, options = {}) {
  const Processor = kumaProcessors.get(name);
  if (!Processor) throw new Error(`no audio processor named ${name}`);
  sampleRate = context.sampleRate;
  currentTime = context.currentTime;
  const processor = new Processor(options);
  const outputs = (options.outputChannelCount && options.outputChannelCount[0]) || 2;
  const node = context.createScriptProcessor(KUMA_SCRIPT_BLOCK, 2, outputs);
  node.port = processor.kumaOuterPort;
  node.kumaLatency = KUMA_SCRIPT_BLOCK / context.sampleRate;
  node.onaudioprocess = (event) => {
    sampleRate = context.sampleRate;
    currentTime = event.playbackTime;
    const input = event.inputBuffer;
    const output = event.outputBuffer;
    const ins = [];
    const outs = [];
    for (let c = 0; c < input.numberOfChannels; c += 1) ins.push(input.getChannelData(c));
    for (let c = 0; c < output.numberOfChannels; c += 1) outs.push(output.getChannelData(c));
    for (let offset = 0; offset < output.length; offset += KUMA_QUANTUM) {
      const end = Math.min(offset + KUMA_QUANTUM, output.length);
      processor.process(
        [ins.map((data) => data.subarray(offset, end))],
        [outs.map((data) => data.subarray(offset, end))],
        {},
      );
      currentTime += (end - offset) / sampleRate;
    }
  };
  return node;
}

// Stands in for `SignalsmithStretch(context)`: the same messages the library's own node wrapper
// sends (signalsmith-stretch 1.3.2, MIT, Geraint Luff / Signalsmith Audio Ltd), over the node's port.
function kumaStretchNode(context) {
  const node = kumaProcessorNode(context, "signalsmith-stretch", {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
  });
  const waiting = {};
  let nextId = 0;
  const call = (method, args) =>
    new Promise((resolve) => {
      const id = nextId;
      nextId += 1;
      waiting[id] = resolve;
      node.port.postMessage([id, method, ...args]);
    });
  return new Promise((resolve) => {
    waiting.ready = (methods) => {
      for (const key of Object.keys(methods)) node[key] = (...args) => call(key, args);
      resolve(node);
    };
    node.port.onmessage = (event) => {
      const [id, value] = event.data;
      const done = waiting[id];
      if (!done) return;
      delete waiting[id];
      done(value);
    };
  });
}
