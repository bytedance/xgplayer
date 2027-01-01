import EventEmitter from 'eventemitter3'
import { EVENT } from '../event'
import type { NetLoaderConfig, NetRange } from './config'
import { NetError } from './error'
import {
  calculateSpeed,
  createResponse,
  getRangeResponseMismatchReason,
  getRangeValue,
  setUrlParams
} from './helper'
import { ResponseType } from './types'

const CACHESIZE = 2 * 1024 * 1024

export class FetchLoader extends EventEmitter {
  private _abortController: AbortController | false | null = null
  private _timeoutTimer: ReturnType<typeof setTimeout> | null = null
  private _reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  private _response: Response | null = null
  private _aborted = false
  private _index: number | undefined = -1
  private _range: NetRange | null = null
  private _receivedLength = 0
  private _running = false
  private _logger: any = null
  private _vid: string | undefined = ''
  private _firtstByte = 0
  private _onProcessMinLen: number | undefined = 0
  private _onCancel: ((...args: any[]) => void) | null | undefined = null
  private _priOptions: Record<string, any> | null = null // 比较私有化的参数传递，回调时候透传
  private _processMaxGapTime: number | undefined = Infinity
  private _firstMaxChunkSize?: number
  private _timeout?: number
  private _cache?: Uint8Array
  private _writeIdx = 0
  private _cacheData?: Uint8Array | null
  curTimeout: number | undefined = 0
  private _rangeRequestMustReturn206 = false
  resolve?: (value: any) => void
  reject?: (reason?: any) => void

