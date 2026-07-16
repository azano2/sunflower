ALTER TABLE "IdempotencyRecord"
DROP COLUMN "httpStatus",
DROP COLUMN "responseBody",
ADD COLUMN "result" JSONB;
