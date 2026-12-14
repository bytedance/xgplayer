import { Progress } from 'xgplayer'
import * as AdEvents from '../../events'
import type { AdsPlugin } from '../../plugin'

export class AdProgress extends Progress {
  static get pluginName(): string {
    return 'adProgress'
  }

  getAdPlugin(): AdsPlugin | null {
    return this.player.getPlugin('ad')
  }

  get duration(): number {
    const adPlugin = this.getAdPlugin()
    return adPlugin?.duration || 0
  }

  get offsetDuration(): number {
    return this.duration
  }

  get timeOffset(): number {
    return 0
  }

  get currentTime(): number {
    const adPlugin = this.getAdPlugin()
    return adPlugin?.currentTime || 0
  }

  afterCreate(): void {
    Object.assign(this.config, {
      isCloseClickSeek: true,
      isDraggingSeek: true,
      closeMoveSeek: true
    })
    super.afterCreate()
  }

  listenEvents(): void {
    this.on(AdEvents.AD_TIME_UPDATE, () => {
      this.onTimeupdate(false)
    })
  }
}
