export interface Mp4EncodedSample {
  data: Uint8Array;
  isKeyFrame: boolean;
  durationTicks: number;
}

export interface BuildMp4Options {
  width: number;
  height: number;
  timescale: number;
  avcDecoderConfigRecord: Uint8Array;
  samples: Mp4EncodedSample[];
}

function u16(value: number): Uint8Array {
  const buf = new Uint8Array(2);
  new DataView(buf.buffer).setUint16(0, value >>> 0, false);
  return buf;
}

function u32(value: number): Uint8Array {
  const buf = new Uint8Array(4);
  new DataView(buf.buffer).setUint32(0, value >>> 0, false);
  return buf;
}

function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    out[i] = text.charCodeAt(i) & 0xff;
  }
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) {
    total += part.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function makeBox(type: string, ...payloads: Uint8Array[]): Uint8Array {
  let payloadSize = 0;
  for (const p of payloads) {
    payloadSize += p.byteLength;
  }
  return concatBytes([u32(8 + payloadSize), ascii(type), ...payloads]);
}

function makeFullBox(type: string, version: number, flags: number, ...payloads: Uint8Array[]): Uint8Array {
  const header = new Uint8Array([
    version & 0xff,
    (flags >>> 16) & 0xff,
    (flags >>> 8) & 0xff,
    flags & 0xff,
  ]);
  return makeBox(type, header, ...payloads);
}

function buildAvc1Box(width: number, height: number, avcC: Uint8Array): Uint8Array {
  const header = new Uint8Array(78);
  const view = new DataView(header.buffer);
  view.setUint16(6, 1, false); // data_reference_index
  view.setUint16(24, width, false);
  view.setUint16(26, height, false);
  view.setUint32(28, 0x00480000, false); // 72 dpi horiz
  view.setUint32(32, 0x00480000, false); // 72 dpi vert
  view.setUint16(40, 1, false); // frame_count

  const compressor = 'TEMPO Reels H264';
  header[42] = compressor.length;
  for (let i = 0; i < compressor.length; i++) {
    header[43 + i] = compressor.charCodeAt(i) & 0xff;
  }

  view.setUint16(74, 0x0018, false); // depth 24-bit
  view.setUint16(76, 0xffff, false); // pre_defined = -1

  const avcCBox = makeBox('avcC', avcC);
  const paspBox = makeBox('pasp', u32(1), u32(1));
  return makeBox('avc1', header, avcCBox, paspBox);
}

function buildSttsBox(samples: Mp4EncodedSample[]): Uint8Array {
  const runs: Array<{ count: number; delta: number }> = [];
  for (const s of samples) {
    const delta = Math.max(1, Math.round(s.durationTicks));
    const last = runs[runs.length - 1];
    if (last && last.delta === delta) {
      last.count += 1;
    } else {
      runs.push({ count: 1, delta });
    }
  }
  const table = new Uint8Array(runs.length * 8);
  const view = new DataView(table.buffer);
  runs.forEach((run, idx) => {
    view.setUint32(idx * 8, run.count, false);
    view.setUint32(idx * 8 + 4, run.delta, false);
  });
  return makeFullBox('stts', 0, 0, u32(runs.length), table);
}

function buildStszBox(samples: Mp4EncodedSample[]): Uint8Array {
  const sizes = new Uint8Array(samples.length * 4);
  const view = new DataView(sizes.buffer);
  samples.forEach((s, idx) => {
    view.setUint32(idx * 4, s.data.byteLength, false);
  });
  return makeFullBox('stsz', 0, 0, u32(0), u32(samples.length), sizes);
}

function buildStssBox(samples: Mp4EncodedSample[]): Uint8Array | null {
  const keys: number[] = [];
  samples.forEach((s, idx) => {
    if (s.isKeyFrame) {
      keys.push(idx + 1);
    }
  });
  if (keys.length === 0) return null;
  const keyBytes = new Uint8Array(keys.length * 4);
  const view = new DataView(keyBytes.buffer);
  keys.forEach((sampleNumber, idx) => {
    view.setUint32(idx * 4, sampleNumber, false);
  });
  return makeFullBox('stss', 0, 0, u32(keys.length), keyBytes);
}

function buildStcoBox(offsets: number[]): Uint8Array {
  const bytes = new Uint8Array(offsets.length * 4);
  const view = new DataView(bytes.buffer);
  offsets.forEach((offset, idx) => {
    view.setUint32(idx * 4, offset >>> 0, false);
  });
  return makeFullBox('stco', 0, 0, u32(offsets.length), bytes);
}

function buildIdentityMatrix(): Uint8Array {
  const matrix = new Uint8Array(36);
  const view = new DataView(matrix.buffer);
  view.setUint32(0, 0x00010000, false);
  view.setUint32(16, 0x00010000, false);
  view.setUint32(32, 0x40000000, false);
  return matrix;
}

function buildMvhdBox(timescale: number, durationTicks: number): Uint8Array {
  const payload = new Uint8Array(96);
  const view = new DataView(payload.buffer);
  view.setUint32(8, timescale, false);
  view.setUint32(12, durationTicks, false);
  view.setUint32(16, 0x00010000, false); // rate 1.0
  view.setUint16(20, 0x0100, false); // volume 1.0
  payload.set(buildIdentityMatrix(), 32);
  view.setUint32(92, 2, false); // next_track_ID
  return makeFullBox('mvhd', 0, 0, payload);
}

function buildTkhdBox(width: number, height: number, durationTicks: number): Uint8Array {
  const payload = new Uint8Array(80);
  const view = new DataView(payload.buffer);
  view.setUint32(8, 1, false); // track_ID
  view.setUint32(16, durationTicks, false);
  payload.set(buildIdentityMatrix(), 36);
  view.setUint32(72, (width & 0xffff) << 16, false);
  view.setUint32(76, (height & 0xffff) << 16, false);
  // flags = 0x03 (track_enabled | track_in_movie)
  return makeFullBox('tkhd', 0, 3, payload);
}

function buildMdhdBox(timescale: number, durationTicks: number): Uint8Array {
  const payload = new Uint8Array(20);
  const view = new DataView(payload.buffer);
  view.setUint32(8, timescale, false);
  view.setUint32(12, durationTicks, false);
  view.setUint16(16, 0x55c4, false); // 'und'
  return makeFullBox('mdhd', 0, 0, payload);
}

function buildHdlrBox(): Uint8Array {
  const name = ascii('VideoHandler\0');
  const head = new Uint8Array(20);
  head.set(ascii('vide'), 4);
  return makeFullBox('hdlr', 0, 0, head, name);
}

/**
 * Muxes single-track H.264/AVC WebCodecs samples into a progressive ("faststart")
 * ISOBMFF MP4 container (`ftyp` + `moov` + `mdat`) with square pixels (`1:1`).
 */
export function buildSingleTrackAvcMp4(options: BuildMp4Options): Uint8Array {
  const { width, height, timescale, avcDecoderConfigRecord, samples } = options;
  if (samples.length === 0) {
    throw new Error('Nenhuma amostra de vídeo para empacotar em MP4.');
  }

  let totalTicks = 0;
  let totalMdatPayload = 0;
  for (const s of samples) {
    totalTicks += Math.max(1, Math.round(s.durationTicks));
    totalMdatPayload += s.data.byteLength;
  }

  const ftyp = makeBox('ftyp', ascii('isom'), u32(0x200), ascii('isomiso2avc1mp41'));

  const avc1Box = buildAvc1Box(width, height, avcDecoderConfigRecord);
  const stsdBox = makeFullBox('stsd', 0, 0, u32(1), avc1Box);
  const sttsBox = buildSttsBox(samples);
  const stscBox = makeFullBox('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1));
  const stszBox = buildStszBox(samples);
  const stssBox = buildStssBox(samples);

  const placeholderOffsets = new Array<number>(samples.length).fill(0);
  const buildMoov = (offsets: number[]) => {
    const stcoBox = buildStcoBox(offsets);
    const stblChildren = stssBox
      ? [stsdBox, sttsBox, stscBox, stszBox, stssBox, stcoBox]
      : [stsdBox, sttsBox, stscBox, stszBox, stcoBox];
    const stblBox = makeBox('stbl', ...stblChildren);
    const urlBox = makeFullBox('url ', 0, 1);
    const drefBox = makeFullBox('dref', 0, 0, u32(1), urlBox);
    const dinfBox = makeBox('dinf', drefBox);
    const vmhdBox = makeFullBox('vmhd', 0, 1, new Uint8Array(8));
    const minfBox = makeBox('minf', vmhdBox, dinfBox, stblBox);
    const mdhdBox = buildMdhdBox(timescale, totalTicks);
    const hdlrBox = buildHdlrBox();
    const mdiaBox = makeBox('mdia', mdhdBox, hdlrBox, minfBox);
    const tkhdBox = buildTkhdBox(width, height, totalTicks);
    const trakBox = makeBox('trak', tkhdBox, mdiaBox);
    const mvhdBox = buildMvhdBox(timescale, totalTicks);
    return makeBox('moov', mvhdBox, trakBox);
  };

  const dummyMoov = buildMoov(placeholderOffsets);
  const mdatPayloadStart = ftyp.byteLength + dummyMoov.byteLength + 8;

  const realOffsets = new Array<number>(samples.length);
  let cursor = mdatPayloadStart;
  for (let i = 0; i < samples.length; i++) {
    realOffsets[i] = cursor;
    cursor += samples[i].data.byteLength;
  }

  const moov = buildMoov(realOffsets);
  const mdatHeader = concatBytes([u32(8 + totalMdatPayload), ascii('mdat')]);

  const out = new Uint8Array(ftyp.byteLength + moov.byteLength + mdatHeader.byteLength + totalMdatPayload);
  let writePos = 0;
  out.set(ftyp, writePos);
  writePos += ftyp.byteLength;
  out.set(moov, writePos);
  writePos += moov.byteLength;
  out.set(mdatHeader, writePos);
  writePos += mdatHeader.byteLength;
  for (const sample of samples) {
    out.set(sample.data, writePos);
    writePos += sample.data.byteLength;
  }

  return out;
}

export { u16 };
