import EventEmitter from 'eventemitter3'
import { EVENT } from '../event'
import type { NetLoaderConfig, NetRange } from './config'
import type { DynamicTimeoutInstance } from './dynamic-timeout'
import { NetError } from './error'
import {
  calculateSpeed,
  createResponse,
  getRangeResponseMismatchReason,
  getRangeValue,
  setUrlParams
} from './helper'
import { ResponseType } from './types'

export class XhrLoader extends EventEmitter {
  private _xhr: XMLHttpRequest | null = null
  private _aborted = false
  private _timeoutTimer: ReturnType<typeof setTimeout> | null = null
  private _range: NetRange | null | undefined = null
  private _receivedLength = 0
  private _url: string | null | undefined = null
  private _onProgress: ((...args: any[]) => void) | null | undefined = null
  private _index: number | undefined = -1
  private _headers: HeadersInit | null | undefined = null
  private _currentChunkSizeKB = 384
  private _timeout: number | null = null
  private _withCredentials: boolean | null = null
  private _startTime = -1
  private _loadCompleteResolve: ((value: any) => void) | null = null
  private _loadCompleteReject: ((reason?: any) => void) | null = null
  private _runing = false
  private _running?: boolean
  private _logger: any = false
  private _vid: string | undefined = ''
  private _responseType?: ResponseType | (string & {})
  private _credentials?: RequestCredentials
  private _method?: string
  private _body?: any
  private _transformResponse?: (response: any, url?: string | null) => any
  private _firstRtt?: number
  private _onTimeout?: ((...args: any[]) => void) | null
  private _onCancel: ((...args: any[]) => void) | null | undefined = null
  private _request?: any
  private _priOptions: Record<string, any> | null = null // 比较私有化的参数传递，回调时候透传
  private _dynamicTimeoutIns: DynamicTimeoutInstance | null | undefined = null
  private _rangeRequestZeroContentLengthAsError = false
  private _rangeRequestMustReturn206 = false
  private _abortByHeaderValidation = false
  private _currentRequestRange: NetRange | null = null
  curTimeout?: number

  load(req: NetLoaderConfig): Promise<any> {
    if (this._timeoutTimer !== null) {
      clearTimeout(this._timeoutTimer)
      this._timeoutTimer = null
    }
    this._logger = req.logger
    this._range = req.range
    this._onProgress = req.onProgress
    this._index = req.index
    this._headers = req.headers
    this._withCredentials =
      req.credentials === 'include' || req.credentials === 'same-origin'
    this._body = req.body || null
    if (req.method) this._method = req.method
    this._timeout = req.timeout || null
    this._runing = true
    this._vid = req.vid || req.url
    this._responseType = req.responseType
    this._dynamicTimeoutIns = req.dynamicTimeoutIns
    this._firstRtt = -1
    this._onTimeout = req.onTimeout
    this._onCancel = req.onCancel
    this._request = req.request
    this._priOptions = req.priOptions || {}
    this._rangeRequestZeroContentLengthAsError =
      !!req.rangeRequestZeroContentLengthAsError
    this._rangeRequestMustReturn206 = !!req.rangeRequestMustReturn206
    this._abortByHeaderValidation = false
    this._currentRequestRange = null
    this._logger.debug(`【xhrLoader task】, range ${this._range}`)

    this._url = setUrlParams(req.url, req.params)

    const startTime = Date.now()
    return new Promise((resolve, reject) => {
      this._loadCompleteResolve = resolve
      this._loadCompleteReject = reject
      this._startLoad()
    }).catch((error: any) => {
      if (this._timeoutTimer !== null) {
        clearTimeout(this._timeoutTimer)
        this._timeoutTimer = null
      }
      this._runing = false
      if (this._aborted && error.message !== 'timeout') return
      error = error instanceof NetError ? error : new NetError(this._url, this._request)
      error.startTime = startTime
      error.endTime = Date.now()
      error.options = { index: this._index, vid: this._vid, priOptions: this._priOptions }
      throw error
    })
  }

