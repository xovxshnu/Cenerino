// Video support: read the audio of a phone video, and write the same video back with
// the enhanced audio. The video stream is copied packet by packet (no re-encode, no
// quality loss); only the audio is encoded (AAC when the device can, otherwise Opus).
// Bundled with esbuild into an IIFE and loaded on demand as window.CenerinoVideo.
import {
  Input, Output, BlobSource, BufferTarget, ALL_FORMATS, Mp4OutputFormat,
  AudioBufferSink, EncodedPacketSink, EncodedVideoPacketSource, AudioBufferSource,
  getFirstEncodableAudioCodec,
} from 'mediabunny';

const VIDEO_EXT = /\.(mp4|m4v|mov|3gp|webm|mkv)$/i;
const AUDIO_BITRATE = 192000;
const CHUNK_SECONDS = 2;

function isVideoFile(file) {
  if (!file) return false;
  if (typeof file.type === 'string' && file.type.startsWith('video/')) return true;
  return VIDEO_EXT.test(file.name || '');
}

function supported() {
  return typeof AudioDecoder === 'function' && typeof AudioEncoder === 'function' && typeof AudioData === 'function';
}

function openInput(file) {
  return new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
}

async function probe(file) {
  const input = openInput(file);
  try {
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    return {
      hasVideo: !!video,
      hasAudio: !!audio,
      videoCodec: video?.codec || null,
      audioCodec: audio?.codec || null,
      width: video?.displayWidth || null,
      height: video?.displayHeight || null,
      duration: await input.computeDuration(),
    };
  } finally {
    input.dispose?.();
  }
}

// Decode the primary audio track into an AudioBuffer (all channels, native rate).
// Returns { buffer, startTime } where startTime is the first audio timestamp in seconds.
async function decodeAudio(file, { onProgress = () => {} } = {}) {
  if (!supported()) throw new Error('This browser cannot decode video audio (WebCodecs is missing).');
  const input = openInput(file);
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error('This video has no audio track.');
    if (!(await track.canDecode())) throw new Error(`This device cannot decode the video's ${track.codec || 'unknown'} audio.`);
    const duration = await track.computeDuration();
    const sink = new AudioBufferSink(track);
    const parts = [];
    let rate = 0, channels = 0, length = 0, startTime = null;
    for await (const { buffer, timestamp } of sink.buffers()) {
      rate ||= buffer.sampleRate;
      channels ||= buffer.numberOfChannels;
      // Encoder priming (e.g. 1024 AAC samples) has negative timestamps: drop it, or the
      // enhanced audio would end up ~21 ms late against the picture.
      const skip = timestamp < 0 ? Math.min(buffer.length, Math.round(-timestamp * buffer.sampleRate)) : 0;
      if (skip >= buffer.length) continue;
      if (startTime === null) startTime = Math.max(0, timestamp);
      parts.push({ buffer, skip });
      length += buffer.length - skip;
      if (duration > 0) onProgress(Math.min(1, (timestamp + buffer.duration) / duration));
    }
    if (!length) throw new Error('The video audio track is empty.');
    const out = new AudioBuffer({ length, numberOfChannels: channels, sampleRate: rate });
    let offset = 0;
    for (const { buffer, skip } of parts) {
      for (let c = 0; c < channels; c++) out.copyToChannel(buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)).subarray(skip), c, offset);
      offset += buffer.length - skip;
    }
    const hasVideo = !!(await input.getPrimaryVideoTrack());
    return { buffer: out, startTime: startTime || 0, hasVideo };
  } finally {
    input.dispose?.();
  }
}

function sliceBuffer(buffer, from, to) {
  const length = to - from;
  const part = new AudioBuffer({ length, numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
  for (let c = 0; c < buffer.numberOfChannels; c++) part.copyToChannel(buffer.getChannelData(c).subarray(from, to), c);
  return part;
}

// Build a new MP4: the original video packets, untouched, plus `audioBuffer` as the audio track.
async function remux(file, audioBuffer, { onProgress = () => {} } = {}) {
  if (!supported()) throw new Error('This browser cannot encode audio for video (WebCodecs is missing).');
  const input = openInput(file);
  try {
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) throw new Error('This file has no video track.');
    const videoCodec = videoTrack.codec;
    if (!videoCodec) throw new Error('Unknown video codec; cannot copy the video stream.');
    const decoderConfig = await videoTrack.getDecoderConfig();
    const audioCodec = await getFirstEncodableAudioCodec(['aac', 'opus'], {
      numberOfChannels: audioBuffer.numberOfChannels, sampleRate: audioBuffer.sampleRate, bitrate: AUDIO_BITRATE,
    });
    if (!audioCodec) throw new Error('This device cannot encode AAC or Opus audio.');
    // Keep A/V sync: the enhanced audio starts where the original audio track started.
    const originalAudio = await input.getPrimaryAudioTrack();
    const firstAudio = originalAudio ? await new EncodedPacketSink(originalAudio).getFirstPacket() : null;
    const audioStartTime = Math.max(0, firstAudio?.timestamp || 0);

    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    const videoSource = new EncodedVideoPacketSource(videoCodec);
    output.addVideoTrack(videoSource, { rotation: videoTrack.rotation });
    const audioSource = new AudioBufferSource({ codec: audioCodec, bitrate: AUDIO_BITRATE }, { startTimestamp: audioStartTime });
    output.addAudioTrack(audioSource);
    await output.start();

    const duration = Math.max(audioBuffer.duration + audioStartTime, await videoTrack.computeDuration());
    const chunk = Math.round(CHUNK_SECONDS * audioBuffer.sampleRate);
    let audioPos = 0, first = true, videoPackets = 0;
    const audioUntil = async seconds => {
      const end = Math.min(audioBuffer.length, Math.max(0, Math.round((seconds - audioStartTime) * audioBuffer.sampleRate)));
      while (audioPos < end) {
        const next = Math.min(end, audioPos + chunk);
        await audioSource.add(sliceBuffer(audioBuffer, audioPos, next));
        audioPos = next;
      }
    };
    // Interleave: before each video packet, write the audio up to a little past its time.
    const sink = new EncodedPacketSink(videoTrack);
    for await (const packet of sink.packets()) {
      await audioUntil(packet.timestamp + 0.5);
      await videoSource.add(packet, first && decoderConfig ? { decoderConfig } : undefined);
      first = false;
      if (++videoPackets % 30 === 0 && duration > 0) onProgress(Math.min(0.99, packet.timestamp / duration));
    }
    await audioUntil(Infinity);
    await output.finalize();
    onProgress(1);
    return { blob: new Blob([target.buffer], { type: 'video/mp4' }), audioCodec, videoCodec, videoPackets };
  } finally {
    input.dispose?.();
  }
}

window.CenerinoVideo = { isVideoFile, supported, probe, decodeAudio, remux };