  load({
    url,
    vid,
    timeout, // ms
    dynamicTimeoutIns,
    responseType,
    onProgress,
    index,
    onTimeout,
    onCancel,
    range,
    transformResponse,
    request,
    params,
    logger,

    method,
    headers,
    body,
    mode,
    credentials,
    cache,
    redirect,
    referrer,
    referrerPolicy,
    onProcessMinLen,
    priOptions,
    streamRes,
    firstMaxChunkSize,
    processMaxGapTime,
    rangeRequestMustReturn206
  }: NetLoaderConfig): Promise<any> {
    this._logger = logger
    this._aborted = false
    this._onProcessMinLen = onProcessMinLen
    this._onCancel = onCancel
    this._abortController =
      typeof AbortController !== 'undefined' && new AbortController()
    this._running = true
    this._receivedLength = 0
    this._index = index
    this._range = range || [0, 0]
    this._vid = vid || url
    this._priOptions = priOptions || {}
    this._firstMaxChunkSize = firstMaxChunkSize
    this._processMaxGapTime = processMaxGapTime
    this._rangeRequestMustReturn206 = !!rangeRequestMustReturn206
    const init: RequestInit = {
      method,
      headers,
      body,
      mode,
      credentials,
      cache,
      redirect,
      referrer,
      referrerPolicy,
      signal: this._abortController ? this._abortController.signal : undefined
    }

    let isTimeout = false
    if (this._timeoutTimer !== null) {
      clearTimeout(this._timeoutTimer)
      this._timeoutTimer = null
    }

    url = setUrlParams(url, params)

    const rangeValue = getRangeValue(range)
    if (rangeValue) {
      const hasHeadersCtor = typeof Headers !== 'undefined'
      if (request) {
        headers = request.headers
      } else {
        // Callers can share one Headers instance between requests, so copy it.
        headers = init.headers =
          hasHeadersCtor && (!init.headers || init.headers instanceof Headers)
            ? new Headers(init.headers)
            : init.headers || {}
      }
      if (hasHeadersCtor && headers instanceof Headers) {
        headers.set('Range', rangeValue)
      } else if (Array.isArray(headers)) {
        headers = init.headers = [
          ...headers.filter(([key]) => key.toLowerCase() !== 'range'),
          ['Range', rangeValue]
        ]
      } else {
        ;(headers as Record<string, string>).Range = rangeValue
      }
    }
    let timeoutMs = timeout
    if (dynamicTimeoutIns && typeof dynamicTimeoutIns.getTimeout === 'function') {
      timeoutMs =
        dynamicTimeoutIns.getTimeout(this._timeout) *
        (this._priOptions.useTimeoutRatio ? (dynamicTimeoutIns.timeoutRatio ?? 1) : 1)
      if (typeof dynamicTimeoutIns.getClampedTimeout === 'function') {
        timeoutMs = dynamicTimeoutIns.getClampedTimeout(timeoutMs)
      }
    }
    this.curTimeout = timeoutMs
    if (timeoutMs) {
      this._timeoutTimer = setTimeout(async () => {
        isTimeout = true
        if (dynamicTimeoutIns && typeof dynamicTimeoutIns.update === 'function') {
          this._logger.debug(`[dytimeout] fetch timeout update rtt, ${timeoutMs * 5}`)
          dynamicTimeoutIns.update(timeoutMs * 5)
        }
        await this.cancel()
        if (onTimeout) {
          const error = new NetError(url, init, null, 'timeout')
          error.isTimeout = true
          onTimeout(error, {
            index: this._index,
            range: this._range,
            vid: this._vid,
            priOptions: this._priOptions
          })
        }
      }, timeoutMs)
    }

    const startTime = Date.now()
    this._logger.debug(
      `[fetch load start], index, ${index} ,range, ${range} ,[dytimeout] ${timeoutMs}`
    )
    return new Promise((resolve, reject) => {
      const promise = streamRes
        ? Promise.resolve(streamRes)
        : fetch((request || url) as RequestInfo, request ? undefined : init)
      promise
        .then(async (response) => {
          if (this._timeoutTimer !== null) {
            clearTimeout(this._timeoutTimer)
            this._timeoutTimer = null
          }
          this._response = response
          if (this._aborted || !this._running) return
          if (transformResponse) {
            response = transformResponse(response, url) || response
          }
          if (!response.ok) {
            throw new NetError(url, init, response, 'bad network response')
          }
          const rangeValidationErrorMessage =
            this._getRangeValidationErrorMessage(response)
          if (rangeValidationErrorMessage) {
            const error = new NetError(url, init, response, rangeValidationErrorMessage)
            error.options = {
              index: this._index,
              range: this._range,
              vid: this._vid,
              priOptions: this._priOptions
            }
            await this.cancel()
            reject(error)
            return
          }

          const firstByteTime = Date.now()
          if (this._priOptions) {
            this._priOptions.rtt = firstByteTime - startTime
          }
          if (dynamicTimeoutIns && typeof dynamicTimeoutIns.update === 'function') {
            this._logger.debug(`[dytimeout] fetch update rtt, ${this._priOptions?.rtt}`)
            dynamicTimeoutIns.update(this._priOptions?.rtt)
          }

          let data: any
          if (responseType === ResponseType.TEXT) {
            data = await response.text()
            this._running = false
          } else if (responseType === ResponseType.JSON) {
            data = await response.json()
            this._running = false
          } else {
            if (onProgress) {
              this.resolve = resolve
              this.reject = reject
              this._loadChunk(response, onProgress, startTime, firstByteTime)
              return
            } else {
              data = await response.arrayBuffer()
              data = new Uint8Array(data)
              this._running = false
              const costTime = Date.now() - startTime
              const speed = calculateSpeed(data.byteLength, costTime)
              this.emit(EVENT.REAL_TIME_SPEED, {
                speed,
                len: data.byteLength,
                time: costTime,
                vid: this._vid,
                index: this._index,
                range: this._range,
                priOptions: this._priOptions
              })
            }
          }
          this._logger.debug(`[fetch load end], index, ${index} ,range, ${range}`)
          resolve(
            createResponse(
              data,
              true,
              response,
              response.headers.get('Content-Length'),
              response.headers.get('age'),
              startTime,
              firstByteTime,
              index,
              range,
              this._vid,
              this._priOptions
            )
          )
        })
        .catch((error: any) => {
          if (this._timeoutTimer !== null) {
            clearTimeout(this._timeoutTimer)
            this._timeoutTimer = null
          }
          this._running = false
          if (this._aborted && !isTimeout) return
          error =
            error instanceof NetError
              ? error
              : new NetError(url, init, null, error?.message)
          error.startTime = startTime
          error.endTime = Date.now()
          error.isTimeout = isTimeout
          error.options = {
            index: this._index,
            range: this._range,
            vid: this._vid,
            priOptions: this._priOptions
          }
          reject(error)
        })
    })
  }

