ALTER TABLE "authors" ADD COLUMN "alias_group" uuid;--> statement-breakpoint
CREATE INDEX "authors_alias_group_idx" ON "authors" USING btree ("alias_group");