export interface MP4LoaderConfig {
  vid?: string
  url?: string
  moovEnd?: number
  segmentDuration?: number
  maxDownloadInfoSize?: number
  responseType?: string
  fixEditListOffset?: boolean
  fixEditListOffsetThreshold?: number
  enableSeekEndFix?: boolean
  memoryOpt?: boolean
  cache?: any
  openLog?: boolean
  [key: string]: any
}

export function getConfig(cfg: MP4LoaderConfig): MP4LoaderConfig {
  if (typeof cfg.fixEditListOffset !== 'boolean') {
    delete cfg.fixEditListOffset
  }
  return {
    vid: '',
    moovEnd: 80000,
    segmentDuration: 2,
    maxDownloadInfoSize: 30,
    responseType: 'arraybuffer',
    fixEditListOffset: true,
    enableSeekEndFix: false,
    cache: null,
    // ...xgplayer-streaming-shared/src/net/config
    ...cfg
  }
}
