CREATE TABLE "part_web_offers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"url" text NOT NULL,
	"store" text NOT NULL,
	"title" text NOT NULL,
	"brand" text,
	"code" text,
	"price_cents" bigint NOT NULL,
	"shipping_cents" bigint DEFAULT 0 NOT NULL,
	"lead_time_days" smallint,
	"vehicle_id" uuid,
	"saved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone,
	CONSTRAINT "part_web_offers_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "part_web_offers_org_url_unique" UNIQUE("organization_id","url"),
	CONSTRAINT "part_web_offers_store_check" CHECK ("part_web_offers"."store" in ('mercado_livre','shopee','amazon','outra')),
	CONSTRAINT "part_web_offers_url_check" CHECK ("part_web_offers"."url" ~* '^https?://' and length("part_web_offers"."url") <= 2000),
	CONSTRAINT "part_web_offers_price_check" CHECK ("part_web_offers"."price_cents" > 0 and "part_web_offers"."shipping_cents" >= 0),
	CONSTRAINT "part_web_offers_lead_time_check" CHECK ("part_web_offers"."lead_time_days" is null or "part_web_offers"."lead_time_days" between 0 and 120)
);
--> statement-breakpoint
ALTER TABLE "part_offers" DROP CONSTRAINT "part_offers_provider_check";--> statement-breakpoint
ALTER TABLE "work_order_items" ADD COLUMN "offer_url" text;--> statement-breakpoint
ALTER TABLE "work_order_items" ADD COLUMN "offer_visible_to_customer" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "quote_items" ADD COLUMN "offer_url" text;--> statement-breakpoint
ALTER TABLE "quote_items" ADD COLUMN "customer_buys" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "part_web_offers" ADD CONSTRAINT "part_web_offers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "part_web_offers" ADD CONSTRAINT "part_web_offers_saved_by_users_id_fk" FOREIGN KEY ("saved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "part_web_offers" ADD CONSTRAINT "part_web_offers_vehicle_fk" FOREIGN KEY ("organization_id","vehicle_id") REFERENCES "public"."vehicles"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "part_web_offers_org_idx" ON "part_web_offers" USING btree ("organization_id","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "part_web_offers_title_idx" ON "part_web_offers" USING gin (immutable_unaccent(title) gin_trgm_ops);--> statement-breakpoint
ALTER TABLE "work_order_items" ADD CONSTRAINT "work_order_items_offer_url_check" CHECK ("work_order_items"."offer_url" is null or ("work_order_items"."offer_url" ~* '^https?://' and length("work_order_items"."offer_url") <= 2000));--> statement-breakpoint
ALTER TABLE "work_order_items" ADD CONSTRAINT "work_order_items_offer_visible_check" CHECK ("work_order_items"."offer_url" is not null or not "work_order_items"."offer_visible_to_customer");--> statement-breakpoint
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_offer_url_check" CHECK ("quote_items"."offer_url" is null or ("quote_items"."offer_url" ~* '^https?://' and length("quote_items"."offer_url") <= 2000));--> statement-breakpoint
ALTER TABLE "part_offers" ADD CONSTRAINT "part_offers_provider_check" CHECK ("part_offers"."provider" in ('internal','price_list','rfq','web_offer','mock'));--> statement-breakpoint
-- Anúncio salvo é da oficina que salvou: o mesmo isolamento de todo o resto.
SELECT app_enable_tenant_rls('part_web_offers');
