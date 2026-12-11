/**
 * PNG pictures made small for a page (data URLs), with Node's zlib only: 8-bit, non-interlaced
 * PNGs (the game's icons) are decoded, scaled down by area averaging to fit a square, and written
 * again; any other PNG is kept as it is.
 */
import { deflateSync, inflateSync } from 'node:zlib'

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array) {
  let c = 0xffffffff
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

interface Image {
  width: number
  height: number
  /** RGBA, 4 bytes a pixel */
  rgba: Uint8Array
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }

function paeth(a: number, b: number, c: number) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

function decode(png: Buffer): Image | undefined {
  if (!png.subarray(0, 8).equals(SIGNATURE)) return undefined
  let width = 0
  let height = 0
  let depth = 0
  let type = 0
  let interlace = 0
  let palette: Buffer | undefined
  let transparency: Buffer | undefined
  const data: Buffer[] = []
  for (let at = 8; at + 8 <= png.length; ) {
    const length = png.readUInt32BE(at)
    const kind = png.toString('latin1', at + 4, at + 8)
    const body = png.subarray(at + 8, at + 8 + length)
    if (kind === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      depth = body[8]
      type = body[9]
      interlace = body[12]
    } else if (kind === 'PLTE') palette = body
    else if (kind === 'tRNS') transparency = body
    else if (kind === 'IDAT') data.push(body)
    else if (kind === 'IEND') break
    at += 12 + length
  }
  const channels = CHANNELS[type]
  if (depth !== 8 || interlace !== 0 || !channels || !width || !height)
    return undefined
  if (type === 3 && !palette) return undefined
  const raw = inflateSync(Buffer.concat(data))
  const stride = width * channels
  if (raw.length < (stride + 1) * height) return undefined
  const pixels = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const row = y * stride
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? pixels[row + x - channels] : 0
      const b = y ? pixels[row - stride + x] : 0
      const c = y && x >= channels ? pixels[row - stride + x - channels] : 0
      const value = line[x]
      pixels[row + x] =
        (filter === 1
          ? value + a
          : filter === 2
            ? value + b
            : filter === 3
              ? value + ((a + b) >> 1)
              : filter === 4
                ? value + paeth(a, b, c)
                : value) & 0xff
    }
  }
  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const p = i * channels
    let r: number
    let g: number
    let b: number
    let a = 255
    if (type === 6)
      [r, g, b, a] = [pixels[p], pixels[p + 1], pixels[p + 2], pixels[p + 3]]
    else if (type === 2) [r, g, b] = [pixels[p], pixels[p + 1], pixels[p + 2]]
    else if (type === 4)
      [r, g, b, a] = [pixels[p], pixels[p], pixels[p], pixels[p + 1]]
    else if (type === 0) r = g = b = pixels[p]
    else {
      const index = pixels[p]
      ;[r, g, b] = [
        palette![index * 3],
        palette![index * 3 + 1],
        palette![index * 3 + 2],
      ]
      a =
        transparency && index < transparency.length ? transparency[index] : 255
    }
    rgba.set([r, g, b, a], i * 4)
  }
  return { width, height, rgba }
}

/** For each output pixel along one axis, the input pixels it covers and how much */
function coverage(from: number, to: number) {
  const ratio = from / to
  return Array.from({ length: to }, (_, i) => {
    const start = i * ratio
    const end = start + ratio
    const parts: [number, number][] = []
    for (let s = Math.floor(start); s < Math.min(from, Math.ceil(end)); s++) {
      const weight = Math.min(end, s + 1) - Math.max(start, s)
      if (weight > 0) parts.push([s, weight / ratio])
    }
    return parts
  })
}

/** Scaled down to fit a square of `size`, centred on transparency (premultiplied averaging) */
function scaleToFit({ width, height, rgba }: Image, size: number): Image {
  const scale = Math.min(1, size / width, size / height)
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  const columns = coverage(width, w)
  const rows = coverage(height, h)
  const across = new Float64Array(w * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < w; x++) {
      const out = (y * w + x) * 4
      for (const [s, weight] of columns[x]) {
        const p = (y * width + s) * 4
        const alpha = rgba[p + 3] / 255
        across[out] += rgba[p] * alpha * weight
        across[out + 1] += rgba[p + 1] * alpha * weight
        across[out + 2] += rgba[p + 2] * alpha * weight
        across[out + 3] += alpha * weight
      }
    }
  const out = new Uint8Array(size * size * 4)
  const left = Math.floor((size - w) / 2)
  const top = Math.floor((size - h) / 2)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (const [s, weight] of rows[y]) {
        const p = (s * w + x) * 4
        r += across[p] * weight
        g += across[p + 1] * weight
        b += across[p + 2] * weight
        a += across[p + 3] * weight
      }
      const o = ((top + y) * size + left + x) * 4
      if (a > 0) {
        out[o] = Math.round(Math.min(255, r / a))
        out[o + 1] = Math.round(Math.min(255, g / a))
        out[o + 2] = Math.round(Math.min(255, b / a))
        out[o + 3] = Math.round(Math.min(255, a * 255))
      }
    }
  return { width: size, height: size, rgba: out }
}

function chunk(kind: string, body: Uint8Array) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(body.length, 0)
  head.write(kind, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0)
  return Buffer.concat([head, body, crc])
}

function encode({ width, height, rgba }: Image) {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  const candidate = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const row = y * stride
    let bestFilter = 0
    let bestScore = Number.POSITIVE_INFINITY
    let best = new Uint8Array(stride)
    for (let filter = 0; filter <= 4; filter++) {
      let score = 0
      for (let x = 0; x < stride; x++) {
        const a = x >= 4 ? rgba[row + x - 4] : 0
        const b = y ? rgba[row - stride + x] : 0
        const c = y && x >= 4 ? rgba[row - stride + x - 4] : 0
        const predicted =
          filter === 1
            ? a
            : filter === 2
              ? b
              : filter === 3
                ? (a + b) >> 1
                : filter === 4
                  ? paeth(a, b, c)
                  : 0
        const value = (rgba[row + x] - predicted) & 0xff
        candidate[x] = value
        score += value < 128 ? value : 256 - value
      }
      if (score < bestScore) {
        bestScore = score
        bestFilter = filter
        best = candidate.slice()
      }
    }
    raw[y * (stride + 1)] = bestFilter
    raw.set(best, y * (stride + 1) + 1)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', new Uint8Array()),
  ])
}

/** A PNG made to fit `size` pixels, as a data URL (the PNG as it is when it cannot be read) */
export function smallPngUrl(png: Buffer, size: number) {
  const image = decode(png)
  const bytes = image ? encode(scaleToFit(image, size)) : png
  return `data:image/png;base64,${bytes.toString('base64')}`
}
