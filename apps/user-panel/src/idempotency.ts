const KEY_BYTES = 16

function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0')
  }
  return out
}

// Guest phones on plain http:// LAN are not a secure context, so
// crypto.randomUUID() may be unavailable. Use getRandomValues() instead.
export function createIdempotencyKey(): string {
  const cryptoObj = globalThis.crypto
  if (!cryptoObj?.getRandomValues) {
    throw new Error('crypto.getRandomValues unavailable')
  }
  const bytes = new Uint8Array(KEY_BYTES)
  cryptoObj.getRandomValues(bytes)
  // Set RFC4122-ish version/variant bits so the string shape is stable,
  // but the source of randomness is always getRandomValues().
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytesToHex(bytes)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
