declare const __VERSION__: string

declare module '*.scss'

declare module 'can-autoplay' {
  interface CanAutoplayOptions {
    timeout?: number
    muted?: boolean
    inline?: boolean
  }

  interface CanAutoplayResult {
    result: boolean
    error?: Error
  }

  const canAutoplay: {
    video: (options?: CanAutoplayOptions) => Promise<CanAutoplayResult>
  }

  export default canAutoplay
}
