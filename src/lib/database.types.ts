export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      credit_ledger: {
        Row: {
          action_type: string
          created_at: string
          credits_delta: number
          estimated_usd_cost: number
          id: string
          metadata: NonNullable<Json>
          operator_id: string | null
          product_id: string | null
          provider: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          action_type: string
          created_at?: string
          credits_delta: number
          estimated_usd_cost?: number
          id?: string
          metadata?: NonNullable<Json>
          operator_id?: string | null
          product_id?: string | null
          provider?: string | null
          workspace_id: string
        }
        Update: {
          action_type?: string
          created_at?: string
          credits_delta?: number
          estimated_usd_cost?: number
          id?: string
          metadata?: NonNullable<Json>
          operator_id?: string | null
          product_id?: string | null
          provider?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "credit_ledger_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "source_products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_ledger_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      credit_reservations: {
        Row: {
          action_type: string
          created_at: string
          credits: number
          expires_at: string
          id: string
          operator_id: string | null
          settled_at: string | null
          settled_credits: number | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          action_type: string
          created_at?: string
          credits: number
          expires_at?: string
          id?: string
          operator_id?: string | null
          settled_at?: string | null
          settled_credits?: number | null
          workspace_id: string
        }
        Update: {
          action_type?: string
          created_at?: string
          credits?: number
          expires_at?: string
          id?: string
          operator_id?: string | null
          settled_at?: string | null
          settled_credits?: number | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "credit_reservations_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      credit_wallets: {
        Row: {
          billing_cycle_anchor: string
          monthly_credits_limit: number
          monthly_credits_remaining: number
          topup_credits_balance: number
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          billing_cycle_anchor?: string
          monthly_credits_limit?: number
          monthly_credits_remaining?: number
          topup_credits_balance?: number
          updated_at?: string
          workspace_id: string
        }
        Update: {
          billing_cycle_anchor?: string
          monthly_credits_limit?: number
          monthly_credits_remaining?: number
          topup_credits_balance?: number
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "credit_wallets_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      jobs: {
        Row: {
          attempts: number
          created_at: string
          error: string | null
          executor: string
          finished_at: string | null
          id: string
          instruction: string | null
          kind: string
          parent_draft_id: string | null
          product_id: string | null
          progress_message: string | null
          progress_percent: number
          progress_stage: string | null
          started_at: string | null
          status: string
          target_fields: string[]
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          error?: string | null
          executor?: string
          finished_at?: string | null
          id?: string
          instruction?: string | null
          kind: string
          parent_draft_id?: string | null
          product_id?: string | null
          progress_message?: string | null
          progress_percent?: number
          progress_stage?: string | null
          started_at?: string | null
          status?: string
          target_fields?: string[]
          updated_at?: string
          workspace_id: string
        }
        Update: {
          attempts?: number
          created_at?: string
          error?: string | null
          executor?: string
          finished_at?: string | null
          id?: string
          instruction?: string | null
          kind?: string
          parent_draft_id?: string | null
          product_id?: string | null
          progress_message?: string | null
          progress_percent?: number
          progress_stage?: string | null
          started_at?: string | null
          status?: string
          target_fields?: string[]
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "jobs_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "source_products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "jobs_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      listing_drafts: {
        Row: {
          category: string
          conflicts: string[]
          created_at: string
          description: string
          evidence: NonNullable<Json>
          id: string
          inspected_images: NonNullable<Json>
          job_id: string | null
          omitted_fields: string[]
          parent_draft_id: string | null
          product_id: string
          review_note: string
          review_status: string
          tags: string[]
          title: string
          validation_issues: NonNullable<Json>
          version: number
          warnings: NonNullable<Json>
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          category?: string
          conflicts?: string[]
          created_at?: string
          description?: string
          evidence?: NonNullable<Json>
          id?: string
          inspected_images?: NonNullable<Json>
          job_id?: string | null
          omitted_fields?: string[]
          parent_draft_id?: string | null
          product_id: string
          review_note?: string
          review_status?: string
          tags?: string[]
          title?: string
          validation_issues?: NonNullable<Json>
          version: number
          warnings?: NonNullable<Json>
          workspace_id: string
        }
        Update: {
          category?: string
          conflicts?: string[]
          created_at?: string
          description?: string
          evidence?: NonNullable<Json>
          id?: string
          inspected_images?: NonNullable<Json>
          job_id?: string | null
          omitted_fields?: string[]
          parent_draft_id?: string | null
          product_id?: string
          review_note?: string
          review_status?: string
          tags?: string[]
          title?: string
          validation_issues?: NonNullable<Json>
          version?: number
          warnings?: NonNullable<Json>
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "listing_drafts_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "listing_drafts_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "source_products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "listing_drafts_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      product_images: {
        Row: {
          id: string
          product_id: string
          r2_key: string | null
          remote_url: string | null
          role: string
          sort_index: number
          storage_kind: string
          variation_name: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          product_id: string
          r2_key?: string | null
          remote_url?: string | null
          role: string
          sort_index?: number
          storage_kind: string
          variation_name?: string | null
          workspace_id: string
        }
        Update: {
          id?: string
          product_id?: string
          r2_key?: string | null
          remote_url?: string | null
          role?: string
          sort_index?: number
          storage_kind?: string
          variation_name?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_images_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "source_products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_images_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      scene_prompt_packs: {
        Row: {
          analysis: Json | null
          created_at: string
          flow_prompt: string
          flow_reference_image_id: string | null
          id: string
          job_id: string | null
          product_id: string
          prompts: NonNullable<Json>
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          analysis?: Json | null
          created_at?: string
          flow_prompt: string
          flow_reference_image_id?: string | null
          id?: string
          job_id?: string | null
          product_id: string
          prompts?: NonNullable<Json>
          updated_at?: string
          workspace_id: string
        }
        Update: {
          analysis?: Json | null
          created_at?: string
          flow_prompt?: string
          flow_reference_image_id?: string | null
          id?: string
          job_id?: string | null
          product_id?: string
          prompts?: NonNullable<Json>
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "scene_prompt_packs_flow_reference_image_id_fkey"
            columns: ["flow_reference_image_id"]
            isOneToOne: false
            referencedRelation: "product_images"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scene_prompt_packs_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scene_prompt_packs_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "source_products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scene_prompt_packs_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      scene_variants: {
        Row: {
          alt_text: string | null
          approved: boolean
          created_at: string
          format: string | null
          height: number | null
          id: string
          model_id: string
          position: number | null
          preset_key: string | null
          product_id: string
          prompt: string
          provider: string
          public_url: string
          r2_key: string
          scrub_audit: NonNullable<Json>
          source_image_id: string | null
          strict_product_lock: boolean
          width: number | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          alt_text?: string | null
          approved?: boolean
          created_at?: string
          format?: string | null
          height?: number | null
          id?: string
          model_id: string
          position?: number | null
          preset_key?: string | null
          product_id: string
          prompt?: string
          provider: string
          public_url: string
          r2_key: string
          scrub_audit?: NonNullable<Json>
          source_image_id?: string | null
          strict_product_lock?: boolean
          width?: number | null
          workspace_id: string
        }
        Update: {
          alt_text?: string | null
          approved?: boolean
          created_at?: string
          format?: string | null
          height?: number | null
          id?: string
          model_id?: string
          position?: number | null
          preset_key?: string | null
          product_id?: string
          prompt?: string
          provider?: string
          public_url?: string
          r2_key?: string
          scrub_audit?: NonNullable<Json>
          source_image_id?: string | null
          strict_product_lock?: boolean
          width?: number | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "scene_variants_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "source_products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scene_variants_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      shop_profiles: {
        Row: {
          banned_language: string
          brand_profile: string
          created_at: string
          description_structure: string
          formatting_rules: string
          google_sheets_webhook_url: string
          id: string
          next_item_number: number
          policy_footer: string
          pricing_markup_multiplier: number | null
          pricing_rounding: string
          require_policy_footer: boolean
          scene_design_theme: string
          scene_slots: NonNullable<Json>
          seo_rules: string
          shop_name: string
          tagline: string
          voice: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          banned_language?: string
          brand_profile?: string
          created_at?: string
          description_structure?: string
          formatting_rules?: string
          google_sheets_webhook_url?: string
          id?: string
          next_item_number?: number
          policy_footer?: string
          pricing_markup_multiplier?: number | null
          pricing_rounding?: string
          require_policy_footer?: boolean
          scene_design_theme?: string
          scene_slots?: NonNullable<Json>
          seo_rules?: string
          shop_name: string
          tagline?: string
          voice?: string
          workspace_id: string
        }
        Update: {
          banned_language?: string
          brand_profile?: string
          created_at?: string
          description_structure?: string
          formatting_rules?: string
          google_sheets_webhook_url?: string
          id?: string
          next_item_number?: number
          policy_footer?: string
          pricing_markup_multiplier?: number | null
          pricing_rounding?: string
          require_policy_footer?: boolean
          scene_design_theme?: string
          scene_slots?: NonNullable<Json>
          seo_rules?: string
          shop_name?: string
          tagline?: string
          voice?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shop_profiles_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      source_products: {
        Row: {
          cloned_from_product_id: string | null
          created_at: string
          custom_listing_price: string | null
          description_text: string
          edited_photos_ready: boolean
          id: string
          item_number: number
          last_synced_at: string | null
          notes: string
          product_group_id: string | null
          quotation_price: string | null
          reference_image_id: string | null
          shop_profile_id: string
          sizing_image_ids: string[]
          source_domain: string | null
          source_key: string
          source_product_id: string | null
          source_url: string | null
          specs: NonNullable<Json>
          status: string
          supplier_price: string | null
          title: string
          trashed_at: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          cloned_from_product_id?: string | null
          created_at?: string
          custom_listing_price?: string | null
          description_text?: string
          edited_photos_ready?: boolean
          id?: string
          item_number: number
          last_synced_at?: string | null
          notes?: string
          product_group_id?: string | null
          quotation_price?: string | null
          reference_image_id?: string | null
          shop_profile_id: string
          sizing_image_ids?: string[]
          source_domain?: string | null
          source_key: string
          source_product_id?: string | null
          source_url?: string | null
          specs?: NonNullable<Json>
          status?: string
          supplier_price?: string | null
          title?: string
          trashed_at?: string | null
          workspace_id: string
        }
        Update: {
          cloned_from_product_id?: string | null
          created_at?: string
          custom_listing_price?: string | null
          description_text?: string
          edited_photos_ready?: boolean
          id?: string
          item_number?: number
          last_synced_at?: string | null
          notes?: string
          product_group_id?: string | null
          quotation_price?: string | null
          reference_image_id?: string | null
          shop_profile_id?: string
          sizing_image_ids?: string[]
          source_domain?: string | null
          source_key?: string
          source_product_id?: string | null
          source_url?: string | null
          specs?: NonNullable<Json>
          status?: string
          supplier_price?: string | null
          title?: string
          trashed_at?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "source_products_cloned_from_product_id_fkey"
            columns: ["cloned_from_product_id"]
            isOneToOne: false
            referencedRelation: "source_products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "source_products_shop_profile_id_fkey"
            columns: ["shop_profile_id"]
            isOneToOne: false
            referencedRelation: "shop_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "source_products_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      user_profiles: {
        Row: {
          created_at: string
          discord_avatar_url: string | null
          discord_id: string | null
          discord_username: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          discord_avatar_url?: string | null
          discord_id?: string | null
          discord_username?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          discord_avatar_url?: string | null
          discord_id?: string | null
          discord_username?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      workspace_members: {
        Row: {
          role: string
          user_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          role?: string
          user_id: string
          workspace_id: string
        }
        Update: {
          role?: string
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_members_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_storage_usage: {
        Row: {
          bytes_used: number
          object_count: number
          reconciled_at: string | null
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          bytes_used?: number
          object_count?: number
          reconciled_at?: string | null
          updated_at?: string
          workspace_id: string
        }
        Update: {
          bytes_used?: number
          object_count?: number
          reconciled_at?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_storage_usage_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_worker_tokens: {
        Row: {
          created_at: string
          id: string
          label: string
          last_used_at: string | null
          revoked_at: string | null
          token_hash: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          label?: string
          last_used_at?: string | null
          revoked_at?: string | null
          token_hash: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          id?: string
          label?: string
          last_used_at?: string | null
          revoked_at?: string | null
          token_hash?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_worker_tokens_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspaces: {
        Row: {
          copywriting_mode: string
          created_at: string
          id: string
          name: string
          owner_id: string
          trial_listings_limit: number
          trial_listings_used: number
        }
        ComputedFields: never
        Insert: {
          copywriting_mode?: string
          created_at?: string
          id?: string
          name: string
          owner_id: string
          trial_listings_limit?: number
          trial_listings_used?: number
        }
        Update: {
          copywriting_mode?: string
          created_at?: string
          id?: string
          name?: string
          owner_id?: string
          trial_listings_limit?: number
          trial_listings_used?: number
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      admin_adjust_credits: {
        Args: {
          p_admin_email: string
          p_credits_delta: number
          p_metadata?: Json
          p_reason: string
          p_workspace_id: string
        }
        Returns: {
          applied_delta: number
          ledger_id: string
          monthly_credits_remaining: number
          topup_credits_balance: number
        }[]
      }
      admin_list_workspaces: {
        Args: { p_limit: number; p_offset: number; p_query: string }
        Returns: {
          cloud_runs: number
          created_at: string
          credits_remaining: number
          discord_avatar_url: string
          discord_username: string
          last_activity_at: string
          owner_email: string
          owner_id: string
          storage_bytes: number
          storage_objects: number
          storage_reconciled_at: string
          total_count: number
          usd_spent: number
          workspace_id: string
          workspace_name: string
        }[]
      }
      admin_summary: {
        Args: { p_month_start: string }
        Returns: {
          bucket_bytes: number
          bucket_objects: number
          credits_outstanding: number
          monthly_cloud_runs: number
          monthly_usd_spent: number
          storage_reconciled_at: string
          workspace_count: number
        }[]
      }
      complete_copywriting_job: {
        Args: { p_draft: Json; p_job_id: string }
        Returns: Json
      }
      complete_scene_prompt_job: {
        Args: { p_job_id: string; p_pack: Json; p_progress_message?: string }
        Returns: Json
      }
      consume_workspace_trial_listing: {
        Args: { p_workspace_id: string }
        Returns: {
          allowed: boolean
          trial_limit: number
          used: number
        }[]
      }
      deduct_credits: {
        Args: {
          p_action_type: string
          p_amount: number
          p_estimated_usd_cost?: number
          p_metadata?: Json
          p_product_id?: string
          p_provider?: string
          p_workspace_id: string
        }
        Returns: {
          monthly_credits_remaining: number
          topup_credits_balance: number
        }[]
      }
      ensure_workspace: {
        Args: { p_default_shop_name?: string; p_monthly_allowance?: number }
        Returns: string
      }
      is_workspace_member: { Args: { ws: string }; Returns: boolean }
      is_workspace_owner: { Args: { ws: string }; Returns: boolean }
      next_item_number: { Args: { p_shop_profile_id: string }; Returns: number }
      reclaim_stale_jobs: { Args: { p_workspace_id: string }; Returns: number }
      reserve_credits: {
        Args: {
          p_action_type: string
          p_credits: number
          p_workspace_id: string
        }
        Returns: string
      }
      settle_reservation: {
        Args: {
          p_actual_credits: number
          p_estimated_usd_cost?: number
          p_metadata?: Json
          p_product_id?: string
          p_provider?: string
          p_reservation_id: string
        }
        Returns: {
          actual_deducted: number
          clamped: boolean
          monthly_credits_remaining: number
          topup_credits_balance: number
        }[]
      }
      settle_usage_credits: {
        Args: {
          p_action_type: string
          p_credits: number
          p_estimated_usd_cost?: number
          p_metadata?: Json
          p_product_id?: string
          p_provider?: string
          p_workspace_id: string
        }
        Returns: {
          actual_deducted: number
          clamped: boolean
          monthly_credits_remaining: number
          topup_credits_balance: number
        }[]
      }
      subtract_workspace_storage: {
        Args: { p_bytes: number; p_objects: number; p_workspace_id: string }
        Returns: undefined
      }
      topup_credits: {
        Args: { p_credits: number; p_workspace_id: string }
        Returns: {
          monthly_credits_remaining: number
          topup_credits_balance: number
        }[]
      }
      try_add_workspace_storage: {
        Args: {
          p_bucket_max_bytes: number
          p_bucket_max_objects: number
          p_bytes: number
          p_objects: number
          p_quota_bytes: number
          p_workspace_id: string
        }
        Returns: {
          allowed: boolean
          bucket_bytes: number
          bucket_objects: number
          reason: string
          workspace_bytes: number
        }[]
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
