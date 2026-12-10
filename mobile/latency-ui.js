import { registerPlugin } from '@capacitor/core';
const LatencyProbe = registerPlugin('LatencyProbe');

(function () {
  const runButton = document.getElementById('runLatencyProbe');
  const exportButton = document.getElementById('exportLatencyCsv');
  const status = document.getElementById('latencyProbeStatus');
  const results = document.getElementById('latencyProbeResults');
  if (!runButton) return;
  let latest = null;
  const yesNoUnknown = value => value < 0 ? 'Unknown' : value ? 'Yes' : 'No';
  const sharing = value => ({ 0: 'Exclusive', 1: 'Shared' }[value] || `Unknown (${value})`);
  const performance = value => ({ 0: 'None', 1: 'Power saving', 2: 'Low latency' }[value] || `Unknown (${value})`);
  const decision = ms => ms > 40 ? 'Above 40 ms: offline processing is the sensible direction.' : ms < 10 ? 'Below 10 ms: promising route latency; this alone does not establish live enhancement capability.' : ms >= 15 ? '15–40 ms: suitable for further live noise suppression and echo cancellation research.' : '10–15 ms: inconclusive band; repeat the measurement.';
  function display(m) {
    const spread = m.maxMs - m.minMs;
    results.textContent = [`${m.device} · ${m.route}`, m.ok ? `Acoustic loopback median / min / max: ${m.medianMs.toFixed(2)} / ${m.minMs.toFixed(2)} / ${m.maxMs.toFixed(2)} ms (${m.validTrials} clean trials)` : `Acoustic timing unavailable · ${m.validTrials} clean trials`, `Stream: ${m.sampleRate} Hz · output burst/buffer ${m.outputBurstFrames}/${m.outputBufferFrames} frames · input burst/buffer ${m.inputBurstFrames}/${m.inputBufferFrames} frames`, `MMAP: output ${yesNoUnknown(m.outputMmap)} · input ${yesNoUnknown(m.inputMmap)}`, `Sharing: output ${sharing(m.outputSharing)} · input ${sharing(m.inputSharing)} · performance: output ${performance(m.outputPerformance)} · input ${performance(m.inputPerformance)}`, `Input preset code: ${m.inputPreset} · output audio API code: ${m.outputAudioApi} · active device IDs output/input: ${m.outputDeviceId}/${m.inputDeviceId} · native error code: ${m.errorCode} · failing step: ${m.failingStep}`, m.ok ? (spread > 2 ? `Unstable result: max–min spread is ${spread.toFixed(2)} ms (>2 ms); repeat in a quieter, steady setup.` : `Spread: ${spread.toFixed(2)} ms`) : m.message, ...(m.ok ? [decision(m.medianMs)] : []), 'Acoustic loopback is not electronic round-trip latency and does not predict denoising quality or phone CPU performance.'].join('\n');
  }
  runButton.addEventListener('click', async () => {
    runButton.disabled = true; status.textContent = 'Running acoustic test. Keep the phone still and quiet for about 8 seconds…'; results.textContent = '';
    try { latest = await LatencyProbe.run(); display(latest); exportButton.classList.remove('hidden'); status.textContent = latest.ok ? 'Measurement complete. Export the CSV to share this phone’s actual result.' : 'No reliable latency measurement. The device and stream diagnostics are shown below.'; }
    catch (error) { latest = null; status.textContent = `Latency test failed: ${error?.message || error}`; }
    finally { runButton.disabled = false; }
  });
  exportButton.addEventListener('click', async () => {
    if (!latest) return;
    const fields = ['date_time','measurement_ok','message','device','route','sample_rate','median_ms','min_ms','max_ms','valid_trials','output_burst_frames','input_burst_frames','output_buffer_frames','input_buffer_frames','output_mmap','input_mmap','output_sharing','input_sharing','output_performance','input_performance','input_preset','output_audio_api','output_device_id','input_device_id','error_code','failing_step'];
    const row = [new Date().toISOString(),latest.ok,latest.message,latest.device,latest.route,latest.sampleRate,latest.medianMs,latest.minMs,latest.maxMs,latest.validTrials,latest.outputBurstFrames,latest.inputBurstFrames,latest.outputBufferFrames,latest.inputBufferFrames,latest.outputMmap,latest.inputMmap,latest.outputSharing,latest.inputSharing,latest.outputPerformance,latest.inputPerformance,latest.inputPreset,latest.outputAudioApi,latest.outputDeviceId,latest.inputDeviceId,latest.errorCode,latest.failingStep];
    const csv = `${fields.join(',')}\r\n${row.map(value => `"${String(value).replaceAll('"','""')}"`).join(',')}\r\n`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    try {
      if (window.CenerinoNativeSave?.isNative?.()) { await window.CenerinoNativeSave.saveOrShare({ blob, fileName: 'cenerino-latency-measurement.csv', title: 'Cenerino latency measurement', share: false }); status.textContent = 'CSV saved to Documents.'; }
      else { const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'cenerino-latency-measurement.csv'; anchor.click(); URL.revokeObjectURL(url); status.textContent = 'CSV downloaded.'; }
    } catch (error) { status.textContent = `CSV export failed: ${error?.message || error}`; }
  });
})();
