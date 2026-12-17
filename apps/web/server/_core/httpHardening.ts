import type { NextFunction, Request, RequestHandler, Response } from "express";
import fs from "fs";
import path from "path";
import { promisify } from "util";
import { gzip } from "zlib";

const gzipAsync = promisify(gzip);

/**
 * Endereço seguro para log: só o caminho. Links de nova senha, convite e confirmação de e-mail levam o
 * token na query, e busca leva nome de cliente; nada disso pode ir para o log.
 */
export function loggablePath(url: string | undefined): string {
  return (url ?? "").split(/[?#]/, 1)[0] || "/";
}

/**
 * Cabeçalhos de segurança de toda resposta do site. A CSP cobre só o que não depende de scripts ou
 * estilos (moldura, base, plugins e destino de formulário); restringir scripts exige homologação própria.
 */
export const securityHeaders: RequestHandler = (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  // Só este endereço e por 30 dias: ampliar (subdomínios, prazo) fica para quando houver domínio próprio.
  res.setHeader("Strict-Transport-Security", "max-age=2592000");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'");
  next();
};

const COMPRESSIBLE = new Map([
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".svg", "image/svg+xml"],
]);

/**
 * Arquivos de /assets têm o hash no nome: o conteúdo nunca muda para o mesmo endereço. O navegador pode
 * guardá-los por um ano, e o texto sai comprimido. Cada arquivo é comprimido uma vez por processo.
 */
export function hashedAssets(distPath: string): RequestHandler {
  const root = path.join(distPath, "assets") + path.sep;
  const cache = new Map<string, Promise<Buffer>>();
  return (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    let file: string;
    try {
      file = path.join(distPath, decodeURIComponent(loggablePath(req.url)));
    } catch {
      return next();
    }
    if (!file.startsWith(root)) return next();
    const type = COMPRESSIBLE.get(path.extname(file));
    fs.stat(file, (error, stat) => {
      if (error || !stat.isFile()) return next();
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      if (!type) return next();
      res.setHeader("Vary", "Accept-Encoding");
      if (req.headers.range || req.acceptsEncodings(["gzip", "identity"]) !== "gzip") return next();
      let body = cache.get(file);
      if (!body) {
        body = fs.promises.readFile(file).then(content => gzipAsync(content));
        body.catch(() => cache.delete(file));
        cache.set(file, body);
      }
      body.then(
        content => {
          res.setHeader("Content-Type", type);
          res.setHeader("Content-Encoding", "gzip");
          res.setHeader("Content-Length", String(content.length));
          res.status(200).end(req.method === "HEAD" ? undefined : content);
        },
        () => next()
      );
    });
  };
}
