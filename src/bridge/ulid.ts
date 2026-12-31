const ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

export function ulid() {
  let time = Date.now()
  let head = ''
  for (let i = 0; i < 10; i++, time = Math.floor(time / 32)) head = ABC[time % 32] + head
  return head + [...crypto.getRandomValues(new Uint8Array(16))].map(b => ABC[b % 32]).join('')
}
