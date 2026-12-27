import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, randomUUID } from 'node:crypto'
import { open, rename, unlink } from 'node:fs/promises'
import { gunzipSync, gzipSync } from 'node:zlib'

/**
 * TL-08 — arquivo histórico: cabeçalho legível + blocos comprimidos (gzip) e cifrados (AES-256-GCM).
 *
 * Cada arquivo tem chave própria, derivada da chave mestra com um sal aleatório. O número do bloco e o cabeçalho
 * inteiro entram na autenticação: trocar a empresa ou o período, reordenar, repetir ou cortar blocos é recusado. O
 * último bloco traz o total, então um arquivo incompleto nunca passa por completo.
 */
const MAGIC = 'NEXO-ARQUIVO-1\n'
const MAX_FRAME = 64 * 1024 * 1024
export type ArchiveHeader = { orgId: string; category: string; from: string; to: string; keyId: string; salt: string }
export type ArchiveMeta = Pick<ArchiveHeader, 'orgId' | 'category' | 'from' | 'to'>

export function archiveKey(env: NodeJS.ProcessEnv = process.env) {
  const key = Buffer.from((env.ARCHIVE_ENCRYPTION_KEY ?? '').trim(), 'base64')
  if (key.length !== 32) throw new Error('ARCHIVE_ENCRYPTION_KEY precisa ter 32 bytes em base64 (openssl rand -base64 32).')
  return key
}
export const keyIdOf = (key: Buffer) => createHash('sha256').update('nexo-key-id').update(key).digest('hex').slice(0, 12)

const fileKey = (key: Buffer, salt: string) => Buffer.from(hkdfSync('sha256', key, Buffer.from(salt, 'hex'), 'nexo-archive', 32))
function nonce(index: number) { const iv = Buffer.alloc(12); iv.writeUInt32BE(index, 8); return iv }
const aad = (header: Buffer, index: number, last: boolean) => Buffer.concat([header, Buffer.from(`|${index}|${last ? 'fim' : 'bloco'}`)])

/**
 * Grava em um `.parcial` só desta execução. Quem chama confere e publica (`publish`) ou descarta (`discard`): duas
 * execuções do mesmo mês nunca escrevem no mesmo arquivo.
 */
export async function writeArchive(path: string, key: Buffer, meta: ArchiveMeta, batches: AsyncIterable<string[]>) {
  const headerData: ArchiveHeader = { ...meta, keyId: keyIdOf(key), salt: randomBytes(16).toString('hex') }
  const header = Buffer.from(JSON.stringify(headerData))
  const derived = fileKey(key, headerData.salt)
  const hash = createHash('sha256')
  const partial = `${path}.${randomUUID()}.parcial`
  const file = await open(partial, 'w', 0o600)
  let bytes = 0, index = 0, records = 0
  const put = async (chunk: Buffer) => { hash.update(chunk); bytes += chunk.length; await file.writeFile(chunk) }
  const frame = async (text: string, last: boolean) => {
    const cipher = createCipheriv('aes-256-gcm', derived, nonce(index))
    cipher.setAAD(aad(header, index, last))
    const body = Buffer.concat([cipher.update(gzipSync(text)), cipher.final()])
    const size = Buffer.alloc(5); size.writeUInt32BE(body.length, 0); size.writeUInt8(last ? 1 : 0, 4)
    await put(Buffer.concat([size, cipher.getAuthTag(), body]))
    index += 1
  }
  try {
    const size = Buffer.alloc(4); size.writeUInt32BE(header.length, 0)
    await put(Buffer.concat([Buffer.from(MAGIC), size, header]))
    for await (const lines of batches) { records += lines.length; await frame(lines.join('\n'), false) }
    await frame(JSON.stringify({ records }), true)
    await file.sync()
  } catch (error) {
    await file.close(); await unlink(partial).catch(() => undefined)
    throw error
  }
  await file.close()
  return { partial, publish: () => rename(partial, path), discard: () => unlink(partial).catch(() => undefined), records, bytes, sha256: hash.digest('hex'), keyId: headerData.keyId }
}

/** Entrega os registros bloco a bloco, cada um já autenticado. Só termina sem erro se o arquivo estiver completo. */
export async function* readArchive(path: string, key: Buffer, expected: ArchiveMeta): AsyncGenerator<string[]> {
  const file = await open(path, 'r')
  try {
    const take = async (length: number) => {
      const buffer = Buffer.alloc(length); let done = 0
      while (done < length) { const { bytesRead } = await file.read(buffer, done, length - done); if (!bytesRead) throw new Error('Arquivo histórico incompleto.'); done += bytesRead }
      return buffer
    }
    if ((await take(MAGIC.length)).toString() !== MAGIC) throw new Error('Não é um arquivo histórico do NexoGestão.')
    const headerSize = (await take(4)).readUInt32BE(0)
    if (headerSize > 4096) throw new Error('Cabeçalho inválido.')
    const header = await take(headerSize)
    let data: ArchiveHeader
    try { data = JSON.parse(header.toString()) } catch { throw new Error('Cabeçalho inválido.') }
    if (data.orgId !== expected.orgId || data.category !== expected.category || data.from !== expected.from || data.to !== expected.to) throw new Error('O arquivo é de outra empresa, categoria ou período.')
    if (data.keyId !== keyIdOf(key)) throw new Error('O arquivo foi cifrado com outra chave.')
    const derived = fileKey(key, data.salt)
    let records = 0
    for (let index = 0; ; index += 1) {
      const size = await take(5)
      const length = size.readUInt32BE(0), last = size.readUInt8(4) === 1
      if (length > MAX_FRAME) throw new Error('Bloco inválido.')
      const tag = await take(16), body = await take(length)
      let text: string
      try {
        const decipher = createDecipheriv('aes-256-gcm', derived, nonce(index), { authTagLength: 16 })
        decipher.setAAD(aad(header, index, last)); decipher.setAuthTag(tag)
        text = gunzipSync(Buffer.concat([decipher.update(body), decipher.final()])).toString()
      } catch { throw new Error(`Arquivo histórico alterado ou corrompido (bloco ${index}).`) }
      if (last) {
        if (JSON.parse(text).records !== records) throw new Error('A quantidade de registros não confere.')
        if ((await file.read(Buffer.alloc(1), 0, 1)).bytesRead) throw new Error('Há conteúdo depois do fim do arquivo.')
        return
      }
      const lines = text.split('\n'); records += lines.length
      yield lines
    }
  } finally { await file.close() }
}

export async function sha256File(path: string) {
  const file = await open(path, 'r'); const hash = createHash('sha256'); const buffer = Buffer.alloc(1 << 20)
  try { for (;;) { const { bytesRead } = await file.read(buffer, 0, buffer.length); if (!bytesRead) return hash.digest('hex'); hash.update(buffer.subarray(0, bytesRead)) } } finally { await file.close() }
}
