import { S3Client } from "@aws-sdk/client-s3";
import { afterEach, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { storeCatalogPhoto, withCatalogPhotoPreviews } from "./catalogPhotos";

const context = { user: { organizationId: "empresa-teste" } } as TrpcContext;
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jGb8AAAAASUVORK5CYII=";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("stores a raster photo under the tenant's key and signs its preview", async () => {
  vi.stubEnv("CATALOG_PHOTO_ENDPOINT", "https://objects.example.test");
  vi.stubEnv("CATALOG_PHOTO_REGION", "auto");
  vi.stubEnv("CATALOG_PHOTO_BUCKET", "photos");
  vi.stubEnv("CATALOG_PHOTO_ACCESS_KEY", "test-key");
  vi.stubEnv("CATALOG_PHOTO_SECRET_KEY", "test-secret");
  vi.stubEnv("CATALOG_PHOTO_URL_STYLE", "virtual-host");

  const upload = vi.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);
  await expect(storeCatalogPhoto(context, "data:image/png;base64,SGVsbG8=")).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(storeCatalogPhoto({ user: null } as TrpcContext, png)).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(upload).not.toHaveBeenCalled();

  const imageUrl = await storeCatalogPhoto(context, png);
  expect(imageUrl).toMatch(/^https:\/\/catalog-image\.invalid\/[a-f0-9]{64}$/);
  expect(upload).toHaveBeenCalledTimes(1);
  const [command] = upload.mock.calls[0];
  expect(command.input).toMatchObject({ Bucket: "photos", ContentType: "image/png" });

  const [item] = await withCatalogPhotoPreviews(context, [{ imageUrl }]);
  const preview = new URL(item.imagePreviewUrl!);
  expect(preview.pathname).toBe(`/${(command.input as { Key: string }).Key}`);
  expect(preview.searchParams.has("X-Amz-Signature")).toBe(true);

  const [other] = await withCatalogPhotoPreviews({ user: { organizationId: "outra-empresa" } } as TrpcContext, [{ imageUrl }]);
  expect(new URL(other.imagePreviewUrl!).pathname).not.toBe(preview.pathname);
});