  private _startLoad() {
    let range: NetRange | null = null
    if (
      this._responseType === ResponseType.ARRAY_BUFFER &&
      this._range &&
      this._range.length > 1
    ) {
      if (this._onProgress) {
        this._firstRtt = -1
        const chunkSize = this._currentChunkSizeKB * 1024
        const from = this._range[0] + this._receivedLength
        let to = this._range[1]
        if (chunkSize < Number(this._range[1]) - from) {
          to = from + chunkSize
        }
        range = [from, to]
        this._logger.debug(`[xhr_loader->],tast : ${this._range} , SubRange, ${range}`)
      } else {
        range = this._range
        this._logger.debug(`[xhr_loader->],tast : ${this._range} , allRange, ${range}`)
      }
    }
    this._internalOpen(range)
  }

  private _internalOpen(range: NetRange | null) {
    try {
      this._currentRequestRange = range
      this._startTime = Date.now()
      const xhr = (this._xhr = new XMLHttpRequest())
      xhr.open(this._method || 'GET', this._url as string, true)
      xhr.responseType = this._responseType as XMLHttpRequestResponseType
      let timeoutMs = this._timeout
      if (
        this._dynamicTimeoutIns &&
        typeof this._dynamicTimeoutIns.getTimeout === 'function'
      ) {
        timeoutMs =
          this._dynamicTimeoutIns.getTimeout(this._timeout) *
          (this._priOptions?.useTimeoutRatio
            ? (this._dynamicTimeoutIns.timeoutRatio ?? 1)
            : 1)
        if (typeof this._dynamicTimeoutIns.getClampedTimeout === 'function') {
          timeoutMs = this._dynamicTimeoutIns.getClampedTimeout(timeoutMs)
        }
      }
      if (timeoutMs) {
        xhr.timeout = timeoutMs
        this.curTimeout = timeoutMs
      }
      this._logger.debug(`[dytimeout] xhr set timeout ${timeoutMs}`)
      xhr.withCredentials = !!this._withCredentials
      xhr.onload = this._onLoad.bind(this)
      xhr.onreadystatechange = this._onReadyStatechange.bind(this)
      xhr.onerror = (errorEvent) => {
        this._running = false
        if (this._abortByHeaderValidation) return
        const target = errorEvent?.currentTarget as XMLHttpRequest | null
        const error = new NetError(
          this._url,
          this._request,
          target?.response,
          `xhr.onerror.status:${target?.status},statusText,${target?.statusText}`
        )
        error.options = {
          index: this._index,
          range: this._range,
          vid: this._vid,
          priOptions: this._priOptions
        }
        this._loadCompleteReject?.(error)
      }
      xhr.ontimeout = () => {
        if (
          this._dynamicTimeoutIns &&
          typeof this._dynamicTimeoutIns.update === 'function'
        ) {
          this._logger.debug(`[dytimeout] xhr timeout update rtt, ${xhr.timeout * 5}`)
          this._dynamicTimeoutIns.update(xhr.timeout * 5)
        }
        this.cancel()
        const error = new NetError(this._url, this._request, { status: 408 }, 'timeout')
        error.isTimeout = true
        if (this._onTimeout) {
          this._onTimeout(error, {
            index: this._index,
            range: this._range,
            vid: this._vid,
            priOptions: this._priOptions
          })
        }
        error.options = {
          index: this._index,
          range: this._range,
          vid: this._vid,
          priOptions: this._priOptions
        }
        this._loadCompleteReject?.(error)
      }
      const rangeValue = getRangeValue(range)
      this._setRequestHeaders(xhr, rangeValue)
      this._logger.debug(
        `[xhr.send->] tast, ${this._range} ,load sub range, ${range} ,[dytimeout], ${timeoutMs}`
      )
      xhr.send(this._body)
    } catch (e: any) {
      e.options = {
        index: this._index,
        range,
        vid: this._vid,
        priOptions: this._priOptions
      }
      this._loadCompleteReject?.(e)
    }
  }

