import { EventEmitter } from 'eventemitter3'
import type Player from 'xgplayer'
import { Events, Sniffer, STATE_CLASS, STATES } from 'xgplayer'
import { Logger } from 'xgplayer-streaming-shared'
import type { AdsPlugin } from './plugin'

const logger = new Logger('AdsPluginBaseAdManager')

type SnifferOSWithTV = typeof Sniffer.os & {
  isTizen?: boolean
  isWebOS?: boolean
}

type PlayerInternalAccess = Player & {
  setState: (state: number) => void
  onError: () => void
}

export type { Player }

export interface BaseAdManagerOptions<T = Record<string, any>> {
  player?: Player
  plugin?: AdsPlugin
  config?: T
}

export interface AdContext {
  currentTime: number
  duration: number
}

export class BaseAdManager<
  T extends Record<string, any> = Record<string, any>,
  V extends BaseAdManagerOptions<T> = BaseAdManagerOptions<T>
> extends EventEmitter {
  options: V
  config: T
  plugin: AdsPlugin
  player: Player
  mediaElement: HTMLMediaElement
  /**
   * Whether in the linear advertising process
   */
  isLinearAdRunning: boolean
  /**
   * Whether the video is blocked to play.
   * When the ad is playing or preparing, the video player is blocked.
   *
   * `shouldBlockVideoContent` & `isLinearAdRunning` is not equal,
   * `shouldBlockVideoContent` include ad sdk preparing period during lifecycle
   */
  protected _shouldBlockVideoContent: boolean
  /**
   * Whether in ad pause state.
   * When the ad is paused, the video player is paused.
   */
  protected _isAdPaused: boolean
  /**
   * Whether the video has ended
   */
  protected _isMediaEnded: boolean
  context: AdContext

  get currentTime(): number {
    return this.context.currentTime
  }

  get duration(): number {
    return this.context.duration
  }

  get paused(): boolean {
    return this._isAdPaused
  }

  get shouldBlockVideoContent(): boolean {
    // TODO: Just block content video to play for mutiple MediaElement, Ad in TV is video reused
    const os = Sniffer.os as SnifferOSWithTV
    if (os.isTizen || os.isWebOS) {
      return false
    }
    return this.isLinearAdRunning || this._shouldBlockVideoContent
  }

  set shouldBlockVideoContent(flag: boolean) {
    // const preIsBlockState = this._shouldBlockVideoContent
    this._shouldBlockVideoContent = flag
  }

  constructor(options: V = {} as V) {
    super()

    this.options = options
    this.config = (options.config || {}) as T
    this.plugin = options.plugin as AdsPlugin
    this.player = (options.plugin?.player || options.player) as Player
    this.mediaElement = (this.player.media || this.player.video) as HTMLMediaElement
    this.isLinearAdRunning = false
    this._shouldBlockVideoContent = false
    this._isAdPaused = true
    this._isMediaEnded = false
    this.context = {
      currentTime: 0,
      duration: 0
    }
  }

  updateConfig(config: Partial<T> = {}): void {
    if (!config) {
      logger.warn('config is empty')
      return
    }
    this.config = {
      ...this.config,
      ...config
    }
  }

  isFullScreen(): boolean {
    return !!this.player.fullscreen
  }

  destroy(): void {
    this.removeAllListeners()
  }

  protected tryContentPlay(): void {
    const { player } = this

    // if (player.config.autoplay) {
    const playPromise = player.play()

    if (
      playPromise !== undefined &&
      playPromise &&
      typeof playPromise.then === 'function'
    ) {
      playPromise
        .then(() => {
          logger.log('content play')

          player.removeClass(STATE_CLASS.NOT_ALLOW_AUTOPLAY)
          player.addClass(STATE_CLASS.PLAYING)
          if (player.state < STATES.RUNNING) {
            ;(player as PlayerInternalAccess).setState(STATES.RUNNING)
            player.emit(Events.AUTOPLAY_STARTED)
          }
        })
        .catch((e: unknown) => {
          logger.error('content play error', e)

          if ((player.media as HTMLMediaElement | null)?.error) {
            ;(player as PlayerInternalAccess).onError()
            player.removeClass(STATE_CLASS.ENTER)
            return
          }
        })
    } else {
      if (player.state < STATES.RUNNING) {
        ;(player as PlayerInternalAccess).setState(STATES.RUNNING)
        player.removeClass(STATE_CLASS.NOT_ALLOW_AUTOPLAY)
        player.removeClass(STATE_CLASS.NO_START)
        player.removeClass(STATE_CLASS.ENTER)
        player.addClass(STATE_CLASS.PLAYING)
        player.emit(Events.AUTOPLAY_STARTED)
      }
    }
  }
}
