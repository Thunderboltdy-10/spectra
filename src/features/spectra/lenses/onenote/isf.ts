/**
 * Ink Serialized Format: the binary OneNote stores each pen stroke in.
 *
 * The read path follows the published ISF specification and the reader in
 * dotnet/wpf (`System.Windows.Ink.InkSerializedFormat`, MIT licence): tagged
 * blocks with multi-byte encoded sizes, drawing attributes, stroke
 * descriptors, transforms and packet data compressed by bit packing or the
 * adaptive Huffman codec, optionally under a delta-delta transform. Unknown
 * blocks are skipped by their size, so a stroke always decodes to its points
 * even when it carries properties Spectra does not use.
 *
 * The write path emits the simplest stream OneNote reads: one drawing
 * attributes block, one stroke descriptor, absolute HIMETRIC coordinates and
 * packets in the same Huffman code OneNote writes. One stroke per stream, as OneNote writes its own.
 */

export class IsfError extends Error {
  code = "ONENOTE_INK_INVALID";
}

const TAG = {
  INK_SPACE_RECT: 0, GUID_TABLE: 1, DRAW_ATTRS_TABLE: 2, DRAW_ATTRS_BLOCK: 3, STROKE_DESC_TABLE: 4,
  STROKE_DESC_BLOCK: 5, BUTTONS: 6, NO_X: 7, NO_Y: 8, DIDX: 9, STROKE: 10, STROKE_PROPERTY_LIST: 11,
  POINT_PROPERTY: 12, SIDX: 13, COMPRESSION_HEADER: 14, TRANSFORM_TABLE: 15, TRANSFORM: 16,
  TRANSFORM_ISOTROPIC_SCALE: 17, TRANSFORM_ANISOTROPIC_SCALE: 18, TRANSFORM_ROTATE: 19,
  TRANSFORM_TRANSLATE: 20, TRANSFORM_SCALE_AND_TRANSLATE: 21, TRANSFORM_QUAD: 22, TIDX: 23,
  METRIC_TABLE: 24, METRIC_BLOCK: 25, MIDX: 26, MANTISSA: 27, PERSISTENT_FORMAT: 28,
  HIMETRIC_SIZE: 29, STROKE_IDS: 30, EXTENDED_TRANSFORM_TABLE: 31,
} as const;

const GUID = {
  X: 50, Y: 51, Z: 52, PACKET_STATUS: 53, TIMER_TICK: 54, SERIAL_NUMBER: 55, NORMAL_PRESSURE: 56,
  COLORREF: 68, PEN_WIDTH: 69, PEN_HEIGHT: 70, PEN_TIP: 71, DRAWING_FLAGS: 72, TRANSPARENCY: 80,
  CURVE_FITTING_ERROR: 81, ROP: 87,
} as const;
/** Custom GUIDs from the stream's GUID table are numbered from here. */
const FIRST_CUSTOM_GUID = 100;
const MASK_PEN = 9;

export type InkTool = "pen" | "highlighter";
export type InkAttributes = {
  /** `#rrggbb`. */
  color: string;
  /** HIMETRIC. */
  width: number;
  height: number;
  tip: "ball" | "rectangle";
  /** 0 opaque to 255 invisible. */
  transparency: number;
  highlighter: boolean;
  fitToCurve: boolean;
  ignorePressure: boolean;
};
export type IsfStroke = {
  /** HIMETRIC, absolute page coordinates after the stream's transform. */
  x: Float64Array;
  y: Float64Array;
  /** Normal pressure scaled to 0..1, when the stroke carries it. */
  pressure?: Float32Array;
  attrs: InkAttributes;
};

const DEFAULT_ATTRS: InkAttributes = {
  // ISF's own default ink colour, as decoded data.
  // eslint-disable-next-line spectra/no-raw-hex-in-styles
  color: "#000000", width: 53, height: 53, tip: "ball", transparency: 0,
  highlighter: false, fitToCurve: false, ignorePressure: false,
};

