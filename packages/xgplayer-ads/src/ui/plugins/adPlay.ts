import { PlayIcon } from 'xgplayer'
import * as AdEvents from '../../events'
import type { AdsPlugin } from '../../plugin'

export class AdPlayIcon extends PlayIcon {
  static get pluginName(): string {
    return 'adPlay'
  }

  getAdPlugin(): AdsPlugin | null {
    return this.player.getPlugin('ad')
  }

  listenEvents(): void {
    this.on([AdEvents.AD_PAUSE], () => {
      this.animate(true)
    })
    this.on(AdEvents.AD_PLAY, () => {
      this.animate(false)
    })
  }

  btnClick = (e: Event): boolean => {
    e.preventDefault()
    e.stopPropagation()
    const adPlugin = this.getAdPlugin()

    if (adPlugin?.paused) {
      adPlugin.play()
      this.animate(false)
    } else {
      adPlugin?.pause()
      this.animate(true)
    }
    return false
  }
}
