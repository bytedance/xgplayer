import type { SegmentFrame } from './utils'

export default class GopItem {
  frames: SegmentFrame[]
  dur: number
  minPts: number
  maxPts: number

  constructor() {
    this.frames = []
    this.dur = 0
    this.minPts = Number.MAX_VALUE
    this.maxPts = 0
  }

  appendFrame(frame: SegmentFrame): void {
    this.frames.push(frame)
    this.dur += frame.duration
  }

  calMinMaxPts(frame: SegmentFrame): void {
    if (frame.pts < this.minPts) {
      this.minPts = frame.pts
    }
    const pts = frame.pts + frame.duration
    if (pts > this.maxPts) {
      this.maxPts = pts
    }
  }
}
