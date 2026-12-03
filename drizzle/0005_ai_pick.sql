ALTER TABLE "discoveries" ADD COLUMN "short_lead" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "discoveries" ADD COLUMN "score" integer;--> statement-breakpoint
ALTER TABLE "discoveries" ADD COLUMN "brief" jsonb;--> statement-breakpoint
ALTER TABLE "research_sessions" ADD COLUMN "candidates" jsonb;