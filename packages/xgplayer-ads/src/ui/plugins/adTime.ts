import { TimeIcon } from 'xgplayer'
import * as AdEvents from '../../events'
import type { AdsPlugin } from '../../plugin'

export class AdTimeIcon extends TimeIcon {
  static get pluginName(): string {
    return 'adTime'
  }

  getAdPlugin(): AdsPlugin | null {
    return this.player.getPlugin('ad')
  }

  get duration(): number {
    const adPlugin = this.getAdPlugin()
    return adPlugin?.duration || 0
  }

  get currentTime(): number {
    const adPlugin = this.getAdPlugin()
    return adPlugin?.currentTime || 0
  }

  listenEvents(): void {
    this.on([AdEvents.AD_TIME_UPDATE], () => {
      this.onTimeUpdate(false)
    })
  }
}
