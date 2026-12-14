import { Plugin, Util } from 'xgplayer'
import { createPublicPromise, Logger } from 'xgplayer-streaming-shared'
import * as AdEvents from './events'
import { ImaAdManager, type ImaConfig } from './imaAdManager'
import './index.scss'
import { AdUIManager } from './ui/adUIManager'

const logger = new Logger('AdsPlugin')

export type { ImaConfig }

export interface AdsPluginConfig {
  adType?: 'ima' | 'google-ima'
  ima?: ImaConfig
  controls?: boolean
  [key: string]: any
}

export class AdsPlugin extends Plugin {
  csManager?: ImaAdManager
  initPromise?: ReturnType<typeof createPublicPromise>
  uiManager!: AdUIManager
  declare config: AdsPluginConfig

  static get pluginName(): string {
    return 'ad'
  }

  get version(): string {
    return __VERSION__
  }

  get paused(): boolean {
    return !!(this.csManager?.isLinearAdRunning && this.csManager?.paused)
  }

  get currentTime(): number {
    return this.csManager?.currentTime || 0
  }

  get duration(): number {
    return this.csManager?.duration || 0
  }

  afterCreate(): void {
    const { config } = this

    logger.log(`plugin afterCreate, config: ${JSON.stringify(config || {})}`)

    this.csManager = undefined

    this._blockContentPlay()
  }

  beforePlayerInit(): ReturnType<typeof createPublicPromise> {
    logger.log('plugin beforePlayerInit')

    this.initPromise = createPublicPromise()
    this.uiManager = new AdUIManager(this.config, {
      plugin: this,
      player: this.player
    })

    switch (this.config.adType) {
      case 'ima':
      case 'google-ima':
        this._initClientSideAd()
        break
      default:
        break
    }

    return this.initPromise
  }

  render(): HTMLElement {
    return Util.createDom('xg-ad', '', {}, 'xgplayer-ads') as HTMLElement
  }

  private _initClientSideAd(): void {
    switch (this.config.adType) {
      case 'ima':
      case 'google-ima':
        this._initImaAd()
        break
      default:
        break
    }
  }

  private async _initImaAd(): Promise<ImaAdManager> {
    this.csManager = new ImaAdManager({
      plugin: this,
      config: this.config.ima,
      displayContainer: this.root
    })

    this.csManager.once(AdEvents.IMA_SDK_LOAD_START, () => {
      this.uiManager.showAdContainer()
    })
    this.csManager.on(AdEvents.IMA_SDK_LOAD_ERROR, () => {
      this.uiManager.hideAdContainer()
    })
    this.csManager.once(
      AdEvents.IMA_AD_LOADED,
      ({ isPreroll }: { isPreroll?: boolean }) => {
        if (!isPreroll) {
          this.uiManager.hideAdContainer()
        }
      }
    )
    this.csManager.once(AdEvents.IMA_READY_TO_PLAY, () => {
      this.initPromise?.resolve()
    })
    this.csManager.on(AdEvents.IMA_CONTENT_PAUSE_REQUESTED, () => {
      this.uiManager.showAdUI()
    })
    this.csManager.on(AdEvents.IMA_CONTENT_RESUME_REQUESTED, () => {
      this.uiManager.hideAdUI()
    })

    await this.csManager.init()
    return this.csManager
  }

  requestAds(): void {
    this.csManager?.requestAds()
  }

  playAds(): void {
    this.csManager?.playAds()
  }

  pause(): void {
    this.csManager?.pause()
  }

  play(): void {
    this.csManager?.play()
  }

  destroy(): void {
    this.offAll()

    this.csManager?.destroy()
    this.uiManager?.destroy()
  }

  reset(): void {
    this.csManager?.reset()
  }

  updateConfig(config: Partial<ImaConfig>): void {
    this.csManager?.updateConfig(config)
  }

  /**
   * Makes sure content video state is paused during linear ad or before preroll.
   */
  private _blockContentPlay(): void {
    const { player } = this

    player.on('play', () => {
      if (this.csManager?.shouldBlockVideoContent) {
        logger.log('block content play')
        player.pause()
      }
    })
  }
}