class Reader {
  at: number;
  constructor(readonly bytes: Uint8Array, start = 0, readonly end = bytes.length) {
    this.at = start;
  }
  get done() {
    return this.at >= this.end;
  }
  byte() {
    if (this.at >= this.end) throw new IsfError("ink stream ended early");
    return this.bytes[this.at++]!;
  }
  /** Multi-byte encoded unsigned integer (7 bits per byte, low first). */
  uint() {
    let value = 0;
    let shift = 0;
    for (;;) {
      const byte = this.byte();
      value += (byte & 0x7f) * 2 ** shift;
      if (!(byte & 0x80)) return value;
      shift += 7;
      if (shift > 63) throw new IsfError("ink integer too long");
    }
  }
  /** Signed: the low bit is the sign. */
  sint() {
    const value = this.uint();
    const magnitude = Math.floor(value / 2);
    return value % 2 ? -magnitude : magnitude;
  }
  float() {
    if (this.at + 4 > this.end) throw new IsfError("ink stream ended early");
    const value = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.at, 4).getFloat32(0, true);
    this.at += 4;
    return value;
  }
  skip(count: number) {
    if (this.at + count > this.end) throw new IsfError("ink block overruns the stream");
    this.at += count;
  }
  sub(size: number) {
    if (this.at + size > this.end) throw new IsfError("ink block overruns the stream");
    const reader = new Reader(this.bytes, this.at, this.at + size);
    this.at += size;
    return reader;
  }
}

class BitReader {
  private bit = 0;
  constructor(private readonly bytes: Uint8Array, private at: number, private readonly end: number) {}
  get offset() {
    return this.at + (this.bit ? 1 : 0);
  }
  readBit() {
    if (this.at >= this.end) throw new IsfError("ink packets ended early");
    const value = (this.bytes[this.at]! >> (7 - this.bit)) & 1;
    this.bit += 1;
    if (this.bit === 8) {
      this.bit = 0;
      this.at += 1;
    }
    return value;
  }
  read(count: number) {
    let value = 0;
    for (let index = 0; index < count; index += 1) value = value * 2 + this.readBit();
    return value;
  }
}

/** Bit-amount tables of the adaptive Huffman codec, by index. */
const HUFFMAN_BITS = [
  [0, 1, 2, 4, 6, 8, 12, 16, 24, 32],
  [0, 1, 1, 2, 4, 8, 12, 16, 24, 32],
  [0, 1, 1, 1, 2, 4, 8, 14, 22, 32],
  [0, 2, 2, 3, 5, 8, 12, 16, 24, 32],
  [0, 3, 4, 5, 8, 12, 16, 24, 32],
  [0, 4, 6, 8, 12, 16, 24, 32],
  [0, 6, 8, 12, 16, 24, 32],
  [0, 7, 8, 12, 16, 24, 32],
];

function huffmanMins(bits: number[]) {
  const mins = [0];
  let lower = 1;
  for (let index = 1; index < bits.length; index += 1) {
    mins.push(lower);
    lower += 2 ** (bits[index]! - 1);
  }
  return mins;
}
const HUFFMAN_MINS = HUFFMAN_BITS.map(huffmanMins);

function undoDeltaDelta(values: number[]) {
  let previous = 0;
  let beforePrevious = 0;
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index]! + 2 * previous - beforePrevious;
    beforePrevious = previous;
    previous = value;
    values[index] = value;
  }
}

/** One compressed packet property: `count` integers starting at `reader.at`. */
function readPackets(reader: Reader, count: number): number[] {
  const header = reader.byte();
  const values: number[] = [];
  if ((header & 0xc0) === 0x80) {
    const index = header & 0x1f;
    const bits = HUFFMAN_BITS[index];
    const mins = HUFFMAN_MINS[index];
    if (!bits || !mins) throw new IsfError(`unknown ink codec table ${index}`);
    const bitReader = new BitReader(reader.bytes, reader.at, reader.end);
    for (let item = 0; item < count; item += 1) {
      let prefix = 0;
      while (bitReader.readBit()) {
        prefix += 1;
        if (prefix >= bits.length) throw new IsfError("ink value too large");
      }
      if (prefix === 0) {
        values.push(0);
        continue;
      }
      const raw = bitReader.read(bits[prefix]!);
      const magnitude = Math.floor(raw / 2) + mins[prefix]!;
      values.push(raw % 2 ? -magnitude : magnitude);
    }
    reader.at = bitReader.offset;
    // Measured on OneNote's own strokes: bit 0x20 clear means delta-delta.
    if (!(header & 0x20)) undoDeltaDelta(values);
    return values;
  }
  if ((header & 0xc0) === 0x00) {
    const width = header & 0x1f;
    const bitReader = new BitReader(reader.bytes, reader.at, reader.end);
    for (let item = 0; item < count; item += 1) {
      if (!width) {
        values.push(0);
        continue;
      }
      const raw = bitReader.read(width);
      values.push(raw >= 2 ** (width - 1) ? raw - 2 ** width : raw);
    }
    reader.at = bitReader.offset;
    if (!(header & 0x20)) undoDeltaDelta(values);
    return values;
  }
  throw new IsfError(`unsupported ink compression ${header.toString(16)}`);
}

