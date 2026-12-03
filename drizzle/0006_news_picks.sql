ALTER TABLE "news_items" ADD COLUMN "pick_date" date;--> statement-breakpoint
ALTER TABLE "news_items" ADD COLUMN "why" text;--> statement-breakpoint
ALTER TABLE "news_items" ADD COLUMN "venture_names" jsonb;--> statement-breakpoint
ALTER TABLE "news_items" ADD COLUMN "event_date" text;--> statement-breakpoint
CREATE INDEX "news_pick_idx" ON "news_items" USING btree ("pick_date");