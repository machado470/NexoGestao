ALTER TABLE "CatalogService"
  ADD COLUMN "photoBase64" TEXT,
  ADD COLUMN "photoHash" TEXT,
  ADD CONSTRAINT "CatalogService_photo_pair_check"
    CHECK (("photoBase64" IS NULL) = ("photoHash" IS NULL)),
  ADD CONSTRAINT "CatalogService_photo_size_check"
    CHECK (length("photoBase64") <= 87384);
