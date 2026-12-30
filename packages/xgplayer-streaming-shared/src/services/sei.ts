import type EventEmitter from 'eventemitter3'
import { EVENT } from '../event'

export interface SeiSample {
  time: number
  [key: string]: any
}

export class SeiService {
  emitter: EventEmitter
  private _seiSet: Set<SeiSample> = new Set()

  constructor(emitter: EventEmitter) {
    this.emitter = emitter

    emitter.on(EVENT.SEI, (sei?: SeiSample) => {
      if (sei) this._seiSet.add(sei)
    })
  }

  throw(currentTime?: number | null, isLive?: boolean) {
    if (currentTime === null || currentTime === undefined || !this._seiSet.size) return
    const min = currentTime - 0.2
    const max = currentTime + 0.2
    const toThrow: SeiSample[] = []
    this._seiSet.forEach((sei) => {
      if (sei.time >= min && sei.time <= max) {
        toThrow.push(sei)
      }
    })

    toThrow.forEach((sei) => {
      this._seiSet.delete(sei)
      this.emitter.emit(EVENT.SEI_IN_TIME, sei)
    })

    if (!isLive) return

    this._seiSet.forEach((s) => {
      if (s.time < currentTime - 5) {
        this._seiSet.delete(s)
      }
    })
  }

  reset() {
    this._seiSet.clear()
  }
}