  private _onReadyStatechange(e: Event) {
    const xhr = e.target as XMLHttpRequest
    if (xhr.readyState === 2) {
      const responseHeaders = this._getHeaders(xhr)
      if (this._firstRtt === undefined || this._firstRtt < 0) {
        this._firstRtt = Date.now()
        if (this._priOptions) {
          this._priOptions.rtt = this._firstRtt - this._startTime
        }
      }
      if (
        this._dynamicTimeoutIns &&
        typeof this._dynamicTimeoutIns.update === 'function'
      ) {
        this._logger.debug(`[dytimeout] xhr update rtt, ${this._priOptions?.rtt}`)
        this._dynamicTimeoutIns.update(this._priOptions?.rtt)
      }
      const headerValidationError = this._getRangeHeaderValidationError(
        xhr.status,
        responseHeaders,
        xhr.responseURL
      )
      if (headerValidationError) {
        this._abortByHeaderValidation = true
        this._running = false
        xhr.abort()
        headerValidationError.options = {
          index: this._index,
          range: this._range,
          vid: this._vid,
          priOptions: this._priOptions
        }
        this._loadCompleteReject?.(headerValidationError)
      }
    }
  }

  private _onLoad(e: ProgressEvent) {
    const target = e.target as XMLHttpRequest
    const status = target.status
    if (status < 200 || status > 299) {
      const error = new NetError(
        this._url,
        null,
        { ...target.response, status },
        `bad response,status:${status}`
      )
      error.options = {
        index: this._index,
        range: this._range,
        vid: this._vid,
        priOptions: this._priOptions
      }
      this._loadCompleteReject?.(error)
      return
    }
    const xhr = this._xhr
    if (!xhr) return
    const responseHeaders = this._getHeaders(xhr)
    if (this._shouldTreatRangeZeroContentLengthAsError(status, responseHeaders)) {
      const error = new NetError(
        this._url,
        this._request,
        { status, headers: responseHeaders },
        'bad response,range request returned 200 with zero content-length'
      )
      error.options = {
        index: this._index,
        range: this._range,
        vid: this._vid,
        priOptions: this._priOptions
      }
      this._loadCompleteReject?.(error)
      return
    }
    let data: any = null
    let done = false
    let byteStart: number | undefined
    const startRange = this._range && this._range.length > 0 ? this._range[0] : 0
    if (this._responseType === ResponseType.ARRAY_BUFFER) {
      const chunk = new Uint8Array(target.response)
      byteStart = startRange + this._receivedLength
      if (chunk && chunk.byteLength > 0) {
        this._receivedLength += chunk.byteLength
        const costTime = Date.now() - this._startTime
        const speed = calculateSpeed(this._receivedLength, costTime)
        this.emit(EVENT.REAL_TIME_SPEED, {
          speed,
          len: this._receivedLength,
          time: costTime,
          vid: this._vid,
          index: this._index,
          range: [byteStart, startRange + this._receivedLength],
          priOptions: this._priOptions
        })
      }
      data = chunk
      if (
        this._range &&
        this._range.length > 1 &&
        this._range[1] &&
        this._receivedLength < Number(this._range[1]) - this._range[0]
      ) {
        done = false
      } else {
        done = true
      }
      this._logger.debug(
        `[xhr load done->], tast : ${this._range} , start ${byteStart} end ${startRange + this._receivedLength} ,dataLen, ${chunk ? chunk.byteLength : 0} ,receivedLength ${this._receivedLength} ,index, ${this._index} , done, ${done}`
      )
    } else {
      done = true
      data = target.response
    }
    let response = {
      ok: status >= 200 && status < 300,
      status,
      statusText: xhr.statusText,
      url: xhr.responseURL,
      headers: responseHeaders,
      body: xhr.response
    }
    if (this._transformResponse) {
      response = this._transformResponse(response, this._url) || response
    }
    if (this._onProgress) {
      this._onProgress(
        data,
        done,
        {
          index: this._index,
          vid: this._vid,
          range: [byteStart, startRange + this._receivedLength],
          startTime: this._startTime,
          endTime: Date.now(),
          priOptions: this._priOptions
        },
        response
      )
    }

    if (!done) {
      this._startLoad()
    } else {
      this._runing = false
      this._loadCompleteResolve?.(
        createResponse(
          this._onProgress ? null : data,
          done,
          response,
          response.headers['content-length'],
          response.headers.age,
          this._startTime,
          this._firstRtt,
          this._index,
          this._range,
          this._vid,
          this._priOptions
        )
      )
    }
  }

