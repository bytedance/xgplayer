import { AudioTrack, type AudioSample } from '../../src/model'
import { FMP4Demuxer } from '../../src/mp4/fmp4-demuxer'
import { MP4Parser } from '../../src/mp4/mp4-parser'

const AUDIO_TRACK_ID = 2
const SAMPLE_SIZE = 4
const SAMPLE_DURATION = 1024
const SAMPLE_COUNT = 3

function uint32(...values: number[]) {
  return values.flatMap(value => [value >>> 24, value >>> 16, value >>> 8, value].map(byte => byte & 0xff))
}

function box(type: string, ...payloads: number[][]) {
  const payload = payloads.flat()
  return [...uint32(8 + payload.length), ...Array.from(type, char => char.charCodeAt(0)), ...payload]
}

type SampleTable = 'sizes' | 'durations' | 'none'

function createFragment(index: number, sampleTable: SampleTable = 'sizes') {
  const baseMediaDecodeTime = index * SAMPLE_COUNT * SAMPLE_DURATION
  const trunFlags = { sizes: 0x201, durations: 0x101, none: 0x1 }[sampleTable]
  const values = {
    sizes: Array<number>(SAMPLE_COUNT).fill(SAMPLE_SIZE),
    durations: Array<number>(SAMPLE_COUNT).fill(SAMPLE_DURATION),
    none: []
  }[sampleTable]
  const tfhd = sampleTable === 'sizes'
    ? uint32(0x8, AUDIO_TRACK_ID, SAMPLE_DURATION)
    : uint32(0x18, AUDIO_TRACK_ID, SAMPLE_DURATION, SAMPLE_SIZE)
  const createMoof = (dataOffset: number) => box('moof',
    box('traf',
      box('tfhd', tfhd),
      box('tfdt', uint32(0, baseMediaDecodeTime)),
      box('trun', uint32(trunFlags, SAMPLE_COUNT, dataOffset, ...values))
    )
  )
  const mdatHeaderSize = 8
  const moof = createMoof(createMoof(0).length + mdatHeaderSize)
  return new Uint8Array([...moof, ...box('mdat', Array<number>(SAMPLE_COUNT * SAMPLE_SIZE).fill(1))])
}

function createDemuxer() {
  const audioTrack = new AudioTrack()
  Object.assign(audioTrack, {
    id: AUDIO_TRACK_ID,
    codec: 'mp4a.40.2',
    sampleRate: 48000,
    channelCount: 2,
    config: [0x11, 0x90]
  })
  return new FMP4Demuxer(undefined, audioTrack, undefined)
}

describe('FMP4Demuxer', () => {
  const createFile = (sampleTable?: SampleTable) =>
    new Uint8Array([0, 1, 2].flatMap(index => Array.from(createFragment(index, sampleTable))))
  const file = createFile()
  const fragmentSize = file.byteLength / 3

  /** Demuxes the parts of the file and returns the index of every sample */
  function demuxParts(parts: Array<[start: number, end: number]>, data = file) {
    const demuxer = createDemuxer()
    return parts.map(([start, end]) => {
      const { audioTrack } = demuxer.demuxPart(data.subarray(start, end), start, {})
      return (audioTrack.samples as AudioSample[]).map(({ pts }) => pts / SAMPLE_DURATION)
    })
  }

  test('returns every sample once when the parts are whole fragments', () => {
    expect(demuxParts([
      [0, fragmentSize],
      [fragmentSize, fragmentSize * 2],
      [fragmentSize * 2, fragmentSize * 3]
    ])).toEqual([[0, 1, 2], [3, 4, 5], [6, 7, 8]])
  })

  test('returns every sample once for any split of the file', () => {
    const expected = [0, 1, 2, 3, 4, 5, 6, 7, 8]
    for (let split = 1; split < file.byteLength; split++) {
      expect(demuxParts([[0, split], [split, file.byteLength]]).flat()).toEqual(expected)
    }
  })

  test.each(['durations', 'none'] as const)('uses the default sample size when the sample table has %s', sampleTable => {
    const data = createFile(sampleTable)
    const expected = [0, 1, 2, 3, 4, 5, 6, 7, 8]
    for (let split = 1; split < data.byteLength; split++) {
      expect(demuxParts([[0, split], [split, data.byteLength]], data).flat()).toEqual(expected)
    }
  })

  test('marks the first sample of a fragment without a sample table as key frame', () => {
    const fragment = createFragment(0, 'none')
    const moof = MP4Parser.moof(MP4Parser.findBox(fragment, ['moof'])[0])
    expect(MP4Parser.moofToSamples(moof, undefined, undefined)).toMatchObject({
      [AUDIO_TRACK_ID]: [
        { pts: 0, size: SAMPLE_SIZE, keyframe: true },
        { pts: SAMPLE_DURATION, size: SAMPLE_SIZE, keyframe: false },
        { pts: SAMPLE_DURATION * 2, size: SAMPLE_SIZE, keyframe: false }
      ]
    })
  })

  test('finds the next fragment after one without samples', () => {
    const emptyMoof = new Uint8Array(box('moof', box('traf', box('tfhd', uint32(0x10000, AUDIO_TRACK_ID)))))
    const data = new Uint8Array([...emptyMoof, ...createFragment(0)])
    expect(demuxParts([[0, emptyMoof.length], [emptyMoof.length, data.length]], data)).toEqual([[], [0, 1, 2]])
  })

  test('returns every sample once after seeking back', () => {
    expect(demuxParts([
      [0, fragmentSize],
      [fragmentSize * 2, fragmentSize * 3],
      [0, fragmentSize],
      [fragmentSize, fragmentSize * 2]
    ])).toEqual([[0, 1, 2], [6, 7, 8], [0, 1, 2], [3, 4, 5]])
  })
})
