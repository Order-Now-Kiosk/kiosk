const LOST_MS = 10_000

/** 서버와 이어져 있는지. 10초 넘게 한 번도 닿지 않으면 끊긴 것으로 본다 */
export class Link {
  lost = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly listeners = new Set<(lost: boolean) => void>()
  onChange(fn: (lost: boolean) => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }
  up(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.tell(false)
  }
  down(): void {
    if (this.lost) return
    this.timer ??= setTimeout(() => this.tell(true), LOST_MS)
  }
  private tell(lost: boolean): void {
    if (lost === this.lost) return
    this.lost = lost
    for (const f of this.listeners) f(lost)
  }
}
