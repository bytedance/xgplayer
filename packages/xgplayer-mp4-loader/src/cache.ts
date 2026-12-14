export class Cache {
  _data: Record<string, any> = Object.create(null)

  set(id: string, data: any): void {
    this._data[id] = data
  }

  get(id: string): any {
    return this._data[id]
  }

  clear(): void {
    this._data = Object.create(null)
  }
}
