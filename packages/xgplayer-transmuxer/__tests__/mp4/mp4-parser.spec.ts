import { registerVideoCodec, unregisterVideoCodec } from '../../src/codec'
import { VideoTrack } from '../../src/model'
import { getAudioSampleRate, MP4Parser } from '../../src/mp4/mp4-parser'

function mp4Box(type: string, payload: Uint8Array) {
  const data = new Uint8Array(8 + payload.length)
  data[0] = (data.length >>> 24) & 0xff
  data[1] = (data.length >>> 16) & 0xff
  data[2] = (data.length >>> 8) & 0xff
  data[3] = data.length & 0xff
  for (let i = 0; i < 4; i++) {
    data[4 + i] = type.charCodeAt(i)
  }
  data.set(payload, 8)
  return {
    start: 0,
    size: data.length,
    headerSize: 8,
    type,
    data
  }
}

function videoMoov(entries: Array<Record<string, unknown>>) {
  return {
    mvhd: {
      duration: 1000,
      timescale: 1000
    },
    trak: [{
      tkhd: {
        trackId: 1,
        duration: 1000
      },
      mdia: {
        hdlr: {
          handlerType: 'vide'
        },
        mdhd: {
          duration: 90000,
          timescale: 90000
        },
        minf: {
          stbl: {
            stsd: {
              entries
            }
          }
        }
      }
    }]
  }
}

describe('MP4Parser', () => {
  afterEach(() => {
    unregisterVideoCodec('missing-apply-codec')
  })

  test('throws a clear error when video stsd has no parsed entry', () => {
    expect(() => {
      MP4Parser.moovToTrack(videoMoov([]), new VideoTrack())
    }).toThrow('unknown video stsd entry')
  })

  test('throws a clear error when registered video codec cannot apply track config', () => {
    registerVideoCodec({
      id: 'missing-apply-codec',
      kind: 'video',
      sampleEntries: ['mpla'],
      configBoxes: ['mplC']
    })

    expect(() => {
      MP4Parser.moovToTrack(videoMoov([{
        type: 'mpla',
        width: 1920,
        height: 1080,
        vvcC: {
          data: new Uint8Array()
        }
      }]), new VideoTrack())
    }).toThrow('video codec parser is not registered: mpla')
  })

  test('parses AV1 ICC color profile payload', () => {
    const parsed = MP4Parser.colr(mp4Box('colr', new Uint8Array([
      0x72, 0x49, 0x43, 0x43,
      0x01, 0x02, 0x03
    ]))) as unknown as { colorType: string; iccProfile: Uint8Array }

    expect(parsed.colorType).toBe('rICC')
    expect(Array.from(parsed.iccProfile)).toEqual([1, 2, 3])
  })

  test('parses nclc color parameters without full-range flag', () => {
    const parsed = MP4Parser.colr(mp4Box('colr', new Uint8Array([
      0x6e, 0x63, 0x6c, 0x63,
      0x00, 0x01,
      0x00, 0x0d,
      0x00, 0x06
    ]))) as unknown as {
      colorType: string
      colorPrimaries: number
      transferCharacteristics: number
      matrixCoefficients: number
      fullRangeFlag?: number
    }

    expect(parsed.colorType).toBe('nclc')
    expect(parsed.colorPrimaries).toBe(1)
    expect(parsed.transferCharacteristics).toBe(13)
    expect(parsed.matrixCoefficients).toBe(6)
    expect(parsed.fullRangeFlag).toBeUndefined()
  })

  test('uses AV1 profile when deriving 12-bit codec strings', () => {
    const parsed = MP4Parser.av1C(mp4Box('av1C', new Uint8Array([
      0x81,
      0x48,
      0x6c,
      0x00
    ]))) as unknown as { codec: string }

    expect(parsed.codec).toBe('av01.2.08M.12')
  })

  test('reads every parameter set of an avcC box', () => {
    const parsed = MP4Parser.avcC(mp4Box('avcC', new Uint8Array([
      0x01, 0x64, 0x00, 0x1f, 0xff,
      0xe2, 0x00, 0x02, 0x67, 0x01, 0x00, 0x03, 0x67, 0x02, 0x03,
      0x03, 0x00, 0x02, 0x68, 0x01, 0x00, 0x03, 0x68, 0x02, 0x03, 0x00, 0x02, 0x68, 0x04
    ]))) as unknown as { sps: Uint8Array[]; pps: Uint8Array[] }

    expect(parsed.sps.map(unit => Array.from(unit))).toEqual([
      [0x67, 0x01],
      [0x67, 0x02, 0x03]
    ])
    expect(parsed.pps.map(unit => Array.from(unit))).toEqual([
      [0x68, 0x01],
      [0x68, 0x02, 0x03],
      [0x68, 0x04]
    ])
  })

  test('falls back to zero for mp4a entries without sample rate data', () => {
    expect(getAudioSampleRate({
      type: 'mp4a',
      sampleRate: 0
    })).toBe(0)
  })
})
