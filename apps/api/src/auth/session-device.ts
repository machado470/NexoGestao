/**
 * F2 · Lote 12.1 — rótulo legível do aparelho a partir do navegador ("Chrome no Windows"). Só para a pessoa
 * reconhecer as próprias sessões; não identifica ninguém e não guarda IP.
 */
export function describeDevice(userAgent: string | null | undefined): string {
  const ua = (userAgent ?? '').slice(0, 400)
  if (!ua) return 'Aparelho não identificado'
  const browser =
    /Edg\//.test(ua) ? 'Edge'
      : /OPR\/|Opera/.test(ua) ? 'Opera'
      : /SamsungBrowser/.test(ua) ? 'Samsung Internet'
      : /Firefox\//.test(ua) ? 'Firefox'
      : /Chrome\/|CriOS/.test(ua) ? 'Chrome'
      : /Safari\//.test(ua) ? 'Safari'
      : /node|undici|curl|axios/i.test(ua) ? 'Integração'
      : 'Navegador'
  const system =
    /iPhone/.test(ua) ? 'iPhone'
      : /iPad/.test(ua) ? 'iPad'
      : /Android/.test(ua) ? 'Android'
      : /Windows/.test(ua) ? 'Windows'
      : /Mac OS X|Macintosh/.test(ua) ? 'macOS'
      : /Linux/.test(ua) ? 'Linux'
      : null
  return system ? `${browser} no ${system}` : browser
}
