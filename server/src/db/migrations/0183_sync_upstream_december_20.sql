CREATE TABLE "annotation_xpointer_failures" (
	"annotation_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"book_file_id" integer NOT NULL,
	"annotation_version" integer NOT NULL,
	"converter_version" integer NOT NULL,
	"retry_after" timestamp with time zone NOT NULL,
	CONSTRAINT "annotation_xpointer_failures_annotation_id_book_file_id_pk" PRIMARY KEY("annotation_id","book_file_id")
);
--> statement-breakpoint
CREATE TABLE "audiobook_up_next_items" (
	"user_id" integer NOT NULL,
	"book_id" integer NOT NULL,
	"position" integer NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audiobook_up_next_items_user_id_book_id_pk" PRIMARY KEY("user_id","book_id")
);
--> statement-breakpoint
CREATE TABLE "discovery_dismissals" (
	"user_id" integer NOT NULL,
	"work_hash" varchar(64) NOT NULL,
	"reason" varchar(8) DEFAULT 'hidden' NOT NULL,
	"work" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discovery_dismissals_user_id_work_hash_pk" PRIMARY KEY("user_id","work_hash")
);
--> statement-breakpoint
CREATE TABLE "discovery_mutes" (
	"user_id" integer NOT NULL,
	"kind" varchar(8) NOT NULL,
	"key" varchar(500) NOT NULL,
	"name" varchar(500) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discovery_mutes_user_id_kind_key_pk" PRIMARY KEY("user_id","kind","key")
);
--> statement-breakpoint
CREATE TABLE "discovery_saved" (
	"user_id" integer NOT NULL,
	"work_hash" varchar(64) NOT NULL,
	"work" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discovery_saved_user_id_work_hash_pk" PRIMARY KEY("user_id","work_hash")
);
--> statement-breakpoint
CREATE TABLE "discovery_seed_exclusions" (
	"user_id" integer NOT NULL,
	"book_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discovery_seed_exclusions_user_id_book_id_pk" PRIMARY KEY("user_id","book_id")
);
--> statement-breakpoint
CREATE TABLE "ai_quota_waits" (
	"connection_id" integer NOT NULL,
	"model" varchar(200) NOT NULL,
	"since" timestamp with time zone NOT NULL,
	"until" timestamp with time zone NOT NULL,
	"known" boolean NOT NULL,
	"message" text,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ai_quota_waits_connection_id_model_pk" PRIMARY KEY("connection_id","model")
);
--> statement-breakpoint
CREATE TABLE "story_guide_import_batches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"files" integer NOT NULL,
	"received" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_file_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "story_guide_imports" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"batch_id" uuid,
	"file_name" varchar(255) NOT NULL,
	"file_sha256" varchar(64) NOT NULL,
	"size" integer NOT NULL,
	"file" "bytea",
	"hints" jsonb,
	"sketch" bigint[],
	"any_book" boolean DEFAULT false NOT NULL,
	"book_id" integer,
	"file_id" integer,
	"status" varchar(16) NOT NULL,
	"reason" varchar(16),
	"text_key" varchar(64),
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"last_error" varchar(200),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "story_guide_imports_status_chk" CHECK ("story_guide_imports"."status" in ('checking', 'choose', 'attached', 'unchanged', 'kept', 'refused', 'waiting')),
	CONSTRAINT "story_guide_imports_file_chk" CHECK ("story_guide_imports"."status" not in ('checking', 'choose', 'waiting') or "story_guide_imports"."file" is not null)
);
--> statement-breakpoint
CREATE TABLE "story_guide_matches" (
	"text_key" varchar(64) NOT NULL,
	"source_key" varchar(64) NOT NULL,
	"version" smallint NOT NULL,
	"verdict" varchar(8),
	"reason" varchar(16),
	"located" double precision,
	"covers" double precision,
	"missing" jsonb,
	"choice" varchar(4),
	"chosen_by" integer,
	"carried_sha256" varchar(64),
	"places" "bytea",
	"attempts" smallint DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"last_error" varchar(200),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "story_guide_matches_text_key_source_key_pk" PRIMARY KEY("text_key","source_key"),
	CONSTRAINT "story_guide_matches_self_chk" CHECK ("story_guide_matches"."text_key" <> "story_guide_matches"."source_key"),
	CONSTRAINT "story_guide_matches_verdict_chk" CHECK ("story_guide_matches"."verdict" in ('accept', 'ask', 'refuse')),
	CONSTRAINT "story_guide_matches_choice_chk" CHECK ("story_guide_matches"."choice" in ('use', 'skip'))
);
--> statement-breakpoint
CREATE TABLE "story_guide_previous" (
	"text_key" varchar(64) PRIMARY KEY NOT NULL,
	"format" smallint NOT NULL,
	"pipeline" varchar(100) NOT NULL,
	"generation" integer NOT NULL,
	"payload" "bytea" NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"size" integer NOT NULL,
	"coverage" double precision NOT NULL,
	"models" jsonb,
	"cost_micros" bigint,
	"job_id" uuid,
	"built_at" timestamp with time zone NOT NULL,
	"copy_of" varchar(128),
	"origin" jsonb,
	"replaced_by" varchar(64) NOT NULL,
	"fix_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"replaced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "story_guide_previous_coverage_chk" CHECK ("story_guide_previous"."coverage" >= 0 and "story_guide_previous"."coverage" <= 1)
);
--> statement-breakpoint
CREATE TABLE "story_guide_prints" (
	"text_key" varchar(64) PRIMARY KEY NOT NULL,
	"version" smallint NOT NULL,
	"artifact_sha256" varchar(64) NOT NULL,
	"language" varchar(16),
	"words" integer NOT NULL,
	"letters" integer NOT NULL,
	"sketch" bigint[] NOT NULL,
	"landmarks" "bytea" NOT NULL,
	"spots" "bytea" NOT NULL,
	"sections" jsonb NOT NULL,
	"hints" jsonb NOT NULL,
	"candidates_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "story_guide_prints_letters_chk" CHECK ("story_guide_prints"."letters" > 0 and "story_guide_prints"."words" >= 0)
);
--> statement-breakpoint
ALTER TABLE "bulk_runs" DROP CONSTRAINT "bulk_runs_kind_chk";--> statement-breakpoint
ALTER TABLE "book_metadata" DROP CONSTRAINT "book_metadata_original_published_year_range_chk";--> statement-breakpoint
ALTER TABLE "annotations" DROP CONSTRAINT "annotations_origin_chk";--> statement-breakpoint
ALTER TABLE "provider_metadata_cache" DROP CONSTRAINT "provider_metadata_cache_namespace_chk";--> statement-breakpoint
DROP INDEX "book_series_normalized_name_uidx";--> statement-breakpoint
DROP INDEX "book_series_memberships_series_order_book_idx";--> statement-breakpoint
DROP INDEX "bm_series_id_order_book_id_idx";--> statement-breakpoint
DROP INDEX "bm_series_order_sort_idx";--> statement-breakpoint
DROP INDEX "bm_series_name_index_idx";--> statement-breakpoint
ALTER TABLE "hardcover_book_state" ALTER COLUMN "last_synced_rating" SET DATA TYPE real;--> statement-breakpoint
ALTER TABLE "ai_artifacts" ALTER COLUMN "pipeline" SET DATA TYPE varchar(100);--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "sort_name" varchar(600);--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "sort_name_source" varchar(8) DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "sort_name_rules_version" integer;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "name_key" text GENERATED ALWAYS AS (public.bookorbit_natural_key_v1(name)) STORED;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "sort_name_key" text GENERATED ALWAYS AS (public.bookorbit_natural_key_v1(COALESCE(sort_name, name))) STORED;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "kind" varchar(12) DEFAULT 'books' NOT NULL;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "issue_naming" jsonb;--> statement-breakpoint
ALTER TABLE "book_series_memberships" ADD COLUMN "series_order_date" date;--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "sort_title" varchar(1100);--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "sort_title_source" varchar(8) DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "sort_title_rules_version" integer;--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "title_key" text GENERATED ALWAYS AS (public.bookorbit_natural_key_v1(title)) STORED;--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "sort_title_key" text GENERATED ALWAYS AS (public.bookorbit_natural_key_v1(COALESCE(sort_title, title))) STORED;--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "published_date_precision" varchar(5);--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "issue_end_date" date;--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "issue_number_end" varchar(20);--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "issue_label" varchar(200);--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "issue_special" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "series_order_date" date;--> statement-breakpoint
ALTER TABLE "audiobook_progress" ADD COLUMN "client_kind" text;--> statement-breakpoint
ALTER TABLE "bookmarks" ADD COLUMN "page_index" integer;--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_variant" varchar(20);--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_c" smallint;--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_a" smallint;--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_w" smallint;--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_p" smallint;--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_i" smallint;--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_l" smallint;--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_e" smallint;--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "cawpile_score_tenths" smallint GENERATED ALWAYS AS (round((cawpile_c + cawpile_a + cawpile_w + cawpile_p + cawpile_i + cawpile_l + cawpile_e) * 10 / 7.0)::smallint) STORED;--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_variant" varchar(20);--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_c" smallint;--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_a" smallint;--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_w" smallint;--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_p" smallint;--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_i" smallint;--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_l" smallint;--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_e" smallint;--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD COLUMN "cawpile_score_tenths" smallint GENERATED ALWAYS AS (round((cawpile_c + cawpile_a + cawpile_w + cawpile_p + cawpile_i + cawpile_l + cawpile_e) * 10 / 7.0)::smallint) STORED;--> statement-breakpoint
ALTER TABLE "book_file_chapters" ADD COLUMN "extractor_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "read_aloud_jobs" ADD COLUMN "audio_source_map" jsonb;--> statement-breakpoint
ALTER TABLE "ai_artifacts" ADD COLUMN "copy_of" varchar(128);--> statement-breakpoint
ALTER TABLE "ai_artifacts" ADD COLUMN "origin" jsonb;--> statement-breakpoint
ALTER TABLE "book_file_texts" ADD COLUMN "sketch" bigint[];--> statement-breakpoint
ALTER TABLE "book_file_texts" ADD COLUMN "sketch_version" smallint;--> statement-breakpoint
ALTER TABLE "annotation_xpointer_failures" ADD CONSTRAINT "annotation_xpointer_failures_annotation_id_annotations_id_fk" FOREIGN KEY ("annotation_id") REFERENCES "public"."annotations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotation_xpointer_failures" ADD CONSTRAINT "annotation_xpointer_failures_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotation_xpointer_failures" ADD CONSTRAINT "annotation_xpointer_failures_book_file_id_book_files_id_fk" FOREIGN KEY ("book_file_id") REFERENCES "public"."book_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audiobook_up_next_items" ADD CONSTRAINT "audiobook_up_next_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audiobook_up_next_items" ADD CONSTRAINT "audiobook_up_next_items_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_dismissals" ADD CONSTRAINT "discovery_dismissals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_mutes" ADD CONSTRAINT "discovery_mutes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_saved" ADD CONSTRAINT "discovery_saved_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_seed_exclusions" ADD CONSTRAINT "discovery_seed_exclusions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_seed_exclusions" ADD CONSTRAINT "discovery_seed_exclusions_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_quota_waits" ADD CONSTRAINT "ai_quota_waits_connection_id_ai_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."ai_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_guide_import_batches" ADD CONSTRAINT "story_guide_import_batches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_guide_imports" ADD CONSTRAINT "story_guide_imports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_guide_imports" ADD CONSTRAINT "story_guide_imports_batch_id_story_guide_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."story_guide_import_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_guide_imports" ADD CONSTRAINT "story_guide_imports_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_guide_imports" ADD CONSTRAINT "story_guide_imports_file_id_book_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."book_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_guide_matches" ADD CONSTRAINT "story_guide_matches_chosen_by_users_id_fk" FOREIGN KEY ("chosen_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_guide_previous" ADD CONSTRAINT "story_guide_previous_job_id_ai_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."ai_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "annotation_xpointer_failures_file_idx" ON "annotation_xpointer_failures" USING btree ("book_file_id");--> statement-breakpoint
CREATE INDEX "audiobook_up_next_items_user_position_idx" ON "audiobook_up_next_items" USING btree ("user_id","position");--> statement-breakpoint
CREATE INDEX "audiobook_up_next_items_book_id_idx" ON "audiobook_up_next_items" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "discovery_dismissals_user_created_idx" ON "discovery_dismissals" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "discovery_saved_user_created_idx" ON "discovery_saved" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_quota_waits_until_idx" ON "ai_quota_waits" USING btree ("until");--> statement-breakpoint
CREATE INDEX "story_guide_import_batches_user_idx" ON "story_guide_import_batches" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "story_guide_import_batches_open_idx" ON "story_guide_import_batches" USING btree ("created_at") WHERE "story_guide_import_batches"."finished_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "story_guide_imports_open_uidx" ON "story_guide_imports" USING btree ("user_id","file_sha256","book_id") WHERE "story_guide_imports"."status" in ('checking', 'choose');--> statement-breakpoint
CREATE UNIQUE INDEX "story_guide_imports_any_book_uidx" ON "story_guide_imports" USING btree ("user_id","file_sha256") WHERE "story_guide_imports"."any_book" and "story_guide_imports"."status" in ('checking', 'choose', 'waiting');--> statement-breakpoint
CREATE INDEX "story_guide_imports_status_idx" ON "story_guide_imports" USING btree ("status","id");--> statement-breakpoint
CREATE INDEX "story_guide_imports_user_idx" ON "story_guide_imports" USING btree ("user_id","status","id");--> statement-breakpoint
CREATE INDEX "story_guide_imports_batch_idx" ON "story_guide_imports" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "story_guide_imports_book_idx" ON "story_guide_imports" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "story_guide_imports_file_idx" ON "story_guide_imports" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "story_guide_imports_text_idx" ON "story_guide_imports" USING btree ("text_key");--> statement-breakpoint
CREATE INDEX "story_guide_matches_source_idx" ON "story_guide_matches" USING btree ("source_key");--> statement-breakpoint
CREATE INDEX "story_guide_matches_chosen_by_idx" ON "story_guide_matches" USING btree ("chosen_by");--> statement-breakpoint
CREATE INDEX "story_guide_previous_expires_idx" ON "story_guide_previous" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "story_guide_previous_job_idx" ON "story_guide_previous" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "story_guide_prints_sketch_idx" ON "story_guide_prints" USING gin ("sketch");--> statement-breakpoint
CREATE INDEX "story_guide_prints_candidates_idx" ON "story_guide_prints" USING btree ("candidates_at");--> statement-breakpoint
CREATE UNIQUE INDEX "book_series_normalized_name_kind_uidx" ON "book_series" USING btree ("normalized_name","kind");--> statement-breakpoint
CREATE INDEX "book_series_kind_idx" ON "book_series" USING btree ("kind") WHERE "book_series"."kind" <> 'books';--> statement-breakpoint
CREATE INDEX "book_series_name_key_idx" ON "book_series" USING btree (("name_key" COLLATE "C"),"id");--> statement-breakpoint
CREATE INDEX "book_series_sort_name_key_idx" ON "book_series" USING btree (("sort_name_key" COLLATE "C"),"id");--> statement-breakpoint
CREATE INDEX "book_series_memberships_series_order_date_idx" ON "book_series_memberships" USING btree ("series_id","series_order_date","book_id") WHERE "book_series_memberships"."series_order_date" is not null;--> statement-breakpoint
CREATE INDEX "bm_discovery_title_idx" ON "book_metadata" USING btree (btrim(regexp_replace(lower(public.bookorbit_unaccent(replace(split_part(split_part(split_part("title", ':', 1), '(', 1), '[', 1), '&', ' and '))), '[[:space:][:punct:]]+', ' ', 'g')));--> statement-breakpoint
CREATE INDEX "bm_title_key_book_id_idx" ON "book_metadata" USING btree (("title_key" COLLATE "C"),"book_id");--> statement-breakpoint
CREATE INDEX "bm_sort_title_key_book_id_idx" ON "book_metadata" USING btree (("sort_title_key" COLLATE "C"),"book_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bookmarks_user_book_file_page_uidx" ON "bookmarks" USING btree ("user_id","book_id","book_file_id","page_index") WHERE "bookmarks"."page_index" is not null and "bookmarks"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "ai_artifacts_copy_of_idx" ON "ai_artifacts" USING btree ("feature","copy_of") WHERE "ai_artifacts"."copy_of" is not null;--> statement-breakpoint
CREATE INDEX "book_file_texts_sketch_idx" ON "book_file_texts" USING gin ("sketch");--> statement-breakpoint
CREATE INDEX "book_series_memberships_series_order_book_idx" ON "book_series_memberships" USING btree ("series_id",(CASE WHEN "series_unit" IN ('chapter', 'issue') THEN 1 WHEN "series_unit" IS NULL AND "series_index" IS NULL THEN 2 ELSE 0 END),"series_order_date",(ARRAY[split_part("series_volume_index", '.', 1)::numeric, CASE WHEN "series_volume_index" IS NULL THEN NULL WHEN strpos("series_volume_index", '.') = 0 THEN -1::numeric ELSE split_part("series_volume_index", '.', 2)::numeric END]),(CASE WHEN "series_index" IS NULL THEN NULL ELSE ARRAY[split_part("series_index", '.', 1)::numeric, CASE WHEN strpos("series_index", '.') = 0 THEN -1::numeric ELSE split_part("series_index", '.', 2)::numeric END] END),"series_index" COLLATE "C","book_id");--> statement-breakpoint
CREATE INDEX "bm_series_id_order_book_id_idx" ON "book_metadata" USING btree ("series_id",(CASE WHEN "series_unit" IN ('chapter', 'issue') THEN 1 WHEN "series_unit" IS NULL AND "series_index" IS NULL THEN 2 ELSE 0 END),"series_order_date",(ARRAY[split_part("series_volume_index", '.', 1)::numeric, CASE WHEN "series_volume_index" IS NULL THEN NULL WHEN strpos("series_volume_index", '.') = 0 THEN -1::numeric ELSE split_part("series_volume_index", '.', 2)::numeric END]),(CASE WHEN "series_index" IS NULL THEN NULL ELSE ARRAY[split_part("series_index", '.', 1)::numeric, CASE WHEN strpos("series_index", '.') = 0 THEN -1::numeric ELSE split_part("series_index", '.', 2)::numeric END] END),"series_index" COLLATE "C","book_id");--> statement-breakpoint
CREATE INDEX "bm_series_order_sort_idx" ON "book_metadata" USING btree ((CASE WHEN "series_unit" IN ('chapter', 'issue') THEN 1 WHEN "series_unit" IS NULL AND "series_index" IS NULL THEN 2 ELSE 0 END),"series_order_date",(ARRAY[split_part("series_volume_index", '.', 1)::numeric, CASE WHEN "series_volume_index" IS NULL THEN NULL WHEN strpos("series_volume_index", '.') = 0 THEN -1::numeric ELSE split_part("series_volume_index", '.', 2)::numeric END]),(CASE WHEN "series_index" IS NULL THEN NULL ELSE ARRAY[split_part("series_index", '.', 1)::numeric, CASE WHEN strpos("series_index", '.') = 0 THEN -1::numeric ELSE split_part("series_index", '.', 2)::numeric END] END),"series_index" COLLATE "C","book_id");--> statement-breakpoint
CREATE INDEX "bm_series_name_index_idx" ON "book_metadata" USING btree ("series_name",(CASE WHEN "series_unit" IN ('chapter', 'issue') THEN 1 WHEN "series_unit" IS NULL AND "series_index" IS NULL THEN 2 ELSE 0 END),(CASE WHEN "series_index" IS NULL THEN NULL ELSE ARRAY[split_part("series_index", '.', 1)::numeric, CASE WHEN strpos("series_index", '.') = 0 THEN -1::numeric ELSE split_part("series_index", '.', 2)::numeric END] END),"series_index" COLLATE "C");--> statement-breakpoint
ALTER TABLE "bulk_runs" ADD CONSTRAINT "bulk_runs_kind_chk" CHECK ("bulk_runs"."kind" in ('book-refresh-metadata', 'book-re-extract-cover', 'book-embed-audio-cover', 'author-refresh-metadata', 'book-move', 'book-read-aloud', 'book-story-guide', 'book-reset-sort-title'));--> statement-breakpoint
ALTER TABLE "book_series" ADD CONSTRAINT "book_series_sort_name_source_chk" CHECK ("book_series"."sort_name_source" in ('auto', 'embedded', 'manual'));--> statement-breakpoint
ALTER TABLE "book_series" ADD CONSTRAINT "book_series_kind_chk" CHECK ("book_series"."kind" in ('books', 'periodical'));--> statement-breakpoint
ALTER TABLE "book_metadata" ADD CONSTRAINT "bm_sort_title_source_chk" CHECK ("book_metadata"."sort_title_source" in ('auto', 'embedded', 'manual'));--> statement-breakpoint
ALTER TABLE "book_metadata" ADD CONSTRAINT "book_metadata_published_date_precision_chk" CHECK ("book_metadata"."published_date_precision" is null or "book_metadata"."published_date_precision" in ('day', 'month', 'year'));--> statement-breakpoint
ALTER TABLE "book_metadata" ADD CONSTRAINT "book_metadata_issue_number_end_format_chk" CHECK ("book_metadata"."issue_number_end" is null or "book_metadata"."issue_number_end" ~ '^[0-9]+([.][0-9]+)?$');--> statement-breakpoint
ALTER TABLE "book_metadata" ADD CONSTRAINT "book_metadata_original_published_year_range_chk" CHECK ("book_metadata"."original_published_year" is null or ("book_metadata"."original_published_year" >= 1 and "book_metadata"."original_published_year" <= 2200));--> statement-breakpoint
ALTER TABLE "annotations" ADD CONSTRAINT "annotations_origin_chk" CHECK ("annotations"."origin" in ('web', 'koreader', 'kobo', 'import'));--> statement-breakpoint
ALTER TABLE "bookmarks" ADD CONSTRAINT "bookmarks_page_index_chk" CHECK ("bookmarks"."page_index" is null or ("bookmarks"."page_index" >= 0 and "bookmarks"."cfi" is null and "bookmarks"."position_seconds" is null));--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD CONSTRAINT "reading_attempts_cawpile_variant_chk" CHECK ("reading_attempts"."cawpile_variant" is null or "reading_attempts"."cawpile_variant" in ('fiction', 'nonfiction'));--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD CONSTRAINT "reading_attempts_cawpile_complete_chk" CHECK (num_nulls("reading_attempts"."cawpile_variant", "reading_attempts"."cawpile_c", "reading_attempts"."cawpile_a", "reading_attempts"."cawpile_w", "reading_attempts"."cawpile_p", "reading_attempts"."cawpile_i", "reading_attempts"."cawpile_l", "reading_attempts"."cawpile_e") in (0, 8));--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD CONSTRAINT "reading_attempts_cawpile_range_chk" CHECK (least("reading_attempts"."cawpile_c", "reading_attempts"."cawpile_a", "reading_attempts"."cawpile_w", "reading_attempts"."cawpile_p", "reading_attempts"."cawpile_i", "reading_attempts"."cawpile_l", "reading_attempts"."cawpile_e") >= 1 and greatest("reading_attempts"."cawpile_c", "reading_attempts"."cawpile_a", "reading_attempts"."cawpile_w", "reading_attempts"."cawpile_p", "reading_attempts"."cawpile_i", "reading_attempts"."cawpile_l", "reading_attempts"."cawpile_e") <= 10);--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD CONSTRAINT "user_book_ratings_cawpile_variant_chk" CHECK ("user_book_ratings"."cawpile_variant" is null or "user_book_ratings"."cawpile_variant" in ('fiction', 'nonfiction'));--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD CONSTRAINT "user_book_ratings_cawpile_complete_chk" CHECK (num_nulls("user_book_ratings"."cawpile_variant", "user_book_ratings"."cawpile_c", "user_book_ratings"."cawpile_a", "user_book_ratings"."cawpile_w", "user_book_ratings"."cawpile_p", "user_book_ratings"."cawpile_i", "user_book_ratings"."cawpile_l", "user_book_ratings"."cawpile_e") in (0, 8));--> statement-breakpoint
ALTER TABLE "user_book_ratings" ADD CONSTRAINT "user_book_ratings_cawpile_range_chk" CHECK (least("user_book_ratings"."cawpile_c", "user_book_ratings"."cawpile_a", "user_book_ratings"."cawpile_w", "user_book_ratings"."cawpile_p", "user_book_ratings"."cawpile_i", "user_book_ratings"."cawpile_l", "user_book_ratings"."cawpile_e") >= 1 and greatest("user_book_ratings"."cawpile_c", "user_book_ratings"."cawpile_a", "user_book_ratings"."cawpile_w", "user_book_ratings"."cawpile_p", "user_book_ratings"."cawpile_i", "user_book_ratings"."cawpile_l", "user_book_ratings"."cawpile_e") <= 10);--> statement-breakpoint
ALTER TABLE "provider_metadata_cache" ADD CONSTRAINT "provider_metadata_cache_namespace_chk" CHECK ("provider_metadata_cache"."namespace" in ('book', 'author', 'discover'));--> statement-breakpoint
ALTER TABLE "ai_artifacts" ADD CONSTRAINT "ai_artifacts_copy_chk" CHECK ("ai_artifacts"."copy_of" is null or ("ai_artifacts"."copy_of" <> "ai_artifacts"."subject_key" and "ai_artifacts"."origin" is not null));