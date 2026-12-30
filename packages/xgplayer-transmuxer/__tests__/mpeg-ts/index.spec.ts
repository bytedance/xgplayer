import { TsDemuxer } from '../../src'
import { readMovie, trackSnapshotTest } from '../test-utils'

describe('TsDemuxer', () => {

  beforeAll(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  test('probe', () => {
    const data = new Uint8Array(500)
    data[0] = 0x47
    data[188] = 0x47
    data[188 * 2] = 0x47

    expect(TsDemuxer.probe(data)).toBe(true)

    data[188] = 0x46
    expect(TsDemuxer.probe(data)).toBe(false)
  })

  test('Not start with 0x47', () => {
    expect(() => {
      new TsDemuxer().demuxAndFix(new Uint8Array(Array(188).fill(1)))
    }).toThrow('TS packet did not start with 0x47')
  })

  test('ts-avc', () => {
    const [file, snap] = readMovie('ts-avc.ts')
    const demuxer = new TsDemuxer()
    const { videoTrack, audioTrack } = demuxer.demuxAndFix(file, true, false)

    trackSnapshotTest(snap, videoTrack, audioTrack)
  })

  test('ts-multi-sps', () => {
    const [file, snap] = readMovie('ts-multi-sps.ts')
    const demuxer = new TsDemuxer()
    const { videoTrack, audioTrack } = demuxer.demuxAndFix(file, true, false)
    trackSnapshotTest(snap, videoTrack, audioTrack)
  })

  describe('AAC frames in more than one PES packet', () => {
    const PAYLOAD_SIZE = 20
    const FRAME_SIZE = PAYLOAD_SIZE + 7
    const FRAME_DURATION = 1920 // 48 kHz
    const FRAME_COUNT = 6
    const PMT_PID = 0x100
    const AUDIO_PID = 0x101

    const createFrame = (value: number) => [
      0xff, 0xf1, 0x4c, 0x80, FRAME_SIZE >> 3, ((FRAME_SIZE & 7) << 5) | 0x1f, 0xfc,
      ...Array<number>(PAYLOAD_SIZE).fill(value)
    ]
    const createPacket = (pid: number, payload: number[]) => {
      const stuffing = 183 - payload.length
      return [
        0x47, 0x40 | (pid >> 8), pid & 0xff, 0x30,
        stuffing, ...(stuffing ? [0, ...Array<number>(stuffing - 1).fill(0xff)] : []),
        ...payload
      ]
    }
    const tables = [
      ...createPacket(0, [0, 0, 0xb0, 13, 0, 1, 0xc1, 0, 0, 0, 1, 0xe0 | (PMT_PID >> 8), PMT_PID & 0xff, 0, 0, 0, 0]),
      ...createPacket(PMT_PID, [
        0, 2, 0xb0, 18, 0, 1, 0xc1, 0, 0, 0xe0 | (AUDIO_PID >> 8), AUDIO_PID & 0xff, 0xf0, 0,
        0x0f, 0xe0 | (AUDIO_PID >> 8), AUDIO_PID & 0xff, 0xf0, 0, 0, 0, 0, 0
      ])
    ]
    const frames = Array.from({ length: FRAME_COUNT }, (_, index) => createFrame(index + 1)).flat()

    /** The pts is the time of the first frame that starts in the packet, as in ISO/IEC 13818-1 */
    const createPes = (start: number, end: number, { ptsOffset = 0, stray = [] as number[] } = {}) => {
      const firstFrame = Math.ceil(start / FRAME_SIZE)
      const hasPts = firstFrame * FRAME_SIZE < end
      const pts = firstFrame * FRAME_DURATION + ptsOffset
      const header = hasPts
        ? [0x80, 0x80, 5, 0x21, 0, 1, (pts >> 7) & 0xff, ((pts << 1) & 0xff) | 1]
        : [0x80, 0, 0]
      const data = [...frames.slice(start, end), ...stray]
      return createPacket(AUDIO_PID, [0, 0, 1, 0xc0, 0, header.length + data.length, ...header, ...data])
    }
    const demux = (demuxer: TsDemuxer, packets: number[], contiguous = true) => {
      const { audioTrack } = demuxer.demux(new Uint8Array(packets), false, contiguous)
      expect(audioTrack.sampleRate).toBe(48000)
      return audioTrack.samples.map(({ pts, data }) => [data[0], data.length, pts / FRAME_DURATION])
    }
    const allFrames = Array.from({ length: FRAME_COUNT }, (_, index) => [index + 1, PAYLOAD_SIZE, index])

    test('keeps every frame, wherever it is split', () => {
      for (let size = 7; size <= FRAME_SIZE * 3; size++) {
        const packets = [...tables]
        for (let start = 0; start < frames.length; start += size) {
          packets.push(...createPes(start, Math.min(start + size, frames.length)))
        }
        expect(demux(new TsDemuxer(), packets)).toEqual(allFrames)
      }
    })

    test('keeps a frame that is split between two segments', () => {
      const demuxer = new TsDemuxer()
      const split = FRAME_SIZE * 2 + 10
      const samples = demux(demuxer, [...tables, ...createPes(0, split)])
      samples.push(...demux(demuxer, createPes(split, frames.length)))
      expect(samples).toEqual(allFrames)
    })

    test('drops the frame when its end is lost', () => {
      const split = FRAME_SIZE * 2 + 10
      const packets = [...tables, ...createPes(0, split), ...createPes(FRAME_SIZE * 4, frames.length)]
      expect(demux(new TsDemuxer(), packets)).toEqual([...allFrames.slice(0, 2), ...allFrames.slice(4)])
    })

    test('does not shift the time after a stray 0xff at the end of a packet', () => {
      const split = FRAME_SIZE * 2
      const packets = [...tables, ...createPes(0, split, { stray: [0xff] }), ...createPes(split, frames.length)]
      expect(demux(new TsDemuxer(), packets)).toEqual(allFrames)
    })

    test('keeps the time of the split frame when the next packet has another offset', () => {
      const split = FRAME_SIZE * 2 + 10
      const ptsOffset = FRAME_DURATION / 8
      const packets = [...tables, ...createPes(0, split), ...createPes(split, frames.length, { ptsOffset })]
      expect(demux(new TsDemuxer(), packets)).toEqual(
        allFrames.map(([value, size, time]) => [value, size, time > 2 ? time + 1 / 8 : time])
      )
    })

    test('does not join frames after a seek', () => {
      const demuxer = new TsDemuxer()
      const split = FRAME_SIZE * 2 + 10
      demux(demuxer, [...tables, ...createPes(0, split)])
      expect(demux(demuxer, createPes(split, frames.length), false).slice(-3)).toEqual(allFrames.slice(3))
    })
  })

  test('find the program behind the network entry of the PAT', () => {
    const [file, snap] = readMovie('ts-avc.ts')
    const withNetworkEntry = file.slice()
    for (let i = 0; i < file.length; i += 188) {
      if (((file[i + 1] & 0x1f) << 8) | file[i + 2]) continue
      const section = i + 5 + file[i + 4]
      const program = file.slice(section + 8, section + 12)
      withNetworkEntry[section + 2] += 4
      withNetworkEntry.set([0x00, 0x00, 0xe0, 0x10], section + 8)
      withNetworkEntry.set(program, section + 12)
    }

    const { videoTrack, audioTrack } = new TsDemuxer().demuxAndFix(
      withNetworkEntry,
      true,
      false
    )

    trackSnapshotTest(snap, videoTrack, audioTrack)
  })

  test.each(['video', 'audio'] as const)('skip only the damaged %s PES', type => {
    const [file] = readMovie('ts-avc.ts')
    const good = new TsDemuxer().demux(file, true, false)
    const goodTracks = { video: good.videoTrack, audio: good.audioTrack }
    const pesStarts: number[] = []
    for (let i = 0; i < file.length; i += 188) {
      const pid = ((file[i + 1] & 0x1f) << 8) | file[i + 2]
      if (file[i + 1] & 0x40 && pid === goodTracks[type].pid) pesStarts.push(i)
    }
    const packet = pesStarts[1]
    const hasAdaptationField = !!(file[packet + 3] & 0x20)
    const payload = packet + 4 + (hasAdaptationField ? file[packet + 4] + 1 : 0)
    const damagedFile = file.slice()
    damagedFile[payload + 2] = 0xff // breaks the start code of the PES

    const damaged = new TsDemuxer().demux(damagedFile, true, false)
    const damagedTracks = { video: damaged.videoTrack, audio: damaged.audioTrack }
    const other = type === 'video' ? 'audio' : 'video'
    const goodPts = goodTracks[type].samples.map(({ pts }) => pts)
    const damagedPts = damagedTracks[type].samples.map(({ pts }) => pts)

    expect(pesStarts.length).toBeGreaterThan(3)
    expect(damagedPts.length).toBeLessThan(goodPts.length)
    expect(damagedPts[damagedPts.length - 1]).toBe(goodPts[goodPts.length - 1])
    expect(damagedTracks[other].samples).toHaveLength(goodTracks[other].samples.length)
  })

  test('keep the other frames of an audio PES with a lost packet', () => {
    const [file] = readMovie('ts-avc.ts')
    const good = new TsDemuxer().demux(file, true, false)
    const audioPackets: number[] = []
    for (let i = 0; i < file.length; i += 188) {
      const pid = ((file[i + 1] & 0x1f) << 8) | file[i + 2]
      if (pid === good.audioTrack.pid) audioPackets.push(i)
    }
    const lostPacket = audioPackets.find((packet, i) => i > 1 && !(file[packet + 1] & 0x40))!
    const damagedFile = new Uint8Array(file.length - 188)
    damagedFile.set(file.subarray(0, lostPacket))
    damagedFile.set(file.subarray(lostPacket + 188), lostPacket)

    const { audioTrack } = new TsDemuxer().demux(damagedFile, true, false)

    expect(audioTrack.samples.length).toBeGreaterThanOrEqual(good.audioTrack.samples.length - 2)
  })

  test('ts-hevc', () => {
    const [file, snap] = readMovie('ts-hevc.ts')
    const demuxer = new TsDemuxer()
    const { videoTrack, audioTrack } = demuxer.demuxAndFix(file)

    trackSnapshotTest(snap, videoTrack, audioTrack)
  })

  test('keep a repeated HEVC segment decodable without mutating the TS input', () => {
    const [file, snap] = readMovie('ts-hevc.ts')
    const original = file.slice()
    const demuxer = new TsDemuxer(null, null, null, {
      fixHevcDiscontinuity: true
    })

    demuxer.demuxAndFix(file, false, true)
    const videoEnd = demuxer.videoTrack.firstDts! + demuxer.videoTrack.samplesDuration
    const { videoTrack, audioTrack } = demuxer.demuxAndFix(file, false, true)

    expect(videoTrack.samples).toHaveLength(snap.videoFrameCount!)
    expect(audioTrack.samples).toHaveLength(snap.audioFrameCount!)
    expect(videoTrack.firstDts).toBe(videoEnd)
    expect(file).toEqual(original)
  })

  test('keep a duplicated HEVC segment after a non-contiguous load', () => {
    const [file, snap] = readMovie('ts-hevc.ts')
    const demuxer = new TsDemuxer(null, null, null, {
      fixHevcDiscontinuity: true
    })

    demuxer.demuxAndFix(file, false, true)
    const { videoTrack, audioTrack } = demuxer.demuxAndFix(file, true, false)

    expect(videoTrack.samples).toHaveLength(snap.videoFrameCount!)
    expect(audioTrack.samples).toHaveLength(snap.audioFrameCount!)
  })

})
