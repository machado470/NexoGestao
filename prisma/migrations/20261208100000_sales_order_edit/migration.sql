-- AlterTable
ALTER TABLE "SalesOrder" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "SalesOrderEdit" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "salesOrderId" TEXT NOT NULL,
    "entryKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "fromVersion" INTEGER NOT NULL,
    "toVersion" INTEGER NOT NULL,
    "summary" JSONB NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesOrderEdit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SalesOrderEdit_orgId_salesOrderId_idx" ON "SalesOrderEdit"("orgId", "salesOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "SalesOrderEdit_orgId_entryKey_key" ON "SalesOrderEdit"("orgId", "entryKey");

-- CreateIndex
CREATE UNIQUE INDEX "SalesOrderEdit_salesOrderId_toVersion_key" ON "SalesOrderEdit"("salesOrderId", "toVersion");

-- AddForeignKey
ALTER TABLE "SalesOrderEdit" ADD CONSTRAINT "SalesOrderEdit_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesOrderEdit" ADD CONSTRAINT "SalesOrderEdit_salesOrderId_orgId_fkey" FOREIGN KEY ("salesOrderId", "orgId") REFERENCES "SalesOrder"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ECOM-07: versões sempre crescentes e coerentes.
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_version_check" CHECK ("version" >= 0);
ALTER TABLE "SalesOrderEdit" ADD CONSTRAINT "SalesOrderEdit_versions_check" CHECK ("fromVersion" >= 0 AND "toVersion" = "fromVersion" + 1);
