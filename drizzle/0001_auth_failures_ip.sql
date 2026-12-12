ALTER TABLE "auth_failures" ADD COLUMN "ip" text;--> statement-breakpoint
CREATE INDEX "auth_failures_ip_created_idx" ON "auth_failures" USING btree ("ip","created_at");