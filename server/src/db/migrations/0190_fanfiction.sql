CREATE TABLE "book_file_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_file_id" integer NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"file_hash" varchar(32) NOT NULL,
	"size_bytes" bigint NOT NULL,
	"reason" varchar(30) NOT NULL,
	"chapters" jsonb,
	"manifest_version" integer,
	"content_hash" varchar(64),
	"metadata_hash" varchar(64),
	"cover_hash" varchar(64),
	"change_kind" varchar(20) DEFAULT 'unknown' NOT NULL,
	"storage_path" varchar(4096),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_file_revisions_size_chk" CHECK ("book_file_revisions"."size_bytes" >= 0),
	CONSTRAINT "book_file_revisions_reason_chk" CHECK ("book_file_revisions"."reason" in ('baseline', 'external_change', 'file_write', 'fanficfare', 'rollback', 'replacement'))
);
--> statement-breakpoint
CREATE TABLE "revision_publications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"book_file_id" integer NOT NULL,
	"library_id" integer NOT NULL,
	"expected_book_id" integer,
	"expected_revision_id" uuid NOT NULL,
	"next_revision_id" uuid NOT NULL,
	"target_path" varchar(4096) NOT NULL,
	"staged_path" varchar(4096) NOT NULL,
	"backup_path" varchar(4096) NOT NULL,
	"previous_sha256" varchar(64) NOT NULL,
	"next_sha256" varchar(64) NOT NULL,
	"next_file_hash" varchar(32) NOT NULL,
	"next_size_bytes" bigint NOT NULL,
	"manifest" jsonb NOT NULL,
	"reason" varchar(30) NOT NULL,
	"owner_key" uuid,
	"state" varchar(30) DEFAULT 'prepared' NOT NULL,
	"owner_settled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "revision_publications_state_chk" CHECK ("revision_publications"."state" in ('prepared', 'filesystem_published', 'database_committed', 'cleanup_complete', 'failed')),
	CONSTRAINT "revision_publications_reason_chk" CHECK ("revision_publications"."reason" in ('fanficfare', 'rollback', 'file_write', 'replacement')),
	CONSTRAINT "revision_publications_size_chk" CHECK ("revision_publications"."next_size_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "canonical_reading_events" (
	"user_id" integer NOT NULL,
	"book_file_id" integer NOT NULL,
	"id" uuid NOT NULL,
	"device_id" varchar(128) NOT NULL,
	"device_sequence" bigint NOT NULL,
	"reset_generation" bigint NOT NULL,
	"occurred_at" timestamp (3) with time zone NOT NULL,
	"anchor" jsonb NOT NULL,
	CONSTRAINT "canonical_reading_events_user_id_book_file_id_id_pk" PRIMARY KEY("user_id","book_file_id","id"),
	CONSTRAINT "canonical_reading_events_sequence_chk" CHECK ("canonical_reading_events"."device_sequence" >= 0 and "canonical_reading_events"."device_sequence" <= 9007199254740991),
	CONSTRAINT "canonical_reading_events_generation_chk" CHECK ("canonical_reading_events"."reset_generation" >= 0 and "canonical_reading_events"."reset_generation" <= 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "reading_event_heads" (
	"user_id" integer NOT NULL,
	"book_file_id" integer NOT NULL,
	"reset_generation" bigint DEFAULT 0 NOT NULL,
	"event_id" uuid,
	CONSTRAINT "reading_event_heads_user_id_book_file_id_pk" PRIMARY KEY("user_id","book_file_id"),
	CONSTRAINT "reading_event_heads_generation_chk" CHECK ("reading_event_heads"."reset_generation" >= 0 and "reading_event_heads"."reset_generation" <= 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "reading_position_acknowledgements" (
	"user_id" integer NOT NULL,
	"book_file_id" integer NOT NULL,
	"device_id" varchar(128) NOT NULL,
	"copy_id" uuid NOT NULL,
	"acknowledgement" jsonb NOT NULL,
	CONSTRAINT "reading_position_acknowledgements_user_id_book_file_id_device_id_copy_id_pk" PRIMARY KEY("user_id","book_file_id","device_id","copy_id")
);
--> statement-breakpoint
CREATE TABLE "book_tag_sources" (
	"book_id" integer NOT NULL,
	"tag_id" integer NOT NULL,
	"source_key" varchar(100) NOT NULL,
	CONSTRAINT "book_tag_sources_book_id_tag_id_source_key_pk" PRIMARY KEY("book_id","tag_id","source_key")
);
--> statement-breakpoint
CREATE TABLE "book_dock_managed_imports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"library_id" integer NOT NULL,
	"folder_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"dock_file_id" integer NOT NULL,
	"metadata_source_key" varchar(100),
	"state" varchar(32) DEFAULT 'reserved' NOT NULL,
	"file_name" text NOT NULL,
	"source_path" text NOT NULL,
	"dock_path" text NOT NULL,
	"library_root" text NOT NULL,
	"destination_path" text NOT NULL,
	"book_folder_path" text NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"size_bytes" bigint NOT NULL,
	"book_id" integer,
	"book_file_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_dock_managed_imports_dock_file_id_unique" UNIQUE("dock_file_id"),
	CONSTRAINT "book_dock_managed_imports_destination_path_unique" UNIQUE("destination_path"),
	CONSTRAINT "book_dock_managed_imports_state_chk" CHECK ("book_dock_managed_imports"."state" in ('reserved', 'prepared', 'filesystem_published', 'database_committed', 'metadata_committed', 'cleanup_complete'))
);
--> statement-breakpoint
CREATE TABLE "book_dock_managed_uploads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"dock_file_id" integer,
	"library_id" integer,
	"user_id" integer,
	"owner_key" uuid,
	"state" varchar(20) DEFAULT 'uploading' NOT NULL,
	"sha256" varchar(64),
	"size_bytes" bigint DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_dock_managed_uploads_state_chk" CHECK ("book_dock_managed_uploads"."state" in ('uploading', 'ready', 'claimed')),
	CONSTRAINT "book_dock_managed_uploads_size_chk" CHECK ("book_dock_managed_uploads"."size_bytes" >= 0 and "book_dock_managed_uploads"."size_bytes" <= 134217728),
	CONSTRAINT "book_dock_managed_uploads_hash_chk" CHECK ("book_dock_managed_uploads"."sha256" is null or "book_dock_managed_uploads"."sha256" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE TABLE "fanfiction_activity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"library_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"source_id" uuid,
	"job_id" uuid,
	"event_key" varchar(100) NOT NULL,
	"kind" varchar(20) NOT NULL,
	"title" varchar(500) NOT NULL,
	"book_id" integer,
	"revision_id" uuid,
	"error_code" varchar(100),
	"notified_at" timestamp with time zone,
	"notification_attempts" integer DEFAULT 0 NOT NULL,
	"notification_run_after" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fanfiction_activity_event_key_unique" UNIQUE("event_key"),
	CONSTRAINT "fanfiction_activity_kind_chk" CHECK ("fanfiction_activity"."kind" in ('imported', 'updated', 'rolled_back', 'attention', 'failed', 'batch_completed'))
);
--> statement-breakpoint
CREATE TABLE "fanfiction_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" integer NOT NULL,
	"site" varchar(255) NOT NULL,
	"document" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"credential_generation" integer DEFAULT 1 NOT NULL,
	"has_password" boolean DEFAULT false NOT NULL,
	"cookie_count" integer DEFAULT 0 NOT NULL,
	"last_successful_at" timestamp with time zone,
	"error_code" varchar(100),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fanfiction_discovery_candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"library_id" integer NOT NULL,
	"book_id" integer NOT NULL,
	"book_file_id" integer NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"title" varchar(500) NOT NULL,
	"authors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"chapter_count" integer NOT NULL,
	"urls" jsonb NOT NULL,
	"state" varchar(20) NOT NULL,
	"error_code" varchar(100),
	"source_id" uuid,
	"review_job_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fanfiction_candidates_state_chk" CHECK ("fanfiction_discovery_candidates"."state" in ('pending', 'ambiguous', 'rejected', 'linked', 'failed')),
	CONSTRAINT "fanfiction_candidates_chapters_chk" CHECK ("fanfiction_discovery_candidates"."chapter_count" >= 0 and "fanfiction_discovery_candidates"."chapter_count" <= 10000)
);
--> statement-breakpoint
CREATE TABLE "fanfiction_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"library_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"token_version" integer NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"source_id" uuid,
	"input" jsonb,
	"source_version" integer,
	"expected_revision_id" uuid,
	"rollback_revision_id" uuid,
	"replacement_upload_id" uuid,
	"replacement_sha256" varchar(64),
	"replacement_reduction_approved" boolean DEFAULT false NOT NULL,
	"scheduled" boolean DEFAULT false NOT NULL,
	"kind" varchar(20) NOT NULL,
	"discovery" jsonb,
	"selection" jsonb,
	"source_selection" jsonb,
	"state" varchar(30) DEFAULT 'queued' NOT NULL,
	"url" text NOT NULL,
	"site" varchar(255) NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"fence" integer DEFAULT 0 NOT NULL,
	"lease_owner" uuid,
	"lease_expires_at" timestamp with time zone,
	"run_after" timestamp with time zone DEFAULT now() NOT NULL,
	"cancellation_requested" boolean DEFAULT false NOT NULL,
	"result" jsonb,
	"error_code" varchar(100),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fanfiction_jobs_attempts_chk" CHECK ("fanfiction_jobs"."attempts" >= 0 and "fanfiction_jobs"."fence" >= 0),
	CONSTRAINT "fanfiction_jobs_kind_chk" CHECK ("fanfiction_jobs"."kind" in ('preview', 'discovery', 'adopt', 'import', 'update', 'refresh', 'rollback', 'source_batch', 'replacement')),
	CONSTRAINT "fanfiction_jobs_state_chk" CHECK ("fanfiction_jobs"."state" in ('queued', 'running', 'succeeded', 'no_change', 'review_required', 'configuration_blocked', 'failed', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "fanfiction_source_batch_failures" (
	"job_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"error_code" varchar(100) NOT NULL,
	CONSTRAINT "fanfiction_source_batch_failures_job_id_source_id_pk" PRIMARY KEY("job_id","source_id")
);
--> statement-breakpoint
CREATE TABLE "fanfiction_source_batch_items" (
	"batch_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"user_id" integer NOT NULL,
	"child_job_id" uuid,
	"error_code" varchar(100),
	CONSTRAINT "fanfiction_source_batch_items_batch_id_source_id_pk" PRIMARY KEY("batch_id","source_id")
);
--> statement-breakpoint
CREATE TABLE "fanfiction_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"library_id" integer NOT NULL,
	"created_by" integer NOT NULL,
	"folder_id" integer,
	"maintainer_user_id" integer,
	"updates_enabled" boolean DEFAULT true NOT NULL,
	"update_policy" varchar(20) DEFAULT 'safe' NOT NULL,
	"book_id" integer,
	"book_file_id" integer,
	"canonical_url" text NOT NULL,
	"canonical_key" varchar(64) NOT NULL,
	"site" varchar(255) NOT NULL,
	"title" varchar(500) NOT NULL,
	"authors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"state" varchar(30) DEFAULT 'pending' NOT NULL,
	"chapter_count" integer DEFAULT 0 NOT NULL,
	"word_count" integer,
	"story_status" varchar(100) DEFAULT '' NOT NULL,
	"categories" jsonb,
	"raw_labels" jsonb,
	"label_mapping_version" integer,
	"tag_policy" varchar(20) DEFAULT 'review' NOT NULL,
	"interval_minutes" integer DEFAULT 1440,
	"next_check_at" timestamp with time zone,
	"last_checked_at" timestamp with time zone,
	"last_updated_at" timestamp with time zone,
	"attention_code" varchar(100),
	"metadata_review_pending" boolean DEFAULT false NOT NULL,
	"import_operation_id" uuid NOT NULL,
	"relative_path" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fanfiction_sources_import_operation_id_unique" UNIQUE("import_operation_id"),
	CONSTRAINT "fanfiction_sources_state_chk" CHECK ("fanfiction_sources"."state" in ('pending', 'active', 'paused', 'review_required', 'configuration_blocked', 'unlinked')),
	CONSTRAINT "fanfiction_sources_tag_policy_chk" CHECK ("fanfiction_sources"."tag_policy" in ('review', 'automatic')),
	CONSTRAINT "fanfiction_sources_interval_chk" CHECK ("fanfiction_sources"."interval_minutes" is null or "fanfiction_sources"."interval_minutes" >= 60),
	CONSTRAINT "fanfiction_sources_chapters_chk" CHECK ("fanfiction_sources"."chapter_count" >= 0 and ("fanfiction_sources"."word_count" is null or "fanfiction_sources"."word_count" >= 0))
);
--> statement-breakpoint
CREATE TABLE "koreader_delivery_devices" (
	"user_id" integer NOT NULL,
	"device_id" varchar(100) NOT NULL,
	"plugin_version" varchar(64) NOT NULL,
	"contact_sequence" bigint DEFAULT 0 NOT NULL,
	"delivery_capability_version" integer DEFAULT 0 NOT NULL,
	"position_capability_version" integer DEFAULT 0 NOT NULL,
	"policy" varchar(20) DEFAULT 'notify' NOT NULL,
	"policy_version" integer DEFAULT 1 NOT NULL,
	"last_contact_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "koreader_delivery_devices_user_id_device_id_pk" PRIMARY KEY("user_id","device_id"),
	CONSTRAINT "koreader_delivery_devices_policy_chk" CHECK ("koreader_delivery_devices"."policy" in ('notify', 'automatic', 'ignore')),
	CONSTRAINT "koreader_delivery_devices_versions_chk" CHECK ("koreader_delivery_devices"."policy_version" > 0 and "koreader_delivery_devices"."contact_sequence" >= 0 and "koreader_delivery_devices"."delivery_capability_version" >= 0 and "koreader_delivery_devices"."position_capability_version" >= 0)
);
--> statement-breakpoint
CREATE TABLE "koreader_delivery_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" integer NOT NULL,
	"installed_copy_id" uuid NOT NULL,
	"library_id" integer NOT NULL,
	"revision_id" uuid NOT NULL,
	"request_key" uuid NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"size_bytes" bigint NOT NULL,
	"expected_local_sha256" varchar(64) NOT NULL,
	"expected_local_size_bytes" bigint NOT NULL,
	"pathname" varchar(4096) NOT NULL,
	"mode" varchar(12) NOT NULL,
	"installation_state" varchar(30) DEFAULT 'requested' NOT NULL,
	"restoration_state" varchar(30) DEFAULT 'verification_pending' NOT NULL,
	"failure_code" varchar(40),
	"restoration_failure_code" varchar(80),
	"restoration_native_position" varchar(4096),
	"cancelled_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"fence" integer DEFAULT 0 NOT NULL,
	"lease_token" uuid,
	"claim_id" uuid,
	"lease_expires_at" timestamp with time zone,
	"report_sequence" bigint DEFAULT 0 NOT NULL,
	"report_hash" varchar(64),
	"publication_token" uuid,
	"publication_expires_at" timestamp with time zone,
	"installed_at" timestamp with time zone,
	"restored_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "koreader_delivery_installation_chk" CHECK ("koreader_delivery_jobs"."installation_state" in ('requested', 'waiting_for_uploads', 'waiting_for_close', 'downloading', 'installed')),
	CONSTRAINT "koreader_delivery_restoration_chk" CHECK ("koreader_delivery_jobs"."restoration_state" in ('verification_pending', 'verified', 'approximate', 'failed')),
	CONSTRAINT "koreader_delivery_mode_chk" CHECK ("koreader_delivery_jobs"."mode" in ('manual', 'automatic')),
	CONSTRAINT "koreader_delivery_identity_chk" CHECK ("koreader_delivery_jobs"."sha256" ~ '^[a-f0-9]{64}$' and "koreader_delivery_jobs"."expected_local_sha256" ~ '^[a-f0-9]{64}$' and "koreader_delivery_jobs"."size_bytes" >= 0 and "koreader_delivery_jobs"."expected_local_size_bytes" >= 0),
	CONSTRAINT "koreader_delivery_counter_chk" CHECK ("koreader_delivery_jobs"."version" > 0 and "koreader_delivery_jobs"."attempt" > 0 and "koreader_delivery_jobs"."fence" >= 0 and "koreader_delivery_jobs"."report_sequence" >= 0)
);
--> statement-breakpoint
CREATE TABLE "koreader_installed_copies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" integer NOT NULL,
	"device_id" varchar(100) NOT NULL,
	"copy_id" uuid NOT NULL,
	"book_file_id" integer NOT NULL,
	"pathname" varchar(4096) NOT NULL,
	"pathname_hash" varchar(64) NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"size_bytes" bigint NOT NULL,
	"revision_id" uuid,
	"report_sequence" bigint NOT NULL,
	"report_hash" varchar(64) NOT NULL,
	"policy" varchar(20),
	"policy_version" integer DEFAULT 1 NOT NULL,
	"policy_acknowledgement" varchar(50),
	"delivery_check_after" timestamp with time zone DEFAULT now() NOT NULL,
	"last_contact_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "koreader_copies_policy_chk" CHECK ("koreader_installed_copies"."policy" is null or "koreader_installed_copies"."policy" in ('notify', 'automatic', 'ignore')),
	CONSTRAINT "koreader_copies_values_chk" CHECK ("koreader_installed_copies"."policy_version" > 0 and "koreader_installed_copies"."report_sequence" > 0 and "koreader_installed_copies"."size_bytes" >= 0 and "koreader_installed_copies"."sha256" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE TABLE "book_genre_sources" (
	"book_id" integer NOT NULL,
	"genre_id" integer NOT NULL,
	"source_key" varchar(100) NOT NULL,
	CONSTRAINT "book_genre_sources_book_id_genre_id_source_key_pk" PRIMARY KEY("book_id","genre_id","source_key")
);
--> statement-breakpoint
CREATE TABLE "library_tag_rulebooks" (
	"library_id" integer PRIMARY KEY NOT NULL,
	"rulebook_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tag_matching_exclusions" (
	"id" serial PRIMARY KEY NOT NULL,
	"book_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"tag_id" integer,
	"genre_id" integer,
	CONSTRAINT "tag_match_exclusion_one_chk" CHECK (num_nonnulls("tag_matching_exclusions"."tag_id","tag_matching_exclusions"."genre_id")=1)
);
--> statement-breakpoint
CREATE TABLE "tag_matching_job_items" (
	"job_id" uuid NOT NULL,
	"book_id" integer NOT NULL,
	"fingerprint" varchar(64) NOT NULL,
	"change" jsonb NOT NULL,
	"override_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"state" varchar(20) DEFAULT 'pending' NOT NULL,
	CONSTRAINT "tag_matching_job_items_job_id_book_id_pk" PRIMARY KEY("job_id","book_id")
);
--> statement-breakpoint
CREATE TABLE "tag_matching_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" integer NOT NULL,
	"rulebook_id" integer NOT NULL,
	"version" integer NOT NULL,
	"state" varchar(20) DEFAULT 'previewing' NOT NULL,
	"approved_at" timestamp with time zone,
	"cursor" integer DEFAULT 0 NOT NULL,
	"processed" integer DEFAULT 0 NOT NULL,
	"changed" integer DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"error" varchar(500),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tag_matching_observations" (
	"id" serial PRIMARY KEY NOT NULL,
	"book_id" integer NOT NULL,
	"source_key" varchar(100) NOT NULL,
	"rulebook_id" integer NOT NULL,
	"source" varchar(200) NOT NULL,
	"field" varchar(20) NOT NULL,
	"key" varchar(1000) NOT NULL,
	"value" varchar(500) NOT NULL,
	"status" varchar(12) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tag_matching_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rulebook_id" integer NOT NULL,
	"source" varchar(200) DEFAULT '' NOT NULL,
	"field" varchar(20) NOT NULL,
	"value" varchar(500) NOT NULL,
	"key" varchar(1000) NOT NULL,
	"action" varchar(10) NOT NULL,
	CONSTRAINT "tag_match_rule_action_chk" CHECK ("tag_matching_rules"."action" in ('match','ignore')),
	CONSTRAINT "tag_match_rule_field_chk" CHECK ("tag_matching_rules"."field" in ('tags','genres','fandoms','characters','relationships','warnings','rating'))
);
--> statement-breakpoint
CREATE TABLE "tag_matching_snapshots" (
	"book_id" integer NOT NULL,
	"source_key" varchar(100) NOT NULL,
	"source" varchar(200) NOT NULL,
	"user_id" integer NOT NULL,
	"rulebook_id" integer NOT NULL,
	"version" integer NOT NULL,
	"labels" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tag_matching_snapshots_book_id_source_key_pk" PRIMARY KEY("book_id","source_key")
);
--> statement-breakpoint
CREATE TABLE "tag_matching_targets" (
	"id" serial PRIMARY KEY NOT NULL,
	"rule_id" uuid NOT NULL,
	"tag_id" integer,
	"genre_id" integer,
	CONSTRAINT "tag_match_target_one_chk" CHECK (num_nonnulls("tag_matching_targets"."tag_id","tag_matching_targets"."genre_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "tag_rulebooks" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tag_rulebooks_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
ALTER TABLE "book_file_hash_history" DROP CONSTRAINT "book_file_hash_history_reason_chk";--> statement-breakpoint
ALTER TABLE "book_files" ADD COLUMN "sha256" varchar(64);--> statement-breakpoint
ALTER TABLE "book_files" ADD COLUMN "current_revision_id" varchar(36);--> statement-breakpoint
ALTER TABLE "book_genres" ADD COLUMN "managed_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "book_tags" ADD COLUMN "managed_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "annotations" ADD COLUMN "source_anchor" jsonb;--> statement-breakpoint
ALTER TABLE "book_dock_files" ADD COLUMN "ingestion_mode" varchar(20) DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE "book_file_revisions" ADD CONSTRAINT "book_file_revisions_book_file_id_book_files_id_fk" FOREIGN KEY ("book_file_id") REFERENCES "public"."book_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revision_publications" ADD CONSTRAINT "revision_publications_book_file_id_book_files_id_fk" FOREIGN KEY ("book_file_id") REFERENCES "public"."book_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revision_publications" ADD CONSTRAINT "revision_publications_library_id_libraries_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."libraries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "canonical_reading_events" ADD CONSTRAINT "canonical_reading_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "canonical_reading_events" ADD CONSTRAINT "canonical_reading_events_book_file_id_book_files_id_fk" FOREIGN KEY ("book_file_id") REFERENCES "public"."book_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_event_heads" ADD CONSTRAINT "reading_event_heads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_event_heads" ADD CONSTRAINT "reading_event_heads_book_file_id_book_files_id_fk" FOREIGN KEY ("book_file_id") REFERENCES "public"."book_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_position_acknowledgements" ADD CONSTRAINT "reading_position_acknowledgements_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_position_acknowledgements" ADD CONSTRAINT "reading_position_acknowledgements_book_file_id_book_files_id_fk" FOREIGN KEY ("book_file_id") REFERENCES "public"."book_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_tag_sources" ADD CONSTRAINT "book_tag_sources_book_id_tag_id_book_tags_book_id_tag_id_fk" FOREIGN KEY ("book_id","tag_id") REFERENCES "public"."book_tags"("book_id","tag_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_dock_managed_imports" ADD CONSTRAINT "book_dock_managed_imports_library_id_libraries_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."libraries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_dock_managed_imports" ADD CONSTRAINT "book_dock_managed_imports_folder_id_library_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."library_folders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_dock_managed_imports" ADD CONSTRAINT "book_dock_managed_imports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_dock_managed_imports" ADD CONSTRAINT "book_dock_managed_imports_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_dock_managed_imports" ADD CONSTRAINT "book_dock_managed_imports_book_file_id_book_files_id_fk" FOREIGN KEY ("book_file_id") REFERENCES "public"."book_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_dock_managed_uploads" ADD CONSTRAINT "book_dock_managed_uploads_dock_file_id_book_dock_files_id_fk" FOREIGN KEY ("dock_file_id") REFERENCES "public"."book_dock_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_dock_managed_uploads" ADD CONSTRAINT "book_dock_managed_uploads_library_id_libraries_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."libraries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_dock_managed_uploads" ADD CONSTRAINT "book_dock_managed_uploads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_activity" ADD CONSTRAINT "fanfiction_activity_library_id_libraries_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."libraries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_activity" ADD CONSTRAINT "fanfiction_activity_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_activity" ADD CONSTRAINT "fanfiction_activity_source_id_fanfiction_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."fanfiction_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_activity" ADD CONSTRAINT "fanfiction_activity_job_id_fanfiction_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."fanfiction_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_activity" ADD CONSTRAINT "fanfiction_activity_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_connections" ADD CONSTRAINT "fanfiction_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_discovery_candidates" ADD CONSTRAINT "fanfiction_discovery_candidates_library_id_libraries_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."libraries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_discovery_candidates" ADD CONSTRAINT "fanfiction_discovery_candidates_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_discovery_candidates" ADD CONSTRAINT "fanfiction_discovery_candidates_book_file_id_book_files_id_fk" FOREIGN KEY ("book_file_id") REFERENCES "public"."book_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_discovery_candidates" ADD CONSTRAINT "fanfiction_discovery_candidates_source_id_fanfiction_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."fanfiction_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_discovery_candidates" ADD CONSTRAINT "fanfiction_discovery_candidates_review_job_id_fanfiction_jobs_id_fk" FOREIGN KEY ("review_job_id") REFERENCES "public"."fanfiction_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_jobs" ADD CONSTRAINT "fanfiction_jobs_library_id_libraries_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."libraries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_jobs" ADD CONSTRAINT "fanfiction_jobs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_jobs" ADD CONSTRAINT "fanfiction_jobs_source_id_fanfiction_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."fanfiction_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_source_batch_failures" ADD CONSTRAINT "fanfiction_source_batch_failures_job_id_fanfiction_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."fanfiction_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_source_batch_failures" ADD CONSTRAINT "fanfiction_source_batch_failures_source_id_fanfiction_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."fanfiction_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_source_batch_items" ADD CONSTRAINT "fanfiction_source_batch_items_batch_id_fanfiction_jobs_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."fanfiction_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_source_batch_items" ADD CONSTRAINT "fanfiction_source_batch_items_source_id_fanfiction_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."fanfiction_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_source_batch_items" ADD CONSTRAINT "fanfiction_source_batch_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_source_batch_items" ADD CONSTRAINT "fanfiction_source_batch_items_child_job_id_fanfiction_jobs_id_fk" FOREIGN KEY ("child_job_id") REFERENCES "public"."fanfiction_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_sources" ADD CONSTRAINT "fanfiction_sources_library_id_libraries_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."libraries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_sources" ADD CONSTRAINT "fanfiction_sources_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_sources" ADD CONSTRAINT "fanfiction_sources_folder_id_library_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."library_folders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_sources" ADD CONSTRAINT "fanfiction_sources_maintainer_user_id_users_id_fk" FOREIGN KEY ("maintainer_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_sources" ADD CONSTRAINT "fanfiction_sources_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fanfiction_sources" ADD CONSTRAINT "fanfiction_sources_book_file_id_book_files_id_fk" FOREIGN KEY ("book_file_id") REFERENCES "public"."book_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "koreader_delivery_devices" ADD CONSTRAINT "koreader_delivery_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "koreader_delivery_jobs" ADD CONSTRAINT "koreader_delivery_jobs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "koreader_delivery_jobs" ADD CONSTRAINT "koreader_delivery_jobs_installed_copy_id_koreader_installed_copies_id_fk" FOREIGN KEY ("installed_copy_id") REFERENCES "public"."koreader_installed_copies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "koreader_delivery_jobs" ADD CONSTRAINT "koreader_delivery_jobs_revision_id_book_file_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."book_file_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "koreader_installed_copies" ADD CONSTRAINT "koreader_installed_copies_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "koreader_installed_copies" ADD CONSTRAINT "koreader_installed_copies_book_file_id_book_files_id_fk" FOREIGN KEY ("book_file_id") REFERENCES "public"."book_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "koreader_installed_copies" ADD CONSTRAINT "koreader_installed_copies_revision_id_book_file_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."book_file_revisions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "koreader_installed_copies" ADD CONSTRAINT "koreader_copies_device_fk" FOREIGN KEY ("user_id","device_id") REFERENCES "public"."koreader_delivery_devices"("user_id","device_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_genre_sources" ADD CONSTRAINT "book_genre_sources_book_id_genre_id_book_genres_book_id_genre_id_fk" FOREIGN KEY ("book_id","genre_id") REFERENCES "public"."book_genres"("book_id","genre_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_tag_rulebooks" ADD CONSTRAINT "library_tag_rulebooks_library_id_libraries_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."libraries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_tag_rulebooks" ADD CONSTRAINT "library_tag_rulebooks_rulebook_id_tag_rulebooks_id_fk" FOREIGN KEY ("rulebook_id") REFERENCES "public"."tag_rulebooks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_matching_exclusions" ADD CONSTRAINT "tag_matching_exclusions_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_matching_exclusions" ADD CONSTRAINT "tag_matching_exclusions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_matching_exclusions" ADD CONSTRAINT "tag_matching_exclusions_tag_id_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_matching_exclusions" ADD CONSTRAINT "tag_matching_exclusions_genre_id_genres_id_fk" FOREIGN KEY ("genre_id") REFERENCES "public"."genres"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_matching_job_items" ADD CONSTRAINT "tag_matching_job_items_job_id_tag_matching_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."tag_matching_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_matching_job_items" ADD CONSTRAINT "tag_matching_job_items_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_matching_jobs" ADD CONSTRAINT "tag_matching_jobs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_matching_jobs" ADD CONSTRAINT "tag_matching_jobs_rulebook_id_tag_rulebooks_id_fk" FOREIGN KEY ("rulebook_id") REFERENCES "public"."tag_rulebooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_matching_observations" ADD CONSTRAINT "tag_matching_observations_rulebook_id_tag_rulebooks_id_fk" FOREIGN KEY ("rulebook_id") REFERENCES "public"."tag_rulebooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_matching_observations" ADD CONSTRAINT "tag_matching_observations_book_id_source_key_tag_matching_snapshots_book_id_source_key_fk" FOREIGN KEY ("book_id","source_key") REFERENCES "public"."tag_matching_snapshots"("book_id","source_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_matching_rules" ADD CONSTRAINT "tag_matching_rules_rulebook_id_tag_rulebooks_id_fk" FOREIGN KEY ("rulebook_id") REFERENCES "public"."tag_rulebooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_matching_snapshots" ADD CONSTRAINT "tag_matching_snapshots_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_matching_snapshots" ADD CONSTRAINT "tag_matching_snapshots_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_matching_snapshots" ADD CONSTRAINT "tag_matching_snapshots_rulebook_id_tag_rulebooks_id_fk" FOREIGN KEY ("rulebook_id") REFERENCES "public"."tag_rulebooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_matching_targets" ADD CONSTRAINT "tag_matching_targets_rule_id_tag_matching_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."tag_matching_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_matching_targets" ADD CONSTRAINT "tag_matching_targets_tag_id_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_matching_targets" ADD CONSTRAINT "tag_matching_targets_genre_id_genres_id_fk" FOREIGN KEY ("genre_id") REFERENCES "public"."genres"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_rulebooks" ADD CONSTRAINT "tag_rulebooks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "book_file_revisions_file_created_idx" ON "book_file_revisions" USING btree ("book_file_id","created_at","id");--> statement-breakpoint
CREATE INDEX "book_file_revisions_file_sha256_idx" ON "book_file_revisions" USING btree ("book_file_id","sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "revision_publications_owner_idx" ON "revision_publications" USING btree ("owner_key") WHERE "revision_publications"."state" <> 'failed';--> statement-breakpoint
CREATE INDEX "revision_publications_pending_owner_idx" ON "revision_publications" USING btree ("id") WHERE "revision_publications"."owner_key" is not null and "revision_publications"."owner_settled_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "revision_publications_active_file_idx" ON "revision_publications" USING btree ("book_file_id") WHERE "revision_publications"."state" in ('prepared', 'filesystem_published');--> statement-breakpoint
CREATE INDEX "revision_publications_recovery_idx" ON "revision_publications" USING btree ("state","created_at","id");--> statement-breakpoint
CREATE INDEX "revision_publications_file_idx" ON "revision_publications" USING btree ("book_file_id");--> statement-breakpoint
CREATE INDEX "revision_publications_library_file_idx" ON "revision_publications" USING btree ("library_id","book_file_id","created_at");--> statement-breakpoint
CREATE INDEX "canonical_reading_events_file_idx" ON "canonical_reading_events" USING btree ("book_file_id");--> statement-breakpoint
CREATE UNIQUE INDEX "canonical_reading_events_device_sequence_idx" ON "canonical_reading_events" USING btree ("user_id","book_file_id","device_id","reset_generation","device_sequence");--> statement-breakpoint
CREATE INDEX "reading_event_heads_file_idx" ON "reading_event_heads" USING btree ("book_file_id");--> statement-breakpoint
CREATE INDEX "reading_position_acknowledgements_file_idx" ON "reading_position_acknowledgements" USING btree ("book_file_id");--> statement-breakpoint
CREATE INDEX "book_tag_sources_book_source_idx" ON "book_tag_sources" USING btree ("book_id","source_key");--> statement-breakpoint
CREATE INDEX "book_dock_managed_imports_library_idx" ON "book_dock_managed_imports" USING btree ("library_id","id");--> statement-breakpoint
CREATE INDEX "book_dock_managed_imports_folder_idx" ON "book_dock_managed_imports" USING btree ("folder_id");--> statement-breakpoint
CREATE INDEX "book_dock_managed_imports_user_idx" ON "book_dock_managed_imports" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "book_dock_managed_imports_book_idx" ON "book_dock_managed_imports" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "book_dock_managed_imports_file_idx" ON "book_dock_managed_imports" USING btree ("book_file_id");--> statement-breakpoint
CREATE INDEX "book_dock_managed_uploads_expiry_idx" ON "book_dock_managed_uploads" USING btree ("expires_at","id");--> statement-breakpoint
CREATE INDEX "book_dock_managed_uploads_user_idx" ON "book_dock_managed_uploads" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "book_dock_managed_uploads_library_idx" ON "book_dock_managed_uploads" USING btree ("library_id");--> statement-breakpoint
CREATE INDEX "book_dock_managed_uploads_dock_idx" ON "book_dock_managed_uploads" USING btree ("dock_file_id");--> statement-breakpoint
CREATE INDEX "fanfiction_activity_library_idx" ON "fanfiction_activity" USING btree ("library_id","created_at","id");--> statement-breakpoint
CREATE INDEX "fanfiction_activity_library_kind_idx" ON "fanfiction_activity" USING btree ("library_id","kind","created_at","id");--> statement-breakpoint
CREATE INDEX "fanfiction_activity_pending_idx" ON "fanfiction_activity" USING btree ("notification_run_after","id") WHERE "fanfiction_activity"."notified_at" is null;--> statement-breakpoint
CREATE INDEX "fanfiction_activity_user_idx" ON "fanfiction_activity" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "fanfiction_activity_source_idx" ON "fanfiction_activity" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "fanfiction_activity_job_idx" ON "fanfiction_activity" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "fanfiction_activity_book_idx" ON "fanfiction_activity" USING btree ("book_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fanfiction_connections_user_site_idx" ON "fanfiction_connections" USING btree ("user_id","site");--> statement-breakpoint
CREATE UNIQUE INDEX "fanfiction_candidates_file_revision_idx" ON "fanfiction_discovery_candidates" USING btree ("library_id","book_file_id","sha256");--> statement-breakpoint
CREATE INDEX "fanfiction_candidates_review_idx" ON "fanfiction_discovery_candidates" USING btree ("library_id","state","id");--> statement-breakpoint
CREATE INDEX "fanfiction_candidates_book_idx" ON "fanfiction_discovery_candidates" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "fanfiction_candidates_file_idx" ON "fanfiction_discovery_candidates" USING btree ("book_file_id");--> statement-breakpoint
CREATE INDEX "fanfiction_candidates_source_idx" ON "fanfiction_discovery_candidates" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "fanfiction_candidates_review_job_idx" ON "fanfiction_discovery_candidates" USING btree ("review_job_id","state","id");--> statement-breakpoint
CREATE UNIQUE INDEX "fanfiction_jobs_request_idx" ON "fanfiction_jobs" USING btree ("library_id","user_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "fanfiction_jobs_queue_idx" ON "fanfiction_jobs" USING btree ("state","run_after","id");--> statement-breakpoint
CREATE INDEX "fanfiction_jobs_lease_idx" ON "fanfiction_jobs" USING btree ("state","lease_expires_at");--> statement-breakpoint
CREATE INDEX "fanfiction_jobs_library_created_idx" ON "fanfiction_jobs" USING btree ("library_id","created_at","id");--> statement-breakpoint
CREATE INDEX "fanfiction_jobs_library_kind_created_idx" ON "fanfiction_jobs" USING btree ("library_id","kind","created_at","id");--> statement-breakpoint
CREATE INDEX "fanfiction_jobs_library_kind_active_idx" ON "fanfiction_jobs" USING btree ("library_id","kind","created_at","id") WHERE "fanfiction_jobs"."state" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "fanfiction_jobs_user_idx" ON "fanfiction_jobs" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fanfiction_jobs_active_source_idx" ON "fanfiction_jobs" USING btree ("source_id") WHERE "fanfiction_jobs"."source_id" is not null and "fanfiction_jobs"."state" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "fanfiction_jobs_source_idx" ON "fanfiction_jobs" USING btree ("source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fanfiction_jobs_discovery_active_idx" ON "fanfiction_jobs" USING btree ("library_id") WHERE "fanfiction_jobs"."kind" = 'discovery' and "fanfiction_jobs"."state" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "fanfiction_source_batch_failures_source_idx" ON "fanfiction_source_batch_failures" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "fanfiction_source_batch_items_child_idx" ON "fanfiction_source_batch_items" USING btree ("child_job_id");--> statement-breakpoint
CREATE INDEX "fanfiction_source_batch_items_source_idx" ON "fanfiction_source_batch_items" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "fanfiction_source_batch_items_user_idx" ON "fanfiction_source_batch_items" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fanfiction_sources_identity_idx" ON "fanfiction_sources" USING btree ("library_id","canonical_key");--> statement-breakpoint
CREATE UNIQUE INDEX "fanfiction_sources_file_idx" ON "fanfiction_sources" USING btree ("book_file_id") WHERE "fanfiction_sources"."state" <> 'unlinked';--> statement-breakpoint
CREATE INDEX "fanfiction_sources_list_idx" ON "fanfiction_sources" USING btree ("library_id","created_at","id");--> statement-breakpoint
CREATE INDEX "fanfiction_sources_batch_idx" ON "fanfiction_sources" USING btree ("library_id","id");--> statement-breakpoint
CREATE INDEX "fanfiction_sources_schedule_idx" ON "fanfiction_sources" USING btree ("state","next_check_at","id");--> statement-breakpoint
CREATE INDEX "fanfiction_sources_user_idx" ON "fanfiction_sources" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "fanfiction_sources_folder_idx" ON "fanfiction_sources" USING btree ("folder_id");--> statement-breakpoint
CREATE INDEX "fanfiction_sources_maintainer_site_idx" ON "fanfiction_sources" USING btree ("maintainer_user_id","site","library_id");--> statement-breakpoint
CREATE INDEX "fanfiction_sources_book_idx" ON "fanfiction_sources" USING btree ("book_id");--> statement-breakpoint
CREATE UNIQUE INDEX "koreader_delivery_revision_idx" ON "koreader_delivery_jobs" USING btree ("user_id","installed_copy_id","revision_id");--> statement-breakpoint
CREATE UNIQUE INDEX "koreader_delivery_request_idx" ON "koreader_delivery_jobs" USING btree ("user_id","request_key");--> statement-breakpoint
CREATE UNIQUE INDEX "koreader_delivery_active_copy_idx" ON "koreader_delivery_jobs" USING btree ("installed_copy_id") WHERE "koreader_delivery_jobs"."cancelled_at" is null and "koreader_delivery_jobs"."failure_code" is null and "koreader_delivery_jobs"."installation_state" <> 'installed';--> statement-breakpoint
CREATE INDEX "koreader_delivery_user_page_idx" ON "koreader_delivery_jobs" USING btree ("user_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "koreader_delivery_copy_page_idx" ON "koreader_delivery_jobs" USING btree ("installed_copy_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "koreader_delivery_copy_restoration_idx" ON "koreader_delivery_jobs" USING btree ("installed_copy_id","installed_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "koreader_delivery_jobs"."installation_state" = 'installed';--> statement-breakpoint
CREATE INDEX "koreader_delivery_revision_fk_idx" ON "koreader_delivery_jobs" USING btree ("revision_id");--> statement-breakpoint
CREATE UNIQUE INDEX "koreader_copies_identity_idx" ON "koreader_installed_copies" USING btree ("user_id","device_id","copy_id");--> statement-breakpoint
CREATE UNIQUE INDEX "koreader_copies_path_idx" ON "koreader_installed_copies" USING btree ("user_id","device_id","pathname_hash");--> statement-breakpoint
CREATE INDEX "koreader_copies_user_page_idx" ON "koreader_installed_copies" USING btree ("user_id","id");--> statement-breakpoint
CREATE INDEX "koreader_copies_device_page_idx" ON "koreader_installed_copies" USING btree ("user_id","device_id","id");--> statement-breakpoint
CREATE INDEX "koreader_copies_user_file_idx" ON "koreader_installed_copies" USING btree ("user_id","book_file_id","id");--> statement-breakpoint
CREATE INDEX "koreader_copies_file_idx" ON "koreader_installed_copies" USING btree ("book_file_id");--> statement-breakpoint
CREATE INDEX "koreader_copies_revision_idx" ON "koreader_installed_copies" USING btree ("revision_id");--> statement-breakpoint
CREATE INDEX "koreader_copies_delivery_check_idx" ON "koreader_installed_copies" USING btree ("delivery_check_after","id");--> statement-breakpoint
CREATE INDEX "book_genre_sources_book_source_idx" ON "book_genre_sources" USING btree ("book_id","source_key");--> statement-breakpoint
CREATE INDEX "library_tag_rulebook_idx" ON "library_tag_rulebooks" USING btree ("rulebook_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tag_match_exclusion_tag_idx" ON "tag_matching_exclusions" USING btree ("book_id","tag_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tag_match_exclusion_genre_idx" ON "tag_matching_exclusions" USING btree ("book_id","genre_id");--> statement-breakpoint
CREATE INDEX "tag_match_exclusion_user_idx" ON "tag_matching_exclusions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "tag_match_job_owner_idx" ON "tag_matching_jobs" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tag_match_observation_key_idx" ON "tag_matching_observations" USING btree ("book_id","source_key","field","key");--> statement-breakpoint
CREATE INDEX "tag_match_observation_review_idx" ON "tag_matching_observations" USING btree ("rulebook_id","status","source","field");--> statement-breakpoint
CREATE INDEX "tag_match_observation_lookup_idx" ON "tag_matching_observations" USING btree ("rulebook_id","field","key");--> statement-breakpoint
CREATE UNIQUE INDEX "tag_match_rule_key_idx" ON "tag_matching_rules" USING btree ("rulebook_id","source","field","key");--> statement-breakpoint
CREATE INDEX "tag_match_snapshots_owner_idx" ON "tag_matching_snapshots" USING btree ("user_id","book_id");--> statement-breakpoint
CREATE INDEX "tag_match_snapshots_rulebook_idx" ON "tag_matching_snapshots" USING btree ("rulebook_id","book_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tag_match_target_tag_idx" ON "tag_matching_targets" USING btree ("rule_id","tag_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tag_match_target_genre_idx" ON "tag_matching_targets" USING btree ("rule_id","genre_id");--> statement-breakpoint
CREATE INDEX "tag_match_target_tag_reverse_idx" ON "tag_matching_targets" USING btree ("tag_id");--> statement-breakpoint
CREATE INDEX "tag_match_target_genre_reverse_idx" ON "tag_matching_targets" USING btree ("genre_id");--> statement-breakpoint
ALTER TABLE "book_dock_files" ADD CONSTRAINT "book_dock_files_ingestion_mode_chk" CHECK ("book_dock_files"."ingestion_mode" in ('standard', 'managed'));--> statement-breakpoint
ALTER TABLE "book_file_hash_history" ADD CONSTRAINT "book_file_hash_history_reason_chk" CHECK ("book_file_hash_history"."reason" in ('file_write', 'external_change', 'rescan', 'kobo_download', 'read_aloud_replace', 'fanficfare', 'rollback', 'replacement'));