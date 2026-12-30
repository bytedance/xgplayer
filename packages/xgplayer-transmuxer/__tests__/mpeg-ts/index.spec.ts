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
