CREATE UNIQUE INDEX "Transaction_completed_rollback_reference_key"
ON "Transaction"("referenceId")
WHERE "type" = 'ROLLBACK' AND "status" = 'COMPLETED';
