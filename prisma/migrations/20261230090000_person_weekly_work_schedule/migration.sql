-- Add explicit weekly work schedule; NULL means not configured. No backfill.
ALTER TABLE "Person" ADD COLUMN "weeklyWorkSchedule" JSONB;