  async cancel() {
    if (this._aborted) return
    this._aborted = true
    this._running = false
    if (this._response) {
      try {
        // await this._response.body.cancel()
        if (this._reader) {
          await this._reader.cancel()
        }
      } catch {
        // ignore
      }
      this._response = this._reader = null
    }

    if (this._abortController) {
      try {
        this._abortController.abort()
      } catch {
        // ignore
      }
      this._abortController = null
    }
    if (this._onCancel) {
      this._onCancel({
        index: this._index,
        range: this._range,
        vid: this._vid,
        priOptions: this._priOptions
      })
    }
  }

  private _loadChunk(
    response: Response,
    onProgress: (...args: any[]) => void,
    st: number,
    firstByteTime: number
  ) {
    if (!response.body || !response.body.getReader) {
      this._running = false
      const err = new NetError(
        response.url,
        '',
        response,
        'onProgress of bad response.body.getReader'
      )
      err.options = {
        index: this._index,
        range: this._range,
        vid: this._vid,
        priOptions: this._priOptions
      }
      this.reject?.(err)
      return
    }
    if (this._onProcessMinLen && this._onProcessMinLen > 0) {
      this._cache = new Uint8Array(CACHESIZE)
      this._writeIdx = 0
    }
    const reader = (this._reader = response.body.getReader())
    let data: ReadableStreamReadResult<Uint8Array>

    let startTime: number
    let endTime: number
    let lastReadDataTime = Date.now()
    const pump = async () => {
      startTime = Date.now()
      try {
        data = await reader.read()
        endTime = Date.now()
      } catch (e: any) {
        // request aborted
        endTime = Date.now()
        if (!this._aborted) {
          this._running = false
          e.options = {
            index: this._index,
            range: this._range,
            vid: this._vid,
            priOptions: this._priOptions
          }
          this.reject?.(e)
        }
        return
      }
      const startRange = this._range?.[0] ?? 0
      const startByte = startRange + this._receivedLength
      if (this._aborted) {
        this._running = false
        onProgress(
          undefined,
          false,
          {
            range: [startByte, startByte],
            vid: this._vid,
            index: this._index,
            startTime,
            endTime,
            st,
            firstByteTime,
            priOptions: this._priOptions
          },
          response
        )
        return
      }
      const chunkValue = data.value
      const curLen = chunkValue ? chunkValue.byteLength : 0
      this._receivedLength += curLen
      let retData: Uint8Array | undefined
      if (this._onProcessMinLen && this._onProcessMinLen > 0) {
        if (this._writeIdx + curLen >= this._onProcessMinLen || data.done) {
          retData = new Uint8Array(this._writeIdx + curLen)
          if (this._cache) {
            retData.set(this._cache.subarray(0, this._writeIdx), 0)
          }
          if (curLen > 0 && chunkValue) {
            retData.set(chunkValue, this._writeIdx)
          }
          this._writeIdx = 0
          this._logger.debug(
            `【fetchLoader,onProgress enough】,done, ${data.done} ,len, ${retData.byteLength} , writeIdx, ${this._writeIdx}`
          )
        } else {
          if (curLen > 0 && chunkValue && this._writeIdx + curLen < CACHESIZE) {
            this._cache?.set(chunkValue, this._writeIdx)
            this._writeIdx += curLen
            this._logger.debug(
              `【fetchLoader,onProgress cache】,len, ${curLen} , writeIdx, ${this._writeIdx}`
            )
          } else if (curLen > 0 && chunkValue) {
            const temp = new Uint8Array(this._writeIdx + curLen + 2048)
            this._logger.debug(
              `【fetchLoader,onProgress extra start】,size, ${temp.byteLength} , datalen, ${curLen} , writeIdx, ${this._writeIdx}`
            )
            if (this._cache) {
              temp.set(this._cache.subarray(0, this._writeIdx), 0)
            }
            temp.set(chunkValue, this._writeIdx)
            this._writeIdx += curLen
            delete this._cache
            this._cache = temp
            this._logger.debug(
              `【fetchLoader,onProgress extra end】,len, ${curLen} , writeIdx, ${this._writeIdx}`
            )
          }
        }
      } else {
        retData = chunkValue
      }
      if ((retData && retData.byteLength > 0) || data.done) {
        if (this._firstMaxChunkSize) {
          if (!this._firtstByte) {
            this._firtstByte++
            const tmp = (retData as Uint8Array).slice(0, this._firstMaxChunkSize)
            this._cacheData = (retData as Uint8Array).slice(this._firstMaxChunkSize)
            retData = tmp
          } else if (this._cacheData) {
            const chunk = retData as Uint8Array
            const tmp = new Uint8Array(this._cacheData.byteLength + chunk.byteLength)
            tmp.set(this._cacheData, 0)
            tmp.set(chunk, this._cacheData.byteLength)
            retData = tmp
            this._cacheData = null
          }
        }
        this._logger.debug(
          `【fetchLoader,onProgress call】,task, ${this._range} , start, ${startByte} , end, ${startRange + this._receivedLength} , done, ${data.done} ${st}`
        )
        onProgress(
          retData,
          data.done,
          {
            range: [
              startRange + this._receivedLength - (retData ? retData.byteLength : 0),
              startRange + this._receivedLength
            ],
            vid: this._vid,
            index: this._index,
            startTime,
            endTime,
            st,
            firstByteTime,
            priOptions: this._priOptions
          },
          response
        )
        lastReadDataTime = Date.now()
      } else if (
        this._processMaxGapTime !== undefined &&
        Date.now() - lastReadDataTime >= this._processMaxGapTime
      ) {
        this._logger.debug(
          `[onProgress timeout],task: ${JSON.stringify(this._range)} done: ${data.done} processMaxGapTime: ${this._processMaxGapTime}`
        )
        const error = new NetError(response.url, null, response, 'process timeout')
        error.options = {
          index: this._index,
          range: this._range,
          vid: this._vid,
          priOptions: this._priOptions
        }
        this.running = false
        await this.cancel()
        this.reject?.(error)
        return
      }
      if (!data.done) {
        if (this._firstMaxChunkSize) {
          setTimeout(() => {
            pump()
          }, 0)
        } else {
          pump()
        }
      } else {
        const costTime = Date.now() - st
        const speed = calculateSpeed(this._receivedLength, costTime)
        this.emit(EVENT.REAL_TIME_SPEED, {
          speed,
          len: this._receivedLength,
          time: costTime,
          vid: this._vid,
          index: this._index,
          range: this._range,
          priOptions: this._priOptions
        })
        this._running = false
        this._logger.debug(
          `[fetchLoader onProgress end],task, ${this._range} ,done, ${data.done}`
        )
        this.resolve?.(
          createResponse(
            data,
            true,
            response,
            response.headers.get('Content-Length'),
            response.headers.get('age'),
            st,
            firstByteTime,
            this._index,
            this._range,
            this._vid,
            this._priOptions
          )
        )
      }
    }
    pump()
  }

  get receiveLen() {
    return this._receivedLength
  }

  get running() {
    return this._running
  }

  set running(status: boolean) {
    this._running = status
  }

  static isSupported() {
    return !!(typeof fetch !== 'undefined')
  }

  private _getRangeValidationErrorMessage(response: Response) {
    if (this._shouldAbortRangeRequestForNon206(response)) {
      return 'bad response,range request must return 206 unless redirected'
    }
    const rangeMismatchReason = this._getRangeResponseMismatchReason(response)
    if (rangeMismatchReason) {
      return `bad response,${rangeMismatchReason}`
    }
    return ''
  }

  private _shouldAbortRangeRequestForNon206(response: Response) {
    if (!this._rangeRequestMustReturn206) return false
    if (!Array.isArray(this._range) || this._range.length < 2) return false
    if (response?.status === 206) return false
    return !response?.redirected
  }

  private _getRangeResponseMismatchReason(response: Response) {
    if (!this._rangeRequestMustReturn206) return false
    return getRangeResponseMismatchReason(
      this._range,
      response?.headers?.get?.('Content-Range'),
      response?.headers?.get?.('Content-Length')
    )
  }
}