type Transform = [number, number, number, number, number, number];
const IDENTITY: Transform = [1, 0, 0, 1, 0, 0];

function readTransform(reader: Reader, tag: number): Transform {
  switch (tag) {
    case TAG.TRANSFORM: {
      const m11 = reader.float(), m12 = reader.float(), m21 = reader.float(), m22 = reader.float(), dx = reader.float(), dy = reader.float();
      return [m11, m12, m21, m22, dx, dy];
    }
    case TAG.TRANSFORM_ISOTROPIC_SCALE: {
      const scale = reader.float();
      return [scale, 0, 0, scale, 0, 0];
    }
    case TAG.TRANSFORM_ANISOTROPIC_SCALE: {
      const sx = reader.float(), sy = reader.float();
      return [sx, 0, 0, sy, 0, 0];
    }
    case TAG.TRANSFORM_ROTATE: {
      const radians = (reader.uint() / 100) * (Math.PI / 180);
      return [Math.cos(radians), Math.sin(radians), -Math.sin(radians), Math.cos(radians), 0, 0];
    }
    case TAG.TRANSFORM_TRANSLATE: {
      const dx = reader.float(), dy = reader.float();
      return [1, 0, 0, 1, dx, dy];
    }
    case TAG.TRANSFORM_SCALE_AND_TRANSLATE: {
      const sx = reader.float(), sy = reader.float(), dx = reader.float(), dy = reader.float();
      return [sx, 0, 0, sy, dx, dy];
    }
    default:
      throw new IsfError(`unsupported ink transform ${tag}`);
  }
}

