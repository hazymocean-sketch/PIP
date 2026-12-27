ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "biz" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "is_meeting" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "meeting_status" text;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lockin_ticks" (
	"day" date NOT NULL,
	"item" text NOT NULL,
	"done_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lockin_ticks_day_item_pk" PRIMARY KEY("day","item")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "prayer_times" (
	"day" date PRIMARY KEY NOT NULL,
	"fajr" text NOT NULL,
	"dhuhr" text NOT NULL,
	"asr" text NOT NULL,
	"maghrib" text NOT NULL,
	"isha" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "push_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "push_subscriptions_endpoint_unique" UNIQUE("endpoint")
);
