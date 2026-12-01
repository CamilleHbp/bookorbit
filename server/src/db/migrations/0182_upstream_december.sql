CREATE TABLE "book_request_upload_files" (
	"id" serial PRIMARY KEY NOT NULL,
	"download_id" integer NOT NULL,
	"path" varchar(1024) NOT NULL,
	"size_bytes" bigint NOT NULL,
	"received_bytes" bigint DEFAULT 0 NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"received_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_request_upload_files_status_chk" CHECK ("book_request_upload_files"."status" in ('pending', 'received')),
	CONSTRAINT "book_request_upload_files_size_positive_chk" CHECK ("book_request_upload_files"."size_bytes" > 0),
	CONSTRAINT "book_request_upload_files_received_range_chk" CHECK ("book_request_upload_files"."received_bytes" >= 0 and "book_request_upload_files"."received_bytes" <= "book_request_upload_files"."size_bytes")
);
--> statement-breakpoint
CREATE TABLE "user_achievement_resets" (
	"user_id" integer PRIMARY KEY NOT NULL,
	"count_from" date NOT NULL,
	"generation" integer DEFAULT 1 NOT NULL,
	"reset_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_achievement_resets_generation_chk" CHECK ("user_achievement_resets"."generation" >= 1)
);
--> statement-breakpoint
ALTER TABLE "annotation_positions" DROP CONSTRAINT "annotation_positions_format_chk";--> statement-breakpoint
ALTER TABLE "book_request_downloads" DROP CONSTRAINT "book_request_downloads_source_chk";--> statement-breakpoint
ALTER TABLE "upload_sessions" DROP CONSTRAINT "upload_sessions_target_kind_chk";--> statement-breakpoint
DROP INDEX "book_series_memberships_series_index_book_idx";--> statement-breakpoint
DROP INDEX "bm_series_id_index_book_id_idx";--> statement-breakpoint
DROP INDEX "bm_series_index_sort_idx";--> statement-breakpoint
DROP INDEX "bm_series_name_index_idx";--> statement-breakpoint
ALTER TABLE "libraries" ADD COLUMN "read_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "book_series_memberships" ADD COLUMN "series_unit" varchar(10);--> statement-breakpoint
ALTER TABLE "book_series_memberships" ADD COLUMN "series_volume_index" varchar(20);--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "series_unit" varchar(10);--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "series_volume_index" varchar(20);--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "rating_exact" real;--> statement-breakpoint
ALTER TABLE "reading_sessions" ADD COLUMN "file_format_snapshot" varchar(20);--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "rating_exact" real;--> statement-breakpoint
ALTER TABLE "book_request_downloads" ADD COLUMN "uploaded_by_user_id" integer;--> statement-breakpoint
ALTER TABLE "download_clients" ADD COLUMN "audiobook_category" varchar(100);--> statement-breakpoint
ALTER TABLE "download_clients" ADD COLUMN "comic_category" varchar(100);--> statement-breakpoint
ALTER TABLE "upload_sessions" ADD COLUMN "target_request_file_id" integer;--> statement-breakpoint
ALTER TABLE "book_request_upload_files" ADD CONSTRAINT "book_request_upload_files_download_id_book_request_downloads_id_fk" FOREIGN KEY ("download_id") REFERENCES "public"."book_request_downloads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_achievement_resets" ADD CONSTRAINT "user_achievement_resets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "book_request_upload_files_download_path_uidx" ON "book_request_upload_files" USING btree ("download_id","path");--> statement-breakpoint
ALTER TABLE "book_request_downloads" ADD CONSTRAINT "book_request_downloads_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "upload_sessions" ADD CONSTRAINT "upload_sessions_target_request_file_id_book_request_upload_files_id_fk" FOREIGN KEY ("target_request_file_id") REFERENCES "public"."book_request_upload_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "book_series_memberships_series_order_book_idx" ON "book_series_memberships" USING btree ("series_id",(CASE WHEN "series_unit" IN ('chapter', 'issue') THEN 1 ELSE 0 END),(ARRAY[split_part("series_volume_index", '.', 1)::numeric, CASE WHEN "series_volume_index" IS NULL THEN NULL WHEN strpos("series_volume_index", '.') = 0 THEN -1::numeric ELSE split_part("series_volume_index", '.', 2)::numeric END]),(CASE WHEN "series_index" IS NULL THEN NULL ELSE ARRAY[split_part("series_index", '.', 1)::numeric, CASE WHEN strpos("series_index", '.') = 0 THEN -1::numeric ELSE split_part("series_index", '.', 2)::numeric END] END),"series_index" COLLATE "C","book_id");--> statement-breakpoint
CREATE INDEX "bm_series_id_order_book_id_idx" ON "book_metadata" USING btree ("series_id",(CASE WHEN "series_unit" IN ('chapter', 'issue') THEN 1 ELSE 0 END),(ARRAY[split_part("series_volume_index", '.', 1)::numeric, CASE WHEN "series_volume_index" IS NULL THEN NULL WHEN strpos("series_volume_index", '.') = 0 THEN -1::numeric ELSE split_part("series_volume_index", '.', 2)::numeric END]),(CASE WHEN "series_index" IS NULL THEN NULL ELSE ARRAY[split_part("series_index", '.', 1)::numeric, CASE WHEN strpos("series_index", '.') = 0 THEN -1::numeric ELSE split_part("series_index", '.', 2)::numeric END] END),"series_index" COLLATE "C","book_id");--> statement-breakpoint
CREATE INDEX "bm_series_order_sort_idx" ON "book_metadata" USING btree ((CASE WHEN "series_unit" IN ('chapter', 'issue') THEN 1 ELSE 0 END),(ARRAY[split_part("series_volume_index", '.', 1)::numeric, CASE WHEN "series_volume_index" IS NULL THEN NULL WHEN strpos("series_volume_index", '.') = 0 THEN -1::numeric ELSE split_part("series_volume_index", '.', 2)::numeric END]),(CASE WHEN "series_index" IS NULL THEN NULL ELSE ARRAY[split_part("series_index", '.', 1)::numeric, CASE WHEN strpos("series_index", '.') = 0 THEN -1::numeric ELSE split_part("series_index", '.', 2)::numeric END] END),"series_index" COLLATE "C","book_id");--> statement-breakpoint
CREATE INDEX "upload_sessions_target_request_file_idx" ON "upload_sessions" USING btree ("target_request_file_id");--> statement-breakpoint
CREATE INDEX "bm_series_name_index_idx" ON "book_metadata" USING btree ("series_name",(CASE WHEN "series_unit" IN ('chapter', 'issue') THEN 1 ELSE 0 END),(CASE WHEN "series_index" IS NULL THEN NULL ELSE ARRAY[split_part("series_index", '.', 1)::numeric, CASE WHEN strpos("series_index", '.') = 0 THEN -1::numeric ELSE split_part("series_index", '.', 2)::numeric END] END),"series_index" COLLATE "C");--> statement-breakpoint
ALTER TABLE "book_series_memberships" ADD CONSTRAINT "book_series_memberships_series_unit_chk" CHECK ("book_series_memberships"."series_unit" is null or "book_series_memberships"."series_unit" in ('volume', 'chapter', 'issue'));--> statement-breakpoint
ALTER TABLE "book_series_memberships" ADD CONSTRAINT "book_series_memberships_series_volume_index_format_chk" CHECK ("book_series_memberships"."series_volume_index" is null or "book_series_memberships"."series_volume_index" ~ '^[0-9]+([.][0-9]+)?$');--> statement-breakpoint
ALTER TABLE "book_metadata" ADD CONSTRAINT "book_metadata_series_unit_chk" CHECK ("book_metadata"."series_unit" is null or "book_metadata"."series_unit" in ('volume', 'chapter', 'issue'));--> statement-breakpoint
ALTER TABLE "book_metadata" ADD CONSTRAINT "book_metadata_series_volume_index_format_chk" CHECK ("book_metadata"."series_volume_index" is null or "book_metadata"."series_volume_index" ~ '^[0-9]+([.][0-9]+)?$');--> statement-breakpoint
ALTER TABLE "annotation_positions" ADD CONSTRAINT "annotation_positions_format_chk" CHECK ("annotation_positions"."format" in ('cfi', 'xpointer', 'pdf', 'kobo_span', 'page'));--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD CONSTRAINT "reading_attempts_rating_exact_chk" CHECK ("reading_attempts"."rating_exact" is null or ("reading_attempts"."rating_exact" in (0.5, 1.5, 2.5, 3.5, 4.5) and "reading_attempts"."rating" is not null and "reading_attempts"."rating" = ceil("reading_attempts"."rating_exact")));--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD CONSTRAINT "user_book_ratings_rating_exact_chk" CHECK ("user_book_ratings"."rating_exact" is null or ("user_book_ratings"."rating_exact" in (0.5, 1.5, 2.5, 3.5, 4.5) and "user_book_ratings"."rating" is not null and "user_book_ratings"."rating" = ceil("user_book_ratings"."rating_exact")));--> statement-breakpoint
ALTER TABLE "book_request_downloads" ADD CONSTRAINT "book_request_downloads_source_chk" CHECK ("book_request_downloads"."source" in ('magnet', 'torrent_file', 'direct_url', 'nzb_file', 'upload'));--> statement-breakpoint
ALTER TABLE "upload_sessions" ADD CONSTRAINT "upload_sessions_target_kind_chk" CHECK ("upload_sessions"."target_kind" in ('library', 'existing_book', 'book_dock', 'book_request'));