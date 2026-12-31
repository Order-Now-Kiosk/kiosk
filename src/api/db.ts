/** 이 기기에 남겨 두는 것. 전원이 꺼져도 남아야 하므로 IndexedDB 에 끝까지 적힌 뒤에 답한다 */
export interface Db {
  get<T>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  remove(key: string): Promise<void>
  /** 앞말이 같은 것 모두 */
  list<T>(prefix: string): Promise<Array<[string, T]>>
}

const STORE = 'kv'
const done = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  r.onsuccess = () => resolve(r.result)
  r.onerror = () => reject(r.error)
})

export async function openDb(name = 'ordernow-kiosk'): Promise<Db> {
  const open = indexedDB.open(name, 1)
  open.onupgradeneeded = () => open.result.createObjectStore(STORE)
  const db = await done(open)
  const write = (run: (s: IDBObjectStore) => void) => new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite', {durability: 'strict'})
    run(tx.objectStore(STORE))
    tx.oncomplete = () => resolve()
    tx.onabort = tx.onerror = () => reject(tx.error)
  })
  const read = () => db.transaction(STORE).objectStore(STORE)
  return {
    get: key => done(read().get(key)),
    set: (key, value) => write(s => s.put(value, key)),
    remove: key => write(s => s.delete(key)),
    async list<T>(prefix: string) {
      const range = IDBKeyRange.bound(prefix, prefix + '￿'), s = read(), [keys, values] = await Promise.all([done(s.getAllKeys(range)), done(s.getAll(range))])
      return keys.map((k, i): [string, T] => [String(k), values[i] as T])
    },
  }
}
