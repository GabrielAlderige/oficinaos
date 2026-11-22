CREATE TABLE "assistant_alerts" (
	"organization_id" uuid NOT NULL,
	"month" text NOT NULL,
	"level" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_alerts_organization_id_month_level_pk" PRIMARY KEY("organization_id","month","level")
);
--> statement-breakpoint
CREATE TABLE "assistant_packs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"questions" integer NOT NULL,
	"price_cents" bigint NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"provider" text NOT NULL,
	"provider_charge_id" text,
	"pix_payload" text,
	"payment_url" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_at" timestamp with time zone,
	CONSTRAINT "assistant_packs_status_check" CHECK ("assistant_packs"."status" in ('PENDING','PAID','CANCELED','EXPIRED')),
	CONSTRAINT "assistant_packs_questions_check" CHECK ("assistant_packs"."questions" > 0)
);
--> statement-breakpoint
CREATE TABLE "assistant_usage" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid,
	"month" text NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'RESERVED' NOT NULL,
	"model" text NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micro_usd" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "assistant_usage_source_check" CHECK ("assistant_usage"."source" in ('PLAN', 'PACK')),
	CONSTRAINT "assistant_usage_status_check" CHECK ("assistant_usage"."status" in ('RESERVED', 'DONE', 'FAILED'))
);
--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_check";--> statement-breakpoint
ALTER TABLE "assistant_alerts" ADD CONSTRAINT "assistant_alerts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_packs" ADD CONSTRAINT "assistant_packs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_packs" ADD CONSTRAINT "assistant_packs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD CONSTRAINT "assistant_usage_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD CONSTRAINT "assistant_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "assistant_packs_provider_unique" ON "assistant_packs" USING btree ("provider","provider_charge_id");--> statement-breakpoint
CREATE INDEX "assistant_packs_org_idx" ON "assistant_packs" USING btree ("organization_id","status");--> statement-breakpoint
CREATE INDEX "assistant_usage_month_idx" ON "assistant_usage" USING btree ("organization_id","month","source","status");--> statement-breakpoint
CREATE INDEX "assistant_usage_source_idx" ON "assistant_usage" USING btree ("organization_id","source","status");--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_check" CHECK ("notifications"."type" in ('QUOTE_VIEWED','QUOTE_APPROVED','QUOTE_PARTIALLY_APPROVED','QUOTE_REJECTED','QUOTE_QUESTION','SUPPLIER_QUOTE_ANSWERED','PURCHASE_RECEIVED','APPOINTMENT_TOMORROW','QUOTE_NO_ANSWER','FOLLOW_UP_DUE','SATISFACTION_LOW','ASSISTANT_QUOTA_WARNING','ASSISTANT_QUOTA_EXHAUSTED'));