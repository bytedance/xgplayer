import type { DynamicTimeoutInstance } from './dynamic-timeout'
import { LoaderType, ResponseType } from './types'

export type NetRange = [start: number, end?: number | '']

export interface NetLoaderConfig {
  loaderType?: LoaderType
  retry?: number
  retryDelay?: number
  timeout?: number
  request?: Request | null
  dynamicTimeoutIns?: DynamicTimeoutInstance
  onTimeout?: (...args: any[]) => void
  onProgress?: (...args: any[]) => void
  onRetryError?: (...args: any[]) => void
  onCancel?: (...args: any[]) => void
  transformRequest?: (config: any) => any
  transformResponse?: (response: any, url?: string | null) => any
  transformError?: (error: any) => any
  retryCheckFunc?: (error: any) => boolean
  changeUrlRetry?: boolean
  responseType?: ResponseType | (string & {})
  range?: NetRange
  url?: string
  urlList?: string[]
  vid?: string
  index?: number
  params?: Record<string, any>
  method?: string
  headers?: HeadersInit
  body?: any
  mode?: RequestMode
  credentials?: RequestCredentials
  cache?: RequestCache
  redirect?: RequestRedirect
  referrer?: string
  referrerPolicy?: ReferrerPolicy
  integrity?: string
  logger?: any
  priOptions?: Record<string, any>
  streamRes?: Response
  firstMaxChunkSize?: number
  onProcessMinLen?: number
  processMaxGapTime?: number
  rangeRequestZeroContentLengthAsError?: boolean
  rangeRequestMustReturn206?: boolean
  outChangeUrlRetry?: number
  [key: string]: any
}

export function getConfig(cfg?: NetLoaderConfig): NetLoaderConfig {
  return {
    loaderType: LoaderType.FETCH,
    retry: 0,
    retryDelay: 0, // ms
    timeout: 0,
    request: null, // Request
    onTimeout: undefined,
    onProgress: undefined,
    onRetryError: undefined,
    transformRequest: undefined,
    transformResponse: undefined,
    transformError: undefined,
    responseType: ResponseType.TEXT,
    range: undefined,
    url: '',
    params: undefined,
    method: 'GET',
    headers: {},
    body: undefined,
    mode: undefined,
    credentials: undefined,
    cache: undefined,
    redirect: undefined,
    referrer: undefined,
    referrerPolicy: undefined,
    integrity: undefined,
    onProcessMinLen: 0,
    processMaxGapTime: Infinity, // process流式获取数据时，在请求没有结束前，两次读取到数据的最大超时时间
    rangeRequestZeroContentLengthAsError: false,
    rangeRequestMustReturn206: false,
    ...cfg
  }
}
