import EventEmitter from 'eventemitter3'
import { Logger } from '../logger'
import { createPublicPromise, type PublicPromise } from '../utils'
import type { NetLoaderConfig } from './config'
import { FetchLoader } from './fetch'
import { LoaderType } from './types'
import { XhrLoader } from './xhr'

function getRequestDomain(url: string | undefined): string {
  try {
    const base = globalThis.document?.baseURI || globalThis.location?.href
    return new URL(url as string, base).hostname
  } catch {
    // A malformed URL must not prevent the original request error from reaching the caller.
    return ''
  }
}

export class Task extends EventEmitter {
  promise: PublicPromise<any>
  alive: boolean
  private _loaderType: LoaderType
  private _loader: FetchLoader | XhrLoader
  // Downstream JS consumers read `_config.priOptions`; keep this name (do not convert to `#` private field).
  private _config: NetLoaderConfig
  private _retryCount = 0
  private _retryTimer: ReturnType<typeof setTimeout> | null = null
  private _canceled = false
  private _retryCheckFunc?: (error: any) => boolean
  private _logger: any
  private _useUrlIdx = -1
  private _isRetry = false
  private _retryType = 0 // 0：初始地址 1 原地址重试，2 换地址重试
  private _changeUrl?: boolean

  constructor(type: LoaderType, config: NetLoaderConfig) {
    super()
    this.promise = createPublicPromise()
    this.alive = !!config.onProgress
    if (!config.logger) config.logger = new Logger('Loader')
    this._loaderType = type
    this._loader =
      type === LoaderType.FETCH && typeof fetch !== 'undefined'
        ? new FetchLoader()
        : new XhrLoader()
    this._config = config
    this._retryCheckFunc = config.retryCheckFunc
    this._logger = config.logger
  }

  exec(): PublicPromise<any> {
    const {
      retry = 0,
      retryDelay = 0,
      onRetryError,
      transformError,
      changeUrlRetry,
      ...rest
    } = this._config
    const backUrlList = rest.urlList || this._config.urlList || []
    const request = async () => {
      try {
        let cfg = rest
        if (this._isRetry) {
          if (this._changeUrl) {
            this._changeUrl = false
            this._retryType = 2
            if (backUrlList?.[this._useUrlIdx]) {
              this._retryCount = 0
              cfg = Object.assign({}, cfg, { url: backUrlList[this._useUrlIdx] })
              this._logger.debug(
                `[task],changeUrlRetry，urlIdx: ${this._useUrlIdx} ${cfg.url}`
              )
            }
          } else {
            this._logger.debug(
              `[task],originUrlRetry，urlIdx: ${this._useUrlIdx} ${cfg.url}`
            )
            this._retryType = 1
          }
        }
        const response = await this._loader.load(cfg)
        this.promise.resolve(response)
      } catch (e: any) {
        this._loader.running = false
        this._logger.debug('[task request catch err]', e)
        if (this._canceled) return

        e.loaderType = this._loaderType
        e.retryCount = this._retryCount

        let error = e
        if (transformError) {
          error = transformError(error) || error
        }

        if (onRetryError && this._retryCount > 0) {
          onRetryError(error, this._retryCount, {
            index: rest.index,
            vid: rest.vid,
            range: rest.range,
            priOptions: rest.priOptions
          })
        }

        this._retryCount++
        let isRetry = true
        if (this._retryCheckFunc) {
          isRetry = this._retryCheckFunc(e)
        }
        // retryType, 0:原地址出错，1:原地址重试出错，2:换地址重试出错
        let retryType = 0
        // 外部换地址重试标识
        if (rest.outChangeUrlRetry && rest.outChangeUrlRetry > 0) {
          retryType = rest.outChangeUrlRetry
        } else if (this._isRetry) {
          if (retryType === 1) {
            retryType = 1
          } else if (retryType === 2) {
            retryType = 2
          }
        }
        this._logger.debug(
          `[task error],isRetry ${this._isRetry} ,outChangeUrlRetry, ${rest.outChangeUrlRetry} ,retryType ${retryType}`
        )
        this.emitNetErrorEvent(rest.url, retryType, e)
        if (isRetry && this._retryCount <= retry) {
          this._isRetry = true
          if (this._retryTimer !== null) {
            clearTimeout(this._retryTimer)
            this._retryTimer = null
          }
          this._logger.debug(
            `[task request setTimeout],retry ${this._retryCount} ,retry range, ${rest.range}`
          )
          if (changeUrlRetry && this._useUrlIdx < backUrlList.length - 1) {
            if (this._useUrlIdx < 0) {
              const domain = getRequestDomain(rest.url)
              if (domain) {
                this._useUrlIdx = backUrlList.findIndex(
                  (item) => item.indexOf(domain) >= 0
                )
              }
            }
            this._useUrlIdx++
            this._changeUrl = true
            this._logger.debug(
              `retry changeurl, urlIdx: ${this._useUrlIdx} ,retry range, ${rest.range}`
            )
          }
          this._retryTimer = setTimeout(request, retryDelay)
          return
        }
        this._isRetry = false
        this.promise.reject(error)
      }
    }

    request()
    return this.promise
  }

  emitNetErrorEvent(url: string | undefined, retryType: number, error: any) {
    this.emit('networkError', {
      timeout: this._loader.curTimeout,
      retryType,
      url: url,
      domain: getRequestDomain(url),
      errCode: error?.response?.status || -1,
      message: error?.message,
      isTimeout: error?.isTimeout
    })
  }

  async cancel() {
    if (this._retryTimer !== null) {
      clearTimeout(this._retryTimer)
      this._retryTimer = null
    }
    this._canceled = true
    this._loader.running = false
    return this._loader.cancel()
  }

  get running() {
    return !!this._loader?.running
  }

  get loader() {
    return this._loader
  }
}
