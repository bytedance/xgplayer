export class MediaError {
  type: string
  message: any
  data: any

  constructor(msg?: any, data?: any) {
    this.type = 'file'
    this.message = msg
    this.data = data
  }
}
