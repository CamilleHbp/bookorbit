CREATE TABLE "reading_step_progress" (
	"user_id" integer NOT NULL,
	"collection_id" integer NOT NULL,
	"step_id" text NOT NULL,
	"resume" text NOT NULL,
	"done" boolean NOT NULL,
	CONSTRAINT "reading_step_progress_user_id_collection_id_step_id_pk" PRIMARY KEY("user_id","collection_id","step_id")
);
--> statement-breakpoint
ALTER TABLE "collection_books" ADD COLUMN "steps" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "reading_step_progress" ADD CONSTRAINT "reading_step_progress_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_step_progress" ADD CONSTRAINT "reading_step_progress_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "step_collection_idx" ON "reading_step_progress" USING btree ("collection_id","step_id");