  cancel() {
    if (this._aborted) return
    this._aborted = true
    this._runing = false
    super.removeAllListeners()
    if (this._onCancel) {
      this._onCancel({
        index: this._index,
        range: this._range,
        vid: this._vid,
        priOptions: this._priOptions
      })
    }
    if (this._xhr) {
      this._xhr.abort()
    }
  }

  static isSupported() {
    return typeof XMLHttpRequest !== 'undefined'
  }

  get receiveLen() {
    return this._receivedLength
  }

  get running(): boolean | undefined {
    return this._running
  }

  set running(status: boolean) {
    this._running = status
  }

  private _setRequestHeaders(xhr: XMLHttpRequest, rangeValue?: string) {
    const rawHeaders = this._headers
    if (typeof Headers !== 'undefined' && rawHeaders instanceof Headers) {
      rawHeaders.forEach((value, key) => {
        if (!rangeValue || key.toLowerCase() !== 'range') {
          xhr.setRequestHeader(key, value)
        }
      })
      if (rangeValue) {
        xhr.setRequestHeader('Range', rangeValue)
      }
      return
    }
    if (Array.isArray(rawHeaders)) {
      for (const [key, value] of rawHeaders) {
        if (!rangeValue || key.toLowerCase() !== 'range') {
          xhr.setRequestHeader(key, value)
        }
      }
      if (rangeValue) {
        xhr.setRequestHeader('Range', rangeValue)
      }
      return
    }
    const headers = (rawHeaders || {}) as Record<string, string>
    if (rangeValue) {
      headers.Range = rangeValue
    }
    Object.keys(headers).forEach((k) => {
      xhr.setRequestHeader(k, headers[k])
    })
  }

  private _getHeaders(xhr: XMLHttpRequest) {
    const headerLines = xhr.getAllResponseHeaders().trim().split('\r\n')
    const headers: Record<string, string> = {}
    for (const header of headerLines) {
      const parts = header.split(': ')
      headers[parts[0].toLowerCase()] = parts.slice(1).join(': ')
    }
    return headers
  }

  private _shouldTreatRangeZeroContentLengthAsError(
    status: number,
    headers: Record<string, string>
  ) {
    if (!this._rangeRequestZeroContentLengthAsError) return false
    if (!Array.isArray(this._range) || this._range.length < 2) return false
    if (status !== 200) return false
    const contentLength = Number.parseInt(headers?.['content-length'] || '', 10)
    return contentLength === 0
  }

  private _getRangeHeaderValidationError(
    status: number,
    headers: Record<string, string>,
    responseURL: string
  ) {
    if (this._shouldAbortRangeRequestForNon206(status, responseURL)) {
      return new NetError(
        this._url,
        this._request,
        { status, headers, url: responseURL },
        'bad response,range request must return 206 unless redirected'
      )
    }
    const rangeMismatchReason = this._getRangeResponseMismatchReason(headers)
    if (rangeMismatchReason) {
      return new NetError(
        this._url,
        this._request,
        { status, headers, url: responseURL },
        `bad response,${rangeMismatchReason}`
      )
    }
    if (this._shouldTreatRangeZeroContentLengthAsError(status, headers)) {
      return new NetError(
        this._url,
        this._request,
        { status, headers, url: responseURL },
        'bad response,range request returned 200 with zero content-length'
      )
    }
  }

  private _shouldAbortRangeRequestForNon206(status: number, responseURL: string) {
    if (!this._rangeRequestMustReturn206) return false
    if (!Array.isArray(this._range) || this._range.length < 2) return false
    if (status === 206) return false
    return !this._isRedirectedResponse(responseURL)
  }

  private _isRedirectedResponse(responseURL: string) {
    return !!(responseURL && responseURL !== this._url)
  }

  private _getRangeResponseMismatchReason(headers: Record<string, string>) {
    if (!this._rangeRequestMustReturn206) return false
    return getRangeResponseMismatchReason(
      this._currentRequestRange || this._range,
      headers?.['content-range'],
      headers?.['content-length']
    )
  }
}
