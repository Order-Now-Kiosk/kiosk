export class Store<T extends object> {
  private value: T
  private readonly listeners = new Set<() => void>()
  constructor(value: T) {
    this.value = value
  }
  get = (): T => this.value
  set(patch: Partial<T>): void {
    this.value = {...this.value, ...patch}
    for (const f of [...this.listeners]) f()
  }
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}
