ALTER TABLE "work_order_items" ADD COLUMN "approved_total_cents" bigint;--> statement-breakpoint
-- o que já estava aprovado vira a referência de hoje: sem isso, nenhuma OS antiga teria base de comparação
UPDATE "work_order_items" SET "approved_total_cents" = "total_cents" WHERE "approval_status" = 'APPROVED';
--> statement-breakpoint
-- cronômetros que ficaram correndo em OS já finalizada, entregue ou cancelada: fecham na hora em que o serviço terminou
UPDATE "work_order_item_timers" AS t
SET "stopped_at" = greatest(t."started_at", coalesce(w."completed_at", w."delivered_at", w."canceled_at", now())),
    "minutes" = greatest(1, ceil(extract(epoch from (greatest(t."started_at", coalesce(w."completed_at", w."delivered_at", w."canceled_at", now())) - t."started_at")) / 60))::int
FROM "work_orders" AS w
WHERE t."stopped_at" IS NULL
  AND w."organization_id" = t."organization_id"
  AND w."id" = t."work_order_id"
  AND w."status" IN ('COMPLETED', 'DELIVERED', 'CANCELED');
