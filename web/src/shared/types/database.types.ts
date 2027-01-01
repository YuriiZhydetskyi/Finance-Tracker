export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: '14.5';
  };
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: {
          extensions?: Json;
          operationName?: string;
          query?: string;
          variables?: Json;
        };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      agent_dispatch_state: {
        Row: {
          app_url: string | null;
          check_requested_at: string | null;
          claude_checked_at: string | null;
          claude_failures: number;
          claude_retry_at: string | null;
          claude_status: string;
          daily_cap: number;
          id: boolean;
          last_invoked_at: string | null;
          min_gap_minutes: number;
          telegram_bot_username: string | null;
          telegram_checked_at: string | null;
          telegram_retry_at: string | null;
          telegram_status: string;
          unanswered_invocations: number;
        };
        Insert: {
          app_url?: string | null;
          check_requested_at?: string | null;
          claude_checked_at?: string | null;
          claude_failures?: number;
          claude_retry_at?: string | null;
          claude_status?: string;
          daily_cap?: number;
          id?: boolean;
          last_invoked_at?: string | null;
          min_gap_minutes?: number;
          telegram_bot_username?: string | null;
          telegram_checked_at?: string | null;
          telegram_retry_at?: string | null;
          telegram_status?: string;
          unanswered_invocations?: number;
        };
        Update: {
          app_url?: string | null;
          check_requested_at?: string | null;
          claude_checked_at?: string | null;
          claude_failures?: number;
          claude_retry_at?: string | null;
          claude_status?: string;
          daily_cap?: number;
          id?: boolean;
          last_invoked_at?: string | null;
          min_gap_minutes?: number;
          telegram_bot_username?: string | null;
          telegram_checked_at?: string | null;
          telegram_retry_at?: string | null;
          telegram_status?: string;
          unanswered_invocations?: number;
        };
        Relationships: [];
      };
      agent_wakeup_requests: {
        Row: {
          created_at: string;
          dedupe_key: string | null;
          id: number;
          reason: string;
          wakeup_id: string | null;
        };
        Insert: {
          created_at?: string;
          dedupe_key?: string | null;
          id?: never;
          reason: string;
          wakeup_id?: string | null;
        };
        Update: {
          created_at?: string;
          dedupe_key?: string | null;
          id?: never;
          reason?: string;
          wakeup_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'agent_wakeup_requests_wakeup_id_fkey';
            columns: ['wakeup_id'];
            isOneToOne: false;
            referencedRelation: 'agent_wakeups';
            referencedColumns: ['id'];
          },
        ];
      };
      agent_access_tokens: {
        Row: {
          created_at: string;
          id: string;
          label: string;
          last_used_at: string | null;
          owner_email: string;
          revoked_at: string | null;
          token_hash: string;
          token_hint: string;
        };
        Insert: {
          created_at?: string;
          id: string;
          label: string;
          last_used_at?: string | null;
          owner_email: string;
          revoked_at?: string | null;
          token_hash: string;
          token_hint: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          label?: string;
          last_used_at?: string | null;
          owner_email?: string;
          revoked_at?: string | null;
          token_hash?: string;
          token_hint?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'agent_access_tokens_owner_email_fkey';
            columns: ['owner_email'];
            isOneToOne: false;
            referencedRelation: 'app_users';
            referencedColumns: ['email'];
          },
        ];
      };
      agent_card_changes: {
        Row: {
          action: string;
          batch: string;
          created_at: string;
          id: number;
          links: Json;
          links_undone_at: string | null;
          packaged_product_id: string;
          raw: Json | null;
          run_id: string | null;
          snapshot: Json | null;
          source: string;
          storage_path: string | null;
        };
        Insert: {
          action: string;
          batch: string;
          created_at?: string;
          id?: never;
          links?: Json;
          links_undone_at?: string | null;
          packaged_product_id: string;
          raw?: Json | null;
          run_id?: string | null;
          snapshot?: Json | null;
          source: string;
          storage_path?: string | null;
        };
        Update: {
          action?: string;
          batch?: string;
          created_at?: string;
          id?: never;
          links?: Json;
          links_undone_at?: string | null;
          packaged_product_id?: string;
          raw?: Json | null;
          run_id?: string | null;
          snapshot?: Json | null;
          source?: string;
          storage_path?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'agent_card_changes_packaged_product_id_fkey';
            columns: ['packaged_product_id'];
            isOneToOne: false;
            referencedRelation: 'packaged_products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'agent_card_changes_run_id_fkey';
            columns: ['run_id'];
            isOneToOne: false;
            referencedRelation: 'agent_runs';
            referencedColumns: ['id'];
          },
        ];
      };
      agent_wakeups: {
        Row: {
          created_at: string;
          error: string | null;
          finished_at: string | null;
          http_status: number | null;
          id: string;
          may_have_started: boolean;
          reasons: Json;
          session_url: string | null;
          status: string;
        };
        Insert: {
          created_at?: string;
          error?: string | null;
          finished_at?: string | null;
          http_status?: number | null;
          id?: string;
          may_have_started?: boolean;
          reasons?: Json;
          session_url?: string | null;
          status?: string;
        };
        Update: {
          created_at?: string;
          error?: string | null;
          finished_at?: string | null;
          http_status?: number | null;
          id?: string;
          may_have_started?: boolean;
          reasons?: Json;
          session_url?: string | null;
          status?: string;
        };
        Relationships: [];
      };
      agent_daily_usage: {
        Row: { day: string; kind: string; used: number };
        Insert: { day: string; kind: string; used: number };
        Update: { day?: string; kind?: string; used?: number };
        Relationships: [];
      };
      agent_photo_uploads: {
        Row: { byte_size: number; created_at: string; storage_path: string };
        Insert: { byte_size: number; created_at?: string; storage_path: string };
        Update: { byte_size?: number; created_at?: string; storage_path?: string };
        Relationships: [];
      };
      agent_runs: {
        Row: {
          finished_at: string | null;
          heartbeat_at: string;
          id: string;
          started_at: string;
          summary: string | null;
          token_id: string | null;
          trigger: string | null;
        };
        Insert: {
          finished_at?: string | null;
          heartbeat_at?: string;
          id: string;
          started_at?: string;
          summary?: string | null;
          token_id?: string | null;
          trigger?: string | null;
        };
        Update: {
          finished_at?: string | null;
          heartbeat_at?: string;
          id?: string;
          started_at?: string;
          summary?: string | null;
          token_id?: string | null;
          trigger?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'agent_runs_token_id_fkey';
            columns: ['token_id'];
            isOneToOne: false;
            referencedRelation: 'agent_access_tokens';
            referencedColumns: ['id'];
          },
        ];
      };
      app_users: {
        Row: {
          email: string;
          household_side: string | null;
        };
        Insert: {
          email: string;
          household_side?: string | null;
        };
        Update: {
          email?: string;
          household_side?: string | null;
        };
        Relationships: [];
      };
      categories: {
        Row: {
          aliases: string[];
          group_name: string;
          name: string;
          name_de: string | null;
          name_en: string | null;
        };
        Insert: {
          aliases?: string[];
          group_name: string;
          name: string;
          name_de?: string | null;
          name_en?: string | null;
        };
        Update: {
          aliases?: string[];
          group_name?: string;
          name?: string;
          name_de?: string | null;
          name_en?: string | null;
        };
        Relationships: [];
      };
      drive_import_files: {
        Row: {
          batch_id: string | null;
          byte_size: number;
          content_sha256: string | null;
          created_at: string;
          file_created_at: string | null;
          folder: string;
          id: string;
          original_filename: string;
          provider_file_id: string;
          reason: string | null;
          revision: string;
          source_id: string;
          status: string;
        };
        Insert: {
          batch_id?: string | null;
          byte_size: number;
          content_sha256?: string | null;
          created_at?: string;
          file_created_at?: string | null;
          folder: string;
          id: string;
          original_filename: string;
          provider_file_id: string;
          reason?: string | null;
          revision: string;
          source_id: string;
          status: string;
        };
        Update: {
          batch_id?: string | null;
          byte_size?: number;
          content_sha256?: string | null;
          created_at?: string;
          file_created_at?: string | null;
          folder?: string;
          id?: string;
          original_filename?: string;
          provider_file_id?: string;
          reason?: string | null;
          revision?: string;
          source_id?: string;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'drive_import_files_batch_id_fkey';
            columns: ['batch_id'];
            isOneToOne: false;
            referencedRelation: 'receipt_import_batches';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'drive_import_files_source_id_fkey';
            columns: ['source_id'];
            isOneToOne: false;
            referencedRelation: 'email_import_sources';
            referencedColumns: ['id'];
          },
        ];
      };
      email_import_messages: {
        Row: {
          batch_id: string | null;
          created_at: string;
          file_count: number;
          id: string;
          provider_message_id: string;
          reason: string | null;
          received_at: string | null;
          sender: string | null;
          source_id: string;
          status: string;
          subject: string | null;
        };
        Insert: {
          batch_id?: string | null;
          created_at?: string;
          file_count?: number;
          id: string;
          provider_message_id: string;
          reason?: string | null;
          received_at?: string | null;
          sender?: string | null;
          source_id: string;
          status: string;
          subject?: string | null;
        };
        Update: {
          batch_id?: string | null;
          created_at?: string;
          file_count?: number;
          id?: string;
          provider_message_id?: string;
          reason?: string | null;
          received_at?: string | null;
          sender?: string | null;
          source_id?: string;
          status?: string;
          subject?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'email_import_messages_batch_id_fkey';
            columns: ['batch_id'];
            isOneToOne: false;
            referencedRelation: 'receipt_import_batches';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'email_import_messages_source_id_fkey';
            columns: ['source_id'];
            isOneToOne: false;
            referencedRelation: 'email_import_sources';
            referencedColumns: ['id'];
          },
        ];
      };
      email_import_sources: {
        Row: {
          allowed_sender_domains: string[];
          created_at: string;
          id: string;
          import_after: string;
          last_used_at: string | null;
          owner_email: string;
          paid_by: string;
          recognition_mode: string;
          revoked_at: string | null;
          token_hash: string;
          token_hint: string;
        };
        Insert: {
          allowed_sender_domains: string[];
          created_at?: string;
          id: string;
          import_after: string;
          last_used_at?: string | null;
          owner_email: string;
          paid_by: string;
          recognition_mode?: string;
          revoked_at?: string | null;
          token_hash: string;
          token_hint: string;
        };
        Update: {
          allowed_sender_domains?: string[];
          created_at?: string;
          id?: string;
          import_after?: string;
          last_used_at?: string | null;
          owner_email?: string;
          paid_by?: string;
          recognition_mode?: string;
          revoked_at?: string | null;
          token_hash?: string;
          token_hint?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'email_import_sources_owner_email_fkey';
            columns: ['owner_email'];
            isOneToOne: false;
            referencedRelation: 'app_users';
            referencedColumns: ['email'];
          },
          {
            foreignKeyName: 'email_import_sources_paid_by_fkey';
            columns: ['paid_by'];
            isOneToOne: false;
            referencedRelation: 'app_users';
            referencedColumns: ['email'];
          },
        ];
      };
      item_card_choices: {
        Row: {
          created_at: string;
          item_id: string;
          packaged_product_id: string;
          qty: number;
        };
        Insert: {
          created_at?: string;
          item_id: string;
          packaged_product_id: string;
          qty: number;
        };
        Update: {
          created_at?: string;
          item_id?: string;
          packaged_product_id?: string;
          qty?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'item_card_choices_item_id_fkey';
            columns: ['item_id'];
            isOneToOne: false;
            referencedRelation: 'items';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'item_card_choices_packaged_product_id_fkey';
            columns: ['packaged_product_id'];
            isOneToOne: false;
            referencedRelation: 'packaged_products';
            referencedColumns: ['id'];
          },
        ];
      };
      items: {
        Row: {
          category: string;
          consumed_by: string;
          created_at: string;
          discount_orig: number;
          id: string;
          note: string | null;
          product_family_id: string | null;
          product_id: string | null;
          product_image_url: string | null;
          product_name: string;
          product_url: string | null;
          product_variant_id: string | null;
          qty: number;
          raw_product_name: string;
          receipt_id: string;
          store_product_code: string | null;
          total_eur: number;
          total_orig: number;
          unit_price_orig: number;
          updated_at: string;
          wasted_at: string | null;
          wasted_qty: number;
        };
        Insert: {
          category: string;
          consumed_by: string;
          created_at?: string;
          discount_orig?: number;
          id: string;
          note?: string | null;
          product_family_id?: string | null;
          product_id?: string | null;
          product_image_url?: string | null;
          product_name: string;
          product_url?: string | null;
          product_variant_id?: string | null;
          qty: number;
          raw_product_name: string;
          receipt_id: string;
          store_product_code?: string | null;
          total_eur: number;
          total_orig: number;
          unit_price_orig: number;
          updated_at?: string;
          wasted_at?: string | null;
          wasted_qty?: number;
        };
        Update: {
          category?: string;
          consumed_by?: string;
          created_at?: string;
          discount_orig?: number;
          id?: string;
          note?: string | null;
          product_family_id?: string | null;
          product_id?: string | null;
          product_image_url?: string | null;
          product_name?: string;
          product_url?: string | null;
          product_variant_id?: string | null;
          qty?: number;
          raw_product_name?: string;
          receipt_id?: string;
          store_product_code?: string | null;
          total_eur?: number;
          total_orig?: number;
          unit_price_orig?: number;
          updated_at?: string;
          wasted_at?: string | null;
          wasted_qty?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'items_category_fkey';
            columns: ['category'];
            isOneToOne: false;
            referencedRelation: 'categories';
            referencedColumns: ['name'];
          },
          {
            foreignKeyName: 'items_product_family_id_fkey';
            columns: ['product_family_id'];
            isOneToOne: false;
            referencedRelation: 'product_families';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'items_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'items_receipt_id_fkey';
            columns: ['receipt_id'];
            isOneToOne: false;
            referencedRelation: 'receipts';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'items_variant_family_fkey';
            columns: ['product_variant_id', 'product_family_id'];
            isOneToOne: false;
            referencedRelation: 'product_variants';
            referencedColumns: ['id', 'family_id'];
          },
        ];
      };
      notification_deliveries: {
        Row: {
          attempts: number;
          claim_id: string | null;
          created_at: string;
          id: number;
          last_error: string | null;
          lease_until: string | null;
          next_attempt_at: string;
          notification_id: string;
          recipient_id: number;
          sent_at: string | null;
          status: string;
        };
        Insert: {
          attempts?: number;
          claim_id?: string | null;
          created_at?: string;
          id?: never;
          last_error?: string | null;
          lease_until?: string | null;
          next_attempt_at?: string;
          notification_id: string;
          recipient_id: number;
          sent_at?: string | null;
          status?: string;
        };
        Update: {
          attempts?: number;
          claim_id?: string | null;
          created_at?: string;
          id?: never;
          last_error?: string | null;
          lease_until?: string | null;
          next_attempt_at?: string;
          notification_id?: string;
          recipient_id?: number;
          sent_at?: string | null;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'notification_deliveries_notification_id_fkey';
            columns: ['notification_id'];
            isOneToOne: false;
            referencedRelation: 'notifications';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'notification_deliveries_recipient_id_fkey';
            columns: ['recipient_id'];
            isOneToOne: false;
            referencedRelation: 'telegram_recipients';
            referencedColumns: ['id'];
          },
        ];
      };
      notifications: {
        Row: {
          body: string;
          created_at: string;
          dedupe_key: string | null;
          id: string;
          kind: string;
          title: string;
          url: string | null;
        };
        Insert: {
          body?: string;
          created_at?: string;
          dedupe_key?: string | null;
          id?: string;
          kind: string;
          title: string;
          url?: string | null;
        };
        Update: {
          body?: string;
          created_at?: string;
          dedupe_key?: string | null;
          id?: string;
          kind?: string;
          title?: string;
          url?: string | null;
        };
        Relationships: [];
      };
      packaged_product_photos: {
        Row: {
          byte_size: number | null;
          content_type: string | null;
          created_at: string;
          id: string;
          kind: string;
          note: string | null;
          packaged_product_id: string;
          sort_order: number;
          storage_path: string;
          updated_at: string;
        };
        Insert: {
          byte_size?: number | null;
          content_type?: string | null;
          created_at?: string;
          id: string;
          kind?: string;
          note?: string | null;
          packaged_product_id: string;
          sort_order?: number;
          storage_path: string;
          updated_at?: string;
        };
        Update: {
          byte_size?: number | null;
          content_type?: string | null;
          created_at?: string;
          id?: string;
          kind?: string;
          note?: string | null;
          packaged_product_id?: string;
          sort_order?: number;
          storage_path?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'packaged_product_photos_packaged_product_id_fkey';
            columns: ['packaged_product_id'];
            isOneToOne: false;
            referencedRelation: 'packaged_products';
            referencedColumns: ['id'];
          },
        ];
      };
      packaged_products: {
        Row: {
          allergen_traces: Database['public']['Enums']['eu_allergen'][];
          allergens: Database['public']['Enums']['eu_allergen'][];
          attributes: Json;
          barcode: string | null;
          brand: string | null;
          carbohydrate_g: number | null;
          category: string;
          created_at: string;
          energy_kcal: number | null;
          energy_kj: number | null;
          fat_g: number | null;
          fibre_g: number | null;
          id: string;
          import_source: string;
          ingredients_text: string | null;
          is_organic: boolean | null;
          name: string;
          notes: string | null;
          nutri_score: string | null;
          nutrition_basis: Database['public']['Enums']['nutrition_basis'] | null;
          package_count: number | null;
          package_size: number | null;
          package_unit: Database['public']['Enums']['product_unit'] | null;
          product_family_id: string | null;
          product_url: string | null;
          product_variant_id: string | null;
          protein_g: number | null;
          raw_import_json: Json | null;
          review_notes: string[];
          salt_g: number | null;
          saturated_fat_g: number | null;
          serving_size: number | null;
          sugars_g: number | null;
          updated_at: string;
        };
        Insert: {
          allergen_traces?: Database['public']['Enums']['eu_allergen'][];
          allergens?: Database['public']['Enums']['eu_allergen'][];
          attributes?: Json;
          barcode?: string | null;
          brand?: string | null;
          carbohydrate_g?: number | null;
          category: string;
          created_at?: string;
          energy_kcal?: number | null;
          energy_kj?: number | null;
          fat_g?: number | null;
          fibre_g?: number | null;
          id: string;
          import_source?: string;
          ingredients_text?: string | null;
          is_organic?: boolean | null;
          name: string;
          notes?: string | null;
          nutri_score?: string | null;
          nutrition_basis?: Database['public']['Enums']['nutrition_basis'] | null;
          package_count?: number | null;
          package_size?: number | null;
          package_unit?: Database['public']['Enums']['product_unit'] | null;
          product_family_id?: string | null;
          product_url?: string | null;
          product_variant_id?: string | null;
          protein_g?: number | null;
          raw_import_json?: Json | null;
          review_notes?: string[];
          salt_g?: number | null;
          saturated_fat_g?: number | null;
          serving_size?: number | null;
          sugars_g?: number | null;
          updated_at?: string;
        };
        Update: {
          allergen_traces?: Database['public']['Enums']['eu_allergen'][];
          allergens?: Database['public']['Enums']['eu_allergen'][];
          attributes?: Json;
          barcode?: string | null;
          brand?: string | null;
          carbohydrate_g?: number | null;
          category?: string;
          created_at?: string;
          energy_kcal?: number | null;
          energy_kj?: number | null;
          fat_g?: number | null;
          fibre_g?: number | null;
          id?: string;
          import_source?: string;
          ingredients_text?: string | null;
          is_organic?: boolean | null;
          name?: string;
          notes?: string | null;
          nutri_score?: string | null;
          nutrition_basis?: Database['public']['Enums']['nutrition_basis'] | null;
          package_count?: number | null;
          package_size?: number | null;
          package_unit?: Database['public']['Enums']['product_unit'] | null;
          product_family_id?: string | null;
          product_url?: string | null;
          product_variant_id?: string | null;
          protein_g?: number | null;
          raw_import_json?: Json | null;
          review_notes?: string[];
          salt_g?: number | null;
          saturated_fat_g?: number | null;
          serving_size?: number | null;
          sugars_g?: number | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'packaged_products_category_fkey';
            columns: ['category'];
            isOneToOne: false;
            referencedRelation: 'categories';
            referencedColumns: ['name'];
          },
          {
            foreignKeyName: 'packaged_products_product_family_id_fkey';
            columns: ['product_family_id'];
            isOneToOne: false;
            referencedRelation: 'product_families';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'packaged_products_variant_family_fkey';
            columns: ['product_variant_id', 'product_family_id'];
            isOneToOne: false;
            referencedRelation: 'product_variants';
            referencedColumns: ['id', 'family_id'];
          },
        ];
      };
      packaging_inbox_files: {
        Row: {
          byte_size: number;
          content_sha256: string;
          created_at: string;
          file_created_at: string | null;
          id: string;
          mime_type: string;
          note: string | null;
          original_filename: string;
          packaged_product_id: string | null;
          processed_at: string | null;
          provider_file_id: string;
          source_id: string | null;
          status: string;
          storage_bucket: string;
          storage_path: string;
        };
        Insert: {
          byte_size: number;
          content_sha256: string;
          created_at?: string;
          file_created_at?: string | null;
          id: string;
          mime_type: string;
          note?: string | null;
          original_filename: string;
          packaged_product_id?: string | null;
          processed_at?: string | null;
          provider_file_id: string;
          source_id?: string | null;
          status?: string;
          storage_bucket?: string;
          storage_path: string;
        };
        Update: {
          byte_size?: number;
          content_sha256?: string;
          created_at?: string;
          file_created_at?: string | null;
          id?: string;
          mime_type?: string;
          note?: string | null;
          original_filename?: string;
          packaged_product_id?: string | null;
          processed_at?: string | null;
          provider_file_id?: string;
          source_id?: string | null;
          status?: string;
          storage_bucket?: string;
          storage_path?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'packaging_inbox_files_packaged_product_id_fkey';
            columns: ['packaged_product_id'];
            isOneToOne: false;
            referencedRelation: 'packaged_products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'packaging_inbox_files_source_id_fkey';
            columns: ['source_id'];
            isOneToOne: false;
            referencedRelation: 'email_import_sources';
            referencedColumns: ['id'];
          },
        ];
      };
      pending_parses: {
        Row: {
          attempts: number;
          created_at: string;
          error_message: string | null;
          id: string;
          original_filename: string | null;
          paid_by: string;
          photo_path: string;
          updated_at: string;
        };
        Insert: {
          attempts?: number;
          created_at?: string;
          error_message?: string | null;
          id: string;
          original_filename?: string | null;
          paid_by: string;
          photo_path: string;
          updated_at?: string;
        };
        Update: {
          attempts?: number;
          created_at?: string;
          error_message?: string | null;
          id?: string;
          original_filename?: string | null;
          paid_by?: string;
          photo_path?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      photo_requests: {
        Row: {
          created_at: string;
          id: string;
          product_id: string;
          reason: string;
          requested_shots: string[];
          resolved_at: string | null;
          status: string;
        };
        Insert: {
          created_at?: string;
          id: string;
          product_id: string;
          reason: string;
          requested_shots?: string[];
          resolved_at?: string | null;
          status?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          product_id?: string;
          reason?: string;
          requested_shots?: string[];
          resolved_at?: string | null;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'photo_requests_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
        ];
      };
      product_card_options: {
        Row: {
          agent_batch: string | null;
          created_at: string;
          id: number;
          packaged_product_id: string;
          product_id: string;
        };
        Insert: {
          agent_batch?: string | null;
          created_at?: string;
          id?: never;
          packaged_product_id: string;
          product_id: string;
        };
        Update: {
          agent_batch?: string | null;
          created_at?: string;
          id?: never;
          packaged_product_id?: string;
          product_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'product_card_options_packaged_product_id_fkey';
            columns: ['packaged_product_id'];
            isOneToOne: false;
            referencedRelation: 'packaged_products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_card_options_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
        ];
      };
      product_families: {
        Row: {
          aliases: string[];
          id: string;
          name_de: string;
          name_en: string;
          name_uk: string;
        };
        Insert: {
          aliases?: string[];
          id: string;
          name_de: string;
          name_en: string;
          name_uk: string;
        };
        Update: {
          aliases?: string[];
          id?: string;
          name_de?: string;
          name_en?: string;
          name_uk?: string;
        };
        Relationships: [];
      };
      product_lookup_log: {
        Row: {
          created_at: string;
          id: number;
          note: string | null;
          outcome: string;
          packaged_product_id: string | null;
          product_id: string;
          query: string | null;
          run_id: string | null;
          source: string;
          url: string | null;
        };
        Insert: {
          created_at?: string;
          id?: never;
          note?: string | null;
          outcome: string;
          packaged_product_id?: string | null;
          product_id: string;
          query?: string | null;
          run_id?: string | null;
          source: string;
          url?: string | null;
        };
        Update: {
          created_at?: string;
          id?: never;
          note?: string | null;
          outcome?: string;
          packaged_product_id?: string | null;
          product_id?: string;
          query?: string | null;
          run_id?: string | null;
          source?: string;
          url?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'product_lookup_log_packaged_product_id_fkey';
            columns: ['packaged_product_id'];
            isOneToOne: false;
            referencedRelation: 'packaged_products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_lookup_log_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_lookup_log_run_id_fkey';
            columns: ['run_id'];
            isOneToOne: false;
            referencedRelation: 'agent_runs';
            referencedColumns: ['id'];
          },
        ];
      };
      product_match_rules: {
        Row: {
          category: string;
          created_at: string;
          product_family_id: string | null;
          product_id: string;
          product_name: string;
          product_variant_id: string | null;
          raw_product_name_key: string;
          store_key: string;
          updated_at: string;
        };
        Insert: {
          category: string;
          created_at?: string;
          product_family_id?: string | null;
          product_id: string;
          product_name: string;
          product_variant_id?: string | null;
          raw_product_name_key: string;
          store_key: string;
          updated_at?: string;
        };
        Update: {
          category?: string;
          created_at?: string;
          product_family_id?: string | null;
          product_id?: string;
          product_name?: string;
          product_variant_id?: string | null;
          raw_product_name_key?: string;
          store_key?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'product_match_rules_category_fkey';
            columns: ['category'];
            isOneToOne: false;
            referencedRelation: 'categories';
            referencedColumns: ['name'];
          },
          {
            foreignKeyName: 'product_match_rules_product_family_id_fkey';
            columns: ['product_family_id'];
            isOneToOne: false;
            referencedRelation: 'product_families';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_match_rules_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_match_rules_variant_family_fkey';
            columns: ['product_variant_id', 'product_family_id'];
            isOneToOne: false;
            referencedRelation: 'product_variants';
            referencedColumns: ['id', 'family_id'];
          },
        ];
      };
      product_merge_log: {
        Row: {
          card_options: Json;
          drop_id: string;
          drop_row: Json;
          id: number;
          item_ids: string[];
          item_taxonomy: Json;
          keep_before: Json;
          keep_id: string;
          merged_at: string;
          merged_by: string | null;
          price_ids: string[];
          resolution: Json;
          reverted_at: string | null;
          rule_keys: Json;
        };
        Insert: {
          card_options?: Json;
          drop_id: string;
          drop_row: Json;
          id?: never;
          item_ids?: string[];
          item_taxonomy?: Json;
          keep_before: Json;
          keep_id: string;
          merged_at?: string;
          merged_by?: string | null;
          price_ids?: string[];
          resolution?: Json;
          reverted_at?: string | null;
          rule_keys?: Json;
        };
        Update: {
          card_options?: Json;
          drop_id?: string;
          drop_row?: Json;
          id?: never;
          item_ids?: string[];
          item_taxonomy?: Json;
          keep_before?: Json;
          keep_id?: string;
          merged_at?: string;
          merged_by?: string | null;
          price_ids?: string[];
          resolution?: Json;
          reverted_at?: string | null;
          rule_keys?: Json;
        };
        Relationships: [];
      };
      product_prices: {
        Row: {
          created_at: string;
          currency: string;
          date: string;
          id: string;
          price_net: number;
          price_orig: number;
          product_id: string;
          receipt_id: string;
        };
        Insert: {
          created_at?: string;
          currency: string;
          date: string;
          id: string;
          price_net: number;
          price_orig: number;
          product_id: string;
          receipt_id: string;
        };
        Update: {
          created_at?: string;
          currency?: string;
          date?: string;
          id?: string;
          price_net?: number;
          price_orig?: number;
          product_id?: string;
          receipt_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'product_prices_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'product_prices_receipt_id_fkey';
            columns: ['receipt_id'];
            isOneToOne: false;
            referencedRelation: 'receipts';
            referencedColumns: ['id'];
          },
        ];
      };
      product_variants: {
        Row: {
          aliases: string[];
          family_id: string;
          id: string;
          name_de: string;
          name_en: string;
          name_uk: string;
        };
        Insert: {
          aliases?: string[];
          family_id: string;
          id: string;
          name_de: string;
          name_en: string;
          name_uk: string;
        };
        Update: {
          aliases?: string[];
          family_id?: string;
          id?: string;
          name_de?: string;
          name_en?: string;
          name_uk?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'product_variants_family_id_fkey';
            columns: ['family_id'];
            isOneToOne: false;
            referencedRelation: 'product_families';
            referencedColumns: ['id'];
          },
        ];
      };
      products: {
        Row: {
          brand: string | null;
          category: string;
          created_at: string;
          id: string;
          is_organic: boolean | null;
          name: string;
          notes: string | null;
          packaged_product_id: string | null;
          packaging_not_applicable: boolean;
          packaging_not_applicable_reason: string | null;
          product_family_id: string | null;
          product_variant_id: string | null;
          store: string;
          store_product_code: string | null;
          unit: Database['public']['Enums']['product_unit'] | null;
          unit_size: number | null;
          updated_at: string;
        };
        Insert: {
          brand?: string | null;
          category: string;
          created_at?: string;
          id: string;
          is_organic?: boolean | null;
          name: string;
          notes?: string | null;
          packaged_product_id?: string | null;
          packaging_not_applicable?: boolean;
          packaging_not_applicable_reason?: string | null;
          product_family_id?: string | null;
          product_variant_id?: string | null;
          store?: string;
          store_product_code?: string | null;
          unit?: Database['public']['Enums']['product_unit'] | null;
          unit_size?: number | null;
          updated_at?: string;
        };
        Update: {
          brand?: string | null;
          category?: string;
          created_at?: string;
          id?: string;
          is_organic?: boolean | null;
          name?: string;
          notes?: string | null;
          packaged_product_id?: string | null;
          packaging_not_applicable?: boolean;
          packaging_not_applicable_reason?: string | null;
          product_family_id?: string | null;
          product_variant_id?: string | null;
          store?: string;
          store_product_code?: string | null;
          unit?: Database['public']['Enums']['product_unit'] | null;
          unit_size?: number | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'products_category_fkey';
            columns: ['category'];
            isOneToOne: false;
            referencedRelation: 'categories';
            referencedColumns: ['name'];
          },
          {
            foreignKeyName: 'products_packaged_product_id_fkey';
            columns: ['packaged_product_id'];
            isOneToOne: false;
            referencedRelation: 'packaged_products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'products_product_family_id_fkey';
            columns: ['product_family_id'];
            isOneToOne: false;
            referencedRelation: 'product_families';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'products_variant_family_fkey';
            columns: ['product_variant_id', 'product_family_id'];
            isOneToOne: false;
            referencedRelation: 'product_variants';
            referencedColumns: ['id', 'family_id'];
          },
        ];
      };
      receipt_import_attempts: {
        Row: {
          analysis_run: number;
          computed_total: number | null;
          created_at: string;
          delivery_attempt: number;
          details: Json | null;
          diagnosis_code: string | null;
          difference: number | null;
          duration_ms: number | null;
          file_id: string;
          finished_at: string | null;
          id: number;
          input_tokens: number | null;
          model: string | null;
          output_tokens: number | null;
          printed_total: number | null;
          provider: string | null;
          provider_request_id: string | null;
          public_message: string | null;
          queue_message_id: number | null;
          result_json: Json | null;
          settings: Json;
          stage: string;
          started_at: string;
          status: string;
          stop_reason: string | null;
        };
        Insert: {
          analysis_run: number;
          computed_total?: number | null;
          created_at?: string;
          delivery_attempt: number;
          details?: Json | null;
          diagnosis_code?: string | null;
          difference?: number | null;
          duration_ms?: number | null;
          file_id: string;
          finished_at?: string | null;
          id?: never;
          input_tokens?: number | null;
          model?: string | null;
          output_tokens?: number | null;
          printed_total?: number | null;
          provider?: string | null;
          provider_request_id?: string | null;
          public_message?: string | null;
          queue_message_id?: number | null;
          result_json?: Json | null;
          settings?: Json;
          stage: string;
          started_at?: string;
          status: string;
          stop_reason?: string | null;
        };
        Update: {
          analysis_run?: number;
          computed_total?: number | null;
          created_at?: string;
          delivery_attempt?: number;
          details?: Json | null;
          diagnosis_code?: string | null;
          difference?: number | null;
          duration_ms?: number | null;
          file_id?: string;
          finished_at?: string | null;
          id?: never;
          input_tokens?: number | null;
          model?: string | null;
          output_tokens?: number | null;
          printed_total?: number | null;
          provider?: string | null;
          provider_request_id?: string | null;
          public_message?: string | null;
          queue_message_id?: number | null;
          result_json?: Json | null;
          settings?: Json;
          stage?: string;
          started_at?: string;
          status?: string;
          stop_reason?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'receipt_import_attempts_file_id_fkey';
            columns: ['file_id'];
            isOneToOne: false;
            referencedRelation: 'receipt_import_files';
            referencedColumns: ['id'];
          },
        ];
      };
      receipt_import_batches: {
        Row: {
          completed_at: string | null;
          created_at: string;
          email_source_id: string | null;
          id: string;
          paid_by: string;
          status: string;
          updated_at: string;
          uploaded_by: string;
        };
        Insert: {
          completed_at?: string | null;
          created_at?: string;
          email_source_id?: string | null;
          id: string;
          paid_by: string;
          status?: string;
          updated_at?: string;
          uploaded_by: string;
        };
        Update: {
          completed_at?: string | null;
          created_at?: string;
          email_source_id?: string | null;
          id?: string;
          paid_by?: string;
          status?: string;
          updated_at?: string;
          uploaded_by?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'receipt_import_batches_email_source_id_fkey';
            columns: ['email_source_id'];
            isOneToOne: false;
            referencedRelation: 'email_import_sources';
            referencedColumns: ['id'];
          },
        ];
      };
      receipt_import_files: {
        Row: {
          agent_submitted_at: string | null;
          attempts: number;
          batch_id: string;
          content_sha256: string;
          created_at: string;
          document_kind: string | null;
          drive_file_id: string | null;
          duplicate_of_file_id: string | null;
          duplicate_receipt_id: string | null;
          email_message_id: string | null;
          error_message: string | null;
          exception_kind: string | null;
          force_receipt: boolean;
          id: string;
          manual_json: Json | null;
          mime_type: string;
          original_filename: string;
          original_size_bytes: number;
          parsed_json: Json | null;
          processed_at: string | null;
          receipt_id: string | null;
          skip_duplicate_check: boolean;
          status: string;
          storage_path: string | null;
          updated_at: string;
        };
        Insert: {
          agent_submitted_at?: string | null;
          attempts?: number;
          batch_id: string;
          content_sha256: string;
          created_at?: string;
          document_kind?: string | null;
          drive_file_id?: string | null;
          duplicate_of_file_id?: string | null;
          duplicate_receipt_id?: string | null;
          email_message_id?: string | null;
          error_message?: string | null;
          exception_kind?: string | null;
          force_receipt?: boolean;
          id: string;
          manual_json?: Json | null;
          mime_type: string;
          original_filename: string;
          original_size_bytes: number;
          parsed_json?: Json | null;
          processed_at?: string | null;
          receipt_id?: string | null;
          skip_duplicate_check?: boolean;
          status: string;
          storage_path?: string | null;
          updated_at?: string;
        };
        Update: {
          agent_submitted_at?: string | null;
          attempts?: number;
          batch_id?: string;
          content_sha256?: string;
          created_at?: string;
          document_kind?: string | null;
          drive_file_id?: string | null;
          duplicate_of_file_id?: string | null;
          duplicate_receipt_id?: string | null;
          email_message_id?: string | null;
          error_message?: string | null;
          exception_kind?: string | null;
          force_receipt?: boolean;
          id?: string;
          manual_json?: Json | null;
          mime_type?: string;
          original_filename?: string;
          original_size_bytes?: number;
          parsed_json?: Json | null;
          processed_at?: string | null;
          receipt_id?: string | null;
          skip_duplicate_check?: boolean;
          status?: string;
          storage_path?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'receipt_import_files_batch_id_fkey';
            columns: ['batch_id'];
            isOneToOne: false;
            referencedRelation: 'receipt_import_batches';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'receipt_import_files_drive_file_id_fkey';
            columns: ['drive_file_id'];
            isOneToOne: false;
            referencedRelation: 'drive_import_files';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'receipt_import_files_duplicate_of_file_id_fkey';
            columns: ['duplicate_of_file_id'];
            isOneToOne: false;
            referencedRelation: 'receipt_import_files';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'receipt_import_files_duplicate_receipt_id_fkey';
            columns: ['duplicate_receipt_id'];
            isOneToOne: false;
            referencedRelation: 'receipts';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'receipt_import_files_email_message_id_fkey';
            columns: ['email_message_id'];
            isOneToOne: false;
            referencedRelation: 'email_import_messages';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'receipt_import_files_receipt_id_fkey';
            columns: ['receipt_id'];
            isOneToOne: false;
            referencedRelation: 'receipts';
            referencedColumns: ['id'];
          },
        ];
      };
      receipts: {
        Row: {
          created_at: string;
          currency: string;
          date: string;
          fx_rate_eur: number;
          id: string;
          merchant_order_id: string | null;
          note: string | null;
          paid_by: string;
          photo_path: string | null;
          photo_url: string | null;
          raw_ocr_json: string | null;
          source: Database['public']['Enums']['receipt_source'];
          store: string;
          store_address: string | null;
          store_printed: string | null;
          time: string | null;
          total_eur: number;
          total_orig: number;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          currency: string;
          date: string;
          fx_rate_eur: number;
          id: string;
          merchant_order_id?: string | null;
          note?: string | null;
          paid_by: string;
          photo_path?: string | null;
          photo_url?: string | null;
          raw_ocr_json?: string | null;
          source: Database['public']['Enums']['receipt_source'];
          store: string;
          store_address?: string | null;
          store_printed?: string | null;
          time?: string | null;
          total_eur: number;
          total_orig: number;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          currency?: string;
          date?: string;
          fx_rate_eur?: number;
          id?: string;
          merchant_order_id?: string | null;
          note?: string | null;
          paid_by?: string;
          photo_path?: string | null;
          photo_url?: string | null;
          raw_ocr_json?: string | null;
          source?: Database['public']['Enums']['receipt_source'];
          store?: string;
          store_address?: string | null;
          store_printed?: string | null;
          time?: string | null;
          total_eur?: number;
          total_orig?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      settlement_payments: {
        Row: {
          amount_eur: number;
          created_at: string;
          date: string;
          id: string;
          note: string | null;
          paid_by: string;
          paid_to: string;
        };
        Insert: {
          amount_eur: number;
          created_at?: string;
          date: string;
          id: string;
          note?: string | null;
          paid_by: string;
          paid_to: string;
        };
        Update: {
          amount_eur?: number;
          created_at?: string;
          date?: string;
          id?: string;
          note?: string | null;
          paid_by?: string;
          paid_to?: string;
        };
        Relationships: [];
      };
      settlement_settings: {
        Row: {
          id: boolean;
          start_date: string;
        };
        Insert: {
          id?: boolean;
          start_date: string;
        };
        Update: {
          id?: boolean;
          start_date?: string;
        };
        Relationships: [];
      };
      shopping_advice: {
        Row: {
          body: string;
          created_at: string;
          id: string;
          items: Json;
          valid_until: string;
        };
        Insert: {
          body: string;
          created_at?: string;
          id: string;
          items?: Json;
          valid_until: string;
        };
        Update: {
          body?: string;
          created_at?: string;
          id?: string;
          items?: Json;
          valid_until?: string;
        };
        Relationships: [];
      };
      shopping_list_items: {
        Row: {
          added_by: string;
          bought_at: string | null;
          bought_by: string | null;
          bought_receipt_id: string | null;
          bought_source: string | null;
          created_at: string;
          dismissed_receipt_ids: string[];
          id: string;
          note: string | null;
          packaged_product_id: string | null;
          preferred_store: string | null;
          previous_status: string | null;
          product_family_id: string | null;
          product_id: string | null;
          quantity: number | null;
          reopened_at: string | null;
          status: string;
          target_price: number | null;
          target_price_basis: string;
          title: string;
          unit: Database['public']['Enums']['product_unit'] | null;
          updated_at: string;
        };
        Insert: {
          added_by?: string;
          bought_at?: string | null;
          bought_by?: string | null;
          bought_receipt_id?: string | null;
          bought_source?: string | null;
          created_at?: string;
          dismissed_receipt_ids?: string[];
          id: string;
          note?: string | null;
          packaged_product_id?: string | null;
          preferred_store?: string | null;
          previous_status?: string | null;
          product_family_id?: string | null;
          product_id?: string | null;
          quantity?: number | null;
          reopened_at?: string | null;
          status?: string;
          target_price?: number | null;
          target_price_basis?: string;
          title: string;
          unit?: Database['public']['Enums']['product_unit'] | null;
          updated_at?: string;
        };
        Update: {
          added_by?: string;
          bought_at?: string | null;
          bought_by?: string | null;
          bought_receipt_id?: string | null;
          bought_source?: string | null;
          created_at?: string;
          dismissed_receipt_ids?: string[];
          id?: string;
          note?: string | null;
          packaged_product_id?: string | null;
          preferred_store?: string | null;
          previous_status?: string | null;
          product_family_id?: string | null;
          product_id?: string | null;
          quantity?: number | null;
          reopened_at?: string | null;
          status?: string;
          target_price?: number | null;
          target_price_basis?: string;
          title?: string;
          unit?: Database['public']['Enums']['product_unit'] | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'shopping_list_items_bought_receipt_id_fkey';
            columns: ['bought_receipt_id'];
            isOneToOne: false;
            referencedRelation: 'receipts';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shopping_list_items_packaged_product_id_fkey';
            columns: ['packaged_product_id'];
            isOneToOne: false;
            referencedRelation: 'packaged_products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shopping_list_items_product_family_id_fkey';
            columns: ['product_family_id'];
            isOneToOne: false;
            referencedRelation: 'product_families';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shopping_list_items_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'products';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shopping_list_items_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'v_packaging_link_targets';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shopping_list_items_product_id_fkey';
            columns: ['product_id'];
            isOneToOne: false;
            referencedRelation: 'v_packaging_queue_products';
            referencedColumns: ['id'];
          },
        ];
      };
      shopping_store_preferences: {
        Row: {
          created_at: string;
          note: string | null;
          product_family_id: string;
          stores: string[];
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          note?: string | null;
          product_family_id: string;
          stores: string[];
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          note?: string | null;
          product_family_id?: string;
          stores?: string[];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'shopping_store_preferences_product_family_id_fkey';
            columns: ['product_family_id'];
            isOneToOne: true;
            referencedRelation: 'product_families';
            referencedColumns: ['id'];
          },
        ];
      };
      statement_transactions: {
        Row: {
          amount_orig: number;
          created_at: string;
          currency: string;
          date: string;
          dedup_key: string;
          id: string;
          merchant: string | null;
          paid_by: string;
          raw: string | null;
          receipt_id: string | null;
          status: string;
          suggested_category: string | null;
          time: string | null;
          updated_at: string;
        };
        Insert: {
          amount_orig: number;
          created_at?: string;
          currency: string;
          date: string;
          dedup_key: string;
          id: string;
          merchant?: string | null;
          paid_by: string;
          raw?: string | null;
          receipt_id?: string | null;
          status?: string;
          suggested_category?: string | null;
          time?: string | null;
          updated_at?: string;
        };
        Update: {
          amount_orig?: number;
          created_at?: string;
          currency?: string;
          date?: string;
          dedup_key?: string;
          id?: string;
          merchant?: string | null;
          paid_by?: string;
          raw?: string | null;
          receipt_id?: string | null;
          status?: string;
          suggested_category?: string | null;
          time?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'statement_transactions_receipt_id_fkey';
            columns: ['receipt_id'];
            isOneToOne: false;
            referencedRelation: 'receipts';
            referencedColumns: ['id'];
          },
        ];
      };
      store_aliases: {
        Row: {
          created_at: string;
          id: string;
          receipt_store: string;
          statement_name: string;
        };
        Insert: {
          created_at?: string;
          id: string;
          receipt_store: string;
          statement_name: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          receipt_store?: string;
          statement_name?: string;
        };
        Relationships: [];
      };
      store_hours_exceptions: {
        Row: {
          closed: boolean;
          closes_at: string | null;
          created_at: string;
          date: string;
          id: string;
          note: string | null;
          opens_at: string | null;
          store: string | null;
          updated_at: string;
        };
        Insert: {
          closed?: boolean;
          closes_at?: string | null;
          created_at?: string;
          date: string;
          id: string;
          note?: string | null;
          opens_at?: string | null;
          store?: string | null;
          updated_at?: string;
        };
        Update: {
          closed?: boolean;
          closes_at?: string | null;
          created_at?: string;
          date?: string;
          id?: string;
          note?: string | null;
          opens_at?: string | null;
          store?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      store_name_patterns: {
        Row: {
          canonical_name: string;
          created_at: string;
          pattern: string;
        };
        Insert: {
          canonical_name: string;
          created_at?: string;
          pattern: string;
        };
        Update: {
          canonical_name?: string;
          created_at?: string;
          pattern?: string;
        };
        Relationships: [];
      };
      store_name_registry: {
        Row: {
          canonical_name: string;
          created_at: string;
          store_key: string;
        };
        Insert: {
          canonical_name: string;
          created_at?: string;
          store_key: string;
        };
        Update: {
          canonical_name?: string;
          created_at?: string;
          store_key?: string;
        };
        Relationships: [];
      };
      telegram_link_codes: {
        Row: {
          code_hash: string;
          created_at: string;
          expires_at: string;
          owner_email: string;
          used_at: string | null;
        };
        Insert: {
          code_hash: string;
          created_at?: string;
          expires_at: string;
          owner_email: string;
          used_at?: string | null;
        };
        Update: {
          code_hash?: string;
          created_at?: string;
          expires_at?: string;
          owner_email?: string;
          used_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'telegram_link_codes_owner_email_fkey';
            columns: ['owner_email'];
            isOneToOne: false;
            referencedRelation: 'app_users';
            referencedColumns: ['email'];
          },
        ];
      };
      telegram_recipients: {
        Row: {
          chat_id: number;
          id: number;
          kinds: string[];
          linked_at: string;
          owner_email: string;
          unreachable_at: string | null;
        };
        Insert: {
          chat_id: number;
          id?: never;
          kinds?: string[];
          linked_at?: string;
          owner_email: string;
          unreachable_at?: string | null;
        };
        Update: {
          chat_id?: number;
          id?: never;
          kinds?: string[];
          linked_at?: string;
          owner_email?: string;
          unreachable_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'telegram_recipients_owner_email_fkey';
            columns: ['owner_email'];
            isOneToOne: true;
            referencedRelation: 'app_users';
            referencedColumns: ['email'];
          },
        ];
      };
      store_opening_hours: {
        Row: {
          closed: boolean;
          closes_at: string | null;
          created_at: string;
          opens_at: string | null;
          store: string;
          updated_at: string;
          weekday: number;
        };
        Insert: {
          closed?: boolean;
          closes_at?: string | null;
          created_at?: string;
          opens_at?: string | null;
          store: string;
          updated_at?: string;
          weekday: number;
        };
        Update: {
          closed?: boolean;
          closes_at?: string | null;
          created_at?: string;
          opens_at?: string | null;
          store?: string;
          updated_at?: string;
          weekday?: number;
        };
        Relationships: [];
      };
    };
    Views: {
      v_item_card_shares: {
        Row: {
          item_id: string | null;
          packaged_product_id: string | null;
          product_id: string | null;
          qty: number | null;
          receipt_id: string | null;
          source: string | null;
        };
        Relationships: [];
      };
      v_packaging_link_targets: {
        Row: {
          brand: string | null;
          category: string | null;
          id: string | null;
          is_organic: boolean | null;
          name: string | null;
          packaging_not_applicable: boolean | null;
          product_family_id: string | null;
          product_variant_id: string | null;
          store: string | null;
          store_product_code: string | null;
        };
        Relationships: [];
      };
      v_packaging_queue_products: {
        Row: {
          brand: string | null;
          category: string | null;
          id: string | null;
          is_organic: boolean | null;
          name: string | null;
          product_family_id: string | null;
          product_variant_id: string | null;
          store: string | null;
          store_product_code: string | null;
        };
        Relationships: [];
      };
      v_shopping_list_targets: {
        Row: {
          kind: string | null;
          list_item_id: string | null;
          target_id: string | null;
        };
        Relationships: [];
      };
      v_shopping_purchase_lines: {
        Row: {
          currency: string | null;
          discount_orig: number | null;
          line_id: string | null;
          package_size: number | null;
          package_unit: Database['public']['Enums']['product_unit'] | null;
          packaged_product_id: string | null;
          product_family_id: string | null;
          product_id: string | null;
          product_name: string | null;
          purchased_on: string | null;
          purchased_time: string | null;
          qty: number | null;
          receipt_created_at: string | null;
          receipt_id: string | null;
          store: string | null;
          unit_price_orig: number | null;
        };
        Relationships: [];
      };
      v_stats_by_category: {
        Row: {
          category: string | null;
          items_count: number | null;
          total_eur: number | null;
        };
        Relationships: [
          {
            foreignKeyName: 'items_category_fkey';
            columns: ['category'];
            isOneToOne: false;
            referencedRelation: 'categories';
            referencedColumns: ['name'];
          },
        ];
      };
      v_stats_by_month: {
        Row: {
          month: string | null;
          receipts_count: number | null;
          total_eur: number | null;
        };
        Relationships: [];
      };
      v_stats_by_store: {
        Row: {
          receipts_count: number | null;
          store: string | null;
          total_eur: number | null;
        };
        Relationships: [];
      };
      v_stats_by_user: {
        Row: {
          paid_by: string | null;
          receipts_count: number | null;
          total_eur: number | null;
        };
        Relationships: [];
      };
      v_stats_savings_by_month: {
        Row: {
          discounted_items_count: number | null;
          month: string | null;
          savings_eur: number | null;
        };
        Relationships: [];
      };
      v_stats_waste_by_month: {
        Row: {
          month: string | null;
          wasted_items_count: number | null;
          wasted_value_eur: number | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      add_email_import_file: {
        Args: {
          p_batch_id: string;
          p_drive_file_id: string;
          p_email_message_id: string;
          p_file: Json;
          p_mime_types: string[];
          p_path_prefix: string;
          p_source_id: string;
        };
        Returns: string;
      };
      agent_wakeup_queue_state: {
        Args: never;
        Returns: Record<string, unknown>;
      };
      agent_card_snapshot: {
        Args: { p_card: Database['public']['Tables']['packaged_products']['Row'] };
        Returns: Json;
      };
      agent_daily_limit: { Args: { p_kind: string }; Returns: number };
      agent_import_file_open: {
        Args: { p_file: Database['public']['Tables']['receipt_import_files']['Row'] };
        Returns: boolean;
      };
      agent_import_files: {
        Args: { p_file_ids?: string[]; p_limit?: number };
        Returns: {
          agent_submitted_at: string;
          created_at: string;
          document_kind: string;
          duplicate_receipt_id: string;
          error_message: string;
          exception_kind: string;
          file_id: string;
          manual_json: Json;
          mime_type: string;
          open_to_agent: boolean;
          original_filename: string;
          receipt_id: string;
          reference: Json;
          size_bytes: number;
          status: string;
          storage_path: string;
        }[];
      };
      agent_imports_for_owner: { Args: never; Returns: Json };
      agent_products_todo: {
        Args: never;
        Returns: { product_id: string; todo: string }[];
      };
      agent_products_without_card: {
        Args: {
          p_limit?: number;
          p_offset?: number;
          p_query?: string;
          p_receipt_id?: string;
          p_since?: string;
          p_store?: string;
          p_todo?: string;
        };
        Returns: {
          brand: string;
          category: string;
          is_organic: boolean;
          last_currency: string;
          last_price_orig: number;
          last_purchased_on: string;
          lookups: Json;
          photo_request: Json;
          product_family_id: string;
          product_id: string;
          product_name: string;
          product_variant_id: string;
          purchases_count: number;
          receipt_labels: string[];
          store: string;
          store_product_code: string;
          todo: string;
          total_count: number;
        }[];
      };
      agent_quota_left: { Args: never; Returns: Json };
      agent_reject_receipt: {
        Args: { p_document_kind: string; p_file_id: string; p_message: string };
        Returns: undefined;
      };
      agent_run_active: { Args: never; Returns: boolean };
      agent_submit_receipt: {
        Args: { p_file_id: string; p_manual_json: Json };
        Returns: undefined;
      };
      agent_work_summary: { Args: never; Returns: Json };
      apply_packaging_exclusion_rule: {
        Args: { p_dry_run?: boolean };
        Returns: {
          category: string;
          product_id: string;
          product_name: string;
          purchases_count: number;
          reason: string;
          store: string;
        }[];
      };
      assert_email_import_limits: {
        Args: {
          p_last_day: number;
          p_new_bytes: number;
          p_skipped: boolean;
          p_source_id: string;
        };
        Returns: undefined;
      };
      attach_agent_card_photo: {
        Args: { p_batch: string; p_inbox_file_id?: string; p_photo: Json; p_run_id: string };
        Returns: Json;
      };
      authenticate_agent_token: {
        Args: { p_heartbeat?: boolean; p_token_hash: string };
        Returns: { id: string; owner_email: string; run_id: string }[];
      };
      apply_shopping_item_action: {
        Args: { p_action: string; p_id: string; p_receipt_id?: string };
        Returns: string;
      };
      authenticate_email_import_source: {
        Args: { p_token_hash: string };
        Returns: {
          allowed_sender_domains: string[];
          bytes_last_day: number;
          bytes_stored: number;
          drive_products_last_day: number;
          drive_receipts_last_day: number;
          id: string;
          import_after: string;
          messages_last_day: number;
          owner_email: string;
          paid_by: string;
        }[];
      };
      begin_agent_dispatch: {
        Args: {
          p_claude_configured: boolean;
          p_telegram_configured: boolean;
        };
        Returns: boolean;
      };
      canonical_store_name: { Args: { p_store: string }; Returns: string };
      canonicalize_receipt_json: { Args: { p_receipt: Json }; Returns: Json };
      claim_agent_wakeup: {
        Args: never;
        Returns: Json;
      };
      claim_notification_delivery: {
        Args: never;
        Returns: Json;
      };
      claim_receipt_import_jobs: {
        Args: { p_limit?: number };
        Returns: {
          import_file_id: string;
          msg_id: number;
          read_count: number;
        }[];
      };
      complete_agent_wakeup: {
        Args: {
          p_error?: string;
          p_http_status?: number;
          p_outcome: string;
          p_retry_after_seconds?: number;
          p_session_url?: string;
          p_wakeup_id: string;
        };
        Returns: undefined;
      };
      complete_manual_receipt_import_exception: {
        Args: { p_error_message: string; p_file_id: string; p_msg_id: number };
        Returns: undefined;
      };
      complete_notification_delivery: {
        Args: {
          p_claim_id: string;
          p_delivery_id: number;
          p_error?: string;
          p_outcome: string;
          p_retry_after_seconds?: number;
        };
        Returns: undefined;
      };
      complete_receipt_import_exception: {
        Args: {
          p_document_kind: string;
          p_error_message: string;
          p_exception_kind: string;
          p_file_id: string;
          p_msg_id: number;
          p_parsed_json: Json;
        };
        Returns: undefined;
      };
      consume_agent_quota: { Args: { p_amount?: number; p_kind: string }; Returns: undefined };
      correct_purchase_classification: {
        Args: {
          p_category: string;
          p_item_id: string;
          p_product_family_id?: string;
          p_product_id: string;
          p_product_name: string;
          p_product_variant_id?: string;
          p_remember_rule?: boolean;
        };
        Returns: {
          category: string;
          consumed_by: string;
          created_at: string;
          discount_orig: number;
          id: string;
          note: string | null;
          product_family_id: string | null;
          product_id: string | null;
          product_image_url: string | null;
          product_name: string;
          product_url: string | null;
          product_variant_id: string | null;
          qty: number;
          raw_product_name: string;
          receipt_id: string;
          store_product_code: string | null;
          total_eur: number;
          total_orig: number;
          unit_price_orig: number;
          updated_at: string;
          wasted_at: string | null;
          wasted_qty: number;
        };
        SetofOptions: {
          from: '*';
          to: 'items';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      create_agent_token: { Args: { p_id: string; p_label: string }; Returns: string };
      create_email_import_source: {
        Args: {
          p_id: string;
          p_import_after: string;
          p_paid_by: string;
          p_sender_domains: string[];
        };
        Returns: string;
      };
      create_manual_receipt_import_batch: {
        Args: { p_batch_id: string; p_paid_by: string; p_receipts: Json };
        Returns: undefined;
      };
      create_receipt_import_batch: {
        Args: { p_batch_id: string; p_files: Json; p_paid_by: string };
        Returns: {
          duplicate_of_file_id: string;
          id: string;
          status: string;
          storage_path: string;
        }[];
      };
      create_telegram_link_code: {
        Args: {
          p_app_url?: string;
        };
        Returns: string;
      };
      cross_off_shopping_items: {
        Args: { p_receipt_ids: string[] };
        Returns: number;
      };
      discard_receipt_import_file: {
        Args: { p_file_id: string };
        Returns: undefined;
      };
      email_import_source_bytes_last_day: {
        Args: { p_source_id: string };
        Returns: number;
      };
      email_import_source_bytes_stored: {
        Args: { p_source_id: string };
        Returns: number;
      };
      enqueue_manual_receipt_json: {
        Args: {
          p_accepted_statuses: string[];
          p_agent_submitted_at: string;
          p_file_id: string;
          p_manual_json: Json;
        };
        Returns: undefined;
      };
      ensure_email_import_batch: {
        Args: { p_batch_id: string; p_source_id: string };
        Returns: string;
      };
      enqueue_notification: {
        Args: {
          p_body: string;
          p_dedupe_key?: string;
          p_kind: string;
          p_title: string;
          p_url?: string;
        };
        Returns: string;
      };
      dismiss_photo_request: { Args: { p_id: string }; Returns: undefined };
      expire_stale_receipt_import_uploads: { Args: never; Returns: number };
      finalize_pasted_json_import: {
        Args: {
          p_file_id: string;
          p_items: Json;
          p_msg_id: number;
          p_parsed_json: Json;
          p_receipt: Json;
        };
        Returns: Json;
      };
      finalize_pasted_json_import_review_duplicate: {
        Args: {
          p_file_id: string;
          p_items: Json;
          p_msg_id: number;
          p_parsed_json: Json;
          p_receipt: Json;
        };
        Returns: Json;
      };
      finalize_receipt_import: {
        Args: {
          p_file_id: string;
          p_items: Json;
          p_msg_id: number;
          p_parsed_json: Json;
          p_receipt: Json;
        };
        Returns: Json;
      };
      invoke_agent_dispatch: {
        Args: never;
        Returns: boolean;
      };
      finish_agent_run: { Args: { p_run_id: string; p_summary: string }; Returns: undefined };
      group_agent_cards: {
        Args: {
          p_batch: string;
          p_card_ids: string[];
          p_dry_run?: boolean;
          p_product_id: string;
        };
        Returns: Json;
      };
      is_allowed_user: { Args: never; Returns: boolean };
      is_deposit_product: {
        Args: { p_category: string; p_name: string };
        Returns: boolean;
      };
      is_valid_packaged_product_attributes: { Args: { p_attributes: Json }; Returns: boolean };
      is_valid_review_notes: { Args: { p_notes: string[] }; Returns: boolean };
      list_agent_receipt_files: {
        Args: { p_limit?: number };
        Returns: {
          created_at: string;
          file_id: string;
          mime_type: string;
          original_filename: string;
          paid_by: string;
          received_at: string;
          sender: string;
          source_kind: string;
          storage_path: string;
          subject: string;
        }[];
      };
      link_telegram_chat: {
        Args: {
          p_chat_id: number;
          p_code_hash: string;
        };
        Returns: boolean;
      };
      list_photo_requests: {
        Args: never;
        Returns: {
          created_at: string;
          product_id: string;
          product_name: string;
          reason: string;
          request_id: string;
          requested_shots: string[];
          store: string;
        }[];
      };
      log_product_lookups: { Args: { p_entries: Json; p_run_id: string }; Returns: number };
      lookup_store_name: { Args: { p_key: string }; Returns: string };
      mark_receipt_import_upload_failed: {
        Args: { p_error_message: string; p_file_id: string };
        Returns: undefined;
      };
      match_agent_card: {
        Args: { p_barcode: string; p_card_id: string; p_name: string };
        Returns: Json;
      };
      merge_duplicate_products: {
        Args: { p_dry_run?: boolean };
        Returns: {
          detail: Json;
          drop_id: string;
          identity_key: string;
          keep_id: string;
          status: string;
          store_name: string;
          tier: number;
        }[];
      };
      merge_products: {
        Args: {
          p_drop_id: string;
          p_dry_run?: boolean;
          p_keep_id: string;
          p_resolution?: Json;
        };
        Returns: Json;
      };
      normalize_email_sender_domains: {
        Args: { p_domains: string[] };
        Returns: string[];
      };
      normalize_product_match_key: {
        Args: { p_value: string };
        Returns: string;
      };
      normalize_store_key: { Args: { p_value: string }; Returns: string };
      normalize_product_search: { Args: { p_value: string }; Returns: string };
      notification_delivery_due: {
        Args: never;
        Returns: boolean;
      };
      notification_overview: {
        Args: never;
        Returns: {
          check_pending: boolean;
          claude_status: string;
          telegram_bot_username: string;
          telegram_status: string;
          wakeup_blocker: string;
          wakeup_daily_cap: number;
          wakeup_min_gap_minutes: number;
          wakeup_next_at: string;
          wakeup_reasons: Json;
          wakeups_last_day: number;
          wakeups_pending: number;
        }[];
      };
      nutrition_summary: {
        Args: { p_date_from?: string; p_date_to?: string; p_side?: string };
        Returns: Json;
      };
      packaged_product_store_labels: {
        Args: { p_packaged_product_id: string };
        Returns: {
          first_purchased_on: string;
          last_currency: string;
          last_price_net: number;
          last_price_orig: number;
          last_purchased_on: string;
          product_id: string;
          product_name: string;
          purchases_count: number;
          receipt_labels: string[];
          store: string;
          store_product_code: string;
        }[];
      };
      packaging_exclusion_reason: {
        Args: {
          p_category: string;
          p_fractional_lines: number;
          p_name: string;
          p_positive_lines: number;
        };
        Returns: string;
      };
      packaging_queue_summary: {
        Args: { p_last_purchased_since?: string; p_query?: string };
        Returns: {
          recent_count: number;
          total_count: number;
        }[];
      };
      queue_receipt_import_file: {
        Args: { p_file_id: string };
        Returns: undefined;
      };
      recognize_import_file_automatically: {
        Args: { p_file_id: string };
        Returns: undefined;
      };
      receipt_needs_packaging_cards: {
        Args: {
          p_receipt_id: string;
        };
        Returns: boolean;
      };
      receipt_submitted_by_agent: {
        Args: {
          p_receipt_id: string;
        };
        Returns: boolean;
      };
      record_receipt_import_failure: {
        Args: {
          p_error_message: string;
          p_file_id: string;
          p_msg_id: number;
          p_read_count: number;
        };
        Returns: undefined;
      };
      record_telegram_bot: {
        Args: {
          p_accepted: boolean;
          p_bot_username?: string;
        };
        Returns: undefined;
      };
      refresh_receipt_import_batch_status: {
        Args: { p_batch_id: string };
        Returns: undefined;
      };
      register_drive_import_file: {
        Args: {
          p_batch_id: string;
          p_file: Json;
          p_folder: string;
          p_source_id: string;
        };
        Returns: Json;
      };
      register_email_import_message: {
        Args: {
          p_batch_id: string;
          p_files: Json;
          p_message: Json;
          p_source_id: string;
        };
        Returns: Json;
      };
      register_store_name: { Args: { p_store: string }; Returns: string };
      reject_agent_receipt_file: {
        Args: { p_document_kind: string; p_file_id: string; p_message: string };
        Returns: undefined;
      };
      release_agent_photo_upload: { Args: { p_storage_path: string }; Returns: undefined };
      release_agent_wakeup_requests: {
        Args: {
          p_wakeup_id: string;
        };
        Returns: undefined;
      };
      request_agent_wakeup: {
        Args: {
          p_dedupe_key?: string;
          p_reason: string;
        };
        Returns: undefined;
      };
      request_notification_status_check: {
        Args: never;
        Returns: undefined;
      };
      request_product_photos: { Args: { p_items: Json }; Returns: Json };
      requeue_agent_leftovers: {
        Args: never;
        Returns: undefined;
      };
      requeue_receipt_import_file: {
        Args: {
          p_file_id: string;
          p_force_receipt?: boolean;
          p_skip_duplicate_check?: boolean;
        };
        Returns: undefined;
      };
      reserve_agent_photo_upload: {
        Args: { p_bytes: number; p_storage_path: string };
        Returns: undefined;
      };
      resolve_packaging_inbox_file: {
        Args: { p_card_id?: string; p_file_id: string; p_note?: string; p_status: string };
        Returns: string;
      };
      resolve_photo_request: { Args: { p_id: string; p_status: string }; Returns: string };
      resolve_receipt_import_file: {
        Args: { p_file_id: string; p_receipt_id: string };
        Returns: undefined;
      };
      resume_telegram_chat: {
        Args: {
          p_chat_id: number;
        };
        Returns: boolean;
      };
      retry_email_import_message: {
        Args: { p_message_id: string };
        Returns: undefined;
      };
      revoke_agent_token: { Args: { p_id: string }; Returns: undefined };
      revoke_email_import_source: { Args: { p_id: string }; Returns: undefined };
      run_agent_dispatch_tick: {
        Args: never;
        Returns: boolean;
      };
      save_agent_card: {
        Args: {
          p_batch: string;
          p_card: Json;
          p_card_id: string;
          p_dry_run?: boolean;
          p_link_product_ids: string[];
          p_run_id: string;
          p_source: string;
        };
        Returns: Json;
      };
      save_receipt_bundle: {
        Args: {
          p_items: Json;
          p_new_products?: Json;
          p_product_backfills?: Json;
          p_product_enrichments?: Json;
          p_receipt: Json;
          p_replace?: boolean;
        };
        Returns: Json;
      };
      save_shopping_advice: {
        Args: {
          p_body: string;
          p_id: string;
          p_items?: Json;
          p_valid_until: string;
        };
        Returns: undefined;
      };
      schedule_receipt_import_retry: {
        Args: {
          p_delay_seconds?: number;
          p_error_message: string;
          p_file_id: string;
          p_msg_id: number;
          p_read_count: number;
        };
        Returns: undefined;
      };
      search_agent_cards: {
        Args: {
          p_barcode?: string;
          p_batch?: string;
          p_family_id?: string;
          p_limit?: number;
          p_query?: string;
        };
        Returns: {
          barcode: string;
          batches: string[];
          brand: string;
          card_id: string;
          category: string;
          has_ingredients: boolean;
          has_nutrition: boolean;
          name: string;
          package_size: number;
          package_unit: string;
          photos_count: number;
          product_family_id: string;
          product_url: string;
          product_variant_id: string;
          products: Json;
        }[];
      };
      search_packaging_candidates: {
        Args: {
          p_categories?: string[];
          p_date_from?: string;
          p_date_to?: string;
          p_include_not_applicable?: boolean;
          p_last_purchased_since?: string;
          p_limit?: number;
          p_offset?: number;
          p_query?: string;
          p_stores?: string[];
        };
        Returns: {
          brand: string;
          category: string;
          group_key: string;
          group_purchases_count: number;
          is_organic: boolean;
          last_currency: string;
          last_price_orig: number;
          last_purchased_on: string;
          other_store_purchases_count: number;
          product_family_id: string;
          product_id: string;
          product_name: string;
          product_variant_id: string;
          purchases_count: number;
          receipt_labels: string[];
          store: string;
          store_product_code: string;
          total_eur: number;
          total_qty: number;
        }[];
      };
      search_shopping_products: {
        Args: { p_limit?: number; p_query: string };
        Returns: {
          brand: string;
          family_name: string;
          kind: string;
          last_purchased_on: string;
          name: string;
          purchases_count: number;
          store: string;
          target_id: string;
        }[];
      };
      search_waste_items: {
        Args: { p_query?: string };
        Returns: {
          category: string;
          consumed_by: string;
          created_at: string;
          discount_orig: number;
          id: string;
          note: string | null;
          product_family_id: string | null;
          product_id: string | null;
          product_image_url: string | null;
          product_name: string;
          product_url: string | null;
          product_variant_id: string | null;
          qty: number;
          raw_product_name: string;
          receipt_id: string;
          store_product_code: string | null;
          total_eur: number;
          total_orig: number;
          unit_price_orig: number;
          updated_at: string;
          wasted_at: string | null;
          wasted_qty: number;
        }[];
        SetofOptions: {
          from: '*';
          to: 'items';
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      set_item_card_choices: {
        Args: { p_choices: Json; p_item_id: string };
        Returns: undefined;
      };
      set_email_import_recognition_mode: {
        Args: { p_id: string; p_recognition_mode: string };
        Returns: undefined;
      };
      send_test_notification: {
        Args: never;
        Returns: undefined;
      };
      set_email_import_sender_domains: {
        Args: { p_id: string; p_sender_domains: string[] };
        Returns: undefined;
      };
      set_notification_kinds: {
        Args: {
          p_kinds: string[];
        };
        Returns: undefined;
      };
      settle_agent_dispatch: {
        Args: never;
        Returns: undefined;
      };
      start_agent_run: {
        Args: { p_id: string; p_token_id: string; p_trigger?: string };
        Returns: Json;
      };
      settlement_breakdown: {
        Args: { p_date_from?: string };
        Returns: {
          his_share_eur: number;
          items_count: number;
          kind: string;
          month: string;
          payer_side: string;
          total_eur: number;
        }[];
      };
      shopping_list_overview: { Args: never; Returns: Json };
      shopping_receipt_matches: {
        Args: { p_receipt_ids?: string[] };
        Returns: {
          is_automatic: boolean;
          item_status: string;
          list_item_id: string;
          product_name: string;
          purchased_on: string;
          receipt_id: string;
          store: string;
        }[];
      };
      stats_by_category: {
        Args: {
          p_categories?: string[];
          p_date_from?: string;
          p_date_to?: string;
          p_stores?: string[];
        };
        Returns: {
          category: string;
          items_count: number;
          total_eur: number;
        }[];
      };
      stats_by_month: {
        Args: {
          p_categories?: string[];
          p_date_from?: string;
          p_date_to?: string;
          p_stores?: string[];
        };
        Returns: {
          month: string;
          receipts_count: number;
          total_eur: number;
        }[];
      };
      stats_by_store: {
        Args: {
          p_categories?: string[];
          p_date_from?: string;
          p_date_to?: string;
          p_limit?: number;
          p_stores?: string[];
        };
        Returns: {
          receipts_count: number;
          store: string;
          total_eur: number;
        }[];
      };
      stats_by_user: {
        Args: {
          p_categories?: string[];
          p_date_from?: string;
          p_date_to?: string;
          p_stores?: string[];
        };
        Returns: {
          paid_by: string;
          receipts_count: number;
          total_eur: number;
        }[];
      };
      stats_filter_options: {
        Args: never;
        Returns: {
          categories: string[];
          stores: string[];
        }[];
      };
      stats_savings_by_month: {
        Args: {
          p_categories?: string[];
          p_date_from?: string;
          p_date_to?: string;
          p_stores?: string[];
        };
        Returns: {
          discounted_items_count: number;
          month: string;
          savings_eur: number;
        }[];
      };
      stats_waste_by_month: {
        Args: {
          p_categories?: string[];
          p_date_from?: string;
          p_date_to?: string;
          p_stores?: string[];
        };
        Returns: {
          month: string;
          wasted_items_count: number;
          wasted_value_eur: number;
        }[];
      };
      submit_agent_receipt_json: {
        Args: { p_file_id: string; p_manual_json: Json };
        Returns: undefined;
      };
      stop_telegram_chat: {
        Args: {
          p_chat_id: number;
        };
        Returns: boolean;
      };
      submit_receipt_import_json: {
        Args: { p_file_id: string; p_manual_json: Json };
        Returns: undefined;
      };
      unlink_telegram: {
        Args: never;
        Returns: undefined;
      };
      undo_agent_card_batch: { Args: { p_batch: string; p_dry_run?: boolean }; Returns: Json };
      unmerge_product: { Args: { p_log_id: number }; Returns: Json };
      update_shopping_item: {
        Args: { p_changes: Json; p_expected?: Json; p_id: string };
        Returns: undefined;
      };
    };
    Enums: {
      eu_allergen:
        | 'gluten'
        | 'crustaceans'
        | 'eggs'
        | 'fish'
        | 'peanuts'
        | 'soybeans'
        | 'milk'
        | 'nuts'
        | 'celery'
        | 'mustard'
        | 'sesame'
        | 'sulphites'
        | 'lupin'
        | 'molluscs';
      nutrition_basis: 'per_100_g' | 'per_100_ml';
      product_unit: 'pcs' | 'g' | 'kg' | 'ml' | 'l';
      receipt_source: 'photo' | 'manual' | 'edit' | 'manual-json' | 'statement';
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] & DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema['Enums'] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema['CompositeTypes'] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      eu_allergen: [
        'gluten',
        'crustaceans',
        'eggs',
        'fish',
        'peanuts',
        'soybeans',
        'milk',
        'nuts',
        'celery',
        'mustard',
        'sesame',
        'sulphites',
        'lupin',
        'molluscs',
      ],
      nutrition_basis: ['per_100_g', 'per_100_ml'],
      product_unit: ['pcs', 'g', 'kg', 'ml', 'l'],
      receipt_source: ['photo', 'manual', 'edit', 'manual-json', 'statement'],
    },
  },
} as const;
