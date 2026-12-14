import fs from 'fs'
import path from 'path'
import type { AudioTrack, VideoTrack } from '../../src'

export interface MovieSnapshot {
  videoCodec?: string
  fpsNum?: number
  fpsDen?: number
  width?: number
  height?: number
  sarRatio?: number[]
  pps?: Uint8Array[]
  sps?: Uint8Array[]
  vps?: Uint8Array[]
  videoFrameCount?: number
  firstVideoFramePts?: number
  firstVideoFrameDts?: number
  lastVideoFramePts?: number
  lastVideoFrameDts?: number
  firstVideoFrameUnitsByteLength?: number
  lastVideoFrameUnitsByteLength?: number
  audioCodec?: string
  sampleRate?: number
  channelCount?: number
  audioConfig?: number[]
  audioFrameCount?: number
  fistAudioFramePts?: number
  lastAudioFramePts?: number
  fistAudioFrameByteLength?: number
  lastAudioFrameByteLength?: number
}

export function readFile(name: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.resolve(__dirname, '../movies', name)))
}

export function readMovie(name: string): [Uint8Array, MovieSnapshot] {
  const [folderName, ext] = name.split('.')

  const folder = path.resolve(__dirname, '../movies', folderName)
  const file = fs.readFileSync(path.resolve(folder, `index.${ext}`))
  const snap = require(`../movies/${folderName}/snapshot.js`) as MovieSnapshot

  return [new Uint8Array(file), snap]
}

export function trackSnapshotTest(
  snap: MovieSnapshot,
  videoTrack: VideoTrack,
  audioTrack: AudioTrack
) {
  if (snap.videoCodec) {
    const fistVideoSample = videoTrack.samples[0]
    const lastVideoSample = videoTrack.samples[videoTrack.samples.length - 1]
    expect(videoTrack.codec).toBe(snap.videoCodec)
    expect(videoTrack.fpsNum).toBe(snap.fpsNum)
    expect(videoTrack.fpsDen).toBe(snap.fpsDen)
    expect(videoTrack.width).toBe(snap.width)
    expect(videoTrack.height).toBe(snap.height)
    expect(videoTrack.sarRatio).toEqual(snap.sarRatio)
    expect(videoTrack.pps).toEqual(snap.pps)
    expect(videoTrack.sps).toEqual(snap.sps)
    if (snap.vps) expect(videoTrack.vps).toEqual(snap.vps)
    expect(videoTrack.samples.length).toBe(snap.videoFrameCount)
    expect(fistVideoSample.originDts).toBe(snap.firstVideoFrameDts)
    expect(fistVideoSample.originPts).toBe(snap.firstVideoFramePts)
    expect(lastVideoSample.originDts).toBe(snap.lastVideoFrameDts)
    expect(lastVideoSample.originPts).toBe(snap.lastVideoFramePts)
  }

  if (snap.audioCodec) {
    const firstAudioSample = audioTrack.samples[0]
    const lastAudioSample = audioTrack.samples[audioTrack.samples.length - 1]
    expect(audioTrack.codec).toBe(snap.audioCodec)
    expect(audioTrack.sampleRate).toBe(snap.sampleRate)
    expect(audioTrack.channelCount).toBe(snap.channelCount)
    expect(audioTrack.config).toEqual(snap.audioConfig)
    expect(audioTrack.samples.length).toBe(snap.audioFrameCount)
    expect(firstAudioSample.originPts).toBe(snap.fistAudioFramePts)
    expect(lastAudioSample.originPts).toBe(snap.lastAudioFramePts)
    expect(firstAudioSample.data.length).toBe(snap.fistAudioFrameByteLength)
    expect(lastAudioSample.data.length).toBe(snap.lastAudioFrameByteLength)
  }
}