function colorFromRef(value: number) {
  const red = value & 0xff, green = (value >> 8) & 0xff, blue = (value >> 16) & 0xff;
  return `#${[red, green, blue].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

/** Custom properties carry their size, then one type byte, then the data. */
function skipCustom(reader: Reader) {
  reader.skip(reader.uint() + 1);
}

function readDrawingAttributes(reader: Reader): InkAttributes {
  const attrs = { ...DEFAULT_ATTRS };
  let rop = 0;
  while (!reader.done) {
    const tag = reader.uint();
    switch (tag) {
      case GUID.COLORREF: attrs.color = colorFromRef(reader.uint()); break;
      case GUID.PEN_WIDTH: attrs.width = reader.uint(); break;
      case GUID.PEN_HEIGHT: attrs.height = reader.uint(); break;
      case GUID.PEN_TIP: attrs.tip = reader.uint() === 1 ? "rectangle" : "ball"; break;
      case GUID.DRAWING_FLAGS: {
        const flags = reader.uint();
        attrs.fitToCurve = Boolean(flags & 0x1);
        attrs.ignorePressure = Boolean(flags & 0x4);
        break;
      }
      case GUID.TRANSPARENCY: attrs.transparency = reader.uint(); break;
      case GUID.CURVE_FITTING_ERROR: reader.uint(); break;
      case GUID.ROP: {
        // A raster operation is stored as raw bytes after its size.
        const size = reader.uint();
        const block = reader.sub(size + 1);
        block.byte();
        rop = block.done ? 0 : block.byte();
        break;
      }
      case 67: // pen style: a sized structure
        skipCustom(reader);
        break;
      case TAG.MANTISSA:
        // The fraction of the width or height just read: its size, a type
        // byte, then the value. Spectra keeps whole HIMETRIC units.
        skipCustom(reader);
        break;
      default:
        if (tag >= FIRST_CUSTOM_GUID || tag > 50) skipCustom(reader);
        else reader.uint();
    }
  }
  // A highlighter is a mask-pen raster operation, or (as Spectra and some
  // pens write it) a translucent rectangular tip.
  attrs.highlighter = rop === MASK_PEN || (attrs.tip === "rectangle" && attrs.transparency > 0);
  return attrs;
}

/** The packet properties of a stroke descriptor, X and Y first. */
function readDescriptor(reader: Reader): number[] {
  const properties = [GUID.X, GUID.Y] as number[];
  while (!reader.done) {
    const tag = reader.uint();
    if (tag === TAG.NO_X) properties.splice(properties.indexOf(GUID.X), 1);
    else if (tag === TAG.NO_Y) properties.splice(properties.indexOf(GUID.Y), 1);
    else if (tag === TAG.BUTTONS) {
      const count = reader.uint();
      for (let index = 0; index < count; index += 1) reader.uint();
      properties.push(-1);
    } else if (tag === TAG.STROKE_PROPERTY_LIST) {
      while (!reader.done) reader.uint();
    } else properties.push(tag);
  }
  return properties;
}

function apply(transform: Transform, x: number, y: number): [number, number] {
  return [transform[0] * x + transform[2] * y + transform[4], transform[1] * x + transform[3] * y + transform[5]];
}

/** Decode every stroke in one ISF stream. */
export function decodeIsf(bytes: Uint8Array): IsfStroke[] {
  const top = new Reader(bytes);
  if (top.uint() !== 0) throw new IsfError("not an ink stream");
  const size = top.uint();
  const reader = top.sub(Math.min(size, top.end - top.at));
  const drawingAttributes: InkAttributes[] = [];
  const descriptors: number[][] = [];
  const transforms: Transform[] = [];
  let attrsIndex = 0, descriptorIndex = 0, transformIndex = 0;
  const strokes: IsfStroke[] = [];
  while (!reader.done) {
    const tag = reader.uint();
    switch (tag) {
      case TAG.GUID_TABLE:
      case TAG.METRIC_TABLE:
      case TAG.METRIC_BLOCK:
      case TAG.PERSISTENT_FORMAT:
      case TAG.HIMETRIC_SIZE:
      case TAG.STROKE_IDS:
      case TAG.COMPRESSION_HEADER:
      case TAG.MANTISSA:
      case TAG.EXTENDED_TRANSFORM_TABLE:
        reader.skip(reader.uint());
        break;
      case TAG.INK_SPACE_RECT:
        for (let index = 0; index < 4; index += 1) reader.sint();
        break;
      case TAG.DRAW_ATTRS_BLOCK:
        drawingAttributes.push(readDrawingAttributes(reader.sub(reader.uint())));
        break;
      case TAG.DRAW_ATTRS_TABLE: {
        const table = reader.sub(reader.uint());
        while (!table.done) drawingAttributes.push(readDrawingAttributes(table.sub(table.uint())));
        break;
      }
      case TAG.STROKE_DESC_BLOCK:
        descriptors.push(readDescriptor(reader.sub(reader.uint())));
        break;
      case TAG.STROKE_DESC_TABLE: {
        const table = reader.sub(reader.uint());
        while (!table.done) descriptors.push(readDescriptor(table.sub(table.uint())));
        break;
      }
      case TAG.TRANSFORM_TABLE: {
        const table = reader.sub(reader.uint());
        while (!table.done) transforms.push(readTransform(table, table.uint()));
        break;
      }
      case TAG.TRANSFORM:
      case TAG.TRANSFORM_ISOTROPIC_SCALE:
      case TAG.TRANSFORM_ANISOTROPIC_SCALE:
      case TAG.TRANSFORM_ROTATE:
      case TAG.TRANSFORM_TRANSLATE:
      case TAG.TRANSFORM_SCALE_AND_TRANSLATE:
        transforms.push(readTransform(reader, tag));
        break;
      case TAG.DIDX: attrsIndex = reader.uint(); break;
      case TAG.SIDX: descriptorIndex = reader.uint(); break;
      case TAG.TIDX: transformIndex = reader.uint(); break;
      case TAG.MIDX: reader.uint(); break;
      case TAG.STROKE: {
        const block = reader.sub(reader.uint());
        const count = block.uint();
        const properties = descriptors[descriptorIndex] ?? [GUID.X, GUID.Y];
        const columns = new Map<number, number[]>();
        for (const property of properties) {
          if (property === -1) break; // button data follows; nothing Spectra reads
          columns.set(property, readPackets(block, count));
        }
        const transform = transforms[transformIndex] ?? IDENTITY;
        const xs = columns.get(GUID.X) ?? [];
        const ys = columns.get(GUID.Y) ?? [];
        const x = new Float64Array(count), y = new Float64Array(count);
        for (let index = 0; index < count; index += 1) {
          const [px, py] = apply(transform, xs[index] ?? 0, ys[index] ?? 0);
          x[index] = px;
          y[index] = py;
        }
        const raw = columns.get(GUID.NORMAL_PRESSURE);
        let pressure: Float32Array | undefined;
        if (raw && raw.length) {
          const max = Math.max(1, ...raw);
          // OneNote's pressure axis tops out at 1023 or 32767 depending on the pen.
          const scale = max > 1023 ? 32767 : max > 255 ? 1023 : 255;
          pressure = Float32Array.from(raw, (value) => Math.max(0, Math.min(1, value / scale)));
        }
        strokes.push({ x, y, ...(pressure ? { pressure } : {}), attrs: drawingAttributes[attrsIndex] ?? DEFAULT_ATTRS });
        break;
      }
      default:
        if (tag >= FIRST_CUSTOM_GUID) skipCustom(reader);
        else throw new IsfError(`unknown ink block ${tag}`);
    }
  }
  return strokes;
}

// ---- writing ----

class Writer {
  bytes: number[] = [];
  uint(value: number) {
    let rest = Math.max(0, Math.floor(value));
    do {
      let byte = rest % 128;
      rest = Math.floor(rest / 128);
      if (rest) byte |= 0x80;
      this.bytes.push(byte);
    } while (rest);
  }
  block(tag: number, body: number[]) {
    this.uint(tag);
    this.uint(body.length);
    this.bytes.push(...body);
  }
}

/** The table OneNote itself writes coordinates with. */
const WRITE_TABLE = 4;

/** Delta-delta, then the adaptive Huffman code: the encoding OneNote reads back. */
function packHuffman(values: number[]): number[] {
  const bits = HUFFMAN_BITS[WRITE_TABLE]!;
  const mins = HUFFMAN_MINS[WRITE_TABLE]!;
  const out = [0x80 | WRITE_TABLE];
  let current = 0, filled = 0;
  const push = (bit: number) => {
    current = (current << 1) | bit;
    filled += 1;
    if (filled === 8) {
      out.push(current);
      current = 0;
      filled = 0;
    }
  };
  let previous = 0, beforePrevious = 0;
  for (const value of values) {
    const delta = value - 2 * previous + beforePrevious;
    beforePrevious = previous;
    previous = value;
    if (delta === 0) {
      push(0);
      continue;
    }
    const magnitude = Math.abs(delta);
    let prefix = 1;
    while (prefix < bits.length && magnitude >= mins[prefix]! + 2 ** (bits[prefix]! - 1)) prefix += 1;
    if (prefix >= bits.length) throw new IsfError("ink coordinate out of range");
    for (let index = 0; index < prefix; index += 1) push(1);
    push(0);
    const raw = (magnitude - mins[prefix]!) * 2 + (delta < 0 ? 1 : 0);
    for (let bit = bits[prefix]! - 1; bit >= 0; bit -= 1) push(Math.floor(raw / 2 ** bit) % 2);
  }
  if (filled) out.push(current << (8 - filled));
  return out;
}

export type IsfInput = {
  /** HIMETRIC, absolute page coordinates. */
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  /** 0..1 per point. */
  pressure?: ArrayLike<number>;
  color: string;
  /** HIMETRIC. */
  width: number;
  highlighter?: boolean;
};

/** One stroke as a stand-alone ISF stream. */
export function encodeIsf(stroke: IsfInput): Uint8Array {
  const count = stroke.x.length;
  if (!count || stroke.y.length !== count) throw new IsfError("a stroke needs points");
  const rgb = /^#([0-9a-f]{6})$/i.exec(stroke.color)?.[1] ?? "000000";
  const colorRef = Number.parseInt(rgb.slice(4, 6) + rgb.slice(2, 4) + rgb.slice(0, 2), 16);
  const attrs = new Writer();
  attrs.uint(GUID.COLORREF); attrs.uint(colorRef);
  attrs.uint(GUID.PEN_WIDTH); attrs.uint(Math.max(1, Math.round(stroke.width)));
  attrs.uint(GUID.PEN_HEIGHT); attrs.uint(Math.max(1, Math.round(stroke.width)));
  if (stroke.highlighter) {
    attrs.uint(GUID.PEN_TIP); attrs.uint(1);
    attrs.uint(GUID.TRANSPARENCY); attrs.uint(128);
  }
  const hasPressure = Boolean(stroke.pressure && stroke.pressure.length === count) && !stroke.highlighter;
  const body = new Writer();
  body.block(TAG.DRAW_ATTRS_BLOCK, attrs.bytes);
  if (hasPressure) {
    const descriptor = new Writer();
    descriptor.uint(GUID.NORMAL_PRESSURE);
    body.block(TAG.STROKE_DESC_BLOCK, descriptor.bytes);
  }
  const packets = new Writer();
  packets.uint(count);
  const column = (values: ArrayLike<number>) => Array.from(values, (value) => Math.round(value));
  packets.bytes.push(...packHuffman(column(stroke.x)), ...packHuffman(column(stroke.y)));
  if (hasPressure) packets.bytes.push(...packHuffman(Array.from(stroke.pressure!, (value) => Math.round(Math.max(0, Math.min(1, value)) * 1023))));
  body.block(TAG.STROKE, packets.bytes);
  const out = new Writer();
  out.uint(0);
  out.uint(body.bytes.length);
  out.bytes.push(...body.bytes);
  return Uint8Array.from(out.bytes);
}

/** HIMETRIC (0.01 mm) per point. */
export const HIMETRIC_PER_POINT = 2540 / 72;
