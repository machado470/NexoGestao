import { createHash } from "node:crypto";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { TRPCError } from "@trpc/server";
import { catalogPhotoReference, MAX_CATALOG_PHOTO_BYTES } from "../shared/commerce";
import type { TrpcContext } from "./_core/context";

function storage() {
  const { CATALOG_PHOTO_ENDPOINT: endpoint, CATALOG_PHOTO_REGION: region,
    CATALOG_PHOTO_BUCKET: bucket, CATALOG_PHOTO_ACCESS_KEY: accessKeyId,
    CATALOG_PHOTO_SECRET_KEY: secretAccessKey } = process.env;
  if (!endpoint || !region || !bucket || !accessKeyId || !secretAccessKey) return null;
  return {
    bucket,
    client: new S3Client({
      endpoint, region, forcePathStyle: process.env.CATALOG_PHOTO_URL_STYLE !== "virtual-host",
      credentials: { accessKeyId, secretAccessKey },
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    }),
  };
}

export const catalogPhotoEnabled = () => Boolean(storage());

function keyFor(organizationId: string, digest: string) {
  const tenant = createHash("sha256").update(organizationId).digest("hex");
  return `catalog/${tenant}/${digest}`;
}

export async function storeCatalogPhoto(ctx: TrpcContext, photo: string) {
  const organizationId = ctx.user?.organizationId;
  if (!organizationId) throw new TRPCError({ code: "FORBIDDEN" });
  const config = storage();
  if (!config) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Envio de fotos indisponível neste ambiente." });

  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(photo);
  const bytes = match ? Buffer.from(match[2], "base64") : Buffer.alloc(0);
  const contentType = match?.[1];
  const valid =
    (contentType === "image/jpeg" && bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) ||
    (contentType === "image/png" && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) ||
    (contentType === "image/webp" && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP");
  if (!valid || bytes.length > MAX_CATALOG_PHOTO_BYTES) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Escolha uma foto JPEG, PNG ou WebP de até 5 MB." });
  }

  const digest = createHash("sha256").update(bytes).digest("hex");
  try {
    await config.client.send(new PutObjectCommand({
      Bucket: config.bucket, Key: keyFor(organizationId, digest), Body: bytes, ContentType: contentType,
    }), { abortSignal: AbortSignal.timeout(15000) });
  } catch {
    throw new TRPCError({ code: "BAD_GATEWAY", message: "Não foi possível enviar a foto. Tente novamente." });
  }
  return `https://catalog-image.invalid/${digest}`;
}

export async function withCatalogPhotoPreviews<T extends { imageUrl: string | null }>(
  ctx: TrpcContext, items: T[],
) {
  const organizationId = ctx.user?.organizationId;
  const config = organizationId ? storage() : null;
  return Promise.all(items.map(async item => {
    const digest = catalogPhotoReference(item.imageUrl);
    if (!digest || !config || !organizationId) return { ...item, imagePreviewUrl: undefined };
    const imagePreviewUrl = await getSignedUrl(config.client, new GetObjectCommand({
      Bucket: config.bucket,
      Key: keyFor(organizationId, digest),
      ResponseContentDisposition: "inline",
    }), { expiresIn: 3600 });
    return { ...item, imagePreviewUrl };
  }));
}
