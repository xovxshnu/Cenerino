import { GtcrnProcessor } from './vendor/gtcrn/index.mjs';
const measuredDelayByRate = new Map();
export function alignDenoised(input, delay) {
  const aligned = new Float32Array(input.length);
  aligned.set(input.subarray(Math.min(delay, input.length)));
  return aligned;
}
export function measureModelDelay(model, rate) {
  if (measuredDelayByRate.has(rate)) return measuredDelayByRate.get(rate);
  const processor = new GtcrnProcessor(model, { sampleRate: rate });
  const input = new Float32Array(rate); let seed = 173;
  for (let i = 0; i < input.length; i++) { seed = seed * 16807 % 2147483647; input[i] = (seed / 1073741823 - 1) * 0.08; }
  input[Math.floor(rate * 0.25)] += 0.7;
  const output = new Float32Array(input.length);
  try { for (let i = 0; i < input.length; i += processor.frameSize) { const frame = new Float32Array(processor.frameSize); frame.set(input.subarray(i, Math.min(input.length, i + processor.frameSize))); const y = processor.process(frame); output.set(y.subarray(0, Math.min(y.length, output.length - i)), i); } }
  finally { processor.destroy(); }
  let bestLag = 0, bestCorrelation = -1;
  const start = Math.floor(rate * 0.08), span = Math.floor(rate * 0.12);
  for (let lag = 0; lag <= Math.floor(rate * 0.06); lag++) {
    let dot = 0, x2 = 0, y2 = 0;
    for (let i = start; i < Math.min(input.length - lag, start + span); i++) { const x = input[i], y = output[i + lag]; dot += x * y; x2 += x * x; y2 += y * y; }
    const correlation = Math.abs(dot) / Math.sqrt(x2 * y2 || 1);
    if (correlation > bestCorrelation) { bestCorrelation = correlation; bestLag = lag; }
  }
  measuredDelayByRate.set(rate, bestLag);
  return bestLag;
}
