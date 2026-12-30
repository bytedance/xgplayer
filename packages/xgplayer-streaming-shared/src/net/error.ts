import { LoaderType } from './types'

export class NetError extends Error {
  url?: string | null
  request: any
  response: any
  retryCount = 0
  isTimeout = false
  loaderType: LoaderType = LoaderType.FETCH
  startTime = 0
  endTime = 0
  options: Record<string, any> = {}

  constructor(url?: string | null, request?: any, response?: any, msg?: string) {
    super(msg)
    this.url = url
    this.request = request
    this.response = response
  }
}
