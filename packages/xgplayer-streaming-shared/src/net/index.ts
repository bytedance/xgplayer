import EventEmitter from 'eventemitter3'
import { EVENT } from '../event'
import { isPlainObject } from '../is'
import { sleep } from '../streaming-helper'
import { getConfig, type NetLoaderConfig, type NetRange } from './config'
import {
  type DynamicTimeoutConfig,
  type DynamicTimeoutInstance,
  getSharedDynamicTimeoutIns
} from './dynamic-timeout'
import { FetchLoader } from './fetch'
import type { NetResponse, NetResponseOptions } from './helper'
import { Task } from './task'
import { LoaderType, ResponseType } from './types'

export {
  type DynamicTimeoutConfig,
  type DynamicTimeoutInstance,
  getSharedDynamicTimeoutIns,
  LoaderType,
  type NetLoaderConfig,
  type NetRange,
  type NetResponse,
  type NetResponseOptions,
  ResponseType
}

export class NetLoader extends EventEmitter {
  type: LoaderType = LoaderType.FETCH
  // Downstream JS consumers inspect `_queue` and `_currentTask` (including `!== null` after drain);
  // keep these names (do not convert to `#` private fields) and preserve `undefined` after drain.
  private _queue: Task[] = []
  private _alive: Task[] = []
  private _currentTask: Task | null | undefined = null
  private _finnalUrl = ''
  private _config: NetLoaderConfig
  log: any

  constructor(cfg: NetLoaderConfig = {}) {
    super()
    this._config = getConfig(cfg)
    if (this._config.loaderType === LoaderType.XHR || !FetchLoader.isSupported()) {
      this.type = LoaderType.XHR
    }
    this.log = cfg.logger
  }

  isFetch() {
    return this.type === LoaderType.FETCH
  }

  static isFetchSupport() {
    return FetchLoader.isSupported()
  }

  load(url?: string | NetLoaderConfig, config: NetLoaderConfig = {}): Promise<any> {
    if (typeof url === 'string' || !url) {
      config.url = url || config.url || this._config.url
    } else {
      config = url
    }

    config = Object.assign({}, this._config, config)

    if (config.params) config.params = Object.assign({}, config.params)
    if (config.headers && isPlainObject(config.headers)) {
      config.headers = Object.assign({}, config.headers)
    }
    if (config.body && isPlainObject(config.body)) {
      config.body = Object.assign({}, config.body)
    }

    if (config.transformRequest) {
      config = config.transformRequest(config) || config
    }
    config.logger = this.log
    config.dynamicTimeoutIns = this._config.dynamicTimeoutIns

    const task = new Task(this.type, config)
    task.loader.on(EVENT.REAL_TIME_SPEED, (data: any) => {
      this.emit(EVENT.REAL_TIME_SPEED, data)
    })
    task.on('networkError', (err: any) => {
      this.emit('networkError', err)
    })
    this._queue.push(task)
    if (this._queue.length === 1 && (!this._currentTask || !this._currentTask.running)) {
      this._processTask()
    }

    return task.promise
  }

  async cancel() {
    const cancels = this._queue
      .map((t) => t.cancel())
      .concat(this._alive.map((t) => t.cancel()))
    if (this._currentTask) {
      cancels.push(this._currentTask.cancel())
    }
    this._queue = []
    this._alive = []
    await Promise.all(cancels)
    await sleep()
  }

  private _processTask() {
    this._currentTask = this._queue.shift()
    if (!this._currentTask) return

    if (this._currentTask.alive) {
      this._alive.push(this._currentTask)
    }
    const req = this._currentTask.exec().catch(() => {})

    if (!(req && typeof req.finally === 'function')) return

    req.finally(() => {
      if (this._currentTask?.alive && this._alive?.length > 0) {
        this._alive = this._alive.filter((task) => task && task !== this._currentTask)
      }
      this._processTask()
    })
  }
}
