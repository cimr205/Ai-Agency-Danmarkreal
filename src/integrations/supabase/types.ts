export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      access_code_attempts: {
        Row: {
          company_id: string | null
          created_at: string
          id: number
          success: boolean
          user_id: string
        }
        Insert: {
          company_id?: string | null
          created_at?: string
          id?: never
          success?: boolean
          user_id: string
        }
        Update: {
          company_id?: string | null
          created_at?: string
          id?: never
          success?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "access_code_attempts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      access_code_redemptions: {
        Row: {
          code_fingerprint: string
          company_id: string
          redeemed_at: string
          user_id: string
        }
        Insert: {
          code_fingerprint: string
          company_id: string
          redeemed_at?: string
          user_id: string
        }
        Update: {
          code_fingerprint?: string
          company_id?: string
          redeemed_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "access_code_redemptions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      accounting_invoice_pushes: {
        Row: {
          company_id: string
          created_at: string
          external_ref: string | null
          invoice_id: string
          provider: string
          state: string
        }
        Insert: {
          company_id: string
          created_at?: string
          external_ref?: string | null
          invoice_id: string
          provider: string
          state?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          external_ref?: string | null
          invoice_id?: string
          provider?: string
          state?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounting_invoice_pushes_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounting_invoice_pushes_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      activity_logs: {
        Row: {
          action_type: string
          company_id: string | null
          created_at: string
          description: string | null
          entity_id: string | null
          entity_type: string | null
          id: string
          metadata: Json | null
          source_event_id: string | null
          user_id: string | null
        }
        Insert: {
          action_type: string
          company_id?: string | null
          created_at?: string
          description?: string | null
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          metadata?: Json | null
          source_event_id?: string | null
          user_id?: string | null
        }
        Update: {
          action_type?: string
          company_id?: string | null
          created_at?: string
          description?: string | null
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          metadata?: Json | null
          source_event_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "activity_logs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activity_logs_source_event_id_fkey"
            columns: ["source_event_id"]
            isOneToOne: false
            referencedRelation: "workspace_events"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_action_audit: {
        Row: {
          action_id: string
          actor_user_id: string | null
          agent_name: string | null
          company_id: string
          context_refs: Json
          created_at: string
          detail: Json
          event_type: string
          from_status: string | null
          id: string
          latency_ms: number | null
          model_name: string | null
          model_provider: string | null
          to_status: string | null
        }
        Insert: {
          action_id: string
          actor_user_id?: string | null
          agent_name?: string | null
          company_id: string
          context_refs?: Json
          created_at?: string
          detail?: Json
          event_type: string
          from_status?: string | null
          id?: string
          latency_ms?: number | null
          model_name?: string | null
          model_provider?: string | null
          to_status?: string | null
        }
        Update: {
          action_id?: string
          actor_user_id?: string | null
          agent_name?: string | null
          company_id?: string
          context_refs?: Json
          created_at?: string
          detail?: Json
          event_type?: string
          from_status?: string | null
          id?: string
          latency_ms?: number | null
          model_name?: string | null
          model_provider?: string | null
          to_status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_action_audit_action_id_fkey"
            columns: ["action_id"]
            isOneToOne: false
            referencedRelation: "autopilot_actions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_action_audit_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_action_catalog: {
        Row: {
          action_name: string
          amount_field: string | null
          autonomy: string
          category: string
          description_key: string
          discount_field: string | null
          requires_frequency_cap: boolean
          resource_field: string | null
          risk: string
          sensitive_scope: string | null
          updated_at: string
        }
        Insert: {
          action_name: string
          amount_field?: string | null
          autonomy: string
          category: string
          description_key: string
          discount_field?: string | null
          requires_frequency_cap?: boolean
          resource_field?: string | null
          risk: string
          sensitive_scope?: string | null
          updated_at?: string
        }
        Update: {
          action_name?: string
          amount_field?: string | null
          autonomy?: string
          category?: string
          description_key?: string
          discount_field?: string | null
          requires_frequency_cap?: boolean
          resource_field?: string | null
          risk?: string
          sensitive_scope?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      ai_action_policies: {
        Row: {
          action_name: string
          allowed_resources: string[]
          channel: string | null
          company_id: string
          created_at: string
          currency: string | null
          granted_by: string
          id: string
          max_amount: number | null
          max_discount_pct: number | null
          max_per_day: number | null
          purpose: string
          revoke_reason: string | null
          revoked_at: string | null
          revoked_by: string | null
          status: string
          updated_at: string
          valid_from: string
          valid_until: string | null
          version: number
        }
        Insert: {
          action_name: string
          allowed_resources?: string[]
          channel?: string | null
          company_id: string
          created_at?: string
          currency?: string | null
          granted_by: string
          id?: string
          max_amount?: number | null
          max_discount_pct?: number | null
          max_per_day?: number | null
          purpose: string
          revoke_reason?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          status?: string
          updated_at?: string
          valid_from?: string
          valid_until?: string | null
          version?: number
        }
        Update: {
          action_name?: string
          allowed_resources?: string[]
          channel?: string | null
          company_id?: string
          created_at?: string
          currency?: string | null
          granted_by?: string
          id?: string
          max_amount?: number | null
          max_discount_pct?: number | null
          max_per_day?: number | null
          purpose?: string
          revoke_reason?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          status?: string
          updated_at?: string
          valid_from?: string
          valid_until?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "ai_action_policies_action_name_fkey"
            columns: ["action_name"]
            isOneToOne: false
            referencedRelation: "ai_action_catalog"
            referencedColumns: ["action_name"]
          },
          {
            foreignKeyName: "ai_action_policies_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_action_policy_revisions: {
        Row: {
          actor_user_id: string | null
          change: string
          company_id: string
          created_at: string
          id: string
          policy_id: string
          reason: string | null
          snapshot: Json
          version: number
        }
        Insert: {
          actor_user_id?: string | null
          change: string
          company_id: string
          created_at?: string
          id?: string
          policy_id: string
          reason?: string | null
          snapshot: Json
          version: number
        }
        Update: {
          actor_user_id?: string | null
          change?: string
          company_id?: string
          created_at?: string
          id?: string
          policy_id?: string
          reason?: string | null
          snapshot?: Json
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "ai_action_policy_revisions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_action_policy_revisions_policy_id_fkey"
            columns: ["policy_id"]
            isOneToOne: false
            referencedRelation: "ai_action_policies"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_budgets: {
        Row: {
          company_id: string
          monthly_limit_dkk: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          company_id: string
          monthly_limit_dkk: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          company_id?: string
          monthly_limit_dkk?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_budgets_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_company_memory: {
        Row: {
          approval_status: string
          approved_at: string | null
          company_id: string
          confidence: number
          confirmed_by: string | null
          created_at: string
          created_by: string | null
          id: string
          memory_class: string
          memory_key: string
          memory_type: string
          pending_source_ref: string | null
          pending_source_type: string | null
          pending_value: Json | null
          source: string
          source_ref: string | null
          source_type: string
          state: string
          updated_at: string
          valid_until: string | null
          value: Json
          version: number
        }
        Insert: {
          approval_status?: string
          approved_at?: string | null
          company_id: string
          confidence?: number
          confirmed_by?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          memory_class?: string
          memory_key: string
          memory_type: string
          pending_source_ref?: string | null
          pending_source_type?: string | null
          pending_value?: Json | null
          source?: string
          source_ref?: string | null
          source_type?: string
          state?: string
          updated_at?: string
          valid_until?: string | null
          value: Json
          version?: number
        }
        Update: {
          approval_status?: string
          approved_at?: string | null
          company_id?: string
          confidence?: number
          confirmed_by?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          memory_class?: string
          memory_key?: string
          memory_type?: string
          pending_source_ref?: string | null
          pending_source_type?: string | null
          pending_value?: Json | null
          source?: string
          source_ref?: string | null
          source_type?: string
          state?: string
          updated_at?: string
          valid_until?: string | null
          value?: Json
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "ai_company_memory_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_company_memory_versions: {
        Row: {
          actor_user_id: string | null
          change: string
          company_id: string
          created_at: string
          id: string
          memory_key: string
          memory_type: string
          source_ref: string | null
          source_type: string | null
          value: Json | null
          version: number
        }
        Insert: {
          actor_user_id?: string | null
          change: string
          company_id: string
          created_at?: string
          id?: string
          memory_key: string
          memory_type: string
          source_ref?: string | null
          source_type?: string | null
          value?: Json | null
          version: number
        }
        Update: {
          actor_user_id?: string | null
          change?: string
          company_id?: string
          created_at?: string
          id?: string
          memory_key?: string
          memory_type?: string
          source_ref?: string | null
          source_type?: string | null
          value?: Json | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "ai_company_memory_versions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_conversations: {
        Row: {
          company_id: string
          created_at: string
          id: string
          summary: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          summary?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          summary?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_conversations_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_execution_runs: {
        Row: {
          company_id: string
          completed_at: string | null
          conversation_id: string | null
          id: string
          intent: string
          plan: Json
          started_at: string
          status: string
          user_id: string
        }
        Insert: {
          company_id: string
          completed_at?: string | null
          conversation_id?: string | null
          id?: string
          intent: string
          plan?: Json
          started_at?: string
          status?: string
          user_id: string
        }
        Update: {
          company_id?: string
          completed_at?: string | null
          conversation_id?: string | null
          id?: string
          intent?: string
          plan?: Json
          started_at?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_execution_runs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_execution_runs_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "ai_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_execution_steps: {
        Row: {
          capability: string
          created_at: string
          duration_ms: number | null
          error: string | null
          execution_run_id: string
          id: string
          input: Json
          output: Json | null
          provider: string
          status: string
        }
        Insert: {
          capability: string
          created_at?: string
          duration_ms?: number | null
          error?: string | null
          execution_run_id: string
          id?: string
          input?: Json
          output?: Json | null
          provider: string
          status: string
        }
        Update: {
          capability?: string
          created_at?: string
          duration_ms?: number | null
          error?: string | null
          execution_run_id?: string
          id?: string
          input?: Json
          output?: Json | null
          provider?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_execution_steps_execution_run_id_fkey"
            columns: ["execution_run_id"]
            isOneToOne: false
            referencedRelation: "ai_execution_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_generations: {
        Row: {
          company_id: string
          completed_at: string | null
          created_at: string
          duration_ms: number | null
          error_message: string | null
          generation_type: string
          id: string
          metadata: Json | null
          model_used: string | null
          negative_prompt: string | null
          output_storage_path: string | null
          output_url: string | null
          prompt: string
          status: string
          thumbnail_url: string | null
          user_id: string
        }
        Insert: {
          company_id: string
          completed_at?: string | null
          created_at?: string
          duration_ms?: number | null
          error_message?: string | null
          generation_type?: string
          id?: string
          metadata?: Json | null
          model_used?: string | null
          negative_prompt?: string | null
          output_storage_path?: string | null
          output_url?: string | null
          prompt: string
          status?: string
          thumbnail_url?: string | null
          user_id: string
        }
        Update: {
          company_id?: string
          completed_at?: string | null
          created_at?: string
          duration_ms?: number | null
          error_message?: string | null
          generation_type?: string
          id?: string
          metadata?: Json | null
          model_used?: string | null
          negative_prompt?: string | null
          output_storage_path?: string | null
          output_url?: string | null
          prompt?: string
          status?: string
          thumbnail_url?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_generations_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_messages: {
        Row: {
          company_id: string
          content: string
          conversation_id: string
          created_at: string
          id: string
          role: string
          user_id: string
        }
        Insert: {
          company_id: string
          content: string
          conversation_id: string
          created_at?: string
          id?: string
          role: string
          user_id: string
        }
        Update: {
          company_id?: string
          content?: string
          conversation_id?: string
          created_at?: string
          id?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_messages_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "ai_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_operating_rules: {
        Row: {
          category: string
          company_id: string
          created_at: string
          created_by: string
          definition: Json
          description: string | null
          enabled: boolean
          id: string
          name: string
          priority: number
          updated_at: string
        }
        Insert: {
          category?: string
          company_id: string
          created_at?: string
          created_by: string
          definition?: Json
          description?: string | null
          enabled?: boolean
          id?: string
          name: string
          priority?: number
          updated_at?: string
        }
        Update: {
          category?: string
          company_id?: string
          created_at?: string
          created_by?: string
          definition?: Json
          description?: string | null
          enabled?: boolean
          id?: string
          name?: string
          priority?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_operating_rules_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_signals: {
        Row: {
          category: string
          company_id: string
          confidence: number
          deadline: string | null
          entity_id: string | null
          entity_type: string | null
          estimated_impact: Json
          fingerprint: string
          first_detected_at: string
          href: string | null
          id: string
          last_detected_at: string
          metadata: Json
          reason: string
          recommended_action: string | null
          recommended_action_name: string | null
          resolved_at: string | null
          severity: string
          signal_type: string
          status: string
          title: string
        }
        Insert: {
          category?: string
          company_id: string
          confidence?: number
          deadline?: string | null
          entity_id?: string | null
          entity_type?: string | null
          estimated_impact?: Json
          fingerprint: string
          first_detected_at?: string
          href?: string | null
          id?: string
          last_detected_at?: string
          metadata?: Json
          reason: string
          recommended_action?: string | null
          recommended_action_name?: string | null
          resolved_at?: string | null
          severity: string
          signal_type: string
          status?: string
          title: string
        }
        Update: {
          category?: string
          company_id?: string
          confidence?: number
          deadline?: string | null
          entity_id?: string | null
          entity_type?: string | null
          estimated_impact?: Json
          fingerprint?: string
          first_detected_at?: string
          href?: string | null
          id?: string
          last_detected_at?: string
          metadata?: Json
          reason?: string
          recommended_action?: string | null
          recommended_action_name?: string | null
          resolved_at?: string | null
          severity?: string
          signal_type?: string
          status?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_signals_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_usage_events: {
        Row: {
          agent: string
          channel: string | null
          company_id: string
          cost_dkk: number | null
          created_at: string
          id: string
          input_tokens: number
          journey_id: string | null
          mission_id: string | null
          model: string | null
          outcome: string
          output_tokens: number
        }
        Insert: {
          agent: string
          channel?: string | null
          company_id: string
          cost_dkk?: number | null
          created_at?: string
          id?: string
          input_tokens?: number
          journey_id?: string | null
          mission_id?: string | null
          model?: string | null
          outcome?: string
          output_tokens?: number
        }
        Update: {
          agent?: string
          channel?: string | null
          company_id?: string
          cost_dkk?: number | null
          created_at?: string
          id?: string
          input_tokens?: number
          journey_id?: string | null
          mission_id?: string | null
          model?: string | null
          outcome?: string
          output_tokens?: number
        }
        Relationships: [
          {
            foreignKeyName: "ai_usage_events_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_usage_events_journey_id_fkey"
            columns: ["journey_id"]
            isOneToOne: false
            referencedRelation: "sales_journeys"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_usage_events_mission_id_fkey"
            columns: ["mission_id"]
            isOneToOne: false
            referencedRelation: "growth_missions"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_logs: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          break_minutes: number | null
          check_in: string
          check_out: string | null
          company_id: string
          created_at: string
          employee_profile_id: string
          id: string
          notes: string | null
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          break_minutes?: number | null
          check_in?: string
          check_out?: string | null
          company_id: string
          created_at?: string
          employee_profile_id: string
          id?: string
          notes?: string | null
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          break_minutes?: number | null
          check_in?: string
          check_out?: string | null
          company_id?: string
          created_at?: string
          employee_profile_id?: string
          id?: string
          notes?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "attendance_logs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_logs_employee_profile_id_fkey"
            columns: ["employee_profile_id"]
            isOneToOne: false
            referencedRelation: "employee_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      autopilot_actions: {
        Row: {
          action_id: string
          action_type: string
          approved_at: string | null
          approved_by: string | null
          attempt_count: number
          category: string
          company_id: string
          confirmation_required: boolean
          connector: string
          created_at: string
          entity_id: string | null
          entity_type: string | null
          executed_at: string | null
          executed_by_policy: boolean
          execution_function: string | null
          execution_payload: Json | null
          failure_reason: string | null
          headline: string
          id: string
          idempotency_key: string | null
          last_attempt_at: string | null
          metadata: Json
          payload: Json | null
          policy_decision: Json | null
          policy_id: string | null
          policy_version: number | null
          preview: Json
          rationale: string | null
          rejected_at: string | null
          required_permission: string
          result: Json | null
          reviewed_by: string | null
          risk_level: string
          status: string
          suggested_by: string | null
          triggered_by_event: string | null
          updated_at: string
          user_id: string
          verification: Json | null
        }
        Insert: {
          action_id: string
          action_type: string
          approved_at?: string | null
          approved_by?: string | null
          attempt_count?: number
          category: string
          company_id: string
          confirmation_required?: boolean
          connector?: string
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          executed_at?: string | null
          executed_by_policy?: boolean
          execution_function?: string | null
          execution_payload?: Json | null
          failure_reason?: string | null
          headline: string
          id?: string
          idempotency_key?: string | null
          last_attempt_at?: string | null
          metadata?: Json
          payload?: Json | null
          policy_decision?: Json | null
          policy_id?: string | null
          policy_version?: number | null
          preview?: Json
          rationale?: string | null
          rejected_at?: string | null
          required_permission?: string
          result?: Json | null
          reviewed_by?: string | null
          risk_level?: string
          status?: string
          suggested_by?: string | null
          triggered_by_event?: string | null
          updated_at?: string
          user_id: string
          verification?: Json | null
        }
        Update: {
          action_id?: string
          action_type?: string
          approved_at?: string | null
          approved_by?: string | null
          attempt_count?: number
          category?: string
          company_id?: string
          confirmation_required?: boolean
          connector?: string
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          executed_at?: string | null
          executed_by_policy?: boolean
          execution_function?: string | null
          execution_payload?: Json | null
          failure_reason?: string | null
          headline?: string
          id?: string
          idempotency_key?: string | null
          last_attempt_at?: string | null
          metadata?: Json
          payload?: Json | null
          policy_decision?: Json | null
          policy_id?: string | null
          policy_version?: number | null
          preview?: Json
          rationale?: string | null
          rejected_at?: string | null
          required_permission?: string
          result?: Json | null
          reviewed_by?: string | null
          risk_level?: string
          status?: string
          suggested_by?: string | null
          triggered_by_event?: string | null
          updated_at?: string
          user_id?: string
          verification?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "autopilot_actions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autopilot_actions_policy_id_fkey"
            columns: ["policy_id"]
            isOneToOne: false
            referencedRelation: "ai_action_policies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autopilot_actions_triggered_by_event_fkey"
            columns: ["triggered_by_event"]
            isOneToOne: false
            referencedRelation: "workspace_events"
            referencedColumns: ["id"]
          },
        ]
      }
      background_leases: {
        Row: {
          holder: string
          lease_until: string
          name: string
        }
        Insert: {
          holder: string
          lease_until: string
          name: string
        }
        Update: {
          holder?: string
          lease_until?: string
          name?: string
        }
        Relationships: []
      }
      booking_settings: {
        Row: {
          buffer_minutes: number
          calendar_id: string | null
          calendar_sync_attempted_at: string | null
          calendar_synced_at: string | null
          company_id: string
          default_location: string | null
          max_days_ahead: number
          min_notice_hours: number
          provider: string
          slot_minutes: number
          timezone: string
          updated_at: string
          updated_by: string | null
          working_hours: Json
        }
        Insert: {
          buffer_minutes?: number
          calendar_id?: string | null
          calendar_sync_attempted_at?: string | null
          calendar_synced_at?: string | null
          company_id: string
          default_location?: string | null
          max_days_ahead?: number
          min_notice_hours?: number
          provider?: string
          slot_minutes?: number
          timezone?: string
          updated_at?: string
          updated_by?: string | null
          working_hours?: Json
        }
        Update: {
          buffer_minutes?: number
          calendar_id?: string | null
          calendar_sync_attempted_at?: string | null
          calendar_synced_at?: string | null
          company_id?: string
          default_location?: string | null
          max_days_ahead?: number
          min_notice_hours?: number
          provider?: string
          slot_minutes?: number
          timezone?: string
          updated_at?: string
          updated_by?: string | null
          working_hours?: Json
        }
        Relationships: [
          {
            foreignKeyName: "booking_settings_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      bulk_email_campaigns: {
        Row: {
          body_preview: string | null
          cancelled_at: string | null
          company_id: string
          completed_at: string | null
          created_at: string
          from_email: string | null
          from_name: string | null
          html_body: string | null
          id: string
          reply_to: string | null
          scheduled_at: string | null
          started_at: string | null
          status: string
          subject: string
          text_body: string | null
          total_errors: number
          total_opened: number
          total_recipients: number
          total_replied: number
          total_sent: number
          total_unsubscribed: number
          user_id: string
        }
        Insert: {
          body_preview?: string | null
          cancelled_at?: string | null
          company_id: string
          completed_at?: string | null
          created_at?: string
          from_email?: string | null
          from_name?: string | null
          html_body?: string | null
          id?: string
          reply_to?: string | null
          scheduled_at?: string | null
          started_at?: string | null
          status?: string
          subject: string
          text_body?: string | null
          total_errors?: number
          total_opened?: number
          total_recipients?: number
          total_replied?: number
          total_sent?: number
          total_unsubscribed?: number
          user_id: string
        }
        Update: {
          body_preview?: string | null
          cancelled_at?: string | null
          company_id?: string
          completed_at?: string | null
          created_at?: string
          from_email?: string | null
          from_name?: string | null
          html_body?: string | null
          id?: string
          reply_to?: string | null
          scheduled_at?: string | null
          started_at?: string | null
          status?: string
          subject?: string
          text_body?: string | null
          total_errors?: number
          total_opened?: number
          total_recipients?: number
          total_replied?: number
          total_sent?: number
          total_unsubscribed?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "bulk_email_campaigns_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      bulk_email_recipients: {
        Row: {
          campaign_id: string
          company_id: string
          created_at: string
          email: string
          error_message: string | null
          id: string
          name: string | null
          open_count: number
          opened_at: string | null
          replied_at: string | null
          status: string
          unsubscribed_at: string | null
        }
        Insert: {
          campaign_id: string
          company_id: string
          created_at?: string
          email: string
          error_message?: string | null
          id?: string
          name?: string | null
          open_count?: number
          opened_at?: string | null
          replied_at?: string | null
          status?: string
          unsubscribed_at?: string | null
        }
        Update: {
          campaign_id?: string
          company_id?: string
          created_at?: string
          email?: string
          error_message?: string | null
          id?: string
          name?: string | null
          open_count?: number
          opened_at?: string | null
          replied_at?: string | null
          status?: string
          unsubscribed_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bulk_email_recipients_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "bulk_email_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bulk_email_recipients_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      business_analyses: {
        Row: {
          applied_at: string | null
          company_id: string | null
          created_at: string
          error_message: string | null
          facts: Json
          id: string
          pages: Json
          profile: Json | null
          progress: number
          progress_label: string | null
          status: string
          updated_at: string
          user_id: string
          website: string
        }
        Insert: {
          applied_at?: string | null
          company_id?: string | null
          created_at?: string
          error_message?: string | null
          facts?: Json
          id?: string
          pages?: Json
          profile?: Json | null
          progress?: number
          progress_label?: string | null
          status?: string
          updated_at?: string
          user_id: string
          website: string
        }
        Update: {
          applied_at?: string | null
          company_id?: string | null
          created_at?: string
          error_message?: string | null
          facts?: Json
          id?: string
          pages?: Json
          profile?: Json | null
          progress?: number
          progress_label?: string | null
          status?: string
          updated_at?: string
          user_id?: string
          website?: string
        }
        Relationships: [
          {
            foreignKeyName: "business_analyses_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      calendar_busy_blocks: {
        Row: {
          company_id: string
          ends_at: string
          fetched_at: string
          id: string
          source: string
          starts_at: string
        }
        Insert: {
          company_id: string
          ends_at: string
          fetched_at?: string
          id?: string
          source?: string
          starts_at: string
        }
        Update: {
          company_id?: string
          ends_at?: string
          fetched_at?: string
          id?: string
          source?: string
          starts_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "calendar_busy_blocks_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      calendar_events: {
        Row: {
          attendee_ids: string[]
          category: string | null
          color: string
          company_id: string
          created_at: string
          created_by: string
          description: string | null
          employee_profile_id: string | null
          end_time: string
          event_type: string | null
          id: string
          is_private: boolean | null
          related_id: string | null
          related_type: string | null
          start_time: string
          title: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          attendee_ids?: string[]
          category?: string | null
          color?: string
          company_id: string
          created_at?: string
          created_by: string
          description?: string | null
          employee_profile_id?: string | null
          end_time: string
          event_type?: string | null
          id?: string
          is_private?: boolean | null
          related_id?: string | null
          related_type?: string | null
          start_time: string
          title: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          attendee_ids?: string[]
          category?: string | null
          color?: string
          company_id?: string
          created_at?: string
          created_by?: string
          description?: string | null
          employee_profile_id?: string | null
          end_time?: string
          event_type?: string | null
          id?: string
          is_private?: boolean | null
          related_id?: string | null
          related_type?: string | null
          start_time?: string
          title?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "calendar_events_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calendar_events_employee_profile_id_fkey"
            columns: ["employee_profile_id"]
            isOneToOne: false
            referencedRelation: "employee_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      call_sessions: {
        Row: {
          answered_at: string | null
          billable_seconds: number | null
          company_id: string
          created_at: string
          customer_id: string | null
          destination_country: string | null
          direction: string
          disposition: string | null
          duration_seconds: number | null
          ended_at: string | null
          from_number: string | null
          id: string
          lead_id: string | null
          metadata: Json
          notes: string | null
          provider_call_id: string | null
          provider_cost: number | null
          provider_currency: string | null
          provider_type: string
          ringing_at: string | null
          started_at: string
          status: string
          telephony_connection_id: string | null
          to_number: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          answered_at?: string | null
          billable_seconds?: number | null
          company_id: string
          created_at?: string
          customer_id?: string | null
          destination_country?: string | null
          direction?: string
          disposition?: string | null
          duration_seconds?: number | null
          ended_at?: string | null
          from_number?: string | null
          id?: string
          lead_id?: string | null
          metadata?: Json
          notes?: string | null
          provider_call_id?: string | null
          provider_cost?: number | null
          provider_currency?: string | null
          provider_type: string
          ringing_at?: string | null
          started_at?: string
          status?: string
          telephony_connection_id?: string | null
          to_number?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          answered_at?: string | null
          billable_seconds?: number | null
          company_id?: string
          created_at?: string
          customer_id?: string | null
          destination_country?: string | null
          direction?: string
          disposition?: string | null
          duration_seconds?: number | null
          ended_at?: string | null
          from_number?: string | null
          id?: string
          lead_id?: string | null
          metadata?: Json
          notes?: string | null
          provider_call_id?: string | null
          provider_cost?: number | null
          provider_currency?: string | null
          provider_type?: string
          ringing_at?: string | null
          started_at?: string
          status?: string
          telephony_connection_id?: string | null
          to_number?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "call_sessions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_sessions_telephony_connection_id_fkey"
            columns: ["telephony_connection_id"]
            isOneToOne: false
            referencedRelation: "telephony_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "call_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
        ]
      }
      campaign_assets: {
        Row: {
          byte_size: number
          campaign_id: string
          checksum_sha256: string | null
          company_id: string
          content_id: string | null
          content_type: string
          created_at: string
          created_by: string
          disposition: string
          file_name: string
          id: string
          storage_bucket: string
          storage_path: string
        }
        Insert: {
          byte_size: number
          campaign_id: string
          checksum_sha256?: string | null
          company_id: string
          content_id?: string | null
          content_type: string
          created_at?: string
          created_by: string
          disposition?: string
          file_name: string
          id?: string
          storage_bucket: string
          storage_path: string
        }
        Update: {
          byte_size?: number
          campaign_id?: string
          checksum_sha256?: string | null
          company_id?: string
          content_id?: string | null
          content_type?: string
          created_at?: string
          created_by?: string
          disposition?: string
          file_name?: string
          id?: string
          storage_bucket?: string
          storage_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "campaign_assets_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "bulk_email_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_assets_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      capability_usage: {
        Row: {
          capability_id: string
          company_id: string
          execution_count: number
          failure_count: number
          id: string
          last_used_at: string | null
          module: string
          success_count: number
          updated_at: string
        }
        Insert: {
          capability_id: string
          company_id: string
          execution_count?: number
          failure_count?: number
          id?: string
          last_used_at?: string | null
          module: string
          success_count?: number
          updated_at?: string
        }
        Update: {
          capability_id?: string
          company_id?: string
          execution_count?: number
          failure_count?: number
          id?: string
          last_used_at?: string | null
          module?: string
          success_count?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "capability_usage_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      client_error_reports: {
        Row: {
          company_id: string | null
          created_at: string
          id: string
          message: string
          stack: string | null
          url: string | null
          user_agent: string | null
          user_id: string | null
        }
        Insert: {
          company_id?: string | null
          created_at?: string
          id?: string
          message: string
          stack?: string | null
          url?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          company_id?: string | null
          created_at?: string
          id?: string
          message?: string
          stack?: string | null
          url?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "client_error_reports_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      cold_caller_usage: {
        Row: {
          calls_made: number | null
          company_id: string
          duration_seconds: number | null
          id: string
          leads_created: number | null
          session_ended_at: string | null
          session_started_at: string | null
          used_at: string
          user_id: string
        }
        Insert: {
          calls_made?: number | null
          company_id: string
          duration_seconds?: number | null
          id?: string
          leads_created?: number | null
          session_ended_at?: string | null
          session_started_at?: string | null
          used_at?: string
          user_id: string
        }
        Update: {
          calls_made?: number | null
          company_id?: string
          duration_seconds?: number | null
          id?: string
          leads_created?: number | null
          session_ended_at?: string | null
          session_started_at?: string | null
          used_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cold_caller_usage_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      companies: {
        Row: {
          activation_code: string | null
          address: string | null
          applicant_role: string | null
          automation_rules: Json | null
          bank_account_number: string | null
          bank_name: string | null
          bank_reg_number: string | null
          billing_mode: string
          company_size: string | null
          compliance_checklist: Json | null
          country: string
          created_at: string
          cvr: string | null
          disabled: boolean
          email: string | null
          iban: string | null
          id: string
          industry: string | null
          lead_scoring_config: Json | null
          logo_url: string | null
          mode: string | null
          name: string
          onboarding_completed: boolean
          onboarding_step: number
          payment_reference_note: string | null
          phone: string | null
          purchased_seats: number | null
          seat_limit_trial: number | null
          status: string | null
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          subscription_status: string | null
          swift: string | null
          timezone: string
          trial_ends_at: string | null
          updated_at: string
          website: string | null
        }
        Insert: {
          activation_code?: string | null
          address?: string | null
          applicant_role?: string | null
          automation_rules?: Json | null
          bank_account_number?: string | null
          bank_name?: string | null
          bank_reg_number?: string | null
          billing_mode?: string
          company_size?: string | null
          compliance_checklist?: Json | null
          country?: string
          created_at?: string
          cvr?: string | null
          disabled?: boolean
          email?: string | null
          iban?: string | null
          id?: string
          industry?: string | null
          lead_scoring_config?: Json | null
          logo_url?: string | null
          mode?: string | null
          name: string
          onboarding_completed?: boolean
          onboarding_step?: number
          payment_reference_note?: string | null
          phone?: string | null
          purchased_seats?: number | null
          seat_limit_trial?: number | null
          status?: string | null
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          subscription_status?: string | null
          swift?: string | null
          timezone?: string
          trial_ends_at?: string | null
          updated_at?: string
          website?: string | null
        }
        Update: {
          activation_code?: string | null
          address?: string | null
          applicant_role?: string | null
          automation_rules?: Json | null
          bank_account_number?: string | null
          bank_name?: string | null
          bank_reg_number?: string | null
          billing_mode?: string
          company_size?: string | null
          compliance_checklist?: Json | null
          country?: string
          created_at?: string
          cvr?: string | null
          disabled?: boolean
          email?: string | null
          iban?: string | null
          id?: string
          industry?: string | null
          lead_scoring_config?: Json | null
          logo_url?: string | null
          mode?: string | null
          name?: string
          onboarding_completed?: boolean
          onboarding_step?: number
          payment_reference_note?: string | null
          phone?: string | null
          purchased_seats?: number | null
          seat_limit_trial?: number | null
          status?: string | null
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          subscription_status?: string | null
          swift?: string | null
          timezone?: string
          trial_ends_at?: string | null
          updated_at?: string
          website?: string | null
        }
        Relationships: []
      }
      company_lookup_cache: {
        Row: {
          cache_key: string
          expires_at: string
          payload: Json
        }
        Insert: {
          cache_key: string
          expires_at: string
          payload: Json
        }
        Update: {
          cache_key?: string
          expires_at?: string
          payload?: Json
        }
        Relationships: []
      }
      company_module_seats: {
        Row: {
          company_id: string
          created_at: string
          id: string
          module: string
          seat_count: number
          stripe_price_id: string | null
          updated_at: string
        }
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          module: string
          seat_count: number
          stripe_price_id?: string | null
          updated_at?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          module?: string
          seat_count?: number
          stripe_price_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_module_seats_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      consent_logs: {
        Row: {
          anonymous_id: string | null
          consent_type: string
          consent_value: boolean
          created_at: string
          id: string
          ip_address: string | null
          metadata: Json | null
          user_agent: string | null
          user_id: string | null
        }
        Insert: {
          anonymous_id?: string | null
          consent_type: string
          consent_value: boolean
          created_at?: string
          id?: string
          ip_address?: string | null
          metadata?: Json | null
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          anonymous_id?: string | null
          consent_type?: string
          consent_value?: boolean
          created_at?: string
          id?: string
          ip_address?: string | null
          metadata?: Json | null
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      contact_bases: {
        Row: {
          basis: string
          channel: string
          company_id: string
          created_at: string
          customer_id: string | null
          evidence: Json
          expires_at: string | null
          granted_at: string
          id: string
          normalized_email: string | null
          withdrawn_at: string | null
          withdrawn_reason: string | null
        }
        Insert: {
          basis: string
          channel: string
          company_id: string
          created_at?: string
          customer_id?: string | null
          evidence?: Json
          expires_at?: string | null
          granted_at?: string
          id?: string
          normalized_email?: string | null
          withdrawn_at?: string | null
          withdrawn_reason?: string | null
        }
        Update: {
          basis?: string
          channel?: string
          company_id?: string
          created_at?: string
          customer_id?: string | null
          evidence?: Json
          expires_at?: string | null
          granted_at?: string
          id?: string
          normalized_email?: string | null
          withdrawn_at?: string | null
          withdrawn_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contact_bases_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_bases_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      contact_submissions: {
        Row: {
          created_at: string
          email: string
          id: string
          message: string
          name: string
          phone: string | null
          read: boolean | null
        }
        Insert: {
          created_at?: string
          email: string
          id?: string
          message: string
          name: string
          phone?: string | null
          read?: boolean | null
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          message?: string
          name?: string
          phone?: string | null
          read?: boolean | null
        }
        Relationships: []
      }
      content_campaigns: {
        Row: {
          brief: string
          company_id: string
          created_at: string
          created_by: string | null
          id: string
          keyword: string
          media_path: string | null
          model: string | null
          offer_url: string | null
          title: string
          updated_at: string
          variants: Json
        }
        Insert: {
          brief: string
          company_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          keyword: string
          media_path?: string | null
          model?: string | null
          offer_url?: string | null
          title: string
          updated_at?: string
          variants?: Json
        }
        Update: {
          brief?: string
          company_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          keyword?: string
          media_path?: string | null
          model?: string | null
          offer_url?: string | null
          title?: string
          updated_at?: string
          variants?: Json
        }
        Relationships: [
          {
            foreignKeyName: "content_campaigns_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      control_room_requests: {
        Row: {
          action_name: string | null
          amount: number | null
          autopilot_action_id: string | null
          company_id: string
          consequence_accept: string | null
          consequence_reject: string | null
          created_at: string
          currency: string | null
          data_basis: Json
          decided_at: string | null
          decided_by: string | null
          decision: Json | null
          dedupe_key: string
          fact_key: string | null
          id: string
          journey_id: string | null
          kind: string
          mission_id: string | null
          recipient: string | null
          safe_alternative: string | null
          status: string
          title: string
          uncertainty: string | null
          why: string
        }
        Insert: {
          action_name?: string | null
          amount?: number | null
          autopilot_action_id?: string | null
          company_id: string
          consequence_accept?: string | null
          consequence_reject?: string | null
          created_at?: string
          currency?: string | null
          data_basis?: Json
          decided_at?: string | null
          decided_by?: string | null
          decision?: Json | null
          dedupe_key: string
          fact_key?: string | null
          id?: string
          journey_id?: string | null
          kind: string
          mission_id?: string | null
          recipient?: string | null
          safe_alternative?: string | null
          status?: string
          title: string
          uncertainty?: string | null
          why: string
        }
        Update: {
          action_name?: string | null
          amount?: number | null
          autopilot_action_id?: string | null
          company_id?: string
          consequence_accept?: string | null
          consequence_reject?: string | null
          created_at?: string
          currency?: string | null
          data_basis?: Json
          decided_at?: string | null
          decided_by?: string | null
          decision?: Json | null
          dedupe_key?: string
          fact_key?: string | null
          id?: string
          journey_id?: string | null
          kind?: string
          mission_id?: string | null
          recipient?: string | null
          safe_alternative?: string | null
          status?: string
          title?: string
          uncertainty?: string | null
          why?: string
        }
        Relationships: [
          {
            foreignKeyName: "control_room_requests_autopilot_action_id_fkey"
            columns: ["autopilot_action_id"]
            isOneToOne: false
            referencedRelation: "autopilot_actions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "control_room_requests_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "control_room_requests_journey_id_fkey"
            columns: ["journey_id"]
            isOneToOne: false
            referencedRelation: "sales_journeys"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "control_room_requests_mission_id_fkey"
            columns: ["mission_id"]
            isOneToOne: false
            referencedRelation: "growth_missions"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_activities: {
        Row: {
          body: string | null
          company_id: string
          completed_at: string | null
          created_at: string
          created_by: string | null
          entity_id: string
          entity_type: string
          id: string
          metadata: Json
          next_step_at: string | null
          type: string
        }
        Insert: {
          body?: string | null
          company_id: string
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          entity_id: string
          entity_type: string
          id?: string
          metadata?: Json
          next_step_at?: string | null
          type: string
        }
        Update: {
          body?: string | null
          company_id?: string
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          entity_id?: string
          entity_type?: string
          id?: string
          metadata?: Json
          next_step_at?: string | null
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_activities_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_activities_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
        ]
      }
      customers: {
        Row: {
          accounting_synced_at: string | null
          acquisition_detail: string | null
          acquisition_source: string | null
          address: string | null
          ai_recommendation: string | null
          ai_recommendation_at: string | null
          attribution: Json
          campaign_id: string | null
          city: string | null
          company_id: string
          company_name: string | null
          conversion_status: string
          converted_at: string | null
          converted_customer_id: string | null
          converted_deal_id: string | null
          converted_from_lead_id: string | null
          country: string | null
          created_at: string
          created_by: string | null
          crm_sync_synced_at: string | null
          currency: string | null
          customer_type: string | null
          dinero_contact_guid: string | null
          economic_customer_number: number | null
          email: string
          folder_id: string | null
          hubspot_contact_id: string | null
          id: string
          import_batch_id: string | null
          industry: string | null
          integration_id: string | null
          last_touched_at: string | null
          lead_source: string | null
          meta_leadgen_id: string | null
          name: string
          next_followup_at: string | null
          normalized_email: string | null
          normalized_phone: string | null
          notes: string | null
          owner_id: string | null
          phone: string | null
          pipedrive_person_id: string | null
          record_type: string
          salesforce_contact_id: string | null
          score: number | null
          source_event_id: string | null
          source_id: string | null
          status: Database["public"]["Enums"]["lead_status"] | null
          tags: string[] | null
          updated_at: string
          value: number | null
          vat_number: string | null
        }
        Insert: {
          accounting_synced_at?: string | null
          acquisition_detail?: string | null
          acquisition_source?: string | null
          address?: string | null
          ai_recommendation?: string | null
          ai_recommendation_at?: string | null
          attribution?: Json
          campaign_id?: string | null
          city?: string | null
          company_id: string
          company_name?: string | null
          conversion_status?: string
          converted_at?: string | null
          converted_customer_id?: string | null
          converted_deal_id?: string | null
          converted_from_lead_id?: string | null
          country?: string | null
          created_at?: string
          created_by?: string | null
          crm_sync_synced_at?: string | null
          currency?: string | null
          customer_type?: string | null
          dinero_contact_guid?: string | null
          economic_customer_number?: number | null
          email: string
          folder_id?: string | null
          hubspot_contact_id?: string | null
          id?: string
          import_batch_id?: string | null
          industry?: string | null
          integration_id?: string | null
          last_touched_at?: string | null
          lead_source?: string | null
          meta_leadgen_id?: string | null
          name: string
          next_followup_at?: string | null
          normalized_email?: string | null
          normalized_phone?: string | null
          notes?: string | null
          owner_id?: string | null
          phone?: string | null
          pipedrive_person_id?: string | null
          record_type?: string
          salesforce_contact_id?: string | null
          score?: number | null
          source_event_id?: string | null
          source_id?: string | null
          status?: Database["public"]["Enums"]["lead_status"] | null
          tags?: string[] | null
          updated_at?: string
          value?: number | null
          vat_number?: string | null
        }
        Update: {
          accounting_synced_at?: string | null
          acquisition_detail?: string | null
          acquisition_source?: string | null
          address?: string | null
          ai_recommendation?: string | null
          ai_recommendation_at?: string | null
          attribution?: Json
          campaign_id?: string | null
          city?: string | null
          company_id?: string
          company_name?: string | null
          conversion_status?: string
          converted_at?: string | null
          converted_customer_id?: string | null
          converted_deal_id?: string | null
          converted_from_lead_id?: string | null
          country?: string | null
          created_at?: string
          created_by?: string | null
          crm_sync_synced_at?: string | null
          currency?: string | null
          customer_type?: string | null
          dinero_contact_guid?: string | null
          economic_customer_number?: number | null
          email?: string
          folder_id?: string | null
          hubspot_contact_id?: string | null
          id?: string
          import_batch_id?: string | null
          industry?: string | null
          integration_id?: string | null
          last_touched_at?: string | null
          lead_source?: string | null
          meta_leadgen_id?: string | null
          name?: string
          next_followup_at?: string | null
          normalized_email?: string | null
          normalized_phone?: string | null
          notes?: string | null
          owner_id?: string | null
          phone?: string | null
          pipedrive_person_id?: string | null
          record_type?: string
          salesforce_contact_id?: string | null
          score?: number | null
          source_event_id?: string | null
          source_id?: string | null
          status?: Database["public"]["Enums"]["lead_status"] | null
          tags?: string[] | null
          updated_at?: string
          value?: number | null
          vat_number?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customers_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customers_converted_customer_id_fkey"
            columns: ["converted_customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customers_converted_deal_id_fkey"
            columns: ["converted_deal_id"]
            isOneToOne: false
            referencedRelation: "deals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customers_converted_from_lead_id_fkey"
            columns: ["converted_from_lead_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customers_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "lead_folders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customers_integration_id_fkey"
            columns: ["integration_id"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customers_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "customers_source_event_id_fkey"
            columns: ["source_event_id"]
            isOneToOne: false
            referencedRelation: "workspace_events"
            referencedColumns: ["id"]
          },
        ]
      }
      cvr_companies: {
        Row: {
          address: string | null
          city: string | null
          company_id: string
          companyform: string | null
          created_at: string
          created_by: string
          cvr: string
          cvr_status: string | null
          email: string | null
          employees: string | null
          id: string
          imported_as_lead: boolean | null
          imported_lead_id: string | null
          industry: string | null
          industrycode: string | null
          name: string
          phone: string | null
          source: string | null
          updated_at: string
          website: string | null
          zipcode: string | null
        }
        Insert: {
          address?: string | null
          city?: string | null
          company_id: string
          companyform?: string | null
          created_at?: string
          created_by: string
          cvr: string
          cvr_status?: string | null
          email?: string | null
          employees?: string | null
          id?: string
          imported_as_lead?: boolean | null
          imported_lead_id?: string | null
          industry?: string | null
          industrycode?: string | null
          name: string
          phone?: string | null
          source?: string | null
          updated_at?: string
          website?: string | null
          zipcode?: string | null
        }
        Update: {
          address?: string | null
          city?: string | null
          company_id?: string
          companyform?: string | null
          created_at?: string
          created_by?: string
          cvr?: string
          cvr_status?: string | null
          email?: string | null
          employees?: string | null
          id?: string
          imported_as_lead?: boolean | null
          imported_lead_id?: string | null
          industry?: string | null
          industrycode?: string | null
          name?: string
          phone?: string | null
          source?: string | null
          updated_at?: string
          website?: string | null
          zipcode?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cvr_companies_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      data_deletion_requests: {
        Row: {
          company_id: string | null
          id: string
          notes: string | null
          processed_at: string | null
          processed_by: string | null
          requested_at: string
          status: string
          user_id: string
        }
        Insert: {
          company_id?: string | null
          id?: string
          notes?: string | null
          processed_at?: string | null
          processed_by?: string | null
          requested_at?: string
          status?: string
          user_id: string
        }
        Update: {
          company_id?: string | null
          id?: string
          notes?: string | null
          processed_at?: string | null
          processed_by?: string | null
          requested_at?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "data_deletion_requests_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      deals: {
        Row: {
          company_id: string
          created_at: string
          created_by: string
          currency: string
          customer_id: string | null
          expected_close_date: string | null
          id: string
          notes: string | null
          owner_id: string | null
          stage: string
          title: string
          updated_at: string
          value: number
          version: number
        }
        Insert: {
          company_id: string
          created_at?: string
          created_by: string
          currency?: string
          customer_id?: string | null
          expected_close_date?: string | null
          id?: string
          notes?: string | null
          owner_id?: string | null
          stage?: string
          title: string
          updated_at?: string
          value?: number
          version?: number
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string
          currency?: string
          customer_id?: string | null
          expected_close_date?: string | null
          id?: string
          notes?: string | null
          owner_id?: string | null
          stage?: string
          title?: string
          updated_at?: string
          value?: number
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "deals_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deals_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deals_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
        ]
      }
      departments: {
        Row: {
          color: string
          company_id: string
          created_at: string
          created_by: string
          emoji: string | null
          id: string
          location_type: string
          name: string
          updated_at: string
        }
        Insert: {
          color?: string
          company_id: string
          created_at?: string
          created_by: string
          emoji?: string | null
          id?: string
          location_type?: string
          name: string
          updated_at?: string
        }
        Update: {
          color?: string
          company_id?: string
          created_at?: string
          created_by?: string
          emoji?: string | null
          id?: string
          location_type?: string
          name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "departments_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      dinero_connections: {
        Row: {
          access_token: string
          company_id: string
          connected_at: string
          connected_by: string | null
          created_at: string
          dinero_organization_id: string
          dinero_organization_name: string | null
          disconnected_at: string | null
          id: string
          last_sync_error: string | null
          last_synced_at: string | null
          refresh_token: string
          status: string
          token_expires_at: string
          updated_at: string
        }
        Insert: {
          access_token: string
          company_id: string
          connected_at?: string
          connected_by?: string | null
          created_at?: string
          dinero_organization_id: string
          dinero_organization_name?: string | null
          disconnected_at?: string | null
          id?: string
          last_sync_error?: string | null
          last_synced_at?: string | null
          refresh_token: string
          status?: string
          token_expires_at: string
          updated_at?: string
        }
        Update: {
          access_token?: string
          company_id?: string
          connected_at?: string
          connected_by?: string | null
          created_at?: string
          dinero_organization_id?: string
          dinero_organization_name?: string | null
          disconnected_at?: string | null
          id?: string
          last_sync_error?: string | null
          last_synced_at?: string | null
          refresh_token?: string
          status?: string
          token_expires_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "dinero_connections_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      economic_connections: {
        Row: {
          agreement_grant_token: string
          agreement_number: number | null
          company_id: string
          company_name: string | null
          connected_at: string
          connected_by: string | null
          created_at: string
          disconnected_at: string | null
          id: string
          last_sync_error: string | null
          last_synced_at: string | null
          status: string
          updated_at: string
        }
        Insert: {
          agreement_grant_token: string
          agreement_number?: number | null
          company_id: string
          company_name?: string | null
          connected_at?: string
          connected_by?: string | null
          created_at?: string
          disconnected_at?: string | null
          id?: string
          last_sync_error?: string | null
          last_synced_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          agreement_grant_token?: string
          agreement_number?: number | null
          company_id?: string
          company_name?: string | null
          connected_at?: string
          connected_by?: string | null
          created_at?: string
          disconnected_at?: string | null
          id?: string
          last_sync_error?: string | null
          last_synced_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "economic_connections_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      email_accounts: {
        Row: {
          access_token: string
          company_id: string
          connected_at: string
          created_at: string
          email_address: string
          gmail_history_id: string | null
          gmail_push_last_at: string | null
          gmail_sync_requested_at: string | null
          gmail_watch_expires_at: string | null
          gmail_watch_status: string | null
          id: string
          last_synced_at: string | null
          provider: string
          refresh_token: string | null
          scopes: string | null
          status: string
          token_expires_at: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          access_token: string
          company_id: string
          connected_at?: string
          created_at?: string
          email_address: string
          gmail_history_id?: string | null
          gmail_push_last_at?: string | null
          gmail_sync_requested_at?: string | null
          gmail_watch_expires_at?: string | null
          gmail_watch_status?: string | null
          id?: string
          last_synced_at?: string | null
          provider?: string
          refresh_token?: string | null
          scopes?: string | null
          status?: string
          token_expires_at?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          access_token?: string
          company_id?: string
          connected_at?: string
          created_at?: string
          email_address?: string
          gmail_history_id?: string | null
          gmail_push_last_at?: string | null
          gmail_sync_requested_at?: string | null
          gmail_watch_expires_at?: string | null
          gmail_watch_status?: string | null
          id?: string
          last_synced_at?: string | null
          provider?: string
          refresh_token?: string | null
          scopes?: string | null
          status?: string
          token_expires_at?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_accounts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      email_campaign_jobs: {
        Row: {
          campaign_id: string
          company_id: string
          completed_at: string | null
          configuration: Json
          created_at: string
          created_by: string
          heartbeat_at: string | null
          id: string
          idempotency_key: string
          last_error: string | null
          scheduled_at: string | null
          started_at: string | null
          status: string
          updated_at: string
        }
        Insert: {
          campaign_id: string
          company_id: string
          completed_at?: string | null
          configuration?: Json
          created_at?: string
          created_by: string
          heartbeat_at?: string | null
          id?: string
          idempotency_key: string
          last_error?: string | null
          scheduled_at?: string | null
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          campaign_id?: string
          company_id?: string
          completed_at?: string | null
          configuration?: Json
          created_at?: string
          created_by?: string
          heartbeat_at?: string | null
          id?: string
          idempotency_key?: string
          last_error?: string | null
          scheduled_at?: string | null
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_campaign_jobs_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "bulk_email_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_campaign_jobs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      email_delivery_events: {
        Row: {
          company_id: string
          created_at: string
          delivery_job_id: string | null
          event_type: string
          id: string
          occurred_at: string
          payload: Json
          provider_event_id: string
          provider_message_id: string | null
        }
        Insert: {
          company_id: string
          created_at?: string
          delivery_job_id?: string | null
          event_type: string
          id?: string
          occurred_at?: string
          payload?: Json
          provider_event_id: string
          provider_message_id?: string | null
        }
        Update: {
          company_id?: string
          created_at?: string
          delivery_job_id?: string | null
          event_type?: string
          id?: string
          occurred_at?: string
          payload?: Json
          provider_event_id?: string
          provider_message_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "email_delivery_events_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_delivery_events_delivery_job_id_fkey"
            columns: ["delivery_job_id"]
            isOneToOne: false
            referencedRelation: "email_delivery_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      email_delivery_jobs: {
        Row: {
          attempts: number
          campaign_id: string
          campaign_job_id: string
          company_id: string
          created_at: string
          delivered_at: string | null
          id: string
          last_error: string | null
          lease_expires_at: string | null
          lock_token: string | null
          max_attempts: number
          next_attempt_at: string
          normalized_email: string | null
          payload: Json
          provider_message_id: string | null
          recipient_email: string
          recipient_id: string | null
          recipient_name: string | null
          sent_at: string | null
          status: string
          updated_at: string
        }
        Insert: {
          attempts?: number
          campaign_id: string
          campaign_job_id: string
          company_id: string
          created_at?: string
          delivered_at?: string | null
          id?: string
          last_error?: string | null
          lease_expires_at?: string | null
          lock_token?: string | null
          max_attempts?: number
          next_attempt_at?: string
          normalized_email?: string | null
          payload?: Json
          provider_message_id?: string | null
          recipient_email: string
          recipient_id?: string | null
          recipient_name?: string | null
          sent_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          campaign_id?: string
          campaign_job_id?: string
          company_id?: string
          created_at?: string
          delivered_at?: string | null
          id?: string
          last_error?: string | null
          lease_expires_at?: string | null
          lock_token?: string | null
          max_attempts?: number
          next_attempt_at?: string
          normalized_email?: string | null
          payload?: Json
          provider_message_id?: string | null
          recipient_email?: string
          recipient_id?: string | null
          recipient_name?: string | null
          sent_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_delivery_jobs_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "bulk_email_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_delivery_jobs_campaign_job_id_fkey"
            columns: ["campaign_job_id"]
            isOneToOne: false
            referencedRelation: "email_campaign_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_delivery_jobs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_delivery_jobs_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "bulk_email_recipients"
            referencedColumns: ["id"]
          },
        ]
      }
      email_send_log: {
        Row: {
          created_at: string
          error_message: string | null
          id: string
          message_id: string | null
          metadata: Json | null
          recipient_email: string
          status: string
          template_name: string
        }
        Insert: {
          created_at?: string
          error_message?: string | null
          id?: string
          message_id?: string | null
          metadata?: Json | null
          recipient_email: string
          status: string
          template_name: string
        }
        Update: {
          created_at?: string
          error_message?: string | null
          id?: string
          message_id?: string | null
          metadata?: Json | null
          recipient_email?: string
          status?: string
          template_name?: string
        }
        Relationships: []
      }
      email_send_state: {
        Row: {
          auth_email_ttl_minutes: number
          batch_size: number
          id: number
          retry_after_until: string | null
          send_delay_ms: number
          transactional_email_ttl_minutes: number
          updated_at: string
        }
        Insert: {
          auth_email_ttl_minutes?: number
          batch_size?: number
          id?: number
          retry_after_until?: string | null
          send_delay_ms?: number
          transactional_email_ttl_minutes?: number
          updated_at?: string
        }
        Update: {
          auth_email_ttl_minutes?: number
          batch_size?: number
          id?: number
          retry_after_until?: string | null
          send_delay_ms?: number
          transactional_email_ttl_minutes?: number
          updated_at?: string
        }
        Relationships: []
      }
      email_suppression_list: {
        Row: {
          company_id: string
          created_by: string | null
          email: string
          id: string
          normalized_email: string | null
          reason: string
          source: string | null
          source_event_id: string | null
          suppressed_at: string
        }
        Insert: {
          company_id: string
          created_by?: string | null
          email: string
          id?: string
          normalized_email?: string | null
          reason: string
          source?: string | null
          source_event_id?: string | null
          suppressed_at?: string
        }
        Update: {
          company_id?: string
          created_by?: string | null
          email?: string
          id?: string
          normalized_email?: string | null
          reason?: string
          source?: string | null
          source_event_id?: string | null
          suppressed_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_suppression_list_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      email_templates: {
        Row: {
          body: string
          category: string | null
          company_id: string
          created_at: string
          created_by: string
          id: string
          name: string
          subject: string
          updated_at: string
          variables: Json | null
        }
        Insert: {
          body?: string
          category?: string | null
          company_id: string
          created_at?: string
          created_by: string
          id?: string
          name: string
          subject?: string
          updated_at?: string
          variables?: Json | null
        }
        Update: {
          body?: string
          category?: string | null
          company_id?: string
          created_at?: string
          created_by?: string
          id?: string
          name?: string
          subject?: string
          updated_at?: string
          variables?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "email_templates_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      email_unsubscribe_tokens: {
        Row: {
          created_at: string
          email: string
          id: string
          token: string
          used_at: string | null
        }
        Insert: {
          created_at?: string
          email: string
          id?: string
          token: string
          used_at?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          token?: string
          used_at?: string | null
        }
        Relationships: []
      }
      emails: {
        Row: {
          ai_priority: string | null
          ai_suggested_todo: string | null
          body_html: string | null
          body_text: string | null
          cc_addresses: Json | null
          company_id: string
          contact_id: string | null
          created_at: string
          customer_id: string | null
          deal_id: string | null
          direction: string
          email_account_id: string
          from_address: string
          from_name: string | null
          gmail_id: string
          has_attachments: boolean | null
          id: string
          in_reply_to: string | null
          in_reply_to_header: string | null
          internet_message_id: string | null
          is_important: boolean | null
          is_read: boolean | null
          is_starred: boolean | null
          labels: Json | null
          message_id_header: string | null
          provider_message_id: string | null
          received_at: string
          reference_ids: string[]
          references_header: string | null
          routing_status: string
          snippet: string | null
          source_event_id: string | null
          subject: string | null
          thread_id: string | null
          to_addresses: Json | null
          user_id: string
        }
        Insert: {
          ai_priority?: string | null
          ai_suggested_todo?: string | null
          body_html?: string | null
          body_text?: string | null
          cc_addresses?: Json | null
          company_id: string
          contact_id?: string | null
          created_at?: string
          customer_id?: string | null
          deal_id?: string | null
          direction?: string
          email_account_id: string
          from_address: string
          from_name?: string | null
          gmail_id: string
          has_attachments?: boolean | null
          id?: string
          in_reply_to?: string | null
          in_reply_to_header?: string | null
          internet_message_id?: string | null
          is_important?: boolean | null
          is_read?: boolean | null
          is_starred?: boolean | null
          labels?: Json | null
          message_id_header?: string | null
          provider_message_id?: string | null
          received_at: string
          reference_ids?: string[]
          references_header?: string | null
          routing_status?: string
          snippet?: string | null
          source_event_id?: string | null
          subject?: string | null
          thread_id?: string | null
          to_addresses?: Json | null
          user_id: string
        }
        Update: {
          ai_priority?: string | null
          ai_suggested_todo?: string | null
          body_html?: string | null
          body_text?: string | null
          cc_addresses?: Json | null
          company_id?: string
          contact_id?: string | null
          created_at?: string
          customer_id?: string | null
          deal_id?: string | null
          direction?: string
          email_account_id?: string
          from_address?: string
          from_name?: string | null
          gmail_id?: string
          has_attachments?: boolean | null
          id?: string
          in_reply_to?: string | null
          in_reply_to_header?: string | null
          internet_message_id?: string | null
          is_important?: boolean | null
          is_read?: boolean | null
          is_starred?: boolean | null
          labels?: Json | null
          message_id_header?: string | null
          provider_message_id?: string | null
          received_at?: string
          reference_ids?: string[]
          references_header?: string | null
          routing_status?: string
          snippet?: string | null
          source_event_id?: string | null
          subject?: string | null
          thread_id?: string | null
          to_addresses?: Json | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "emails_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "emails_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "emails_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "emails_deal_id_fkey"
            columns: ["deal_id"]
            isOneToOne: false
            referencedRelation: "deals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "emails_email_account_id_fkey"
            columns: ["email_account_id"]
            isOneToOne: false
            referencedRelation: "email_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "emails_source_event_id_fkey"
            columns: ["source_event_id"]
            isOneToOne: false
            referencedRelation: "workspace_events"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_profiles: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          avatar_url: string | null
          company_id: string
          created_at: string
          created_by: string | null
          department: string | null
          email: string
          employee_id: string
          full_name: string
          id: string
          is_active: boolean | null
          phone: string | null
          position: string | null
          start_date: string | null
          updated_at: string
          updated_by: string | null
          user_id: string | null
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          avatar_url?: string | null
          company_id: string
          created_at?: string
          created_by?: string | null
          department?: string | null
          email: string
          employee_id: string
          full_name: string
          id?: string
          is_active?: boolean | null
          phone?: string | null
          position?: string | null
          start_date?: string | null
          updated_at?: string
          updated_by?: string | null
          user_id?: string | null
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          avatar_url?: string | null
          company_id?: string
          created_at?: string
          created_by?: string | null
          department?: string | null
          email?: string
          employee_id?: string
          full_name?: string
          id?: string
          is_active?: boolean | null
          phone?: string | null
          position?: string | null
          start_date?: string | null
          updated_at?: string
          updated_by?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "employee_profiles_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      entity_relationships: {
        Row: {
          company_id: string
          created_at: string
          from_entity_id: string
          from_entity_type: string
          id: string
          metadata: Json
          relationship_type: string
          source_event_id: string | null
          to_entity_id: string
          to_entity_type: string
        }
        Insert: {
          company_id: string
          created_at?: string
          from_entity_id: string
          from_entity_type: string
          id?: string
          metadata?: Json
          relationship_type: string
          source_event_id?: string | null
          to_entity_id: string
          to_entity_type: string
        }
        Update: {
          company_id?: string
          created_at?: string
          from_entity_id?: string
          from_entity_type?: string
          id?: string
          metadata?: Json
          relationship_type?: string
          source_event_id?: string | null
          to_entity_id?: string
          to_entity_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "entity_relationships_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "entity_relationships_source_event_id_fkey"
            columns: ["source_event_id"]
            isOneToOne: false
            referencedRelation: "workspace_events"
            referencedColumns: ["id"]
          },
        ]
      }
      event_subscriptions: {
        Row: {
          action_ref: string | null
          action_type: string
          company_id: string
          config: Json
          created_at: string
          created_by: string | null
          event_pattern: string
          id: string
          is_active: boolean
        }
        Insert: {
          action_ref?: string | null
          action_type: string
          company_id: string
          config?: Json
          created_at?: string
          created_by?: string | null
          event_pattern: string
          id?: string
          is_active?: boolean
        }
        Update: {
          action_ref?: string | null
          action_type?: string
          company_id?: string
          config?: Json
          created_at?: string
          created_by?: string | null
          event_pattern?: string
          id?: string
          is_active?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "event_subscriptions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      external_identities: {
        Row: {
          company_id: string
          created_at: string
          entity_id: string
          entity_type: string
          external_account_id: string
          external_entity_id: string
          external_entity_type: string
          first_seen_at: string
          id: string
          identity_data: Json
          integration_id: string | null
          last_seen_at: string
          provider: string
        }
        Insert: {
          company_id: string
          created_at?: string
          entity_id: string
          entity_type: string
          external_account_id?: string
          external_entity_id: string
          external_entity_type: string
          first_seen_at?: string
          id?: string
          identity_data?: Json
          integration_id?: string | null
          last_seen_at?: string
          provider: string
        }
        Update: {
          company_id?: string
          created_at?: string
          entity_id?: string
          entity_type?: string
          external_account_id?: string
          external_entity_id?: string
          external_entity_type?: string
          first_seen_at?: string
          id?: string
          identity_data?: Json
          integration_id?: string | null
          last_seen_at?: string
          provider?: string
        }
        Relationships: [
          {
            foreignKeyName: "external_identities_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "external_identities_integration_id_fkey"
            columns: ["integration_id"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_activity_events: {
        Row: {
          action: string
          agent_id: string
          company_id: string
          cost_usd: number | null
          created_at: string
          detail: Json
          id: number
          phase: string
          status: string
          task_id: string | null
        }
        Insert: {
          action: string
          agent_id: string
          company_id: string
          cost_usd?: number | null
          created_at?: string
          detail?: Json
          id?: never
          phase: string
          status: string
          task_id?: string | null
        }
        Update: {
          action?: string
          agent_id?: string
          company_id?: string
          cost_usd?: number | null
          created_at?: string
          detail?: Json
          id?: never
          phase?: string
          status?: string
          task_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "growth_activity_events_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "growth_activity_events_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "growth_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_analytics_connections: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          company_id: string
          ga4_property_id: string | null
          ga4_synced_through: string | null
          gsc_site_url: string | null
          gsc_synced_through: string | null
          last_error: string | null
          last_sync_at: string | null
          requested_at: string
          requested_by: string | null
          status: string
          updated_at: string
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          company_id: string
          ga4_property_id?: string | null
          ga4_synced_through?: string | null
          gsc_site_url?: string | null
          gsc_synced_through?: string | null
          last_error?: string | null
          last_sync_at?: string | null
          requested_at?: string
          requested_by?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          company_id?: string
          ga4_property_id?: string | null
          ga4_synced_through?: string | null
          gsc_site_url?: string | null
          gsc_synced_through?: string | null
          last_error?: string | null
          last_sync_at?: string | null
          requested_at?: string
          requested_by?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "growth_analytics_connections_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_approval_requests: {
        Row: {
          action: string
          agent_id: string
          company_id: string
          consumed_at: string | null
          decided_at: string | null
          decided_by: string | null
          decision_reason: string | null
          expires_at: string
          id: string
          level: number
          payload: Json
          payload_hash: string
          requested_at: string
          status: string
          summary: string
          task_id: string | null
        }
        Insert: {
          action: string
          agent_id: string
          company_id: string
          consumed_at?: string | null
          decided_at?: string | null
          decided_by?: string | null
          decision_reason?: string | null
          expires_at?: string
          id?: string
          level: number
          payload: Json
          payload_hash: string
          requested_at?: string
          status?: string
          summary: string
          task_id?: string | null
        }
        Update: {
          action?: string
          agent_id?: string
          company_id?: string
          consumed_at?: string | null
          decided_at?: string | null
          decided_by?: string | null
          decision_reason?: string | null
          expires_at?: string
          id?: string
          level?: number
          payload?: Json
          payload_hash?: string
          requested_at?: string
          status?: string
          summary?: string
          task_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "growth_approval_requests_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "growth_approval_requests_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "growth_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_audit_log: {
        Row: {
          actor_id: string
          actor_type: string
          company_id: string
          created_at: string
          detail: Json
          event: string
          id: number
          subject_id: string | null
        }
        Insert: {
          actor_id: string
          actor_type: string
          company_id: string
          created_at?: string
          detail?: Json
          event: string
          id?: never
          subject_id?: string | null
        }
        Update: {
          actor_id?: string
          actor_type?: string
          company_id?: string
          created_at?: string
          detail?: Json
          event?: string
          id?: never
          subject_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "growth_audit_log_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_budget_days: {
        Row: {
          company_id: string
          day: string
          spent_usd: number
        }
        Insert: {
          company_id: string
          day: string
          spent_usd?: number
        }
        Update: {
          company_id?: string
          day?: string
          spent_usd?: number
        }
        Relationships: [
          {
            foreignKeyName: "growth_budget_days_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_budgets: {
        Row: {
          company_id: string
          daily_usd_limit: number
          task_usd_limit: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          company_id: string
          daily_usd_limit?: number
          task_usd_limit?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          company_id?: string
          daily_usd_limit?: number
          task_usd_limit?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "growth_budgets_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_ga4_daily: {
        Row: {
          active_users: number
          channel_group: string
          company_id: string
          day: string
          engaged_sessions: number
          key_events: number
          sessions: number
          synced_at: string
        }
        Insert: {
          active_users: number
          channel_group: string
          company_id: string
          day: string
          engaged_sessions: number
          key_events: number
          sessions: number
          synced_at?: string
        }
        Update: {
          active_users?: number
          channel_group?: string
          company_id?: string
          day?: string
          engaged_sessions?: number
          key_events?: number
          sessions?: number
          synced_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "growth_ga4_daily_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_ga4_landing_daily: {
        Row: {
          channel_group: string
          company_id: string
          day: string
          engaged_sessions: number
          key_events: number
          landing_page: string
          sessions: number
          synced_at: string
        }
        Insert: {
          channel_group: string
          company_id: string
          day: string
          engaged_sessions: number
          key_events: number
          landing_page: string
          sessions: number
          synced_at?: string
        }
        Update: {
          channel_group?: string
          company_id?: string
          day?: string
          engaged_sessions?: number
          key_events?: number
          landing_page?: string
          sessions?: number
          synced_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "growth_ga4_landing_daily_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_gsc_daily: {
        Row: {
          clicks: number
          company_id: string
          ctr: number
          day: string
          impressions: number
          position: number
          synced_at: string
        }
        Insert: {
          clicks: number
          company_id: string
          ctr: number
          day: string
          impressions: number
          position: number
          synced_at?: string
        }
        Update: {
          clicks?: number
          company_id?: string
          ctr?: number
          day?: string
          impressions?: number
          position?: number
          synced_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "growth_gsc_daily_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_gsc_query_page_daily: {
        Row: {
          clicks: number
          company_id: string
          ctr: number
          day: string
          impressions: number
          page: string
          position: number
          query: string
          synced_at: string
        }
        Insert: {
          clicks: number
          company_id: string
          ctr: number
          day: string
          impressions: number
          page: string
          position: number
          query: string
          synced_at?: string
        }
        Update: {
          clicks?: number
          company_id?: string
          ctr?: number
          day?: string
          impressions?: number
          page?: string
          position?: number
          query?: string
          synced_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "growth_gsc_query_page_daily_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_learning_records: {
        Row: {
          agent_id: string
          company_id: string
          created_at: string
          evaluation_status: string
          evidence: Json | null
          expected_benefit: string | null
          id: string
          model: string | null
          observation: string
          outcome: string
          probable_cause: string | null
          prompt_version: string
          proposed_change: string | null
          risk: string | null
          skill_version: string
          task_id: string | null
        }
        Insert: {
          agent_id: string
          company_id: string
          created_at?: string
          evaluation_status?: string
          evidence?: Json | null
          expected_benefit?: string | null
          id?: string
          model?: string | null
          observation: string
          outcome: string
          probable_cause?: string | null
          prompt_version: string
          proposed_change?: string | null
          risk?: string | null
          skill_version: string
          task_id?: string | null
        }
        Update: {
          agent_id?: string
          company_id?: string
          created_at?: string
          evaluation_status?: string
          evidence?: Json | null
          expected_benefit?: string | null
          id?: string
          model?: string | null
          observation?: string
          outcome?: string
          probable_cause?: string | null
          prompt_version?: string
          proposed_change?: string | null
          risk?: string | null
          skill_version?: string
          task_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "growth_learning_records_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "growth_learning_records_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "growth_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_mission_updates: {
        Row: {
          actor_user_id: string | null
          company_id: string
          created_at: string
          delta: number | null
          detail: Json
          id: string
          idempotency_key: string | null
          kind: string
          mission_id: string
        }
        Insert: {
          actor_user_id?: string | null
          company_id: string
          created_at?: string
          delta?: number | null
          detail?: Json
          id?: string
          idempotency_key?: string | null
          kind: string
          mission_id: string
        }
        Update: {
          actor_user_id?: string | null
          company_id?: string
          created_at?: string
          delta?: number | null
          detail?: Json
          id?: string
          idempotency_key?: string | null
          kind?: string
          mission_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "growth_mission_updates_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "growth_mission_updates_mission_id_fkey"
            columns: ["mission_id"]
            isOneToOne: false
            referencedRelation: "growth_missions"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_missions: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          budget_amount: number
          budget_currency: string
          company_id: string
          completed_at: string | null
          created_at: string
          created_by: string | null
          deadline: string
          goal_type: string
          id: string
          last_evaluated_at: string | null
          parent_id: string | null
          progress_value: number
          research_state: Json
          spent_amount: number
          status: string
          status_reason: string | null
          stop_criteria: Json
          strategy: string | null
          success_criteria: Json
          target_unit: string
          target_value: number
          title: string
          updated_at: string
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          budget_amount?: number
          budget_currency?: string
          company_id: string
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          deadline: string
          goal_type: string
          id?: string
          last_evaluated_at?: string | null
          parent_id?: string | null
          progress_value?: number
          research_state?: Json
          spent_amount?: number
          status?: string
          status_reason?: string | null
          stop_criteria?: Json
          strategy?: string | null
          success_criteria?: Json
          target_unit?: string
          target_value: number
          title: string
          updated_at?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          budget_amount?: number
          budget_currency?: string
          company_id?: string
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          deadline?: string
          goal_type?: string
          id?: string
          last_evaluated_at?: string | null
          parent_id?: string | null
          progress_value?: number
          research_state?: Json
          spent_amount?: number
          status?: string
          status_reason?: string | null
          stop_criteria?: Json
          strategy?: string | null
          success_criteria?: Json
          target_unit?: string
          target_value?: number
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "growth_missions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "growth_missions_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "growth_missions"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_model_usage: {
        Row: {
          actual_usd: number | null
          agent_id: string
          attempt: number
          company_id: string
          completion_tokens: number | null
          created_at: string
          error: string | null
          estimated_usd: number
          generation_id: string | null
          id: number
          latency_ms: number
          model: string
          prompt_tokens: number | null
          prompt_version: string | null
          purpose: string
          request_id: string
          status: string
          task_id: string | null
        }
        Insert: {
          actual_usd?: number | null
          agent_id: string
          attempt: number
          company_id: string
          completion_tokens?: number | null
          created_at?: string
          error?: string | null
          estimated_usd: number
          generation_id?: string | null
          id?: never
          latency_ms: number
          model: string
          prompt_tokens?: number | null
          prompt_version?: string | null
          purpose: string
          request_id: string
          status: string
          task_id?: string | null
        }
        Update: {
          actual_usd?: number | null
          agent_id?: string
          attempt?: number
          company_id?: string
          completion_tokens?: number | null
          created_at?: string
          error?: string | null
          estimated_usd?: number
          generation_id?: string | null
          id?: never
          latency_ms?: number
          model?: string
          prompt_tokens?: number | null
          prompt_version?: string | null
          purpose?: string
          request_id?: string
          status?: string
          task_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "growth_model_usage_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "growth_model_usage_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "growth_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_reports: {
        Row: {
          agent_id: string
          body: Json
          company_id: string
          created_at: string
          id: string
          kind: string
          task_id: string
        }
        Insert: {
          agent_id: string
          body: Json
          company_id: string
          created_at?: string
          id?: string
          kind: string
          task_id: string
        }
        Update: {
          agent_id?: string
          body?: Json
          company_id?: string
          created_at?: string
          id?: string
          kind?: string
          task_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "growth_reports_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "growth_reports_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "growth_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_seo_changes: {
        Row: {
          after: string | null
          before: string | null
          company_id: string
          field: string
          id: number
          run_id: string
          url: string
        }
        Insert: {
          after?: string | null
          before?: string | null
          company_id: string
          field: string
          id?: never
          run_id: string
          url: string
        }
        Update: {
          after?: string | null
          before?: string | null
          company_id?: string
          field?: string
          id?: never
          run_id?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "growth_seo_changes_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "growth_seo_changes_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "growth_seo_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_seo_drafts: {
        Row: {
          body: string
          company_id: string
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision: string
          decision_note: string | null
          h1: string | null
          id: string
          kind: string
          lang: string
          legacy_id: number | null
          meta_description: string | null
          publish_block_reason: string | null
          published_at: string | null
          published_by: string | null
          review_model: string | null
          review_notes: string | null
          review_score: number | null
          review_status: string
          run_id: string | null
          slug: string | null
          summary: string | null
          task_id: string | null
          title: string
          unpublished_at: string | null
          unpublished_by: string | null
          worker_model: string | null
        }
        Insert: {
          body?: string
          company_id: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision?: string
          decision_note?: string | null
          h1?: string | null
          id?: string
          kind: string
          lang?: string
          legacy_id?: number | null
          meta_description?: string | null
          publish_block_reason?: string | null
          published_at?: string | null
          published_by?: string | null
          review_model?: string | null
          review_notes?: string | null
          review_score?: number | null
          review_status?: string
          run_id?: string | null
          slug?: string | null
          summary?: string | null
          task_id?: string | null
          title: string
          unpublished_at?: string | null
          unpublished_by?: string | null
          worker_model?: string | null
        }
        Update: {
          body?: string
          company_id?: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision?: string
          decision_note?: string | null
          h1?: string | null
          id?: string
          kind?: string
          lang?: string
          legacy_id?: number | null
          meta_description?: string | null
          publish_block_reason?: string | null
          published_at?: string | null
          published_by?: string | null
          review_model?: string | null
          review_notes?: string | null
          review_score?: number | null
          review_status?: string
          run_id?: string | null
          slug?: string | null
          summary?: string | null
          task_id?: string | null
          title?: string
          unpublished_at?: string | null
          unpublished_by?: string | null
          worker_model?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "growth_seo_drafts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "growth_seo_drafts_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "growth_seo_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "growth_seo_drafts_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "growth_seo_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_seo_findings: {
        Row: {
          company_id: string
          fix: string
          id: number
          issue: string
          run_id: string
          severity: string
          url: string
        }
        Insert: {
          company_id: string
          fix: string
          id?: never
          issue: string
          run_id: string
          severity: string
          url: string
        }
        Update: {
          company_id?: string
          fix?: string
          id?: never
          issue?: string
          run_id?: string
          severity?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "growth_seo_findings_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "growth_seo_findings_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "growth_seo_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_seo_pages: {
        Row: {
          bytes: number | null
          canonical: string | null
          company_id: string
          h1_count: number
          has_og_image: boolean
          id: number
          internal_links: number
          json_ld: string[]
          lang: string | null
          meta_description: string | null
          ms: number | null
          robots: string | null
          run_id: string
          score: number
          status: number
          title: string | null
          url: string
          word_count: number
        }
        Insert: {
          bytes?: number | null
          canonical?: string | null
          company_id: string
          h1_count?: number
          has_og_image?: boolean
          id?: never
          internal_links?: number
          json_ld?: string[]
          lang?: string | null
          meta_description?: string | null
          ms?: number | null
          robots?: string | null
          run_id: string
          score: number
          status: number
          title?: string | null
          url: string
          word_count?: number
        }
        Update: {
          bytes?: number | null
          canonical?: string | null
          company_id?: string
          h1_count?: number
          has_og_image?: boolean
          id?: never
          internal_links?: number
          json_ld?: string[]
          lang?: string | null
          meta_description?: string | null
          ms?: number | null
          robots?: string | null
          run_id?: string
          score?: number
          status?: number
          title?: string | null
          url?: string
          word_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "growth_seo_pages_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "growth_seo_pages_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "growth_seo_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_seo_recommendations: {
        Row: {
          action: string
          baseline: Json | null
          company_id: string
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_reason: string | null
          evidence: Json
          expected_effect: string
          fingerprint: string
          id: string
          implemented_on: string | null
          kind: string
          outcome: Json | null
          priority: number
          problem: string
          status: string
          target: string
          task_id: string | null
          updated_at: string
        }
        Insert: {
          action: string
          baseline?: Json | null
          company_id: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_reason?: string | null
          evidence: Json
          expected_effect: string
          fingerprint: string
          id?: string
          implemented_on?: string | null
          kind: string
          outcome?: Json | null
          priority: number
          problem: string
          status?: string
          target: string
          task_id?: string | null
          updated_at?: string
        }
        Update: {
          action?: string
          baseline?: Json | null
          company_id?: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_reason?: string | null
          evidence?: Json
          expected_effect?: string
          fingerprint?: string
          id?: string
          implemented_on?: string | null
          kind?: string
          outcome?: Json | null
          priority?: number
          problem?: string
          status?: string
          target?: string
          task_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "growth_seo_recommendations_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "growth_seo_recommendations_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "growth_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_seo_reports: {
        Row: {
          body: string
          company_id: string
          created_at: string
          id: string
          kind: string
          legacy_id: number | null
          run_id: string | null
          target: string | null
          title: string
        }
        Insert: {
          body: string
          company_id: string
          created_at?: string
          id?: string
          kind: string
          legacy_id?: number | null
          run_id?: string | null
          target?: string | null
          title: string
        }
        Update: {
          body?: string
          company_id?: string
          created_at?: string
          id?: string
          kind?: string
          legacy_id?: number | null
          run_id?: string | null
          target?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "growth_seo_reports_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "growth_seo_reports_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "growth_seo_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_seo_runs: {
        Row: {
          changes: number | null
          company_id: string
          completion_tokens: number
          cost_usd: number
          error: string | null
          findings: number | null
          finished_at: string | null
          id: string
          kind: string
          legacy_id: number | null
          llm_calls: number
          log: Json
          models: string[]
          pages: number | null
          prompt_tokens: number
          score: number | null
          started_at: string
          status: string
          summary: string | null
          task_id: string | null
          trigger: string
        }
        Insert: {
          changes?: number | null
          company_id: string
          completion_tokens?: number
          cost_usd?: number
          error?: string | null
          findings?: number | null
          finished_at?: string | null
          id?: string
          kind: string
          legacy_id?: number | null
          llm_calls?: number
          log?: Json
          models?: string[]
          pages?: number | null
          prompt_tokens?: number
          score?: number | null
          started_at?: string
          status?: string
          summary?: string | null
          task_id?: string | null
          trigger: string
        }
        Update: {
          changes?: number | null
          company_id?: string
          completion_tokens?: number
          cost_usd?: number
          error?: string | null
          findings?: number | null
          finished_at?: string | null
          id?: string
          kind?: string
          legacy_id?: number | null
          llm_calls?: number
          log?: Json
          models?: string[]
          pages?: number | null
          prompt_tokens?: number
          score?: number | null
          started_at?: string
          status?: string
          summary?: string | null
          task_id?: string | null
          trigger?: string
        }
        Relationships: [
          {
            foreignKeyName: "growth_seo_runs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "growth_seo_runs_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "growth_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_seo_sites: {
        Row: {
          auto_publish: boolean
          auto_publish_since: string | null
          company_id: string
          crawl_every_hours: number
          created_at: string
          enabled: boolean
          ingest_token_sha256: string | null
          last_deploy_requested_at: string | null
          last_run_at: string | null
          llm_calls_per_day: number
          max_pages: number
          max_pending_drafts: number
          max_publish_per_day: number
          product_facts: string
          publish_min_score: number
          site_url: string
          topics: Json
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          auto_publish?: boolean
          auto_publish_since?: string | null
          company_id: string
          crawl_every_hours?: number
          created_at?: string
          enabled?: boolean
          ingest_token_sha256?: string | null
          last_deploy_requested_at?: string | null
          last_run_at?: string | null
          llm_calls_per_day?: number
          max_pages?: number
          max_pending_drafts?: number
          max_publish_per_day?: number
          product_facts?: string
          publish_min_score?: number
          site_url: string
          topics?: Json
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          auto_publish?: boolean
          auto_publish_since?: string | null
          company_id?: string
          crawl_every_hours?: number
          created_at?: string
          enabled?: boolean
          ingest_token_sha256?: string | null
          last_deploy_requested_at?: string | null
          last_run_at?: string | null
          llm_calls_per_day?: number
          max_pages?: number
          max_pending_drafts?: number
          max_publish_per_day?: number
          product_facts?: string
          publish_min_score?: number
          site_url?: string
          topics?: Json
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "growth_seo_sites_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_seo_tasks: {
        Row: {
          attempts: number
          company_id: string
          created_at: string
          error: string | null
          id: string
          legacy_id: number | null
          priority: number
          rationale: string | null
          run_id: string | null
          status: string
          target: string | null
          title: string
          type: string
          updated_at: string
        }
        Insert: {
          attempts?: number
          company_id: string
          created_at?: string
          error?: string | null
          id?: string
          legacy_id?: number | null
          priority?: number
          rationale?: string | null
          run_id?: string | null
          status?: string
          target?: string | null
          title: string
          type: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          company_id?: string
          created_at?: string
          error?: string | null
          id?: string
          legacy_id?: number | null
          priority?: number
          rationale?: string | null
          run_id?: string | null
          status?: string
          target?: string | null
          title?: string
          type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "growth_seo_tasks_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "growth_seo_tasks_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "growth_seo_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_strategies: {
        Row: {
          company_id: string
          created_at: string
          id: string
          key: string
          params: Json
          reason: string | null
          source_learning_id: string | null
          status: string
          version: number
        }
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          key: string
          params: Json
          reason?: string | null
          source_learning_id?: string | null
          status: string
          version: number
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          key?: string
          params?: Json
          reason?: string | null
          source_learning_id?: string | null
          status?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "growth_strategies_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "growth_strategies_source_learning_id_fkey"
            columns: ["source_learning_id"]
            isOneToOne: false
            referencedRelation: "growth_learning_records"
            referencedColumns: ["id"]
          },
        ]
      }
      growth_tasks: {
        Row: {
          agent_id: string
          attempts: number
          budget_usd: number
          checkpoint: Json | null
          company_id: string
          created_at: string
          created_by: string | null
          deadline_at: string | null
          id: string
          idempotency_key: string
          input: Json
          last_error: string | null
          lease_expires_at: string | null
          lease_owner: string | null
          max_attempts: number
          objective: string | null
          priority: number
          result: Json | null
          status: string
          timeout_seconds: number
          type: string
          updated_at: string
        }
        Insert: {
          agent_id: string
          attempts?: number
          budget_usd: number
          checkpoint?: Json | null
          company_id: string
          created_at?: string
          created_by?: string | null
          deadline_at?: string | null
          id?: string
          idempotency_key: string
          input?: Json
          last_error?: string | null
          lease_expires_at?: string | null
          lease_owner?: string | null
          max_attempts?: number
          objective?: string | null
          priority?: number
          result?: Json | null
          status?: string
          timeout_seconds?: number
          type: string
          updated_at?: string
        }
        Update: {
          agent_id?: string
          attempts?: number
          budget_usd?: number
          checkpoint?: Json | null
          company_id?: string
          created_at?: string
          created_by?: string | null
          deadline_at?: string | null
          id?: string
          idempotency_key?: string
          input?: Json
          last_error?: string | null
          lease_expires_at?: string | null
          lease_owner?: string | null
          max_attempts?: number
          objective?: string | null
          priority?: number
          result?: Json | null
          status?: string
          timeout_seconds?: number
          type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "growth_tasks_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      icp_profiles: {
        Row: {
          budget_level: string | null
          business_types: string[] | null
          company_id: string
          created_at: string
          created_by: string
          description: string | null
          desired_services: string[] | null
          exclude_industries: string[] | null
          exclude_keywords: string[] | null
          id: string
          industry: string[] | null
          is_default: boolean
          max_employees: number | null
          max_revenue: number | null
          min_employees: number | null
          min_revenue: number | null
          must_have_criteria: string[] | null
          name: string
          nice_to_have_criteria: string[] | null
          pain_points: string[] | null
          preferred_languages: string[] | null
          status: string
          sub_industries: string[] | null
          target_cities: string[] | null
          target_countries: string[] | null
          target_regions: string[] | null
          target_roles: string[] | null
          technology_signals: string[] | null
          updated_at: string
          weight_budget_fit: number
          weight_company_size: number
          weight_industry: number
          weight_location: number
          weight_pain_points: number
          weight_role_fit: number
          weight_service_fit: number
        }
        Insert: {
          budget_level?: string | null
          business_types?: string[] | null
          company_id: string
          created_at?: string
          created_by: string
          description?: string | null
          desired_services?: string[] | null
          exclude_industries?: string[] | null
          exclude_keywords?: string[] | null
          id?: string
          industry?: string[] | null
          is_default?: boolean
          max_employees?: number | null
          max_revenue?: number | null
          min_employees?: number | null
          min_revenue?: number | null
          must_have_criteria?: string[] | null
          name: string
          nice_to_have_criteria?: string[] | null
          pain_points?: string[] | null
          preferred_languages?: string[] | null
          status?: string
          sub_industries?: string[] | null
          target_cities?: string[] | null
          target_countries?: string[] | null
          target_regions?: string[] | null
          target_roles?: string[] | null
          technology_signals?: string[] | null
          updated_at?: string
          weight_budget_fit?: number
          weight_company_size?: number
          weight_industry?: number
          weight_location?: number
          weight_pain_points?: number
          weight_role_fit?: number
          weight_service_fit?: number
        }
        Update: {
          budget_level?: string | null
          business_types?: string[] | null
          company_id?: string
          created_at?: string
          created_by?: string
          description?: string | null
          desired_services?: string[] | null
          exclude_industries?: string[] | null
          exclude_keywords?: string[] | null
          id?: string
          industry?: string[] | null
          is_default?: boolean
          max_employees?: number | null
          max_revenue?: number | null
          min_employees?: number | null
          min_revenue?: number | null
          must_have_criteria?: string[] | null
          name?: string
          nice_to_have_criteria?: string[] | null
          pain_points?: string[] | null
          preferred_languages?: string[] | null
          status?: string
          sub_industries?: string[] | null
          target_cities?: string[] | null
          target_countries?: string[] | null
          target_regions?: string[] | null
          target_roles?: string[] | null
          technology_signals?: string[] | null
          updated_at?: string
          weight_budget_fit?: number
          weight_company_size?: number
          weight_industry?: number
          weight_location?: number
          weight_pain_points?: number
          weight_role_fit?: number
          weight_service_fit?: number
        }
        Relationships: [
          {
            foreignKeyName: "icp_profiles_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      icp_search_jobs: {
        Row: {
          company_id: string
          completed_at: string | null
          created_at: string
          created_by: string
          error_message: string | null
          filters: Json
          found_count: number
          icp_profile_id: string
          id: string
          progress: number
          progress_label: string | null
          requested_lead_count: number
          scored_count: number
          search_query: string | null
          status: string
          updated_at: string
        }
        Insert: {
          company_id: string
          completed_at?: string | null
          created_at?: string
          created_by: string
          error_message?: string | null
          filters?: Json
          found_count?: number
          icp_profile_id: string
          id?: string
          progress?: number
          progress_label?: string | null
          requested_lead_count?: number
          scored_count?: number
          search_query?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          company_id?: string
          completed_at?: string | null
          created_at?: string
          created_by?: string
          error_message?: string | null
          filters?: Json
          found_count?: number
          icp_profile_id?: string
          id?: string
          progress?: number
          progress_label?: string | null
          requested_lead_count?: number
          scored_count?: number
          search_query?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "icp_search_jobs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "icp_search_jobs_icp_profile_id_fkey"
            columns: ["icp_profile_id"]
            isOneToOne: false
            referencedRelation: "icp_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      inbound_forms: {
        Row: {
          active: boolean
          allowed_origins: string[]
          company_id: string
          consent_text: string
          consent_version: string
          created_at: string
          created_by: string | null
          id: string
          marketing_consent_text: string | null
          max_per_hour: number
          name: string
          public_key: string
          updated_at: string
        }
        Insert: {
          active?: boolean
          allowed_origins?: string[]
          company_id: string
          consent_text: string
          consent_version: string
          created_at?: string
          created_by?: string | null
          id?: string
          marketing_consent_text?: string | null
          max_per_hour?: number
          name: string
          public_key: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          allowed_origins?: string[]
          company_id?: string
          consent_text?: string
          consent_version?: string
          created_at?: string
          created_by?: string | null
          id?: string
          marketing_consent_text?: string | null
          max_per_hour?: number
          name?: string
          public_key?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "inbound_forms_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      inbound_submissions: {
        Row: {
          company_id: string
          consent: Json
          customer_id: string | null
          event_id: string | null
          fields: Json
          first_action: string | null
          first_action_at: string | null
          form_id: string
          id: string
          ip_hash: string | null
          origin: string | null
          reason: string | null
          received_at: string
          status: string
          stored_at: string
          submission_key: string
        }
        Insert: {
          company_id: string
          consent?: Json
          customer_id?: string | null
          event_id?: string | null
          fields?: Json
          first_action?: string | null
          first_action_at?: string | null
          form_id: string
          id?: string
          ip_hash?: string | null
          origin?: string | null
          reason?: string | null
          received_at?: string
          status: string
          stored_at?: string
          submission_key: string
        }
        Update: {
          company_id?: string
          consent?: Json
          customer_id?: string | null
          event_id?: string | null
          fields?: Json
          first_action?: string | null
          first_action_at?: string | null
          form_id?: string
          id?: string
          ip_hash?: string | null
          origin?: string | null
          reason?: string | null
          received_at?: string
          status?: string
          stored_at?: string
          submission_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "inbound_submissions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inbound_submissions_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inbound_submissions_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "workspace_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inbound_submissions_form_id_fkey"
            columns: ["form_id"]
            isOneToOne: false
            referencedRelation: "inbound_forms"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_dna: {
        Row: {
          broken_chain_count: number
          capability_count: number
          company_id: string
          computed_at: string
          connected_count: number
          needs_attention_count: number
          ready_opportunity_count: number
          score: number
          unused_capability_count: number
          used_capability_count: number
        }
        Insert: {
          broken_chain_count?: number
          capability_count?: number
          company_id: string
          computed_at?: string
          connected_count?: number
          needs_attention_count?: number
          ready_opportunity_count?: number
          score?: number
          unused_capability_count?: number
          used_capability_count?: number
        }
        Update: {
          broken_chain_count?: number
          capability_count?: number
          company_id?: string
          computed_at?: string
          connected_count?: number
          needs_attention_count?: number
          ready_opportunity_count?: number
          score?: number
          unused_capability_count?: number
          used_capability_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "integration_dna_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_execution_logs: {
        Row: {
          action_category: string
          agent_id: string | null
          company_id: string
          completed_at: string | null
          error: string | null
          id: string
          integration_id: string | null
          provider: string
          sanitized_input: Json
          started_at: string
          status: string
          tool_slug: string
          user_id: string
        }
        Insert: {
          action_category: string
          agent_id?: string | null
          company_id: string
          completed_at?: string | null
          error?: string | null
          id?: string
          integration_id?: string | null
          provider: string
          sanitized_input?: Json
          started_at?: string
          status?: string
          tool_slug: string
          user_id: string
        }
        Update: {
          action_category?: string
          agent_id?: string | null
          company_id?: string
          completed_at?: string | null
          error?: string | null
          id?: string
          integration_id?: string | null
          provider?: string
          sanitized_input?: Json
          started_at?: string
          status?: string
          tool_slug?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_execution_logs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_execution_logs_integration_id_fkey"
            columns: ["integration_id"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_execution_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
        ]
      }
      integration_opportunities: {
        Row: {
          activated_at: string | null
          activated_by: string | null
          company_id: string
          confidence: number
          created_at: string
          description: string
          dismissed_at: string | null
          dismissed_by: string | null
          estimated_manual_steps_removed: number
          id: string
          impacted_modules: string[]
          missing_capabilities: string[]
          reason: string
          required_capabilities: string[]
          status: string
          title: string
          type: string
        }
        Insert: {
          activated_at?: string | null
          activated_by?: string | null
          company_id: string
          confidence?: number
          created_at?: string
          description: string
          dismissed_at?: string | null
          dismissed_by?: string | null
          estimated_manual_steps_removed?: number
          id?: string
          impacted_modules?: string[]
          missing_capabilities?: string[]
          reason: string
          required_capabilities?: string[]
          status?: string
          title: string
          type: string
        }
        Update: {
          activated_at?: string | null
          activated_by?: string | null
          company_id?: string
          confidence?: number
          created_at?: string
          description?: string
          dismissed_at?: string | null
          dismissed_by?: string | null
          estimated_manual_steps_removed?: number
          id?: string
          impacted_modules?: string[]
          missing_capabilities?: string[]
          reason?: string
          required_capabilities?: string[]
          status?: string
          title?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_opportunities_activated_by_fkey"
            columns: ["activated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "integration_opportunities_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_opportunities_dismissed_by_fkey"
            columns: ["dismissed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
        ]
      }
      integrations: {
        Row: {
          account_label: string | null
          company_id: string
          composio_auth_config_id: string | null
          composio_connection_id: string | null
          connected_at: string | null
          connected_by: string | null
          created_at: string
          id: string
          last_sync_at: string | null
          metadata: Json
          provider: string
          scopes: string[] | null
          status: string
          updated_at: string
        }
        Insert: {
          account_label?: string | null
          company_id: string
          composio_auth_config_id?: string | null
          composio_connection_id?: string | null
          connected_at?: string | null
          connected_by?: string | null
          created_at?: string
          id?: string
          last_sync_at?: string | null
          metadata?: Json
          provider: string
          scopes?: string[] | null
          status?: string
          updated_at?: string
        }
        Update: {
          account_label?: string | null
          company_id?: string
          composio_auth_config_id?: string | null
          composio_connection_id?: string | null
          connected_at?: string | null
          connected_by?: string | null
          created_at?: string
          id?: string
          last_sync_at?: string | null
          metadata?: Json
          provider?: string
          scopes?: string[] | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      invitations: {
        Row: {
          accepted_at: string | null
          company_id: string
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by: string
          role: Database["public"]["Enums"]["app_role"]
          status: string
          token_hash: string
        }
        Insert: {
          accepted_at?: string | null
          company_id: string
          created_at?: string
          email: string
          expires_at: string
          id?: string
          invited_by: string
          role?: Database["public"]["Enums"]["app_role"]
          status?: string
          token_hash: string
        }
        Update: {
          accepted_at?: string | null
          company_id?: string
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          invited_by?: string
          role?: Database["public"]["Enums"]["app_role"]
          status?: string
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "invitations_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_checkouts: {
        Row: {
          account: string
          amount: number
          attempts: number
          claimed_until: string | null
          company_id: string
          created_at: string
          currency: string
          expires_at: string
          id: string
          invoice_id: string
          last_error: string | null
          origin: string
          session_id: string | null
          state: string
          updated_at: string
          url: string | null
        }
        Insert: {
          account: string
          amount: number
          attempts?: number
          claimed_until?: string | null
          company_id: string
          created_at?: string
          currency?: string
          expires_at: string
          id?: string
          invoice_id: string
          last_error?: string | null
          origin: string
          session_id?: string | null
          state?: string
          updated_at?: string
          url?: string | null
        }
        Update: {
          account?: string
          amount?: number
          attempts?: number
          claimed_until?: string | null
          company_id?: string
          created_at?: string
          currency?: string
          expires_at?: string
          id?: string
          invoice_id?: string
          last_error?: string | null
          origin?: string
          session_id?: string | null
          state?: string
          updated_at?: string
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoice_checkouts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_costs: {
        Row: {
          amount: number
          company_id: string
          invoice_id: string
          updated_at: string
          updated_by: string
        }
        Insert: {
          amount: number
          company_id: string
          invoice_id: string
          updated_at?: string
          updated_by: string
        }
        Update: {
          amount?: number
          company_id?: string
          invoice_id?: string
          updated_at?: string
          updated_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_costs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_costs_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: true
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_payment_references: {
        Row: {
          amount: number | null
          company_id: string
          consumed_at: string | null
          created_at: string
          created_by: string | null
          expires_at: string
          id: string
          invoice_id: string
          stripe_checkout_session_id: string | null
          token_hash: string
        }
        Insert: {
          amount?: number | null
          company_id: string
          consumed_at?: string | null
          created_at?: string
          created_by?: string | null
          expires_at: string
          id?: string
          invoice_id: string
          stripe_checkout_session_id?: string | null
          token_hash: string
        }
        Update: {
          amount?: number | null
          company_id?: string
          consumed_at?: string | null
          created_at?: string
          created_by?: string | null
          expires_at?: string
          id?: string
          invoice_id?: string
          stripe_checkout_session_id?: string | null
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_payment_references_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_payment_references_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          accounting_synced_at: string | null
          amount: number
          company_id: string
          created_at: string
          created_by: string
          currency: string
          customer_country: string | null
          customer_id: string
          customer_type: string | null
          dinero_voucher_guid: string | null
          due_date: string | null
          economic_invoice_number: number | null
          id: string
          invoice_number: string
          issued_at: string | null
          lines: Json | null
          notes: string | null
          paid_at: string | null
          payment_reference: string
          prices_include_vat: boolean | null
          quote_id: string | null
          status: Database["public"]["Enums"]["invoice_status"]
          subtotal: number | null
          updated_at: string
          vat_amount: number | null
          vat_note: string | null
          vat_rate: number | null
          vat_treatment: string | null
          version: number
          void_reason: string | null
          voided_at: string | null
          voided_by: string | null
        }
        Insert: {
          accounting_synced_at?: string | null
          amount: number
          company_id: string
          created_at?: string
          created_by: string
          currency?: string
          customer_country?: string | null
          customer_id: string
          customer_type?: string | null
          dinero_voucher_guid?: string | null
          due_date?: string | null
          economic_invoice_number?: number | null
          id?: string
          invoice_number: string
          issued_at?: string | null
          lines?: Json | null
          notes?: string | null
          paid_at?: string | null
          payment_reference?: string
          prices_include_vat?: boolean | null
          quote_id?: string | null
          status?: Database["public"]["Enums"]["invoice_status"]
          subtotal?: number | null
          updated_at?: string
          vat_amount?: number | null
          vat_note?: string | null
          vat_rate?: number | null
          vat_treatment?: string | null
          version?: number
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Update: {
          accounting_synced_at?: string | null
          amount?: number
          company_id?: string
          created_at?: string
          created_by?: string
          currency?: string
          customer_country?: string | null
          customer_id?: string
          customer_type?: string | null
          dinero_voucher_guid?: string | null
          due_date?: string | null
          economic_invoice_number?: number | null
          id?: string
          invoice_number?: string
          issued_at?: string | null
          lines?: Json | null
          notes?: string | null
          paid_at?: string | null
          payment_reference?: string
          prices_include_vat?: boolean | null
          quote_id?: string | null
          status?: Database["public"]["Enums"]["invoice_status"]
          subtotal?: number | null
          updated_at?: string
          vat_amount?: number | null
          vat_note?: string | null
          vat_rate?: number | null
          vat_treatment?: string | null
          version?: number
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoices_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_quote_id_fkey"
            columns: ["quote_id"]
            isOneToOne: false
            referencedRelation: "quotes"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_folders: {
        Row: {
          color: string | null
          company_id: string
          created_at: string
          created_by: string
          id: string
          name: string
          updated_at: string
        }
        Insert: {
          color?: string | null
          company_id: string
          created_at?: string
          created_by: string
          id?: string
          name: string
          updated_at?: string
        }
        Update: {
          color?: string | null
          company_id?: string
          created_at?: string
          created_by?: string
          id?: string
          name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_folders_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_gen_results: {
        Row: {
          active_status: string | null
          address: string | null
          business_email: string | null
          city: string | null
          company_id: string
          company_linkedin: string | null
          company_name: string | null
          contact_person_name: string | null
          contact_role: string | null
          country: string | null
          created_at: string
          description: string | null
          domain_confidence: number | null
          email_confidence: number | null
          email_status: string | null
          email_type: string | null
          employee_count: string | null
          google_maps_url: string | null
          id: string
          imported: boolean
          imported_lead_id: string | null
          industry: string | null
          lead_score: number | null
          linkedin_url: string | null
          metadata: Json | null
          phone: string | null
          rating: number | null
          registration_number: string | null
          review_count: number | null
          session_id: string
          social_links: Json | null
          source_list: string[] | null
          source_registry: string | null
          source_url: string | null
          technologies_detected: string[] | null
          website: string | null
        }
        Insert: {
          active_status?: string | null
          address?: string | null
          business_email?: string | null
          city?: string | null
          company_id: string
          company_linkedin?: string | null
          company_name?: string | null
          contact_person_name?: string | null
          contact_role?: string | null
          country?: string | null
          created_at?: string
          description?: string | null
          domain_confidence?: number | null
          email_confidence?: number | null
          email_status?: string | null
          email_type?: string | null
          employee_count?: string | null
          google_maps_url?: string | null
          id?: string
          imported?: boolean
          imported_lead_id?: string | null
          industry?: string | null
          lead_score?: number | null
          linkedin_url?: string | null
          metadata?: Json | null
          phone?: string | null
          rating?: number | null
          registration_number?: string | null
          review_count?: number | null
          session_id: string
          social_links?: Json | null
          source_list?: string[] | null
          source_registry?: string | null
          source_url?: string | null
          technologies_detected?: string[] | null
          website?: string | null
        }
        Update: {
          active_status?: string | null
          address?: string | null
          business_email?: string | null
          city?: string | null
          company_id?: string
          company_linkedin?: string | null
          company_name?: string | null
          contact_person_name?: string | null
          contact_role?: string | null
          country?: string | null
          created_at?: string
          description?: string | null
          domain_confidence?: number | null
          email_confidence?: number | null
          email_status?: string | null
          email_type?: string | null
          employee_count?: string | null
          google_maps_url?: string | null
          id?: string
          imported?: boolean
          imported_lead_id?: string | null
          industry?: string | null
          lead_score?: number | null
          linkedin_url?: string | null
          metadata?: Json | null
          phone?: string | null
          rating?: number | null
          registration_number?: string | null
          review_count?: number | null
          session_id?: string
          social_links?: Json | null
          source_list?: string[] | null
          source_registry?: string | null
          source_url?: string | null
          technologies_detected?: string[] | null
          website?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lead_gen_results_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_gen_results_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "lead_gen_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_gen_saved_searches: {
        Row: {
          company_id: string
          created_at: string
          filters: Json
          id: string
          name: string
          query: string
          user_id: string
        }
        Insert: {
          company_id: string
          created_at?: string
          filters?: Json
          id?: string
          name: string
          query: string
          user_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          filters?: Json
          id?: string
          name?: string
          query?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_gen_saved_searches_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_gen_sessions: {
        Row: {
          company_id: string
          completed_at: string | null
          created_at: string
          error_message: string | null
          filters: Json
          id: string
          progress: number
          progress_label: string | null
          query: string
          results_count: number
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          company_id: string
          completed_at?: string | null
          created_at?: string
          error_message?: string | null
          filters?: Json
          id?: string
          progress?: number
          progress_label?: string | null
          query: string
          results_count?: number
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          company_id?: string
          completed_at?: string | null
          created_at?: string
          error_message?: string | null
          filters?: Json
          id?: string
          progress?: number
          progress_label?: string | null
          query?: string
          results_count?: number
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_gen_sessions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_icp_scores: {
        Row: {
          budget_fit_score: number
          company_id: string
          company_size_score: number
          confidence_score: number
          icp_profile_id: string
          id: string
          industry_score: number
          lead_id: string
          location_score: number
          match_reasons: string[] | null
          pain_point_score: number
          recommended_action: string | null
          red_flags: string[] | null
          role_score: number
          scored_at: string
          service_fit_score: number
          tech_fit_score: number
          total_score: number
        }
        Insert: {
          budget_fit_score?: number
          company_id: string
          company_size_score?: number
          confidence_score?: number
          icp_profile_id: string
          id?: string
          industry_score?: number
          lead_id: string
          location_score?: number
          match_reasons?: string[] | null
          pain_point_score?: number
          recommended_action?: string | null
          red_flags?: string[] | null
          role_score?: number
          scored_at?: string
          service_fit_score?: number
          tech_fit_score?: number
          total_score?: number
        }
        Update: {
          budget_fit_score?: number
          company_id?: string
          company_size_score?: number
          confidence_score?: number
          icp_profile_id?: string
          id?: string
          industry_score?: number
          lead_id?: string
          location_score?: number
          match_reasons?: string[] | null
          pain_point_score?: number
          recommended_action?: string | null
          red_flags?: string[] | null
          role_score?: number
          scored_at?: string
          service_fit_score?: number
          tech_fit_score?: number
          total_score?: number
        }
        Relationships: [
          {
            foreignKeyName: "lead_icp_scores_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_icp_scores_icp_profile_id_fkey"
            columns: ["icp_profile_id"]
            isOneToOne: false
            referencedRelation: "icp_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_icp_scores_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          address: string | null
          ai_recommendation: string | null
          ai_recommendation_at: string | null
          city: string | null
          company_id: string
          company_name: string | null
          created_at: string
          created_by: string
          currency: string | null
          email: string
          folder_id: string | null
          id: string
          import_batch_id: string | null
          industry: string | null
          last_touched_at: string | null
          name: string
          next_followup_at: string | null
          notes: string | null
          owner_id: string | null
          phone: string | null
          score: number | null
          status: Database["public"]["Enums"]["lead_status"]
          tags: string[] | null
          updated_at: string
          value: number | null
        }
        Insert: {
          address?: string | null
          ai_recommendation?: string | null
          ai_recommendation_at?: string | null
          city?: string | null
          company_id: string
          company_name?: string | null
          created_at?: string
          created_by: string
          currency?: string | null
          email: string
          folder_id?: string | null
          id?: string
          import_batch_id?: string | null
          industry?: string | null
          last_touched_at?: string | null
          name: string
          next_followup_at?: string | null
          notes?: string | null
          owner_id?: string | null
          phone?: string | null
          score?: number | null
          status?: Database["public"]["Enums"]["lead_status"]
          tags?: string[] | null
          updated_at?: string
          value?: number | null
        }
        Update: {
          address?: string | null
          ai_recommendation?: string | null
          ai_recommendation_at?: string | null
          city?: string | null
          company_id?: string
          company_name?: string | null
          created_at?: string
          created_by?: string
          currency?: string | null
          email?: string
          folder_id?: string | null
          id?: string
          import_batch_id?: string | null
          industry?: string | null
          last_touched_at?: string | null
          name?: string
          next_followup_at?: string | null
          notes?: string | null
          owner_id?: string | null
          phone?: string | null
          score?: number | null
          status?: Database["public"]["Enums"]["lead_status"]
          tags?: string[] | null
          updated_at?: string
          value?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "leads_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "lead_folders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
        ]
      }
      leave_requests: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          company_id: string
          created_at: string
          employee_profile_id: string
          end_date: string
          id: string
          reason: string | null
          start_date: string
          status: Database["public"]["Enums"]["leave_status"]
          type: Database["public"]["Enums"]["leave_type"]
          updated_at: string
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          company_id: string
          created_at?: string
          employee_profile_id: string
          end_date: string
          id?: string
          reason?: string | null
          start_date: string
          status?: Database["public"]["Enums"]["leave_status"]
          type: Database["public"]["Enums"]["leave_type"]
          updated_at?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          company_id?: string
          created_at?: string
          employee_profile_id?: string
          end_date?: string
          id?: string
          reason?: string | null
          start_date?: string
          status?: Database["public"]["Enums"]["leave_status"]
          type?: Database["public"]["Enums"]["leave_type"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "leave_requests_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leave_requests_employee_profile_id_fkey"
            columns: ["employee_profile_id"]
            isOneToOne: false
            referencedRelation: "employee_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      linkedin_outreach: {
        Row: {
          company_id: string
          company_name: string | null
          connected_at: string | null
          connection_note: string | null
          contact_name: string | null
          contact_role: string | null
          created_at: string
          created_by: string | null
          customer_id: string | null
          followup_message: string | null
          id: string
          lead_gen_result_id: string | null
          linkedin_url: string
          notes: string | null
          replied_at: string | null
          sent_at: string | null
          status: string
          updated_at: string
        }
        Insert: {
          company_id: string
          company_name?: string | null
          connected_at?: string | null
          connection_note?: string | null
          contact_name?: string | null
          contact_role?: string | null
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          followup_message?: string | null
          id?: string
          lead_gen_result_id?: string | null
          linkedin_url: string
          notes?: string | null
          replied_at?: string | null
          sent_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          company_id?: string
          company_name?: string | null
          connected_at?: string | null
          connection_note?: string | null
          contact_name?: string | null
          contact_role?: string | null
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          followup_message?: string | null
          id?: string
          lead_gen_result_id?: string | null
          linkedin_url?: string
          notes?: string | null
          replied_at?: string | null
          sent_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "linkedin_outreach_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "linkedin_outreach_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "linkedin_outreach_lead_gen_result_id_fkey"
            columns: ["lead_gen_result_id"]
            isOneToOne: false
            referencedRelation: "lead_gen_results"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_tokens: {
        Row: {
          company_id: string
          created_at: string
          id: string
          last_used_at: string | null
          name: string
          revoked_at: string | null
          scopes: string[]
          token_hash: string
          token_prefix: string
          user_id: string
        }
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          last_used_at?: string | null
          name?: string
          revoked_at?: string | null
          scopes?: string[]
          token_hash: string
          token_prefix: string
          user_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          last_used_at?: string | null
          name?: string
          revoked_at?: string | null
          scopes?: string[]
          token_hash?: string
          token_prefix?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_tokens_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      meetings: {
        Row: {
          attendee_email: string | null
          attendee_name: string | null
          booked_by: string
          cancel_reason: string | null
          company_id: string
          created_at: string
          customer_id: string
          ends_at: string
          external_event_id: string | null
          id: string
          idempotency_key: string
          journey_id: string | null
          location: string | null
          outcome_notes: string | null
          provider: string
          purpose: string
          rescheduled_from: string | null
          starts_at: string
          status: string
          sync_status: string
          timezone: string
          updated_at: string
        }
        Insert: {
          attendee_email?: string | null
          attendee_name?: string | null
          booked_by: string
          cancel_reason?: string | null
          company_id: string
          created_at?: string
          customer_id: string
          ends_at: string
          external_event_id?: string | null
          id?: string
          idempotency_key: string
          journey_id?: string | null
          location?: string | null
          outcome_notes?: string | null
          provider?: string
          purpose: string
          rescheduled_from?: string | null
          starts_at: string
          status?: string
          sync_status?: string
          timezone: string
          updated_at?: string
        }
        Update: {
          attendee_email?: string | null
          attendee_name?: string | null
          booked_by?: string
          cancel_reason?: string | null
          company_id?: string
          created_at?: string
          customer_id?: string
          ends_at?: string
          external_event_id?: string | null
          id?: string
          idempotency_key?: string
          journey_id?: string | null
          location?: string | null
          outcome_notes?: string | null
          provider?: string
          purpose?: string
          rescheduled_from?: string | null
          starts_at?: string
          status?: string
          sync_status?: string
          timezone?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "meetings_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meetings_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meetings_journey_id_fkey"
            columns: ["journey_id"]
            isOneToOne: false
            referencedRelation: "sales_journeys"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meetings_rescheduled_from_fkey"
            columns: ["rescheduled_from"]
            isOneToOne: false
            referencedRelation: "meetings"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          company_id: string
          content: string
          created_at: string
          id: string
          read: boolean | null
          receiver_id: string
          sender_id: string
        }
        Insert: {
          company_id: string
          content: string
          created_at?: string
          id?: string
          read?: boolean | null
          receiver_id: string
          sender_id: string
        }
        Update: {
          company_id?: string
          content?: string
          created_at?: string
          id?: string
          read?: boolean | null
          receiver_id?: string
          sender_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_ad_accounts: {
        Row: {
          account_id: string
          account_name: string | null
          account_status: number | null
          business_id: string | null
          business_name: string | null
          company_id: string
          created_at: string
          currency: string | null
          id: string
          meta_connection_id: string
        }
        Insert: {
          account_id: string
          account_name?: string | null
          account_status?: number | null
          business_id?: string | null
          business_name?: string | null
          company_id: string
          created_at?: string
          currency?: string | null
          id?: string
          meta_connection_id: string
        }
        Update: {
          account_id?: string
          account_name?: string | null
          account_status?: number | null
          business_id?: string | null
          business_name?: string | null
          company_id?: string
          created_at?: string
          currency?: string | null
          id?: string
          meta_connection_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_ad_accounts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_ad_accounts_meta_connection_id_fkey"
            columns: ["meta_connection_id"]
            isOneToOne: false
            referencedRelation: "meta_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_ad_sets: {
        Row: {
          ad_account_id: string
          campaign_id: string | null
          company_id: string
          daily_budget: number | null
          effective_status: string | null
          id: string
          lifetime_budget: number | null
          meta_ad_set_id: string
          meta_campaign_id: string
          name: string
          optimization_goal: string | null
          raw: Json
          status: string | null
          synced_at: string
          targeting: Json | null
        }
        Insert: {
          ad_account_id: string
          campaign_id?: string | null
          company_id: string
          daily_budget?: number | null
          effective_status?: string | null
          id?: string
          lifetime_budget?: number | null
          meta_ad_set_id: string
          meta_campaign_id: string
          name: string
          optimization_goal?: string | null
          raw?: Json
          status?: string | null
          synced_at?: string
          targeting?: Json | null
        }
        Update: {
          ad_account_id?: string
          campaign_id?: string | null
          company_id?: string
          daily_budget?: number | null
          effective_status?: string | null
          id?: string
          lifetime_budget?: number | null
          meta_ad_set_id?: string
          meta_campaign_id?: string
          name?: string
          optimization_goal?: string | null
          raw?: Json
          status?: string | null
          synced_at?: string
          targeting?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "meta_ad_sets_ad_account_id_fkey"
            columns: ["ad_account_id"]
            isOneToOne: false
            referencedRelation: "meta_ad_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_ad_sets_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "meta_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_ad_sets_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_ads: {
        Row: {
          ad_account_id: string
          ad_set_id: string | null
          campaign_id: string | null
          company_id: string
          creative_id: string | null
          effective_status: string | null
          id: string
          meta_ad_id: string
          meta_ad_set_id: string | null
          meta_campaign_id: string | null
          meta_creative_id: string | null
          name: string
          raw: Json
          status: string | null
          synced_at: string
        }
        Insert: {
          ad_account_id: string
          ad_set_id?: string | null
          campaign_id?: string | null
          company_id: string
          creative_id?: string | null
          effective_status?: string | null
          id?: string
          meta_ad_id: string
          meta_ad_set_id?: string | null
          meta_campaign_id?: string | null
          meta_creative_id?: string | null
          name: string
          raw?: Json
          status?: string | null
          synced_at?: string
        }
        Update: {
          ad_account_id?: string
          ad_set_id?: string | null
          campaign_id?: string | null
          company_id?: string
          creative_id?: string | null
          effective_status?: string | null
          id?: string
          meta_ad_id?: string
          meta_ad_set_id?: string | null
          meta_campaign_id?: string | null
          meta_creative_id?: string | null
          name?: string
          raw?: Json
          status?: string | null
          synced_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_ads_ad_account_id_fkey"
            columns: ["ad_account_id"]
            isOneToOne: false
            referencedRelation: "meta_ad_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_ads_ad_set_id_fkey"
            columns: ["ad_set_id"]
            isOneToOne: false
            referencedRelation: "meta_ad_sets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_ads_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "meta_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_ads_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_ads_creative_id_fkey"
            columns: ["creative_id"]
            isOneToOne: false
            referencedRelation: "meta_creatives"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_campaign_publish_jobs: {
        Row: {
          company_id: string
          completed_at: string | null
          created_at: string
          created_by: string | null
          error: string | null
          id: string
          idempotency_key: string
          request_payload: Json
          result: Json | null
          status: string
        }
        Insert: {
          company_id: string
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          error?: string | null
          id?: string
          idempotency_key: string
          request_payload: Json
          result?: Json | null
          status?: string
        }
        Update: {
          company_id?: string
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          error?: string | null
          id?: string
          idempotency_key?: string
          request_payload?: Json
          result?: Json | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_campaign_publish_jobs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_campaigns: {
        Row: {
          ad_account_id: string
          company_id: string
          daily_budget: number | null
          effective_status: string | null
          id: string
          lifetime_budget: number | null
          meta_campaign_id: string
          name: string
          objective: string | null
          raw: Json
          start_time: string | null
          status: string | null
          stop_time: string | null
          synced_at: string
        }
        Insert: {
          ad_account_id: string
          company_id: string
          daily_budget?: number | null
          effective_status?: string | null
          id?: string
          lifetime_budget?: number | null
          meta_campaign_id: string
          name: string
          objective?: string | null
          raw?: Json
          start_time?: string | null
          status?: string | null
          stop_time?: string | null
          synced_at?: string
        }
        Update: {
          ad_account_id?: string
          company_id?: string
          daily_budget?: number | null
          effective_status?: string | null
          id?: string
          lifetime_budget?: number | null
          meta_campaign_id?: string
          name?: string
          objective?: string | null
          raw?: Json
          start_time?: string | null
          status?: string | null
          stop_time?: string | null
          synced_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_campaigns_ad_account_id_fkey"
            columns: ["ad_account_id"]
            isOneToOne: false
            referencedRelation: "meta_ad_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_campaigns_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_capi_outbox: {
        Row: {
          attempts: number
          company_id: string
          event_name: string
          id: string
          last_error: string | null
          lead_id: string
          lease_owner: string | null
          lease_until: string | null
          meta_lead_id: string
          next_attempt_at: string
          occurred_at: string
          sent_at: string | null
          status: string
          trace_id: string | null
        }
        Insert: {
          attempts?: number
          company_id: string
          event_name: string
          id?: string
          last_error?: string | null
          lead_id: string
          lease_owner?: string | null
          lease_until?: string | null
          meta_lead_id: string
          next_attempt_at?: string
          occurred_at?: string
          sent_at?: string | null
          status?: string
          trace_id?: string | null
        }
        Update: {
          attempts?: number
          company_id?: string
          event_name?: string
          id?: string
          last_error?: string | null
          lead_id?: string
          lease_owner?: string | null
          lease_until?: string | null
          meta_lead_id?: string
          next_attempt_at?: string
          occurred_at?: string
          sent_at?: string | null
          status?: string
          trace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "meta_capi_outbox_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_capi_outbox_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_capi_settings: {
        Row: {
          company_id: string
          consent_at: string
          consent_by: string
          consent_version: string
          dataset_id: string
          enabled: boolean
          last_sent_at: string | null
          paused_reason: string | null
          token_ciphertext: string
          token_iv: string
          updated_at: string
        }
        Insert: {
          company_id: string
          consent_at?: string
          consent_by: string
          consent_version: string
          dataset_id: string
          enabled?: boolean
          last_sent_at?: string | null
          paused_reason?: string | null
          token_ciphertext: string
          token_iv: string
          updated_at?: string
        }
        Update: {
          company_id?: string
          consent_at?: string
          consent_by?: string
          consent_version?: string
          dataset_id?: string
          enabled?: boolean
          last_sent_at?: string | null
          paused_reason?: string | null
          token_ciphertext?: string
          token_iv?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_capi_settings_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_connections: {
        Row: {
          access_token: string | null
          access_token_ciphertext: string | null
          company_id: string
          connected_at: string
          created_at: string
          disconnected_at: string | null
          granted_scopes: string[] | null
          id: string
          last_sync_at: string | null
          meta_user_id: string | null
          meta_user_name: string | null
          status: string
          sync_error: string | null
          sync_status: string
          token_expires_at: string | null
          token_iv: string | null
          token_key_version: number
          token_refreshed_at: string | null
          updated_at: string
        }
        Insert: {
          access_token?: string | null
          access_token_ciphertext?: string | null
          company_id: string
          connected_at?: string
          created_at?: string
          disconnected_at?: string | null
          granted_scopes?: string[] | null
          id?: string
          last_sync_at?: string | null
          meta_user_id?: string | null
          meta_user_name?: string | null
          status?: string
          sync_error?: string | null
          sync_status?: string
          token_expires_at?: string | null
          token_iv?: string | null
          token_key_version?: number
          token_refreshed_at?: string | null
          updated_at?: string
        }
        Update: {
          access_token?: string | null
          access_token_ciphertext?: string | null
          company_id?: string
          connected_at?: string
          created_at?: string
          disconnected_at?: string | null
          granted_scopes?: string[] | null
          id?: string
          last_sync_at?: string | null
          meta_user_id?: string | null
          meta_user_name?: string | null
          status?: string
          sync_error?: string | null
          sync_status?: string
          token_expires_at?: string | null
          token_iv?: string | null
          token_key_version?: number
          token_refreshed_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_connections_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_creatives: {
        Row: {
          ad_account_id: string
          body: string | null
          company_id: string
          id: string
          image_url: string | null
          meta_creative_id: string
          name: string | null
          object_story_spec: Json | null
          raw: Json
          synced_at: string
          thumbnail_url: string | null
          title: string | null
        }
        Insert: {
          ad_account_id: string
          body?: string | null
          company_id: string
          id?: string
          image_url?: string | null
          meta_creative_id: string
          name?: string | null
          object_story_spec?: Json | null
          raw?: Json
          synced_at?: string
          thumbnail_url?: string | null
          title?: string | null
        }
        Update: {
          ad_account_id?: string
          body?: string | null
          company_id?: string
          id?: string
          image_url?: string | null
          meta_creative_id?: string
          name?: string | null
          object_story_spec?: Json | null
          raw?: Json
          synced_at?: string
          thumbnail_url?: string | null
          title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "meta_creatives_ad_account_id_fkey"
            columns: ["ad_account_id"]
            isOneToOne: false
            referencedRelation: "meta_ad_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_creatives_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_daily_insights: {
        Row: {
          actions: Json
          ad_account_id: string
          ad_id: string | null
          adset_id: string | null
          campaign_id: string | null
          clicks: number
          company_id: string
          conversions: number
          cpc: number
          cpm: number
          ctr: number
          external_object_id: string
          id: string
          impressions: number
          insight_date: string
          level: string
          raw: Json
          reach: number
          spend: number
          synced_at: string
        }
        Insert: {
          actions?: Json
          ad_account_id: string
          ad_id?: string | null
          adset_id?: string | null
          campaign_id?: string | null
          clicks?: number
          company_id: string
          conversions?: number
          cpc?: number
          cpm?: number
          ctr?: number
          external_object_id: string
          id?: string
          impressions?: number
          insight_date: string
          level: string
          raw?: Json
          reach?: number
          spend?: number
          synced_at?: string
        }
        Update: {
          actions?: Json
          ad_account_id?: string
          ad_id?: string | null
          adset_id?: string | null
          campaign_id?: string | null
          clicks?: number
          company_id?: string
          conversions?: number
          cpc?: number
          cpm?: number
          ctr?: number
          external_object_id?: string
          id?: string
          impressions?: number
          insight_date?: string
          level?: string
          raw?: Json
          reach?: number
          spend?: number
          synced_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_daily_insights_ad_account_id_fkey"
            columns: ["ad_account_id"]
            isOneToOne: false
            referencedRelation: "meta_ad_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_daily_insights_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_followup_settings: {
        Row: {
          booking_url: string
          company_id: string
          email_body: string
          email_enabled: boolean
          email_subject: string
          enabled: boolean
          salesperson_id: string | null
          service_only_by: string | null
          sms_body: string
          sms_enabled: boolean
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          booking_url?: string
          company_id: string
          email_body?: string
          email_enabled?: boolean
          email_subject?: string
          enabled?: boolean
          salesperson_id?: string | null
          service_only_by?: string | null
          sms_body?: string
          sms_enabled?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          booking_url?: string
          company_id?: string
          email_body?: string
          email_enabled?: boolean
          email_subject?: string
          enabled?: boolean
          salesperson_id?: string | null
          service_only_by?: string | null
          sms_body?: string
          sms_enabled?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "meta_followup_settings_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_followups: {
        Row: {
          address: string
          attempts: number
          channel: string
          claimed_at: string | null
          company_id: string
          created_at: string
          customer_id: string
          id: string
          lead_at: string
          meta_lead_id: string
          name: string | null
          next_attempt_at: string
          provider_id: string | null
          reason: string | null
          sent_at: string | null
          status: string
        }
        Insert: {
          address: string
          attempts?: number
          channel: string
          claimed_at?: string | null
          company_id: string
          created_at?: string
          customer_id: string
          id?: string
          lead_at: string
          meta_lead_id: string
          name?: string | null
          next_attempt_at?: string
          provider_id?: string | null
          reason?: string | null
          sent_at?: string | null
          status?: string
        }
        Update: {
          address?: string
          attempts?: number
          channel?: string
          claimed_at?: string | null
          company_id?: string
          created_at?: string
          customer_id?: string
          id?: string
          lead_at?: string
          meta_lead_id?: string
          name?: string | null
          next_attempt_at?: string
          provider_id?: string | null
          reason?: string | null
          sent_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_followups_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_followups_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_leadgen_events: {
        Row: {
          company_id: string | null
          customer_id: string | null
          error: string | null
          id: string
          meta_ad_id: string | null
          meta_adset_id: string | null
          meta_campaign_id: string | null
          meta_form_id: string | null
          meta_leadgen_id: string
          meta_page_id: string
          processed_at: string | null
          raw: Json
          received_at: string
          status: string
        }
        Insert: {
          company_id?: string | null
          customer_id?: string | null
          error?: string | null
          id?: string
          meta_ad_id?: string | null
          meta_adset_id?: string | null
          meta_campaign_id?: string | null
          meta_form_id?: string | null
          meta_leadgen_id: string
          meta_page_id: string
          processed_at?: string | null
          raw?: Json
          received_at?: string
          status?: string
        }
        Update: {
          company_id?: string | null
          customer_id?: string | null
          error?: string | null
          id?: string
          meta_ad_id?: string | null
          meta_adset_id?: string | null
          meta_campaign_id?: string | null
          meta_form_id?: string | null
          meta_leadgen_id?: string
          meta_page_id?: string
          processed_at?: string | null
          raw?: Json
          received_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_leadgen_events_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_leadgen_events_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_pages: {
        Row: {
          company_id: string
          created_at: string
          id: string
          leadgen_subscribed: boolean
          leadgen_subscribed_at: string | null
          meta_connection_id: string
          page_access_token_ciphertext: string | null
          page_id: string
          page_name: string | null
          page_token_iv: string | null
          updated_at: string
        }
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          leadgen_subscribed?: boolean
          leadgen_subscribed_at?: string | null
          meta_connection_id: string
          page_access_token_ciphertext?: string | null
          page_id: string
          page_name?: string | null
          page_token_iv?: string | null
          updated_at?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          leadgen_subscribed?: boolean
          leadgen_subscribed_at?: string | null
          meta_connection_id?: string
          page_access_token_ciphertext?: string | null
          page_id?: string
          page_name?: string | null
          page_token_iv?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_pages_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_pages_meta_connection_id_fkey"
            columns: ["meta_connection_id"]
            isOneToOne: false
            referencedRelation: "meta_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_sync_jobs: {
        Row: {
          company_id: string
          completed_at: string | null
          created_at: string
          cursor_state: Json
          error_code: string | null
          error_message: string | null
          id: string
          records_synced: number
          requested_by: string | null
          retry_after: string | null
          started_at: string | null
          status: string
        }
        Insert: {
          company_id: string
          completed_at?: string | null
          created_at?: string
          cursor_state?: Json
          error_code?: string | null
          error_message?: string | null
          id?: string
          records_synced?: number
          requested_by?: string | null
          retry_after?: string | null
          started_at?: string | null
          status?: string
        }
        Update: {
          company_id?: string
          completed_at?: string | null
          created_at?: string
          cursor_state?: Json
          error_code?: string | null
          error_message?: string | null
          id?: string
          records_synced?: number
          requested_by?: string | null
          retry_after?: string | null
          started_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_sync_jobs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_webhook_sources: {
        Row: {
          ad_account_id: string | null
          company_id: string
          created_at: string
          id: string
          meta_connection_id: string
          page_id: string
        }
        Insert: {
          ad_account_id?: string | null
          company_id: string
          created_at?: string
          id?: string
          meta_connection_id: string
          page_id: string
        }
        Update: {
          ad_account_id?: string | null
          company_id?: string
          created_at?: string
          id?: string
          meta_connection_id?: string
          page_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_webhook_sources_ad_account_id_fkey"
            columns: ["ad_account_id"]
            isOneToOne: false
            referencedRelation: "meta_ad_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_webhook_sources_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_webhook_sources_meta_connection_id_fkey"
            columns: ["meta_connection_id"]
            isOneToOne: false
            referencedRelation: "meta_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      mission_lead_candidates: {
        Row: {
          company_id: string
          country: string | null
          created_at: string
          customer_id: string | null
          dedupe_key: string
          evidence: Json
          id: string
          mission_id: string
          name: string
          outcome: string
          qualified: boolean
          reasons: string[]
          score: number
          source: string
          source_ref: string
          website: string | null
        }
        Insert: {
          company_id: string
          country?: string | null
          created_at?: string
          customer_id?: string | null
          dedupe_key: string
          evidence: Json
          id?: string
          mission_id: string
          name: string
          outcome: string
          qualified?: boolean
          reasons?: string[]
          score?: number
          source: string
          source_ref: string
          website?: string | null
        }
        Update: {
          company_id?: string
          country?: string | null
          created_at?: string
          customer_id?: string | null
          dedupe_key?: string
          evidence?: Json
          id?: string
          mission_id?: string
          name?: string
          outcome?: string
          qualified?: boolean
          reasons?: string[]
          score?: number
          source?: string
          source_ref?: string
          website?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mission_lead_candidates_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mission_lead_candidates_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mission_lead_candidates_mission_id_fkey"
            columns: ["mission_id"]
            isOneToOne: false
            referencedRelation: "growth_missions"
            referencedColumns: ["id"]
          },
        ]
      }
      module_restrictions: {
        Row: {
          company_id: string
          created_at: string
          created_by: string
          id: string
          module: string
          user_id: string
        }
        Insert: {
          company_id: string
          created_at?: string
          created_by: string
          id?: string
          module: string
          user_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string
          id?: string
          module?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "module_restrictions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          company_id: string
          created_at: string
          id: string
          link: string | null
          message: string | null
          read: boolean | null
          title: string
          type: string
          user_id: string
        }
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          link?: string | null
          message?: string | null
          read?: boolean | null
          title: string
          type: string
          user_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          link?: string | null
          message?: string | null
          read?: boolean | null
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      oauth_states: {
        Row: {
          company_id: string
          consumed_at: string | null
          created_at: string
          created_by: string | null
          expires_at: string
          id: string
          metadata: Json | null
          provider: string
        }
        Insert: {
          company_id: string
          consumed_at?: string | null
          created_at?: string
          created_by?: string | null
          expires_at: string
          id?: string
          metadata?: Json | null
          provider: string
        }
        Update: {
          company_id?: string
          consumed_at?: string | null
          created_at?: string
          created_by?: string | null
          expires_at?: string
          id?: string
          metadata?: Json | null
          provider?: string
        }
        Relationships: [
          {
            foreignKeyName: "oauth_states_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      onboarding_runs: {
        Row: {
          company_id: string
          completed_at: string | null
          customer_id: string | null
          deal_id: string
          error: string | null
          id: string
          started_at: string
          status: string
          template_id: string | null
        }
        Insert: {
          company_id: string
          completed_at?: string | null
          customer_id?: string | null
          deal_id: string
          error?: string | null
          id?: string
          started_at?: string
          status?: string
          template_id?: string | null
        }
        Update: {
          company_id?: string
          completed_at?: string | null
          customer_id?: string | null
          deal_id?: string
          error?: string | null
          id?: string
          started_at?: string
          status?: string
          template_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "onboarding_runs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "onboarding_runs_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "onboarding_runs_deal_id_fkey"
            columns: ["deal_id"]
            isOneToOne: true
            referencedRelation: "deals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "onboarding_runs_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "onboarding_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      onboarding_templates: {
        Row: {
          company_id: string | null
          created_at: string
          id: string
          is_default: boolean
          name: string
          tasks: Json
          updated_at: string
        }
        Insert: {
          company_id?: string | null
          created_at?: string
          id?: string
          is_default?: boolean
          name?: string
          tasks?: Json
          updated_at?: string
        }
        Update: {
          company_id?: string | null
          created_at?: string
          id?: string
          is_default?: boolean
          name?: string
          tasks?: Json
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "onboarding_templates_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_merchant_accounts: {
        Row: {
          charges_enabled: boolean
          company_id: string
          connected_at: string
          connected_by: string | null
          details_submitted: boolean
          last_event_id: string | null
          provider: string
          status: string
          stripe_account_id: string
          updated_at: string
          verified_at: string | null
        }
        Insert: {
          charges_enabled?: boolean
          company_id: string
          connected_at?: string
          connected_by?: string | null
          details_submitted?: boolean
          last_event_id?: string | null
          provider?: string
          status?: string
          stripe_account_id: string
          updated_at?: string
          verified_at?: string | null
        }
        Update: {
          charges_enabled?: boolean
          company_id?: string
          connected_at?: string
          connected_by?: string | null
          details_submitted?: boolean
          last_event_id?: string | null
          provider?: string
          status?: string
          stripe_account_id?: string
          updated_at?: string
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payment_merchant_accounts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount: number
          company_id: string
          created_at: string
          created_by: string | null
          external_reference: string | null
          id: string
          idempotency_key: string | null
          invoice_id: string
          metadata: Json
          paid_at: string | null
          payment_method: string | null
          reversal_reason: string | null
          reversed_at: string | null
          status: Database["public"]["Enums"]["payment_status"]
          updated_at: string
        }
        Insert: {
          amount: number
          company_id: string
          created_at?: string
          created_by?: string | null
          external_reference?: string | null
          id?: string
          idempotency_key?: string | null
          invoice_id: string
          metadata?: Json
          paid_at?: string | null
          payment_method?: string | null
          reversal_reason?: string | null
          reversed_at?: string | null
          status?: Database["public"]["Enums"]["payment_status"]
          updated_at?: string
        }
        Update: {
          amount?: number
          company_id?: string
          created_at?: string
          created_by?: string | null
          external_reference?: string | null
          id?: string
          idempotency_key?: string | null
          invoice_id?: string
          metadata?: Json
          paid_at?: string | null
          payment_method?: string | null
          reversal_reason?: string | null
          reversed_at?: string | null
          status?: Database["public"]["Enums"]["payment_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      payroll: {
        Row: {
          base_salary: number
          bonus: number | null
          company_id: string
          created_at: string
          created_by: string
          deductions: number | null
          employee_profile_id: string
          id: string
          net_salary: number
          paid_at: string | null
          period: string
          status: string | null
        }
        Insert: {
          base_salary: number
          bonus?: number | null
          company_id: string
          created_at?: string
          created_by: string
          deductions?: number | null
          employee_profile_id: string
          id?: string
          net_salary: number
          paid_at?: string | null
          period: string
          status?: string | null
        }
        Update: {
          base_salary?: number
          bonus?: number | null
          company_id?: string
          created_at?: string
          created_by?: string
          deductions?: number | null
          employee_profile_id?: string
          id?: string
          net_salary?: number
          paid_at?: string | null
          period?: string
          status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payroll_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payroll_employee_profile_id_fkey"
            columns: ["employee_profile_id"]
            isOneToOne: false
            referencedRelation: "employee_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      phone_call_commands: {
        Row: {
          acknowledged_at: string | null
          company_id: string
          connected_at: string | null
          created_at: string
          delivered_at: string | null
          device_id: string
          display_name: string | null
          ended_at: string | null
          expires_at: string
          failure_code: string | null
          failure_message: string | null
          id: string
          idempotency_key: string
          lead_id: string | null
          metadata: Json
          normalized_phone: string
          phone_number: string
          requires_confirmation: boolean
          started_at: string | null
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          acknowledged_at?: string | null
          company_id: string
          connected_at?: string | null
          created_at?: string
          delivered_at?: string | null
          device_id: string
          display_name?: string | null
          ended_at?: string | null
          expires_at?: string
          failure_code?: string | null
          failure_message?: string | null
          id?: string
          idempotency_key: string
          lead_id?: string | null
          metadata?: Json
          normalized_phone: string
          phone_number: string
          requires_confirmation?: boolean
          started_at?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          acknowledged_at?: string | null
          company_id?: string
          connected_at?: string | null
          created_at?: string
          delivered_at?: string | null
          device_id?: string
          display_name?: string | null
          ended_at?: string | null
          expires_at?: string
          failure_code?: string | null
          failure_message?: string | null
          id?: string
          idempotency_key?: string
          lead_id?: string | null
          metadata?: Json
          normalized_phone?: string
          phone_number?: string
          requires_confirmation?: boolean
          started_at?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "phone_call_commands_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "phone_call_commands_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "phone_devices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "phone_call_commands_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      phone_call_events: {
        Row: {
          command_id: string
          company_id: string
          created_at: string
          device_id: string
          event_id: string
          event_type: string
          id: string
          occurred_at: string
          payload: Json
        }
        Insert: {
          command_id: string
          company_id: string
          created_at?: string
          device_id: string
          event_id: string
          event_type: string
          id?: string
          occurred_at?: string
          payload?: Json
        }
        Update: {
          command_id?: string
          company_id?: string
          created_at?: string
          device_id?: string
          event_id?: string
          event_type?: string
          id?: string
          occurred_at?: string
          payload?: Json
        }
        Relationships: [
          {
            foreignKeyName: "phone_call_events_command_id_fkey"
            columns: ["command_id"]
            isOneToOne: false
            referencedRelation: "phone_call_commands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "phone_call_events_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "phone_call_events_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "phone_devices"
            referencedColumns: ["id"]
          },
        ]
      }
      phone_devices: {
        Row: {
          app_version: string | null
          capabilities: Json
          company_id: string
          created_at: string
          device_token_hash: string
          display_name: string
          id: string
          last_heartbeat_at: string | null
          last_seen_at: string | null
          os_version: string | null
          paired_at: string
          platform: string
          revoked_at: string | null
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          app_version?: string | null
          capabilities?: Json
          company_id: string
          created_at?: string
          device_token_hash: string
          display_name: string
          id?: string
          last_heartbeat_at?: string | null
          last_seen_at?: string | null
          os_version?: string | null
          paired_at?: string
          platform: string
          revoked_at?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          app_version?: string | null
          capabilities?: Json
          company_id?: string
          created_at?: string
          device_token_hash?: string
          display_name?: string
          id?: string
          last_heartbeat_at?: string | null
          last_seen_at?: string | null
          os_version?: string | null
          paired_at?: string
          platform?: string
          revoked_at?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "phone_devices_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      phone_identities: {
        Row: {
          company_id: string
          created_at: string
          id: string
          last_otp_sent_at: string | null
          normalized_number: string
          otp_attempts: number
          otp_code_hash: string | null
          otp_expires_at: string | null
          otp_send_count: number
          phone_number: string
          updated_at: string
          user_id: string
          verification_status: string
          verified_at: string | null
        }
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          last_otp_sent_at?: string | null
          normalized_number: string
          otp_attempts?: number
          otp_code_hash?: string | null
          otp_expires_at?: string | null
          otp_send_count?: number
          phone_number: string
          updated_at?: string
          user_id: string
          verification_status?: string
          verified_at?: string | null
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          last_otp_sent_at?: string | null
          normalized_number?: string
          otp_attempts?: number
          otp_code_hash?: string | null
          otp_expires_at?: string | null
          otp_send_count?: number
          phone_number?: string
          updated_at?: string
          user_id?: string
          verification_status?: string
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "phone_identities_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "phone_identities_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
        ]
      }
      phone_pairing_rate_limits: {
        Row: {
          attempts: number
          key_hash: string
          updated_at: string
          window_started_at: string
        }
        Insert: {
          attempts?: number
          key_hash: string
          updated_at?: string
          window_started_at?: string
        }
        Update: {
          attempts?: number
          key_hash?: string
          updated_at?: string
          window_started_at?: string
        }
        Relationships: []
      }
      phone_pairing_sessions: {
        Row: {
          attempts: number
          claimed_at: string | null
          company_id: string
          created_at: string
          device_id: string | null
          expires_at: string
          id: string
          pairing_secret_hash: string
          short_code_hash: string
          user_id: string
        }
        Insert: {
          attempts?: number
          claimed_at?: string | null
          company_id: string
          created_at?: string
          device_id?: string | null
          expires_at: string
          id?: string
          pairing_secret_hash: string
          short_code_hash: string
          user_id: string
        }
        Update: {
          attempts?: number
          claimed_at?: string | null
          company_id?: string
          created_at?: string
          device_id?: string | null
          expires_at?: string
          id?: string
          pairing_secret_hash?: string
          short_code_hash?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "phone_pairing_sessions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "phone_pairing_sessions_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "phone_devices"
            referencedColumns: ["id"]
          },
        ]
      }
      phone_provisions: {
        Row: {
          company_id: string
          created_at: string | null
          id: string
          phone_number: string
          twilio_sid: string | null
        }
        Insert: {
          company_id: string
          created_at?: string | null
          id?: string
          phone_number: string
          twilio_sid?: string | null
        }
        Update: {
          company_id?: string
          created_at?: string | null
          id?: string
          phone_number?: string
          twilio_sid?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "phone_provisions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      phone_purchases: {
        Row: {
          company_id: string
          created_at: string
          id: string
          phone_number: string | null
          requested_by: string | null
          status: string
          twilio_sid: string | null
        }
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          phone_number?: string | null
          requested_by?: string | null
          status?: string
          twilio_sid?: string | null
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          phone_number?: string | null
          requested_by?: string | null
          status?: string
          twilio_sid?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "phone_purchases_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      pipeline_stages: {
        Row: {
          color: string | null
          company_id: string
          created_at: string
          id: string
          name: string
          order_index: number
        }
        Insert: {
          color?: string | null
          company_id: string
          created_at?: string
          id?: string
          name: string
          order_index: number
        }
        Update: {
          color?: string | null
          company_id?: string
          created_at?: string
          id?: string
          name?: string
          order_index?: number
        }
        Relationships: [
          {
            foreignKeyName: "pipeline_stages_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_calls: {
        Row: {
          company_id: string
          created_at: string
          id: string
          status: string
        }
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          status?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_calls_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      portal_profiles: {
        Row: {
          category: string
          city: string
          company_id: string
          contact_email: string
          cvr_number: string
          description: string
          display_name: string
          form_id: string
          postal_address: string
          privacy_approved_at: string | null
          privacy_url: string
          published: boolean
          published_by: string | null
          slug: string
          updated_at: string
        }
        Insert: {
          category: string
          city: string
          company_id: string
          contact_email: string
          cvr_number?: string
          description?: string
          display_name: string
          form_id: string
          postal_address?: string
          privacy_approved_at?: string | null
          privacy_url?: string
          published?: boolean
          published_by?: string | null
          slug: string
          updated_at?: string
        }
        Update: {
          category?: string
          city?: string
          company_id?: string
          contact_email?: string
          cvr_number?: string
          description?: string
          display_name?: string
          form_id?: string
          postal_address?: string
          privacy_approved_at?: string | null
          privacy_url?: string
          published?: boolean
          published_by?: string | null
          slug?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "portal_profiles_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "portal_profiles_form_id_fkey"
            columns: ["form_id"]
            isOneToOne: false
            referencedRelation: "inbound_forms"
            referencedColumns: ["id"]
          },
        ]
      }
      power_dialer_calls: {
        Row: {
          callback_at: string | null
          company_id: string
          created_at: string
          dialed_at: string
          duration_seconds: number
          handoff_method: string
          id: string
          lead_id: string
          notes: string | null
          outcome: string
          phone_number: string
          platform: string
          user_id: string | null
        }
        Insert: {
          callback_at?: string | null
          company_id: string
          created_at?: string
          dialed_at?: string
          duration_seconds?: number
          handoff_method: string
          id?: string
          lead_id: string
          notes?: string | null
          outcome: string
          phone_number: string
          platform: string
          user_id?: string | null
        }
        Update: {
          callback_at?: string | null
          company_id?: string
          created_at?: string
          dialed_at?: string
          duration_seconds?: number
          handoff_method?: string
          id?: string
          lead_id?: string
          notes?: string | null
          outcome?: string
          phone_number?: string
          platform?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "power_dialer_calls_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "power_dialer_calls_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "power_dialer_calls_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
        ]
      }
      product_events: {
        Row: {
          company_id: string | null
          created_at: string
          event_name: string
          id: string
          user_id: string | null
        }
        Insert: {
          company_id?: string | null
          created_at?: string
          event_name: string
          id?: string
          user_id?: string | null
        }
        Update: {
          company_id?: string | null
          created_at?: string
          event_name?: string
          id?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_events_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          active_phone_connection_id: string | null
          avatar_url: string | null
          company_id: string | null
          created_at: string
          email: string
          full_name: string | null
          id: string
          onboarding_completed: boolean
          onboarding_goal: string | null
          team_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          active_phone_connection_id?: string | null
          avatar_url?: string | null
          company_id?: string | null
          created_at?: string
          email: string
          full_name?: string | null
          id?: string
          onboarding_completed?: boolean
          onboarding_goal?: string | null
          team_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          active_phone_connection_id?: string | null
          avatar_url?: string | null
          company_id?: string | null
          created_at?: string
          email?: string
          full_name?: string | null
          id?: string
          onboarding_completed?: boolean
          onboarding_goal?: string | null
          team_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_active_phone_connection_id_fkey"
            columns: ["active_phone_connection_id"]
            isOneToOne: false
            referencedRelation: "telephony_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      provider_webhook_receipts: {
        Row: {
          company_id: string | null
          error: string | null
          external_event_id: string
          id: string
          payload: Json
          processed_at: string | null
          provider: string
          received_at: string
          status: string
        }
        Insert: {
          company_id?: string | null
          error?: string | null
          external_event_id: string
          id?: string
          payload?: Json
          processed_at?: string | null
          provider: string
          received_at?: string
          status?: string
        }
        Update: {
          company_id?: string | null
          error?: string | null
          external_event_id?: string
          id?: string
          payload?: Json
          processed_at?: string | null
          provider?: string
          received_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "provider_webhook_receipts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_acceptance_links: {
        Row: {
          company_id: string
          content_hash: string
          created_at: string
          created_by: string | null
          expires_at: string
          id: string
          pending_delivery: boolean
          quote_id: string
          quote_version: number
          revoked_at: string | null
          token_hash: string
          used_at: string | null
        }
        Insert: {
          company_id: string
          content_hash: string
          created_at?: string
          created_by?: string | null
          expires_at: string
          id?: string
          pending_delivery?: boolean
          quote_id: string
          quote_version: number
          revoked_at?: string | null
          token_hash: string
          used_at?: string | null
        }
        Update: {
          company_id?: string
          content_hash?: string
          created_at?: string
          created_by?: string | null
          expires_at?: string
          id?: string
          pending_delivery?: boolean
          quote_id?: string
          quote_version?: number
          revoked_at?: string | null
          token_hash?: string
          used_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "quote_acceptance_links_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_acceptance_links_quote_id_fkey"
            columns: ["quote_id"]
            isOneToOne: false
            referencedRelation: "quotes"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_acceptances: {
        Row: {
          accepted_at: string
          accepted_name: string
          company_id: string
          content_hash: string
          currency: string | null
          id: string
          ip_hash: string | null
          link_id: string
          quote_id: string
          quote_version: number
          total: number | null
          user_agent: string | null
        }
        Insert: {
          accepted_at?: string
          accepted_name: string
          company_id: string
          content_hash: string
          currency?: string | null
          id?: string
          ip_hash?: string | null
          link_id: string
          quote_id: string
          quote_version: number
          total?: number | null
          user_agent?: string | null
        }
        Update: {
          accepted_at?: string
          accepted_name?: string
          company_id?: string
          content_hash?: string
          currency?: string | null
          id?: string
          ip_hash?: string | null
          link_id?: string
          quote_id?: string
          quote_version?: number
          total?: number | null
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "quote_acceptances_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_acceptances_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: false
            referencedRelation: "quote_acceptance_links"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_acceptances_quote_id_fkey"
            columns: ["quote_id"]
            isOneToOne: true
            referencedRelation: "quotes"
            referencedColumns: ["id"]
          },
        ]
      }
      quotes: {
        Row: {
          accepted_at: string | null
          company_id: string
          converted_invoice_id: string | null
          created_at: string
          created_by: string
          currency: string
          customer_id: string | null
          deal_id: string | null
          expired_at: string | null
          id: string
          lead_id: string | null
          lines: Json
          notes: string | null
          rejected_at: string | null
          sent_at: string | null
          status: string
          subtotal: number
          title: string
          total: number
          updated_at: string
          valid_until: string | null
          vat_amount: number
          vat_note: string | null
          vat_rate: number
          vat_treatment: string | null
          version: number
        }
        Insert: {
          accepted_at?: string | null
          company_id: string
          converted_invoice_id?: string | null
          created_at?: string
          created_by: string
          currency?: string
          customer_id?: string | null
          deal_id?: string | null
          expired_at?: string | null
          id?: string
          lead_id?: string | null
          lines?: Json
          notes?: string | null
          rejected_at?: string | null
          sent_at?: string | null
          status?: string
          subtotal?: number
          title: string
          total?: number
          updated_at?: string
          valid_until?: string | null
          vat_amount?: number
          vat_note?: string | null
          vat_rate?: number
          vat_treatment?: string | null
          version?: number
        }
        Update: {
          accepted_at?: string | null
          company_id?: string
          converted_invoice_id?: string | null
          created_at?: string
          created_by?: string
          currency?: string
          customer_id?: string | null
          deal_id?: string | null
          expired_at?: string | null
          id?: string
          lead_id?: string | null
          lines?: Json
          notes?: string | null
          rejected_at?: string | null
          sent_at?: string | null
          status?: string
          subtotal?: number
          title?: string
          total?: number
          updated_at?: string
          valid_until?: string | null
          vat_amount?: number
          vat_note?: string | null
          vat_rate?: number
          vat_treatment?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "quotes_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotes_converted_invoice_id_fkey"
            columns: ["converted_invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotes_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotes_deal_id_fkey"
            columns: ["deal_id"]
            isOneToOne: false
            referencedRelation: "deals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotes_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      recruitment: {
        Row: {
          applicants_count: number | null
          company_id: string
          created_at: string
          created_by: string
          department: string | null
          description: string | null
          id: string
          position: string
          requirements: string | null
          salary_range: string | null
          status: Database["public"]["Enums"]["recruitment_status"]
          updated_at: string
        }
        Insert: {
          applicants_count?: number | null
          company_id: string
          created_at?: string
          created_by: string
          department?: string | null
          description?: string | null
          id?: string
          position: string
          requirements?: string | null
          salary_range?: string | null
          status?: Database["public"]["Enums"]["recruitment_status"]
          updated_at?: string
        }
        Update: {
          applicants_count?: number | null
          company_id?: string
          created_at?: string
          created_by?: string
          department?: string | null
          description?: string | null
          id?: string
          position?: string
          requirements?: string | null
          salary_range?: string | null
          status?: Database["public"]["Enums"]["recruitment_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "recruitment_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_autopilot_settings: {
        Row: {
          company_id: string
          disabled_channels: string[]
          follow_up_days: number
          max_follow_ups: number
          paused: boolean
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          company_id: string
          disabled_channels?: string[]
          follow_up_days?: number
          max_follow_ups?: number
          paused?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          company_id?: string
          disabled_channels?: string[]
          follow_up_days?: number
          max_follow_ups?: number
          paused?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sales_autopilot_settings_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_journey_runs: {
        Row: {
          action: string
          attempt: number
          claimed_at: string
          company_id: string
          detail: Json
          due_at: string
          error_class: string | null
          finished_at: string | null
          id: string
          journey_id: string
          outcome: string | null
          worker: string
        }
        Insert: {
          action: string
          attempt: number
          claimed_at?: string
          company_id: string
          detail?: Json
          due_at: string
          error_class?: string | null
          finished_at?: string | null
          id?: string
          journey_id: string
          outcome?: string | null
          worker: string
        }
        Update: {
          action?: string
          attempt?: number
          claimed_at?: string
          company_id?: string
          detail?: Json
          due_at?: string
          error_class?: string | null
          finished_at?: string | null
          id?: string
          journey_id?: string
          outcome?: string | null
          worker?: string
        }
        Relationships: [
          {
            foreignKeyName: "sales_journey_runs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_journey_runs_journey_id_fkey"
            columns: ["journey_id"]
            isOneToOne: false
            referencedRelation: "sales_journeys"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_journey_steps: {
        Row: {
          action: string
          actor: string
          company_id: string
          created_at: string
          evidence: Json
          from_stage: string | null
          id: number
          journey_id: string
          to_stage: string
        }
        Insert: {
          action: string
          actor: string
          company_id: string
          created_at?: string
          evidence?: Json
          from_stage?: string | null
          id?: never
          journey_id: string
          to_stage: string
        }
        Update: {
          action?: string
          actor?: string
          company_id?: string
          created_at?: string
          evidence?: Json
          from_stage?: string | null
          id?: never
          journey_id?: string
          to_stage?: string
        }
        Relationships: [
          {
            foreignKeyName: "sales_journey_steps_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_journey_steps_journey_id_fkey"
            columns: ["journey_id"]
            isOneToOne: false
            referencedRelation: "sales_journeys"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_journeys: {
        Row: {
          attempts: number
          blocked_reason: string | null
          channel: string
          company_id: string
          created_at: string
          customer_id: string
          follow_ups_sent: number
          id: string
          invoice_id: string | null
          last_inbound_at: string | null
          last_outbound_at: string | null
          lease_owner: string | null
          lease_until: string | null
          meeting_id: string | null
          mission_id: string | null
          needs: Json
          next_action: string | null
          next_action_at: string | null
          offer_id: string | null
          quote_id: string | null
          stage: string
          stage_changed_at: string
          strategy_arm: string | null
          strategy_key: string | null
          strategy_origin_version: number | null
          strategy_version: number | null
          updated_at: string
        }
        Insert: {
          attempts?: number
          blocked_reason?: string | null
          channel: string
          company_id: string
          created_at?: string
          customer_id: string
          follow_ups_sent?: number
          id?: string
          invoice_id?: string | null
          last_inbound_at?: string | null
          last_outbound_at?: string | null
          lease_owner?: string | null
          lease_until?: string | null
          meeting_id?: string | null
          mission_id?: string | null
          needs?: Json
          next_action?: string | null
          next_action_at?: string | null
          offer_id?: string | null
          quote_id?: string | null
          stage: string
          stage_changed_at?: string
          strategy_arm?: string | null
          strategy_key?: string | null
          strategy_origin_version?: number | null
          strategy_version?: number | null
          updated_at?: string
        }
        Update: {
          attempts?: number
          blocked_reason?: string | null
          channel?: string
          company_id?: string
          created_at?: string
          customer_id?: string
          follow_ups_sent?: number
          id?: string
          invoice_id?: string | null
          last_inbound_at?: string | null
          last_outbound_at?: string | null
          lease_owner?: string | null
          lease_until?: string | null
          meeting_id?: string | null
          mission_id?: string | null
          needs?: Json
          next_action?: string | null
          next_action_at?: string | null
          offer_id?: string | null
          quote_id?: string | null
          stage?: string
          stage_changed_at?: string
          strategy_arm?: string | null
          strategy_key?: string | null
          strategy_origin_version?: number | null
          strategy_version?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sales_journeys_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_journeys_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_journeys_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_journeys_mission_id_fkey"
            columns: ["mission_id"]
            isOneToOne: false
            referencedRelation: "growth_missions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_journeys_offer_id_fkey"
            columns: ["offer_id"]
            isOneToOne: false
            referencedRelation: "tenant_offers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_journeys_quote_id_fkey"
            columns: ["quote_id"]
            isOneToOne: false
            referencedRelation: "quotes"
            referencedColumns: ["id"]
          },
        ]
      }
      saved_lead_filters: {
        Row: {
          company_id: string
          created_at: string
          filters: Json
          id: string
          name: string
          user_id: string
        }
        Insert: {
          company_id: string
          created_at?: string
          filters?: Json
          id?: string
          name: string
          user_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          filters?: Json
          id?: string
          name?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "saved_lead_filters_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      seo_drafts: {
        Row: {
          content: Json
          created_at: string
          h1: string | null
          id: string
          kind: string
          locale: string
          meta_description: string | null
          review_model: string | null
          review_notes: string | null
          review_score: number | null
          reviewed_at: string | null
          reviewed_by: string | null
          run_id: string | null
          slug: string | null
          status: string
          task_id: string | null
          title: string
          worker_model: string | null
        }
        Insert: {
          content?: Json
          created_at?: string
          h1?: string | null
          id?: string
          kind: string
          locale?: string
          meta_description?: string | null
          review_model?: string | null
          review_notes?: string | null
          review_score?: number | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          run_id?: string | null
          slug?: string | null
          status?: string
          task_id?: string | null
          title: string
          worker_model?: string | null
        }
        Update: {
          content?: Json
          created_at?: string
          h1?: string | null
          id?: string
          kind?: string
          locale?: string
          meta_description?: string | null
          review_model?: string | null
          review_notes?: string | null
          review_score?: number | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          run_id?: string | null
          slug?: string | null
          status?: string
          task_id?: string | null
          title?: string
          worker_model?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "seo_drafts_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "seo_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "seo_drafts_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "seo_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      seo_runs: {
        Row: {
          completion_tokens: number
          cost_usd: number
          error: string | null
          finished_at: string | null
          id: string
          log: Json
          models_used: string[]
          prompt_tokens: number
          started_at: string
          status: string
          summary: string | null
          trigger: string
        }
        Insert: {
          completion_tokens?: number
          cost_usd?: number
          error?: string | null
          finished_at?: string | null
          id?: string
          log?: Json
          models_used?: string[]
          prompt_tokens?: number
          started_at?: string
          status?: string
          summary?: string | null
          trigger?: string
        }
        Update: {
          completion_tokens?: number
          cost_usd?: number
          error?: string | null
          finished_at?: string | null
          id?: string
          log?: Json
          models_used?: string[]
          prompt_tokens?: number
          started_at?: string
          status?: string
          summary?: string | null
          trigger?: string
        }
        Relationships: []
      }
      seo_tasks: {
        Row: {
          created_at: string
          id: string
          payload: Json
          priority: number
          rationale: string | null
          run_id: string | null
          status: string
          target: string | null
          title: string
          type: string
        }
        Insert: {
          created_at?: string
          id?: string
          payload?: Json
          priority?: number
          rationale?: string | null
          run_id?: string | null
          status?: string
          target?: string | null
          title: string
          type: string
        }
        Update: {
          created_at?: string
          id?: string
          payload?: Json
          priority?: number
          rationale?: string | null
          run_id?: string | null
          status?: string
          target?: string | null
          title?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "seo_tasks_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "seo_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_applications: {
        Row: {
          applied_at: string
          employee_id: string
          id: string
          reviewed_at: string | null
          reviewed_by: string | null
          shift_id: string
          status: string
        }
        Insert: {
          applied_at?: string
          employee_id: string
          id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          shift_id: string
          status?: string
        }
        Update: {
          applied_at?: string
          employee_id?: string
          id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          shift_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "shift_applications_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employee_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_applications_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "shifts"
            referencedColumns: ["id"]
          },
        ]
      }
      shifts: {
        Row: {
          assigned_employee_id: string | null
          company_id: string
          created_at: string
          created_by: string
          department_id: string | null
          end_time: string
          id: string
          notes: string | null
          shift_date: string
          start_time: string
          status: string
          updated_at: string
        }
        Insert: {
          assigned_employee_id?: string | null
          company_id: string
          created_at?: string
          created_by: string
          department_id?: string | null
          end_time: string
          id?: string
          notes?: string | null
          shift_date: string
          start_time: string
          status?: string
          updated_at?: string
        }
        Update: {
          assigned_employee_id?: string | null
          company_id?: string
          created_at?: string
          created_by?: string
          department_id?: string | null
          end_time?: string
          id?: string
          notes?: string | null
          shift_date?: string
          start_time?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "shifts_assigned_employee_id_fkey"
            columns: ["assigned_employee_id"]
            isOneToOne: false
            referencedRelation: "employee_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shifts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shifts_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      social_accounts: {
        Row: {
          avatar_url: string | null
          company_id: string
          connected_at: string
          connected_by: string | null
          disconnected_at: string | null
          external_account_id: string
          first_publish_approved_at: string | null
          first_publish_approved_by: string | null
          id: string
          platform: string
          provider: string
          status: string
          updated_at: string
          username: string | null
        }
        Insert: {
          avatar_url?: string | null
          company_id: string
          connected_at?: string
          connected_by?: string | null
          disconnected_at?: string | null
          external_account_id: string
          first_publish_approved_at?: string | null
          first_publish_approved_by?: string | null
          id?: string
          platform: string
          provider?: string
          status?: string
          updated_at?: string
          username?: string | null
        }
        Update: {
          avatar_url?: string | null
          company_id?: string
          connected_at?: string
          connected_by?: string | null
          disconnected_at?: string | null
          external_account_id?: string
          first_publish_approved_at?: string | null
          first_publish_approved_by?: string | null
          id?: string
          platform?: string
          provider?: string
          status?: string
          updated_at?: string
          username?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "social_accounts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      social_automation_policies: {
        Row: {
          company_id: string
          max_posts_per_day: number
          min_minutes_between_posts: number
          mode: string
          monthly_credit_cap: number | null
          paused: boolean
          quiet_hours_end: string
          quiet_hours_start: string
          social_account_id: string
          timezone: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          company_id: string
          max_posts_per_day?: number
          min_minutes_between_posts?: number
          mode?: string
          monthly_credit_cap?: number | null
          paused?: boolean
          quiet_hours_end?: string
          quiet_hours_start?: string
          social_account_id: string
          timezone?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          company_id?: string
          max_posts_per_day?: number
          min_minutes_between_posts?: number
          mode?: string
          monthly_credit_cap?: number | null
          paused?: boolean
          quiet_hours_end?: string
          quiet_hours_start?: string
          social_account_id?: string
          timezone?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "social_automation_policies_social_account_id_company_id_fkey"
            columns: ["social_account_id", "company_id"]
            isOneToOne: false
            referencedRelation: "social_accounts"
            referencedColumns: ["id", "company_id"]
          },
        ]
      }
      social_brand_sources: {
        Row: {
          body: string
          company_id: string
          created_at: string
          created_by: string | null
          id: string
          title: string
          updated_at: string
        }
        Insert: {
          body: string
          company_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          title: string
          updated_at?: string
        }
        Update: {
          body?: string
          company_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "social_brand_sources_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      social_comment_campaigns: {
        Row: {
          account_id: string
          activated_at: string
          active: boolean
          company_id: string
          content_campaign_id: string | null
          created_at: string
          created_by: string | null
          id: string
          keywords: string[]
          last_polled_at: string | null
          offer_id: string | null
          platform: string
          poll_cursor: string | null
          post_id: string
          private_message: string | null
          public_reply: string | null
        }
        Insert: {
          account_id: string
          activated_at?: string
          active?: boolean
          company_id: string
          content_campaign_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          keywords?: string[]
          last_polled_at?: string | null
          offer_id?: string | null
          platform: string
          poll_cursor?: string | null
          post_id: string
          private_message?: string | null
          public_reply?: string | null
        }
        Update: {
          account_id?: string
          activated_at?: string
          active?: boolean
          company_id?: string
          content_campaign_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          keywords?: string[]
          last_polled_at?: string | null
          offer_id?: string | null
          platform?: string
          poll_cursor?: string | null
          post_id?: string
          private_message?: string | null
          public_reply?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "social_comment_campaigns_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "social_comment_campaigns_content_campaign_id_fkey"
            columns: ["content_campaign_id"]
            isOneToOne: false
            referencedRelation: "content_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "social_comment_campaigns_offer_id_fkey"
            columns: ["offer_id"]
            isOneToOne: false
            referencedRelation: "tenant_offers"
            referencedColumns: ["id"]
          },
        ]
      }
      social_comment_events: {
        Row: {
          account_id: string
          campaign_id: string | null
          comment_id: string
          commented_at: string | null
          company_id: string
          customer_id: string | null
          from_id: string
          from_name: string | null
          id: string
          intent: string
          parent_id: string | null
          platform: string
          post_id: string | null
          private_reply_sent_at: string | null
          public_reply_sent_at: string | null
          received_at: string
          reply_error: string | null
          reply_queued_at: string | null
          text: string
        }
        Insert: {
          account_id: string
          campaign_id?: string | null
          comment_id: string
          commented_at?: string | null
          company_id: string
          customer_id?: string | null
          from_id: string
          from_name?: string | null
          id?: string
          intent: string
          parent_id?: string | null
          platform: string
          post_id?: string | null
          private_reply_sent_at?: string | null
          public_reply_sent_at?: string | null
          received_at?: string
          reply_error?: string | null
          reply_queued_at?: string | null
          text?: string
        }
        Update: {
          account_id?: string
          campaign_id?: string | null
          comment_id?: string
          commented_at?: string | null
          company_id?: string
          customer_id?: string | null
          from_id?: string
          from_name?: string | null
          id?: string
          intent?: string
          parent_id?: string | null
          platform?: string
          post_id?: string | null
          private_reply_sent_at?: string | null
          public_reply_sent_at?: string | null
          received_at?: string
          reply_error?: string | null
          reply_queued_at?: string | null
          text?: string
        }
        Relationships: [
          {
            foreignKeyName: "social_comment_events_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "social_comment_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "social_comment_events_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "social_comment_events_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      social_messages: {
        Row: {
          account_id: string
          autopilot_action_id: string | null
          body: string
          comment_event_id: string | null
          company_id: string
          contact_id: string
          created_at: string
          customer_id: string | null
          direction: string
          external_id: string
          id: string
          kind: string
          platform: string
          sent_at: string
        }
        Insert: {
          account_id: string
          autopilot_action_id?: string | null
          body?: string
          comment_event_id?: string | null
          company_id: string
          contact_id: string
          created_at?: string
          customer_id?: string | null
          direction: string
          external_id: string
          id?: string
          kind?: string
          platform: string
          sent_at?: string
        }
        Update: {
          account_id?: string
          autopilot_action_id?: string | null
          body?: string
          comment_event_id?: string | null
          company_id?: string
          contact_id?: string
          created_at?: string
          customer_id?: string | null
          direction?: string
          external_id?: string
          id?: string
          kind?: string
          platform?: string
          sent_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "social_messages_autopilot_action_id_fkey"
            columns: ["autopilot_action_id"]
            isOneToOne: false
            referencedRelation: "autopilot_actions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "social_messages_comment_event_id_fkey"
            columns: ["comment_event_id"]
            isOneToOne: false
            referencedRelation: "social_comment_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "social_messages_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "social_messages_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      social_oauth_pending: {
        Row: {
          created_at: string
          key_version: number
          oauth_client_id: string
          redirect_uri: string
          state_id: string
          verifier_ciphertext: string
          verifier_iv: string
        }
        Insert: {
          created_at?: string
          key_version?: number
          oauth_client_id: string
          redirect_uri: string
          state_id: string
          verifier_ciphertext: string
          verifier_iv: string
        }
        Update: {
          created_at?: string
          key_version?: number
          oauth_client_id?: string
          redirect_uri?: string
          state_id?: string
          verifier_ciphertext?: string
          verifier_iv?: string
        }
        Relationships: [
          {
            foreignKeyName: "social_oauth_pending_state_id_fkey"
            columns: ["state_id"]
            isOneToOne: true
            referencedRelation: "oauth_states"
            referencedColumns: ["id"]
          },
        ]
      }
      social_openpost_workspaces: {
        Row: {
          company_id: string
          created_at: string
          openpost_workspace_id: string
        }
        Insert: {
          company_id: string
          created_at?: string
          openpost_workspace_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          openpost_workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "social_openpost_workspaces_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      social_post_events: {
        Row: {
          actor_kind: string
          actor_user_id: string | null
          company_id: string
          created_at: string
          detail: Json
          event: string
          from_status: string | null
          id: string
          post_id: string
          provider_request_id: string | null
          to_status: string | null
        }
        Insert: {
          actor_kind: string
          actor_user_id?: string | null
          company_id: string
          created_at?: string
          detail?: Json
          event: string
          from_status?: string | null
          id?: string
          post_id: string
          provider_request_id?: string | null
          to_status?: string | null
        }
        Update: {
          actor_kind?: string
          actor_user_id?: string | null
          company_id?: string
          created_at?: string
          detail?: Json
          event?: string
          from_status?: string | null
          id?: string
          post_id?: string
          provider_request_id?: string | null
          to_status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "social_post_events_post_id_company_id_fkey"
            columns: ["post_id", "company_id"]
            isOneToOne: false
            referencedRelation: "social_posts"
            referencedColumns: ["id", "company_id"]
          },
        ]
      }
      social_posts: {
        Row: {
          approval_required: boolean
          approved_at: string | null
          approved_by: string | null
          approved_payload_hash: string | null
          attempt_count: number
          caption: string
          claims: Json
          company_id: string
          created_at: string
          created_by: string | null
          cta: string | null
          external_post_id: string | null
          external_url: string | null
          hashtags: string[]
          id: string
          idempotency_key: string
          input_refs: Json
          last_error: string | null
          last_error_code: string | null
          last_synced_at: string | null
          media_mime: string
          media_url: string
          model: string
          model_provider: string
          next_attempt_at: string | null
          openpost_media_id: string | null
          openpost_publication_id: string | null
          openpost_revision: number | null
          payload_hash: string
          platform: string
          prompt_version: string
          publish_settings: Json
          scheduled_for: string | null
          social_account_id: string
          source_asset_id: string
          source_kind: string
          status: string
          unverified_claims: Json
          updated_at: string
        }
        Insert: {
          approval_required?: boolean
          approved_at?: string | null
          approved_by?: string | null
          approved_payload_hash?: string | null
          attempt_count?: number
          caption: string
          claims?: Json
          company_id: string
          created_at?: string
          created_by?: string | null
          cta?: string | null
          external_post_id?: string | null
          external_url?: string | null
          hashtags?: string[]
          id?: string
          idempotency_key: string
          input_refs?: Json
          last_error?: string | null
          last_error_code?: string | null
          last_synced_at?: string | null
          media_mime: string
          media_url: string
          model: string
          model_provider?: string
          next_attempt_at?: string | null
          openpost_media_id?: string | null
          openpost_publication_id?: string | null
          openpost_revision?: number | null
          payload_hash: string
          platform: string
          prompt_version: string
          publish_settings?: Json
          scheduled_for?: string | null
          social_account_id: string
          source_asset_id: string
          source_kind?: string
          status?: string
          unverified_claims?: Json
          updated_at?: string
        }
        Update: {
          approval_required?: boolean
          approved_at?: string | null
          approved_by?: string | null
          approved_payload_hash?: string | null
          attempt_count?: number
          caption?: string
          claims?: Json
          company_id?: string
          created_at?: string
          created_by?: string | null
          cta?: string | null
          external_post_id?: string | null
          external_url?: string | null
          hashtags?: string[]
          id?: string
          idempotency_key?: string
          input_refs?: Json
          last_error?: string | null
          last_error_code?: string | null
          last_synced_at?: string | null
          media_mime?: string
          media_url?: string
          model?: string
          model_provider?: string
          next_attempt_at?: string | null
          openpost_media_id?: string | null
          openpost_publication_id?: string | null
          openpost_revision?: number | null
          payload_hash?: string
          platform?: string
          prompt_version?: string
          publish_settings?: Json
          scheduled_for?: string | null
          social_account_id?: string
          source_asset_id?: string
          source_kind?: string
          status?: string
          unverified_claims?: Json
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "social_posts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "social_posts_social_account_id_company_id_fkey"
            columns: ["social_account_id", "company_id"]
            isOneToOne: false
            referencedRelation: "social_accounts"
            referencedColumns: ["id", "company_id"]
          },
        ]
      }
      social_provider_credentials: {
        Row: {
          access_ciphertext: string
          access_iv: string
          company_id: string
          connected_by: string | null
          expires_at: string | null
          key_version: number
          oauth_client_id: string | null
          provider: string
          refresh_ciphertext: string | null
          refresh_iv: string | null
          scopes: string | null
          status: string
          updated_at: string
        }
        Insert: {
          access_ciphertext: string
          access_iv: string
          company_id: string
          connected_by?: string | null
          expires_at?: string | null
          key_version?: number
          oauth_client_id?: string | null
          provider: string
          refresh_ciphertext?: string | null
          refresh_iv?: string | null
          scopes?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          access_ciphertext?: string
          access_iv?: string
          company_id?: string
          connected_by?: string | null
          expires_at?: string | null
          key_version?: number
          oauth_client_id?: string | null
          provider?: string
          refresh_ciphertext?: string | null
          refresh_iv?: string | null
          scopes?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "social_provider_credentials_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      social_reply_claims: {
        Row: {
          claimed_at: string
          company_id: string
          event_id: string
          from_id: string
          platform: string
          scope_id: string
        }
        Insert: {
          claimed_at?: string
          company_id: string
          event_id: string
          from_id: string
          platform: string
          scope_id: string
        }
        Update: {
          claimed_at?: string
          company_id?: string
          event_id?: string
          from_id?: string
          platform?: string
          scope_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "social_reply_claims_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "social_reply_claims_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "social_comment_events"
            referencedColumns: ["id"]
          },
        ]
      }
      social_settings: {
        Row: {
          brand_language: string
          company_id: string
          emergency_stop: boolean
          emergency_stop_at: string | null
          emergency_stop_by: string | null
          updated_at: string
        }
        Insert: {
          brand_language?: string
          company_id: string
          emergency_stop?: boolean
          emergency_stop_at?: string | null
          emergency_stop_by?: string | null
          updated_at?: string
        }
        Update: {
          brand_language?: string
          company_id?: string
          emergency_stop?: boolean
          emergency_stop_at?: string | null
          emergency_stop_by?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "social_settings_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      strategy_experiments: {
        Row: {
          baseline_rate: number | null
          candidate_version: number
          company_id: string
          control_version: number
          created_at: string
          decided_at: string | null
          holdout_pct: number
          id: string
          key: string
          max_days: number
          metric: string
          min_lift: number
          min_sample: number
          result: Json | null
          started_at: string
          status: string
        }
        Insert: {
          baseline_rate?: number | null
          candidate_version: number
          company_id: string
          control_version: number
          created_at?: string
          decided_at?: string | null
          holdout_pct?: number
          id?: string
          key: string
          max_days?: number
          metric: string
          min_lift?: number
          min_sample?: number
          result?: Json | null
          started_at?: string
          status?: string
        }
        Update: {
          baseline_rate?: number | null
          candidate_version?: number
          company_id?: string
          control_version?: number
          created_at?: string
          decided_at?: string | null
          holdout_pct?: number
          id?: string
          key?: string
          max_days?: number
          metric?: string
          min_lift?: number
          min_sample?: number
          result?: Json | null
          started_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "strategy_experiments_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          active_user_count: number | null
          billing_cycle: string | null
          company_id: string
          created_at: string
          id: string
          plan_name: string
          price_per_user: number | null
          renewal_at: string | null
          started_at: string
          status: string
          updated_at: string
        }
        Insert: {
          active_user_count?: number | null
          billing_cycle?: string | null
          company_id: string
          created_at?: string
          id?: string
          plan_name?: string
          price_per_user?: number | null
          renewal_at?: string | null
          started_at?: string
          status?: string
          updated_at?: string
        }
        Update: {
          active_user_count?: number | null
          billing_cycle?: string | null
          company_id?: string
          created_at?: string
          id?: string
          plan_name?: string
          price_per_user?: number | null
          renewal_at?: string | null
          started_at?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      suppressed_emails: {
        Row: {
          created_at: string
          email: string
          id: string
          metadata: Json | null
          reason: string
        }
        Insert: {
          created_at?: string
          email: string
          id?: string
          metadata?: Json | null
          reason: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          metadata?: Json | null
          reason?: string
        }
        Relationships: []
      }
      tasks: {
        Row: {
          archived: boolean
          assigned_to: string | null
          company_id: string
          completed_at: string | null
          created_at: string
          created_by: string | null
          deal_id: string | null
          description: string | null
          due_date: string | null
          id: string
          idempotency_key: string | null
          lead_id: string | null
          priority: string | null
          source_event_id: string | null
          status: Database["public"]["Enums"]["task_status"]
          title: string
          updated_at: string
        }
        Insert: {
          archived?: boolean
          assigned_to?: string | null
          company_id: string
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          deal_id?: string | null
          description?: string | null
          due_date?: string | null
          id?: string
          idempotency_key?: string | null
          lead_id?: string | null
          priority?: string | null
          source_event_id?: string | null
          status?: Database["public"]["Enums"]["task_status"]
          title: string
          updated_at?: string
        }
        Update: {
          archived?: boolean
          assigned_to?: string | null
          company_id?: string
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          deal_id?: string | null
          description?: string | null
          due_date?: string | null
          id?: string
          idempotency_key?: string | null
          lead_id?: string | null
          priority?: string | null
          source_event_id?: string | null
          status?: Database["public"]["Enums"]["task_status"]
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tasks_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "tasks_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_deal_id_fkey"
            columns: ["deal_id"]
            isOneToOne: false
            referencedRelation: "deals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_source_event_id_fkey"
            columns: ["source_event_id"]
            isOneToOne: false
            referencedRelation: "workspace_events"
            referencedColumns: ["id"]
          },
        ]
      }
      teams: {
        Row: {
          company_id: string
          created_at: string
          id: string
          manager_user_id: string | null
          name: string
        }
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          manager_user_id?: string | null
          name: string
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          manager_user_id?: string | null
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "teams_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      telephony_connections: {
        Row: {
          capabilities: Json
          company_id: string
          created_at: string
          display_number: string | null
          id: string
          label: string | null
          normalized_number: string | null
          phone_identity_id: string | null
          provider_type: string
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          capabilities?: Json
          company_id: string
          created_at?: string
          display_number?: string | null
          id?: string
          label?: string | null
          normalized_number?: string | null
          phone_identity_id?: string | null
          provider_type: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          capabilities?: Json
          company_id?: string
          created_at?: string
          display_number?: string | null
          id?: string
          label?: string | null
          normalized_number?: string | null
          phone_identity_id?: string | null
          provider_type?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "telephony_connections_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "telephony_connections_phone_identity_id_fkey"
            columns: ["phone_identity_id"]
            isOneToOne: false
            referencedRelation: "phone_identities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "telephony_connections_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
        ]
      }
      telnyx_config: {
        Row: {
          company_id: string
          connection_id: string
          created_at: string
          default_from_number: string | null
          status: string
          updated_at: string
        }
        Insert: {
          company_id: string
          connection_id: string
          created_at?: string
          default_from_number?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          company_id?: string
          connection_id?: string
          created_at?: string
          default_from_number?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "telnyx_config_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      telnyx_credentials: {
        Row: {
          company_id: string
          created_at: string
          id: string
          telnyx_credential_id: string
          user_id: string
        }
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          telnyx_credential_id: string
          user_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          telnyx_credential_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "telnyx_credentials_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "telnyx_credentials_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
        ]
      }
      telnyx_webhook_events: {
        Row: {
          event_id: string
          received_at: string
        }
        Insert: {
          event_id: string
          received_at?: string
        }
        Update: {
          event_id?: string
          received_at?: string
        }
        Relationships: []
      }
      tenant_offers: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          company_id: string
          created_at: string
          created_by: string | null
          currency: string
          description: string
          id: string
          min_unit_price: number | null
          name: string
          not_included: string
          objection_answers: Json
          price_note: string | null
          price_unit: string | null
          public_listed: boolean
          required_needs: string[]
          requires_meeting: boolean
          status: string
          target_customers: string
          unit_price: number | null
          updated_at: string
          vat_rate: number
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          company_id: string
          created_at?: string
          created_by?: string | null
          currency?: string
          description?: string
          id?: string
          min_unit_price?: number | null
          name: string
          not_included?: string
          objection_answers?: Json
          price_note?: string | null
          price_unit?: string | null
          public_listed?: boolean
          required_needs?: string[]
          requires_meeting?: boolean
          status?: string
          target_customers?: string
          unit_price?: number | null
          updated_at?: string
          vat_rate?: number
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          company_id?: string
          created_at?: string
          created_by?: string | null
          currency?: string
          description?: string
          id?: string
          min_unit_price?: number | null
          name?: string
          not_included?: string
          objection_answers?: Json
          price_note?: string | null
          price_unit?: string | null
          public_listed?: boolean
          required_needs?: string[]
          requires_meeting?: boolean
          status?: string
          target_customers?: string
          unit_price?: number | null
          updated_at?: string
          vat_rate?: number
        }
        Relationships: [
          {
            foreignKeyName: "tenant_offers_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      tiktok_connections: {
        Row: {
          access_expires_at: string
          access_key_version: number
          access_token_ciphertext: string
          access_token_iv: string
          company_id: string
          connected_by: string
          open_id: string
          refresh_expires_at: string
          refresh_key_version: number
          refresh_token_ciphertext: string
          refresh_token_iv: string
          updated_at: string
        }
        Insert: {
          access_expires_at: string
          access_key_version: number
          access_token_ciphertext: string
          access_token_iv: string
          company_id: string
          connected_by: string
          open_id: string
          refresh_expires_at: string
          refresh_key_version: number
          refresh_token_ciphertext: string
          refresh_token_iv: string
          updated_at?: string
        }
        Update: {
          access_expires_at?: string
          access_key_version?: number
          access_token_ciphertext?: string
          access_token_iv?: string
          company_id?: string
          connected_by?: string
          open_id?: string
          refresh_expires_at?: string
          refresh_key_version?: number
          refresh_token_ciphertext?: string
          refresh_token_iv?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tiktok_connections_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      tiktok_posts: {
        Row: {
          company_id: string
          created_at: string
          created_by: string
          fail_reason: string | null
          id: string
          publish_id: string | null
          status: string
        }
        Insert: {
          company_id: string
          created_at?: string
          created_by: string
          fail_reason?: string | null
          id: string
          publish_id?: string | null
          status?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string
          fail_reason?: string | null
          id?: string
          publish_id?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "tiktok_posts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      twilio_accounts: {
        Row: {
          account_sid: string
          account_type: string | null
          api_key_secret: string | null
          api_key_sid: string | null
          auth_token: string | null
          balance: number | null
          balance_currency: string | null
          company_id: string
          created_at: string
          friendly_name: string | null
          id: string
          last_balance_check: string | null
          status: string | null
          updated_at: string
        }
        Insert: {
          account_sid: string
          account_type?: string | null
          api_key_secret?: string | null
          api_key_sid?: string | null
          auth_token?: string | null
          balance?: number | null
          balance_currency?: string | null
          company_id: string
          created_at?: string
          friendly_name?: string | null
          id?: string
          last_balance_check?: string | null
          status?: string | null
          updated_at?: string
        }
        Update: {
          account_sid?: string
          account_type?: string | null
          api_key_secret?: string | null
          api_key_sid?: string | null
          auth_token?: string | null
          balance?: number | null
          balance_currency?: string | null
          company_id?: string
          created_at?: string
          friendly_name?: string | null
          id?: string
          last_balance_check?: string | null
          status?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "twilio_accounts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      usage_quotas: {
        Row: {
          company_id: string
          created_at: string
          id: string
          max_count: number
          period_end: string
          period_start: string
          quota_type: string
          updated_at: string
          used_count: number
        }
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          max_count?: number
          period_end?: string
          period_start?: string
          quota_type: string
          updated_at?: string
          used_count?: number
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          max_count?: number
          period_end?: string
          period_start?: string
          quota_type?: string
          updated_at?: string
          used_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "usage_quotas_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          can_grant_permissions: boolean
          company_id: string | null
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          can_grant_permissions?: boolean
          company_id?: string | null
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          can_grant_permissions?: boolean
          company_id?: string | null
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_roles_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      user_sessions: {
        Row: {
          company_id: string
          created_at: string
          duration_seconds: number | null
          ended_at: string | null
          id: string
          started_at: string
          user_id: string
        }
        Insert: {
          company_id: string
          created_at?: string
          duration_seconds?: number | null
          ended_at?: string | null
          id?: string
          started_at?: string
          user_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          duration_seconds?: number | null
          ended_at?: string | null
          id?: string
          started_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_sessions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      video_projects: {
        Row: {
          company_id: string
          created_at: string
          created_by: string
          duration_frames: number | null
          exported_at: string | null
          exported_video_path: string | null
          id: string
          name: string
          project_json: Json
          status: string
          thumbnail_path: string | null
          updated_at: string
        }
        Insert: {
          company_id: string
          created_at?: string
          created_by: string
          duration_frames?: number | null
          exported_at?: string | null
          exported_video_path?: string | null
          id?: string
          name?: string
          project_json?: Json
          status?: string
          thumbnail_path?: string | null
          updated_at?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string
          duration_frames?: number | null
          exported_at?: string | null
          exported_video_path?: string | null
          id?: string
          name?: string
          project_json?: Json
          status?: string
          thumbnail_path?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "video_projects_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      voice_agents: {
        Row: {
          company_id: string
          created_at: string
          created_by: string | null
          greeting: string | null
          id: string
          is_active: boolean
          language: string
          max_duration_seconds: number
          name: string
          system_prompt: string
          temperature: number
          updated_at: string
          voice: string
        }
        Insert: {
          company_id: string
          created_at?: string
          created_by?: string | null
          greeting?: string | null
          id?: string
          is_active?: boolean
          language?: string
          max_duration_seconds?: number
          name: string
          system_prompt: string
          temperature?: number
          updated_at?: string
          voice?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string | null
          greeting?: string | null
          id?: string
          is_active?: boolean
          language?: string
          max_duration_seconds?: number
          name?: string
          system_prompt?: string
          temperature?: number
          updated_at?: string
          voice?: string
        }
        Relationships: [
          {
            foreignKeyName: "voice_agents_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      voice_call_events: {
        Row: {
          call_id: string
          company_id: string
          content: string | null
          created_at: string
          event_type: string
          id: string
          metadata: Json | null
          speaker: string | null
          timestamp_ms: number | null
        }
        Insert: {
          call_id: string
          company_id: string
          content?: string | null
          created_at?: string
          event_type: string
          id?: string
          metadata?: Json | null
          speaker?: string | null
          timestamp_ms?: number | null
        }
        Update: {
          call_id?: string
          company_id?: string
          content?: string | null
          created_at?: string
          event_type?: string
          id?: string
          metadata?: Json | null
          speaker?: string | null
          timestamp_ms?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "voice_call_events_call_id_fkey"
            columns: ["call_id"]
            isOneToOne: false
            referencedRelation: "voice_calls"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "voice_call_events_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      voice_calls: {
        Row: {
          agent_id: string | null
          company_id: string
          cost_usd: number | null
          created_at: string
          created_by: string | null
          direction: string
          duration_seconds: number | null
          ended_at: string | null
          from_number: string | null
          id: string
          lead_id: string | null
          message_recorded_at: string | null
          recording_url: string | null
          started_at: string | null
          status: string
          summary: string | null
          to_number: string
          twilio_call_sid: string | null
          updated_at: string
        }
        Insert: {
          agent_id?: string | null
          company_id: string
          cost_usd?: number | null
          created_at?: string
          created_by?: string | null
          direction?: string
          duration_seconds?: number | null
          ended_at?: string | null
          from_number?: string | null
          id?: string
          lead_id?: string | null
          message_recorded_at?: string | null
          recording_url?: string | null
          started_at?: string | null
          status?: string
          summary?: string | null
          to_number: string
          twilio_call_sid?: string | null
          updated_at?: string
        }
        Update: {
          agent_id?: string | null
          company_id?: string
          cost_usd?: number | null
          created_at?: string
          created_by?: string | null
          direction?: string
          duration_seconds?: number | null
          ended_at?: string | null
          from_number?: string | null
          id?: string
          lead_id?: string | null
          message_recorded_at?: string | null
          recording_url?: string | null
          started_at?: string | null
          status?: string
          summary?: string | null
          to_number?: string
          twilio_call_sid?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "voice_calls_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "voice_agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "voice_calls_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      voice_inbound_numbers: {
        Row: {
          agent_id: string
          company_id: string
          created_at: string
          enabled: boolean
          greeting: string | null
          id: string
          phone_number: string
          transfer_number: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          agent_id: string
          company_id: string
          created_at?: string
          enabled?: boolean
          greeting?: string | null
          id?: string
          phone_number: string
          transfer_number?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          agent_id?: string
          company_id?: string
          created_at?: string
          enabled?: boolean
          greeting?: string | null
          id?: string
          phone_number?: string
          transfer_number?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "voice_inbound_numbers_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "voice_agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "voice_inbound_numbers_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_logs: {
        Row: {
          attempt: number
          company_id: string
          created_at: string
          error_message: string | null
          event: string
          id: string
          payload: Json | null
          response_body: string | null
          status: string
          status_code: number | null
          webhook_id: string
        }
        Insert: {
          attempt?: number
          company_id: string
          created_at?: string
          error_message?: string | null
          event: string
          id?: string
          payload?: Json | null
          response_body?: string | null
          status: string
          status_code?: number | null
          webhook_id: string
        }
        Update: {
          attempt?: number
          company_id?: string
          created_at?: string
          error_message?: string | null
          event?: string
          id?: string
          payload?: Json | null
          response_body?: string | null
          status?: string
          status_code?: number | null
          webhook_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "webhook_logs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "webhook_logs_webhook_id_fkey"
            columns: ["webhook_id"]
            isOneToOne: false
            referencedRelation: "webhooks"
            referencedColumns: ["id"]
          },
        ]
      }
      webhooks: {
        Row: {
          company_id: string
          created_at: string
          event: string
          fail_count: number
          id: string
          is_active: boolean
          last_triggered_at: string | null
          name: string
          secret_key: string | null
          success_count: number
          updated_at: string
          url: string
        }
        Insert: {
          company_id: string
          created_at?: string
          event: string
          fail_count?: number
          id?: string
          is_active?: boolean
          last_triggered_at?: string | null
          name: string
          secret_key?: string | null
          success_count?: number
          updated_at?: string
          url: string
        }
        Update: {
          company_id?: string
          created_at?: string
          event?: string
          fail_count?: number
          id?: string
          is_active?: boolean
          last_triggered_at?: string | null
          name?: string
          secret_key?: string | null
          success_count?: number
          updated_at?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "webhooks_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      work_schedules: {
        Row: {
          break_minutes: number | null
          company_id: string
          created_at: string | null
          created_by: string
          employee_profile_id: string
          end_time: string
          id: string
          is_recurring: boolean | null
          notes: string | null
          recurrence_rule: string | null
          schedule_date: string
          start_time: string
          status: string | null
          title: string | null
          updated_at: string | null
        }
        Insert: {
          break_minutes?: number | null
          company_id: string
          created_at?: string | null
          created_by: string
          employee_profile_id: string
          end_time: string
          id?: string
          is_recurring?: boolean | null
          notes?: string | null
          recurrence_rule?: string | null
          schedule_date: string
          start_time: string
          status?: string | null
          title?: string | null
          updated_at?: string | null
        }
        Update: {
          break_minutes?: number | null
          company_id?: string
          created_at?: string | null
          created_by?: string
          employee_profile_id?: string
          end_time?: string
          id?: string
          is_recurring?: boolean | null
          notes?: string | null
          recurrence_rule?: string | null
          schedule_date?: string
          start_time?: string
          status?: string | null
          title?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "work_schedules_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_schedules_employee_profile_id_fkey"
            columns: ["employee_profile_id"]
            isOneToOne: false
            referencedRelation: "employee_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      workflow_runs: {
        Row: {
          attempt_count: number
          available_at: string
          cancelled_at: string | null
          company_id: string
          completed_at: string | null
          context: Json
          correlation_id: string
          created_at: string
          current_step: number
          event_id: string
          id: string
          last_error: string | null
          locked_at: string | null
          locked_by: string | null
          started_at: string | null
          status: string
          updated_at: string
          workflow_id: string
          workflow_version: number
        }
        Insert: {
          attempt_count?: number
          available_at?: string
          cancelled_at?: string | null
          company_id: string
          completed_at?: string | null
          context?: Json
          correlation_id: string
          created_at?: string
          current_step?: number
          event_id: string
          id?: string
          last_error?: string | null
          locked_at?: string | null
          locked_by?: string | null
          started_at?: string | null
          status?: string
          updated_at?: string
          workflow_id: string
          workflow_version: number
        }
        Update: {
          attempt_count?: number
          available_at?: string
          cancelled_at?: string | null
          company_id?: string
          completed_at?: string | null
          context?: Json
          correlation_id?: string
          created_at?: string
          current_step?: number
          event_id?: string
          id?: string
          last_error?: string | null
          locked_at?: string | null
          locked_by?: string | null
          started_at?: string | null
          status?: string
          updated_at?: string
          workflow_id?: string
          workflow_version?: number
        }
        Relationships: [
          {
            foreignKeyName: "workflow_runs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workflow_runs_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "workspace_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workflow_runs_workflow_id_fkey"
            columns: ["workflow_id"]
            isOneToOne: false
            referencedRelation: "workflows"
            referencedColumns: ["id"]
          },
        ]
      }
      workflow_side_effects: {
        Row: {
          company_id: string
          completed_at: string | null
          id: string
          idempotency_key: string
          provider: string
          provider_reference: string | null
          reserved_at: string
          response: Json | null
          status: string
          step_run_id: string
        }
        Insert: {
          company_id: string
          completed_at?: string | null
          id?: string
          idempotency_key: string
          provider: string
          provider_reference?: string | null
          reserved_at?: string
          response?: Json | null
          status?: string
          step_run_id: string
        }
        Update: {
          company_id?: string
          completed_at?: string | null
          id?: string
          idempotency_key?: string
          provider?: string
          provider_reference?: string | null
          reserved_at?: string
          response?: Json | null
          status?: string
          step_run_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workflow_side_effects_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workflow_side_effects_step_run_id_fkey"
            columns: ["step_run_id"]
            isOneToOne: true
            referencedRelation: "workflow_step_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      workflow_step_runs: {
        Row: {
          attempt_count: number
          available_at: string
          company_id: string
          completed_at: string | null
          created_at: string
          id: string
          idempotency_key: string
          input: Json
          last_error: string | null
          lease_expires_at: string | null
          locked_at: string | null
          locked_by: string | null
          max_attempts: number
          output: Json | null
          started_at: string | null
          status: string
          step_index: number
          step_type: string
          updated_at: string
          workflow_run_id: string
        }
        Insert: {
          attempt_count?: number
          available_at?: string
          company_id: string
          completed_at?: string | null
          created_at?: string
          id?: string
          idempotency_key: string
          input?: Json
          last_error?: string | null
          lease_expires_at?: string | null
          locked_at?: string | null
          locked_by?: string | null
          max_attempts?: number
          output?: Json | null
          started_at?: string | null
          status?: string
          step_index: number
          step_type: string
          updated_at?: string
          workflow_run_id: string
        }
        Update: {
          attempt_count?: number
          available_at?: string
          company_id?: string
          completed_at?: string | null
          created_at?: string
          id?: string
          idempotency_key?: string
          input?: Json
          last_error?: string | null
          lease_expires_at?: string | null
          locked_at?: string | null
          locked_by?: string | null
          max_attempts?: number
          output?: Json | null
          started_at?: string | null
          status?: string
          step_index?: number
          step_type?: string
          updated_at?: string
          workflow_run_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workflow_step_runs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workflow_step_runs_workflow_run_id_fkey"
            columns: ["workflow_run_id"]
            isOneToOne: false
            referencedRelation: "workflow_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      workflow_templates: {
        Row: {
          created_at: string
          description: string | null
          is_active: boolean
          name: string
          requires_approval: boolean
          steps: Json
          template_key: string
          trigger_event: string
          version: number
        }
        Insert: {
          created_at?: string
          description?: string | null
          is_active?: boolean
          name: string
          requires_approval?: boolean
          steps?: Json
          template_key: string
          trigger_event: string
          version?: number
        }
        Update: {
          created_at?: string
          description?: string | null
          is_active?: boolean
          name?: string
          requires_approval?: boolean
          steps?: Json
          template_key?: string
          trigger_event?: string
          version?: number
        }
        Relationships: []
      }
      workflows: {
        Row: {
          action_arguments: Json
          action_capability: string | null
          action_tool_slug: string | null
          action_type: string
          company_id: string
          conditions: Json
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          is_active: boolean
          last_error: string | null
          last_run_at: string | null
          max_attempts: number
          payload_fields: string[] | null
          requires_approval: boolean
          run_count: number
          steps: Json
          template_key: string | null
          trigger_event: string
          trigger_source: string | null
          updated_at: string
          version: number
          webhook_url: string | null
        }
        Insert: {
          action_arguments?: Json
          action_capability?: string | null
          action_tool_slug?: string | null
          action_type?: string
          company_id: string
          conditions?: Json
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          is_active?: boolean
          last_error?: string | null
          last_run_at?: string | null
          max_attempts?: number
          payload_fields?: string[] | null
          requires_approval?: boolean
          run_count?: number
          steps?: Json
          template_key?: string | null
          trigger_event: string
          trigger_source?: string | null
          updated_at?: string
          version?: number
          webhook_url?: string | null
        }
        Update: {
          action_arguments?: Json
          action_capability?: string | null
          action_tool_slug?: string | null
          action_type?: string
          company_id?: string
          conditions?: Json
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          is_active?: boolean
          last_error?: string | null
          last_run_at?: string | null
          max_attempts?: number
          payload_fields?: string[] | null
          requires_approval?: boolean
          run_count?: number
          steps?: Json
          template_key?: string | null
          trigger_event?: string
          trigger_source?: string | null
          updated_at?: string
          version?: number
          webhook_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "workflows_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      workforce_settings: {
        Row: {
          company_id: string
          created_at: string | null
          default_end_time: string | null
          default_start_time: string | null
          id: string
          overtime_threshold_daily: number | null
          track_breaks: boolean | null
          updated_at: string | null
          weekly_hours: number | null
          work_model: string
        }
        Insert: {
          company_id: string
          created_at?: string | null
          default_end_time?: string | null
          default_start_time?: string | null
          id?: string
          overtime_threshold_daily?: number | null
          track_breaks?: boolean | null
          updated_at?: string | null
          weekly_hours?: number | null
          work_model?: string
        }
        Update: {
          company_id?: string
          created_at?: string | null
          default_end_time?: string | null
          default_start_time?: string | null
          id?: string
          overtime_threshold_daily?: number | null
          track_breaks?: boolean | null
          updated_at?: string | null
          weekly_hours?: number | null
          work_model?: string
        }
        Relationships: [
          {
            foreignKeyName: "workforce_settings_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_ai_preferences: {
        Row: {
          company_id: string
          default_email_provider: string | null
          default_language: string | null
          updated_at: string
        }
        Insert: {
          company_id: string
          default_email_provider?: string | null
          default_language?: string | null
          updated_at?: string
        }
        Update: {
          company_id?: string
          default_email_provider?: string | null
          default_language?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_ai_preferences_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_capabilities: {
        Row: {
          capability_id: string
          company_id: string
          connection_id: string | null
          discovered_at: string
          id: string
          last_verified_at: string
          provider: string
          status: string
        }
        Insert: {
          capability_id: string
          company_id: string
          connection_id?: string | null
          discovered_at?: string
          id?: string
          last_verified_at?: string
          provider: string
          status?: string
        }
        Update: {
          capability_id?: string
          company_id?: string
          connection_id?: string | null
          discovered_at?: string
          id?: string
          last_verified_at?: string
          provider?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_capabilities_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workspace_capabilities_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_events: {
        Row: {
          actor_type: string
          actor_user_id: string | null
          attempt_count: number
          available_at: string
          causation_id: string | null
          company_id: string
          correlation_id: string
          created_at: string
          entity_id: string | null
          entity_type: string | null
          event_version: number
          external_event_id: string | null
          id: string
          idempotency_key: string | null
          last_error: string | null
          locked_at: string | null
          locked_by: string | null
          occurred_at: string
          payload: Json
          processed_at: string | null
          source: string
          source_module: string
          status: string
          type: string
        }
        Insert: {
          actor_type?: string
          actor_user_id?: string | null
          attempt_count?: number
          available_at?: string
          causation_id?: string | null
          company_id: string
          correlation_id: string
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          event_version?: number
          external_event_id?: string | null
          id?: string
          idempotency_key?: string | null
          last_error?: string | null
          locked_at?: string | null
          locked_by?: string | null
          occurred_at?: string
          payload?: Json
          processed_at?: string | null
          source: string
          source_module: string
          status?: string
          type: string
        }
        Update: {
          actor_type?: string
          actor_user_id?: string | null
          attempt_count?: number
          available_at?: string
          causation_id?: string | null
          company_id?: string
          correlation_id?: string
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          event_version?: number
          external_event_id?: string | null
          id?: string
          idempotency_key?: string | null
          last_error?: string | null
          locked_at?: string | null
          locked_by?: string | null
          occurred_at?: string
          payload?: Json
          processed_at?: string | null
          source?: string
          source_module?: string
          status?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_events_causation_id_fkey"
            columns: ["causation_id"]
            isOneToOne: false
            referencedRelation: "workspace_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workspace_events_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      accept_invitation: { Args: { invite_token: string }; Returns: string }
      accept_quote_by_token: {
        Args: {
          _ip_hash: string
          _name: string
          _token_hash: string
          _user_agent: string
        }
        Returns: Json
      }
      accept_quote_by_token_checked: {
        Args: {
          _ip_hash: string
          _name: string
          _token_hash: string
          _user_agent: string
        }
        Returns: Json
      }
      activate_company: { Args: { _company_id: string }; Returns: boolean }
      active_strategy: {
        Args: { _company_id: string; _key?: string }
        Returns: {
          company_id: string
          created_at: string
          id: string
          key: string
          params: Json
          reason: string | null
          source_learning_id: string | null
          status: string
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "growth_strategies"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_update_employee: {
        Args: {
          _department: string
          _employee_id: string
          _full_name: string
          _is_active: boolean
          _phone: string
          _position: string
        }
        Returns: undefined
      }
      ads_budget_guard: {
        Args: {
          _at?: string
          _company_id: string
          _meta_campaign_id: string
          _new_daily_budget: number
        }
        Returns: Json
      }
      ads_campaign_performance: {
        Args: { _company_id: string; _days?: number }
        Returns: {
          conversions: number
          cost_per_conversion: number
          crm_leads: number
          daily_budget: number
          data_age_hours: number
          meta_campaign_id: string
          name: string
          spend: number
          status: string
        }[]
      }
      ai_budget_status: { Args: { _company_id: string }; Returns: Json }
      ai_create_quote: {
        Args: {
          _actor: string
          _company_id: string
          _customer_id?: string
          _deal_id?: string
          _discount_pct?: number
          _offer_id: string
          _quantity: number
          _valid_days?: number
        }
        Returns: Json
      }
      ai_invoice_from_quote: {
        Args: {
          _actor: string
          _company_id: string
          _customer_id?: string
          _due_days?: number
          _journey_id?: string
          _quote_id: string
        }
        Returns: Json
      }
      ai_memory_caller_company: {
        Args: { _company_id: string; _require_admin: boolean }
        Returns: string
      }
      ai_policy_resource_allowed: {
        Args: { _allowed: string[]; _value: string }
        Returns: boolean
      }
      ai_prepare_quote_delivery: {
        Args: {
          _actor: string
          _company_id: string
          _customer_id?: string
          _journey_id?: string
          _quote_id: string
          _token_hash: string
          _valid_days?: number
        }
        Returns: Json
      }
      ai_reissue_quote_link: {
        Args: {
          _actor: string
          _company_id: string
          _customer_id?: string
          _journey_id?: string
          _quote_id: string
          _token_hash: string
          _valid_days?: number
        }
        Returns: Json
      }
      ai_send_quote: {
        Args: {
          _actor: string
          _company_id: string
          _customer_id?: string
          _journey_id?: string
          _quote_id: string
          _token_hash: string
          _valid_days?: number
        }
        Returns: Json
      }
      ai_usage_summary: { Args: { _since?: string }; Returns: Json }
      apply_merchant_account_update: {
        Args: {
          _charges_enabled: boolean
          _company_id: string
          _details_submitted: boolean
          _event_id: string
          _stripe_account_id: string
        }
        Returns: {
          charges_enabled: boolean
          company_id: string
          connected_at: string
          connected_by: string | null
          details_submitted: boolean
          last_event_id: string | null
          provider: string
          status: string
          stripe_account_id: string
          updated_at: string
          verified_at: string | null
        }
        SetofOptions: {
          from: "*"
          to: "payment_merchant_accounts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      attach_invoice_checkout: {
        Args: { _id: string; _session_id: string; _url: string }
        Returns: boolean
      }
      attach_invoice_checkout_session: {
        Args: {
          p_company_id: string
          p_reference_id: string
          p_session_id: string
        }
        Returns: undefined
      }
      book_meeting: {
        Args: {
          _attendee_email?: string
          _attendee_name?: string
          _booked_by?: string
          _company_id: string
          _customer_id: string
          _idempotency_key: string
          _location?: string
          _purpose: string
          _rescheduled_from?: string
          _starts_at: string
        }
        Returns: Json
      }
      booking_caller_ok: { Args: { _company_id: string }; Returns: boolean }
      bootstrap_company: {
        Args: {
          _applicant_role?: string
          _billing_mode?: string
          _company_size?: string
          _country?: string
          _cvr?: string
          _full_name: string
          _industry?: string
          _name: string
          _timezone?: string
        }
        Returns: string
      }
      bootstrap_company_admin: {
        Args: { _company_id: string }
        Returns: undefined
      }
      bootstrap_company_profile: {
        Args: { _company_id: string; _full_name: string }
        Returns: undefined
      }
      can_approve_tenant_offers: {
        Args: { _company_id: string }
        Returns: boolean
      }
      can_grant_shift_permissions: {
        Args: { _user_id: string }
        Returns: boolean
      }
      can_manage_shifts: { Args: { _user_id: string }; Returns: boolean }
      cancel_meeting: {
        Args: { _by?: string; _meeting_id: string; _reason: string }
        Returns: Json
      }
      check_outreach: {
        Args: {
          _channel: string
          _company_id: string
          _customer_id?: string
          _email: string
          _purpose: string
        }
        Returns: Json
      }
      check_usage_quota: {
        Args: { _company_id: string; _quota_type: string }
        Returns: boolean
      }
      claim_access_code_attempt: {
        Args: { _company_id: string; _max_per_hour: number; _user_id: string }
        Returns: number
      }
      claim_ai_action_by_policy: {
        Args: { _action_id: string; _company_id: string }
        Returns: Json
      }
      claim_ai_action_execution: {
        Args: {
          p_action_id: string
          p_allow_retry?: boolean
          p_approved_by: string
          p_company_id: string
        }
        Returns: {
          action_id: string
          action_type: string
          approved_at: string | null
          approved_by: string | null
          attempt_count: number
          category: string
          company_id: string
          confirmation_required: boolean
          connector: string
          created_at: string
          entity_id: string | null
          entity_type: string | null
          executed_at: string | null
          executed_by_policy: boolean
          execution_function: string | null
          execution_payload: Json | null
          failure_reason: string | null
          headline: string
          id: string
          idempotency_key: string | null
          last_attempt_at: string | null
          metadata: Json
          payload: Json | null
          policy_decision: Json | null
          policy_id: string | null
          policy_version: number | null
          preview: Json
          rationale: string | null
          rejected_at: string | null
          required_permission: string
          result: Json | null
          reviewed_by: string | null
          risk_level: string
          status: string
          suggested_by: string | null
          triggered_by_event: string | null
          updated_at: string
          user_id: string
          verification: Json | null
        }
        SetofOptions: {
          from: "*"
          to: "autopilot_actions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      claim_background_lease: {
        Args: { _holder: string; _name: string; _seconds: number }
        Returns: boolean
      }
      claim_checkout_closures: {
        Args: { _invoice_id?: string; _limit?: number }
        Returns: {
          account: string
          id: string
          session_id: string
        }[]
      }
      claim_comment_reply: {
        Args: { _company_id: string; _event_id: string }
        Returns: string
      }
      claim_due_journeys: {
        Args: {
          _lease_seconds?: number
          _limit?: number
          _per_tenant?: number
          _worker: string
        }
        Returns: Json
      }
      claim_email_delivery_jobs: {
        Args: { p_limit?: number }
        Returns: {
          attempts: number
          campaign_id: string
          campaign_job_id: string
          company_id: string
          delivery_id: string
          lock_token: string
          payload: Json
          recipient_email: string
          recipient_id: string
          recipient_name: string
          sender_user_id: string
        }[]
      }
      claim_meta_page: {
        Args: {
          p_company_id: string
          p_connection_id: string
          p_page_id: string
          p_page_name: string
          p_token_ciphertext: string
          p_token_iv: string
        }
        Returns: boolean
      }
      claim_workflow_runs: {
        Args: { p_limit?: number; p_worker: string }
        Returns: {
          attempt_count: number
          available_at: string
          cancelled_at: string | null
          company_id: string
          completed_at: string | null
          context: Json
          correlation_id: string
          created_at: string
          current_step: number
          event_id: string
          id: string
          last_error: string | null
          locked_at: string | null
          locked_by: string | null
          started_at: string | null
          status: string
          updated_at: string
          workflow_id: string
          workflow_version: number
        }[]
        SetofOptions: {
          from: "*"
          to: "workflow_runs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      claim_workflow_steps: {
        Args: { p_lease_seconds?: number; p_limit?: number; p_worker: string }
        Returns: {
          attempt_count: number
          available_at: string
          company_id: string
          completed_at: string | null
          created_at: string
          id: string
          idempotency_key: string
          input: Json
          last_error: string | null
          lease_expires_at: string | null
          locked_at: string | null
          locked_by: string | null
          max_attempts: number
          output: Json | null
          started_at: string | null
          status: string
          step_index: number
          step_type: string
          updated_at: string
          workflow_run_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "workflow_step_runs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      cleanup_old_sessions: { Args: never; Returns: number }
      company_has_access: { Args: { _company_id: string }; Returns: boolean }
      complete_email_delivery: {
        Args: {
          p_delivery_id: string
          p_error?: string
          p_lock_token: string
          p_provider_message_id?: string
          p_status: string
        }
        Returns: Json
      }
      complete_journey_run: {
        Args: {
          _blocked_reason?: string
          _detail?: Json
          _error_class?: string
          _next_action?: string
          _next_at?: string
          _outcome: string
          _retry_seconds?: number
          _run_id: string
          _worker: string
        }
        Returns: Json
      }
      complete_meeting: {
        Args: { _meeting_id: string; _notes?: string; _outcome: string }
        Returns: Json
      }
      confirm_business_facts: { Args: { _ids: string[] }; Returns: number }
      consume_invoice_payment_reference: {
        Args: { p_company_id: string; p_reference_id: string }
        Returns: undefined
      }
      consume_phone_pairing_attempt: {
        Args: { p_key_hash: string }
        Returns: boolean
      }
      control_email_campaign: {
        Args: { p_action: string; p_job_id: string }
        Returns: Json
      }
      convert_lead_to_deal: {
        Args: {
          p_currency?: string
          p_deal_name: string
          p_lead_id: string
          p_pipeline_stage_id?: string
          p_value?: number
        }
        Returns: {
          customer_id: string
          deal_id: string
          dedupe_result: string
          lead_id: string
        }[]
      }
      correct_business_fact: {
        Args: { _id: string; _valid_until?: string; _value: Json }
        Returns: {
          approval_status: string
          approved_at: string | null
          company_id: string
          confidence: number
          confirmed_by: string | null
          created_at: string
          created_by: string | null
          id: string
          memory_class: string
          memory_key: string
          memory_type: string
          pending_source_ref: string | null
          pending_source_type: string | null
          pending_value: Json | null
          source: string
          source_ref: string | null
          source_type: string
          state: string
          updated_at: string
          valid_until: string | null
          value: Json
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "ai_company_memory"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_growth_mission: {
        Args: {
          _budget_amount?: number
          _budget_currency?: string
          _deadline: string
          _goal_type: string
          _parent_id?: string
          _stop_criteria?: Json
          _strategy?: string
          _success_criteria?: Json
          _target_unit?: string
          _target_value: number
          _title: string
        }
        Returns: {
          approved_at: string | null
          approved_by: string | null
          budget_amount: number
          budget_currency: string
          company_id: string
          completed_at: string | null
          created_at: string
          created_by: string | null
          deadline: string
          goal_type: string
          id: string
          last_evaluated_at: string | null
          parent_id: string | null
          progress_value: number
          research_state: Json
          spent_amount: number
          status: string
          status_reason: string | null
          stop_criteria: Json
          strategy: string | null
          success_criteria: Json
          target_unit: string
          target_value: number
          title: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "growth_missions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_inbound_form: {
        Args: {
          _allowed_origins: string[]
          _consent_text: string
          _consent_version: string
          _marketing_consent_text?: string
          _name: string
        }
        Returns: {
          active: boolean
          allowed_origins: string[]
          company_id: string
          consent_text: string
          consent_version: string
          created_at: string
          created_by: string | null
          id: string
          marketing_consent_text: string | null
          max_per_hour: number
          name: string
          public_key: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "inbound_forms"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_invitation: {
        Args: {
          invite_email: string
          invite_role?: Database["public"]["Enums"]["app_role"]
        }
        Returns: string
      }
      create_invoice_payment_reference: {
        Args: {
          p_expires_at: string
          p_invoice_id: string
          p_token_hash: string
        }
        Returns: Json
      }
      create_manual_lead: {
        Args: { p_input: Json }
        Returns: {
          accounting_synced_at: string | null
          acquisition_detail: string | null
          acquisition_source: string | null
          address: string | null
          ai_recommendation: string | null
          ai_recommendation_at: string | null
          attribution: Json
          campaign_id: string | null
          city: string | null
          company_id: string
          company_name: string | null
          conversion_status: string
          converted_at: string | null
          converted_customer_id: string | null
          converted_deal_id: string | null
          converted_from_lead_id: string | null
          country: string | null
          created_at: string
          created_by: string | null
          crm_sync_synced_at: string | null
          currency: string | null
          customer_type: string | null
          dinero_contact_guid: string | null
          economic_customer_number: number | null
          email: string
          folder_id: string | null
          hubspot_contact_id: string | null
          id: string
          import_batch_id: string | null
          industry: string | null
          integration_id: string | null
          last_touched_at: string | null
          lead_source: string | null
          meta_leadgen_id: string | null
          name: string
          next_followup_at: string | null
          normalized_email: string | null
          normalized_phone: string | null
          notes: string | null
          owner_id: string | null
          phone: string | null
          pipedrive_person_id: string | null
          record_type: string
          salesforce_contact_id: string | null
          score: number | null
          source_event_id: string | null
          source_id: string | null
          status: Database["public"]["Enums"]["lead_status"] | null
          tags: string[] | null
          updated_at: string
          value: number | null
          vat_number: string | null
        }
        SetofOptions: {
          from: "*"
          to: "customers"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_phone_call_command: {
        Args: {
          p_device_id: string
          p_display_name?: string
          p_idempotency_key?: string
          p_lead_id?: string
          p_metadata?: Json
          p_phone_number: string
        }
        Returns: Json
      }
      create_phone_pairing_session: { Args: never; Returns: Json }
      current_user_is_deactivated: { Args: never; Returns: boolean }
      deal_close_evidence: {
        Args: { _company_id: string; _deal_id: string }
        Returns: Json
      }
      decide_control_room_request: {
        Args: {
          _correction?: Json
          _decision: string
          _request_id: string
          _rule?: Json
        }
        Returns: {
          action_name: string | null
          amount: number | null
          autopilot_action_id: string | null
          company_id: string
          consequence_accept: string | null
          consequence_reject: string | null
          created_at: string
          currency: string | null
          data_basis: Json
          decided_at: string | null
          decided_by: string | null
          decision: Json | null
          dedupe_key: string
          fact_key: string | null
          id: string
          journey_id: string | null
          kind: string
          mission_id: string | null
          recipient: string | null
          safe_alternative: string | null
          status: string
          title: string
          uncertainty: string | null
          why: string
        }
        SetofOptions: {
          from: "*"
          to: "control_room_requests"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      delete_draft_invoice: { Args: { p_invoice_id: string }; Returns: boolean }
      derive_strategy_proposal: {
        Args: { _company_id: string; _min_sample?: number }
        Returns: Json
      }
      disconnect_merchant_account: {
        Args: never
        Returns: {
          charges_enabled: boolean
          company_id: string
          connected_at: string
          connected_by: string | null
          details_submitted: boolean
          last_event_id: string | null
          provider: string
          status: string
          stripe_account_id: string
          updated_at: string
          verified_at: string | null
        }
        SetofOptions: {
          from: "*"
          to: "payment_merchant_accounts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      emit_workspace_event:
        | {
            Args: {
              _actor?: string
              _causation_id?: string
              _company_id: string
              _correlation_id?: string
              _entity_id?: string
              _entity_type?: string
              _event_version?: number
              _external_event_id?: string
              _idempotency_key?: string
              _occurred_at?: string
              _payload?: Json
              _source: string
              _type: string
            }
            Returns: string
          }
        | {
            Args: {
              _actor: string
              _company_id: string
              _entity_id: string
              _entity_type: string
              _payload: Json
              _source: string
              _type: string
            }
            Returns: string
          }
      enqueue_email_campaign: {
        Args: {
          p_campaign_id: string
          p_from_email?: string
          p_from_name?: string
          p_html_body: string
          p_idempotency_key: string
          p_max_attempts?: number
          p_reply_to?: string
          p_scheduled_at?: string
          p_text_body?: string
        }
        Returns: Json
      }
      evaluate_ai_action_policy: {
        Args: {
          _action_name: string
          _at?: string
          _company_id: string
          _input: Json
        }
        Returns: Json
      }
      evaluate_growth_missions: { Args: { _now?: string }; Returns: number }
      evaluate_strategy_experiment: {
        Args: { _experiment_id: string }
        Returns: Json
      }
      find_contact_duplicates: {
        Args: { p_email: string; p_phone: string; p_workspace_id: string }
        Returns: {
          confidence: string
          customer_id: string
          email: string
          match_type: string
          name: string
          phone: string
          record_type: string
        }[]
      }
      finish_checkout_closure: {
        Args: { _closed: boolean; _error?: string; _id: string }
        Returns: undefined
      }
      finish_workflow_step: {
        Args: {
          p_error?: string
          p_output?: Json
          p_provider_reference?: string
          p_retryable?: boolean
          p_step_id: string
          p_success: boolean
          p_worker: string
        }
        Returns: undefined
      }
      forget_business_fact: { Args: { _id: string }; Returns: undefined }
      generate_activation_code: { Args: never; Returns: string }
      generate_employee_id: {
        Args: { company_prefix?: string }
        Returns: string
      }
      generate_invoice_number: {
        Args: { _company_id: string }
        Returns: string
      }
      get_active_webhooks_for_event: {
        Args: { _company_id: string; _event: string }
        Returns: {
          id: string
          secret_key: string
          url: string
        }[]
      }
      get_ambient_insights: { Args: never; Returns: Json }
      get_business_timeline: {
        Args: { p_entity_id: string; p_entity_type: string; p_limit?: number }
        Returns: {
          entity_id: string
          entity_type: string
          event_type: string
          id: string
          occurred_at: string
          payload: Json
          source: string
        }[]
      }
      get_company_by_activation_code: {
        Args: { _code: string }
        Returns: {
          id: string
          name: string
        }[]
      }
      get_company_for_user: {
        Args: { _company_id: string }
        Returns: {
          address: string
          bank_account_number: string
          bank_name: string
          bank_reg_number: string
          company_size: string
          compliance_checklist: Json
          created_at: string
          cvr: string
          email: string
          iban: string
          id: string
          industry: string
          logo_url: string
          mode: string
          name: string
          onboarding_completed: boolean
          onboarding_step: number
          payment_reference_note: string
          phone: string
          purchased_seats: number
          seat_limit_trial: number
          status: string
          subscription_status: string
          swift: string
          trial_ends_at: string
          updated_at: string
          website: string
        }[]
      }
      get_company_safe: {
        Args: { _company_id: string }
        Returns: {
          company_size: string
          id: string
          industry: string
          logo_url: string
          mode: string
          name: string
          status: string
        }[]
      }
      get_company_status: {
        Args: { _company_id: string }
        Returns: {
          compliance_checklist: Json
          mode: string
          status: string
        }[]
      }
      get_control_room_queue: {
        Args: { _limit?: number; _offset?: number }
        Returns: {
          action_id: string
          amount: number
          created_at: string
          currency: string
          href: string
          kind: string
          kind_count: number
          severity: string
          source_id: string
          title: string
          total_count: number
        }[]
      }
      get_dashboard_summary: { Args: never; Returns: Json }
      get_invitation_by_token: {
        Args: { _token: string }
        Returns: {
          company_name: string
          email: string
          expires_at: string
          role: Database["public"]["Enums"]["app_role"]
          status: string
        }[]
      }
      get_meta_connection_status: { Args: never; Returns: Json }
      get_meta_followup: { Args: never; Returns: Json }
      get_meta_profit: {
        Args: { p_account_id: string; p_from: string; p_to: string }
        Returns: Json
      }
      get_published_seo_pages: {
        Args: never
        Returns: {
          content: Json
          h1: string
          locale: string
          meta_description: string
          published_at: string
          slug: string
          title: string
        }[]
      }
      get_quote_by_token: { Args: { _token_hash: string }; Returns: Json }
      get_quote_by_token_checked: {
        Args: { _token_hash: string }
        Returns: Json
      }
      get_seat_usage: {
        Args: never
        Returns: {
          seat_limit: number
          used: number
        }[]
      }
      get_system_health_summary: { Args: { _hours?: number }; Returns: Json }
      get_user_company_id: { Args: { _user_id: string }; Returns: string }
      grant_ai_action_policy: {
        Args: {
          _action_name: string
          _allowed_resources?: string[]
          _channel?: string
          _currency?: string
          _max_amount?: number
          _max_discount_pct?: number
          _max_per_day?: number
          _purpose: string
          _valid_until?: string
        }
        Returns: {
          action_name: string
          allowed_resources: string[]
          channel: string | null
          company_id: string
          created_at: string
          currency: string | null
          granted_by: string
          id: string
          max_amount: number | null
          max_discount_pct: number | null
          max_per_day: number | null
          purpose: string
          revoke_reason: string | null
          revoked_at: string | null
          revoked_by: string | null
          status: string
          updated_at: string
          valid_from: string
          valid_until: string | null
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "ai_action_policies"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      growth_action_level: { Args: { _action: string }; Returns: number }
      growth_business_impact: {
        Args: { _from: string; _to: string }
        Returns: Json
      }
      growth_can_approve: { Args: { _user_id: string }; Returns: boolean }
      growth_can_operate: { Args: { _user_id: string }; Returns: boolean }
      growth_checkpoint: {
        Args: { _checkpoint: Json; _task_id: string; _worker: string }
        Returns: boolean
      }
      growth_claim_task: {
        Args: { _company_id?: string; _lease_seconds?: number; _worker: string }
        Returns: {
          agent_id: string
          attempts: number
          budget_usd: number
          checkpoint: Json | null
          company_id: string
          created_at: string
          created_by: string | null
          deadline_at: string | null
          id: string
          idempotency_key: string
          input: Json
          last_error: string | null
          lease_expires_at: string | null
          lease_owner: string | null
          max_attempts: number
          objective: string | null
          priority: number
          result: Json | null
          status: string
          timeout_seconds: number
          type: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "growth_tasks"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      growth_consume_approval: {
        Args: { _action: string; _company_id: string; _payload_hash: string }
        Returns: string
      }
      growth_decide_approval: {
        Args: { _approve: boolean; _reason?: string; _request_id: string }
        Returns: string
      }
      growth_decide_recommendation: {
        Args: { _approve: boolean; _id: string; _reason?: string }
        Returns: string
      }
      growth_enqueue_task: {
        Args: {
          _agent_id: string
          _budget_usd?: number
          _idempotency_key: string
          _input: Json
          _objective: string
          _priority?: number
          _type: string
        }
        Returns: string
      }
      growth_executable: {
        Args: { _agent_id: string; _type: string }
        Returns: boolean
      }
      growth_finish_task: {
        Args: {
          _error?: string
          _result: Json
          _status: string
          _task_id: string
          _worker: string
        }
        Returns: boolean
      }
      growth_is_system_admin: { Args: { _user_id: string }; Returns: boolean }
      growth_mark_recommendation_implemented: {
        Args: { _id: string; _implemented_on: string }
        Returns: string
      }
      growth_request_analytics_connection: {
        Args: { _ga4_property_id: string; _gsc_site_url: string }
        Returns: string
      }
      growth_reserve_budget: {
        Args: { _company_id: string; _usd: number }
        Returns: boolean
      }
      growth_seo_configure_site: {
        Args: {
          _crawl_every_hours?: number
          _enabled: boolean
          _llm_calls_per_day?: number
          _product_facts?: string
          _site_url: string
        }
        Returns: string
      }
      growth_seo_decide_draft: {
        Args: { _approve: boolean; _id: string; _note?: string }
        Returns: string
      }
      growth_seo_ingest_article: {
        Args: {
          _body: string
          _h1: string
          _lang: string
          _meta_description: string
          _review_model: string
          _review_notes: string
          _review_score: number
          _slug: string
          _title: string
          _token: string
          _worker_model: string
        }
        Returns: string
      }
      growth_seo_published_articles: {
        Args: { _company: string }
        Returns: {
          body: string
          h1: string
          lang: string
          meta_description: string
          path: string
          published_at: string
          title: string
        }[]
      }
      growth_seo_set_auto_publish: {
        Args: { _enabled: boolean; _max_per_day?: number; _min_score?: number }
        Returns: string
      }
      growth_seo_unpublish: {
        Args: { _id: string; _note?: string }
        Returns: string
      }
      growth_set_analytics_connection_status: {
        Args: { _company_id: string; _status: string }
        Returns: string
      }
      growth_set_budget: {
        Args: { _daily_usd: number; _task_usd: number }
        Returns: undefined
      }
      growth_settle_budget: {
        Args: { _actual: number; _company_id: string; _reserved: number }
        Returns: undefined
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      import_business_analysis_facts: {
        Args: { _analysis_id: string }
        Returns: number
      }
      increment_campaign_opens: {
        Args: { p_campaign_id: string }
        Returns: undefined
      }
      increment_campaign_replies: {
        Args: { p_campaign_id: string }
        Returns: undefined
      }
      increment_campaign_unsubs: {
        Args: { p_campaign_id: string }
        Returns: undefined
      }
      increment_usage_quota: {
        Args: { _amount?: number; _company_id: string; _quota_type: string }
        Returns: boolean
      }
      ingest_meta_lead:
        | {
            Args: {
              p_account_id: string
              p_ad_id?: string
              p_adset_id?: string
              p_campaign_id?: string
              p_company_id: string
              p_created_at?: string
              p_email: string
              p_external_lead_id: string
              p_form_id?: string
              p_name: string
              p_phone?: string
              p_raw?: Json
            }
            Returns: Json
          }
        | {
            Args: {
              p_email: string
              p_meta_ad_id: string
              p_meta_adset_id: string
              p_meta_campaign_id: string
              p_meta_form_id: string
              p_meta_leadgen_id: string
              p_meta_page_id: string
              p_name: string
              p_phone: string
              p_raw: Json
            }
            Returns: Json
          }
      ingest_openpost_comment: {
        Args: { _event: Json; _intent: string; _rule_id: string }
        Returns: Json
      }
      ingest_social_comment: {
        Args: { _event: Json; _intent: string }
        Returns: Json
      }
      ingest_web_form_submission: {
        Args: {
          _consent: Json
          _elapsed_ms?: number
          _fields: Json
          _honeypot?: string
          _ip_hash: string
          _origin: string
          _public_key: string
          _submission_key: string
        }
        Returns: Json
      }
      invalidate_invoice_checkouts: {
        Args: { _invoice_id: string }
        Returns: undefined
      }
      invoice_outstanding: { Args: { _invoice_id: string }; Returns: number }
      invoice_year: { Args: { _at: string }; Returns: string }
      is_company_admin: { Args: { _user_id: string }; Returns: boolean }
      is_readonly: { Args: { _user_id: string }; Returns: boolean }
      issue_mcp_token: {
        Args: { _name: string }
        Returns: {
          id: string
          prefix: string
          token: string
        }[]
      }
      issue_quote_acceptance_link: {
        Args: { _quote_id: string; _token_hash: string; _valid_days?: number }
        Returns: {
          company_id: string
          content_hash: string
          created_at: string
          created_by: string | null
          expires_at: string
          id: string
          pending_delivery: boolean
          quote_id: string
          quote_version: number
          revoked_at: string | null
          token_hash: string
          used_at: string | null
        }
        SetofOptions: {
          from: "*"
          to: "quote_acceptance_links"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      issue_quote_link_internal: {
        Args: {
          _actor: string
          _quote: Database["public"]["Tables"]["quotes"]["Row"]
          _token_hash: string
          _valid_days: number
        }
        Returns: {
          company_id: string
          content_hash: string
          created_at: string
          created_by: string | null
          expires_at: string
          id: string
          pending_delivery: boolean
          quote_id: string
          quote_version: number
          revoked_at: string | null
          token_hash: string
          used_at: string | null
        }
        SetofOptions: {
          from: "*"
          to: "quote_acceptance_links"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      join_company_by_code: { Args: { _code: string }; Returns: string }
      journey_apply: {
        Args: {
          _action: string
          _actor: string
          _evidence?: Json
          _journey_id: string
          _to: string
        }
        Returns: string
      }
      journey_apply_quote_sent: {
        Args: { _journey_id: string; _quote_id: string }
        Returns: undefined
      }
      journey_assert_binding: {
        Args: {
          _company_id: string
          _customer_id: string
          _journey_id: string
          _q: Database["public"]["Tables"]["quotes"]["Row"]
        }
        Returns: undefined
      }
      journey_binding_rejected: {
        Args: {
          _company_id: string
          _detail?: Json
          _journey_id: string
          _kind: string
          _ref: string
        }
        Returns: undefined
      }
      journey_binding_resolved: {
        Args: { _journey_id: string }
        Returns: undefined
      }
      journey_deliver_quote: {
        Args: { _company_id: string; _quote_id: string }
        Returns: undefined
      }
      journey_event: {
        Args: {
          _action: string
          _actor: string
          _channel?: string
          _company_id: string
          _customer_id: string
          _evidence?: Json
          _to: string
        }
        Returns: string
      }
      journey_finish_action: {
        Args: {
          _action_id: string
          _error?: string
          _ok: boolean
          _result: Json
        }
        Returns: undefined
      }
      journey_for_customer: {
        Args: {
          _channel: string
          _company_id: string
          _customer_id: string
          _mission_id?: string
          _stage: string
        }
        Returns: string
      }
      journey_gate_action: {
        Args: {
          _action_name: string
          _input: Json
          _journey_id: string
          _reason: string
          _request?: Json
        }
        Returns: Json
      }
      journey_mark_follow_up: {
        Args: { _journey_id: string }
        Returns: undefined
      }
      journey_past_acceptance: { Args: { _stage: string }; Returns: boolean }
      journey_plan: {
        Args: { _j: Database["public"]["Tables"]["sales_journeys"]["Row"] }
        Returns: {
          action: string
          due_at: string
        }[]
      }
      journey_queue_health: { Args: never; Returns: Json }
      journey_quote_replaceable: {
        Args: { _quote_id: string }
        Returns: boolean
      }
      journey_stage_rank: { Args: { _stage: string }; Returns: number }
      journey_transition_allowed: {
        Args: { _actor: string; _from: string; _to: string }
        Returns: boolean
      }
      link_business_entities: {
        Args: {
          p_company_id: string
          p_from_id: string
          p_from_type: string
          p_metadata?: Json
          p_relationship: string
          p_source_event_id?: string
          p_to_id: string
          p_to_type: string
        }
        Returns: string
      }
      list_leads: {
        Args: {
          p_campaign_id?: string
          p_folder_id?: string
          p_industry?: string
          p_owner_id?: string
          p_page?: number
          p_page_size?: number
          p_search?: string
          p_sort_direction?: string
          p_sort_field?: string
          p_source_id?: string
          p_status?: string
          p_tag_logic?: string
          p_tags?: string[]
        }
        Returns: Json
      }
      log_activity: {
        Args: {
          _action_type: string
          _company_id: string
          _description?: string
          _entity_id?: string
          _entity_type?: string
          _metadata?: Json
          _user_id: string
        }
        Returns: undefined
      }
      log_power_dialer_call: {
        Args: {
          _callback_at?: string
          _duration_seconds?: number
          _handoff_method?: string
          _lead_id: string
          _notes?: string
          _outcome: string
          _phone_number: string
          _platform?: string
        }
        Returns: string
      }
      mark_comment_private_reply: {
        Args: { _company_id: string; _event_id: string }
        Returns: boolean
      }
      mark_inbound_first_action: {
        Args: { _action: string; _company_id: string; _submission_id: string }
        Returns: string
      }
      mark_invoice_payment_requested: {
        Args: {
          _company_id: string
          _invoice_id: string
          _provider: string
          _provider_ref: string
        }
        Returns: Json
      }
      mark_workflow_step_attention: {
        Args: { p_error: string; p_step_id: string; p_worker: string }
        Returns: undefined
      }
      meeting_slots: {
        Args: {
          _company_id: string
          _from: string
          _ignore_meeting?: string
          _limit?: number
          _to: string
        }
        Returns: {
          ends_at: string
          starts_at: string
        }[]
      }
      meta_capi_checkout: {
        Args: { p_id: string; p_worker: string }
        Returns: {
          dataset_id: string
          token_ciphertext: string
          token_iv: string
        }[]
      }
      meta_capi_claim: {
        Args: { p_limit?: number; p_worker: string }
        Returns: {
          email: string
          event_name: string
          id: string
          meta_lead_id: string
          occurred_at: string
          phone: string
        }[]
      }
      meta_capi_configure: {
        Args: {
          p_company_id: string
          p_consent_version: string
          p_dataset_id: string
          p_enabled: boolean
          p_token_ciphertext: string
          p_token_iv: string
          p_user_id: string
        }
        Returns: undefined
      }
      meta_capi_enqueue: {
        Args: { p_company_id: string; p_contact_id: string; p_event: string }
        Returns: undefined
      }
      meta_capi_finish: {
        Args: {
          p_error?: string
          p_id: string
          p_outcome: string
          p_token_iv?: string
          p_trace?: string
          p_worker: string
        }
        Returns: undefined
      }
      meta_capi_lead_for: {
        Args: { p_company_id: string; p_customer_id: string; p_deal_id: string }
        Returns: string
      }
      meta_followup_claim: {
        Args: never
        Returns: {
          address: string
          body: string
          booking_url: string
          channel: string
          company_id: string
          id: string
          name: string
          salesperson_id: string
          sms_from: string
          subject: string
        }[]
      }
      meta_followup_finish: {
        Args: {
          p_id: string
          p_outcome: string
          p_provider_id?: string
          p_reason?: string
        }
        Returns: undefined
      }
      meta_followup_value: {
        Args: { p_names: string[]; p_raw: Json }
        Returns: string
      }
      mission_is_admin: { Args: { _user: string }; Returns: boolean }
      mission_progress_apply: {
        Args: {
          _company_id: string
          _delta: number
          _detail?: Json
          _idempotency_key: string
          _mission_id: string
        }
        Returns: {
          approved_at: string | null
          approved_by: string | null
          budget_amount: number
          budget_currency: string
          company_id: string
          completed_at: string | null
          created_at: string
          created_by: string | null
          deadline: string
          goal_type: string
          id: string
          last_evaluated_at: string | null
          parent_id: string | null
          progress_value: number
          research_state: Json
          spent_amount: number
          status: string
          status_reason: string | null
          stop_criteria: Json
          strategy: string | null
          success_criteria: Json
          target_unit: string
          target_value: number
          title: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "growth_missions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      mission_scorecard: { Args: { _mission_id: string }; Returns: Json }
      mission_scorecard_internal: {
        Args: { _mission_id: string }
        Returns: Json
      }
      monitor_promoted_strategy: {
        Args: { _experiment_id: string }
        Returns: Json
      }
      my_ads_performance: {
        Args: { _days?: number }
        Returns: {
          conversions: number
          cost_per_conversion: number
          crm_leads: number
          daily_budget: number
          data_age_hours: number
          meta_campaign_id: string
          name: string
          spend: number
          status: string
        }[]
      }
      negotiate_quote: {
        Args: {
          _actor: string
          _company_id: string
          _quote_id: string
          _requested_discount_pct: number
        }
        Returns: Json
      }
      normalize_phone_number: { Args: { p_phone: string }; Returns: string }
      open_control_room_request: {
        Args: { _company_id: string; _request: Json }
        Returns: string
      }
      portal_listings: {
        Args: { _offer_id?: string; _slug?: string }
        Returns: {
          category: string
          city: string
          company_description: string
          company_name: string
          consent_text: string
          contact_email: string
          currency: string
          cvr_number: string
          not_included: string
          offer_description: string
          offer_id: string
          offer_name: string
          postal_address: string
          price_note: string
          price_unit: string
          privacy_url: string
          slug: string
          unit_price: number
          unit_price_incl_vat: number
          vat_rate: number
        }[]
      }
      portal_request: {
        Args: {
          _consent: Json
          _elapsed_ms?: number
          _expected_total: number
          _fields: Json
          _honeypot?: string
          _ip_hash: string
          _offer_id: string
          _origin: string
          _preferred_time: string
          _quantity: number
          _slug: string
          _submission_key: string
        }
        Returns: Json
      }
      propose_ads_optimizations: {
        Args: { _company_id: string; _min_spend?: number }
        Returns: Json
      }
      propose_business_fact: {
        Args: {
          _company_id?: string
          _confidence?: number
          _key: string
          _memory_class?: string
          _source_ref?: string
          _source_type?: string
          _valid_until?: string
          _value: Json
        }
        Returns: {
          approval_status: string
          approved_at: string | null
          company_id: string
          confidence: number
          confirmed_by: string | null
          created_at: string
          created_by: string | null
          id: string
          memory_class: string
          memory_key: string
          memory_type: string
          pending_source_ref: string | null
          pending_source_type: string | null
          pending_value: Json | null
          source: string
          source_ref: string | null
          source_type: string
          state: string
          updated_at: string
          valid_until: string | null
          value: Json
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "ai_company_memory"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      propose_strategy_change: {
        Args: {
          _company_id: string
          _key: string
          _learning_id?: string
          _max_days?: number
          _metric?: string
          _min_sample?: number
          _params: Json
          _reason: string
        }
        Returns: Json
      }
      qualify_leads: {
        Args: { _customer_ids: string[]; _mission_id?: string }
        Returns: Json
      }
      quarantine_orphan_email_deliveries: { Args: never; Returns: undefined }
      quote_confirm_delivery_by_token: {
        Args: { _token_hash: string }
        Returns: undefined
      }
      quote_content_hash: {
        Args: { _q: Database["public"]["Tables"]["quotes"]["Row"] }
        Returns: string
      }
      quote_customer_follows: {
        Args: { _deal_id: string; _new: string; _old: string }
        Returns: boolean
      }
      quote_to_invoice: {
        Args: {
          p_due_date?: string
          p_invoice_number?: string
          p_quote_id: string
        }
        Returns: Json
      }
      record_access_code_redemption: {
        Args: {
          _company_id: string
          _fingerprint: string
          _max_companies?: number
          _user_id: string
        }
        Returns: boolean
      }
      record_ai_usage: { Args: { _event: Json }; Returns: string }
      record_contact_basis: {
        Args: {
          _basis: string
          _channel: string
          _company_id: string
          _customer_id?: string
          _email: string
          _evidence: Json
          _expires_at?: string
        }
        Returns: string
      }
      record_customer_consent: {
        Args: {
          _customer_id: string
          _how: string
          _obtained_at: string
          _statement: string
        }
        Returns: string
      }
      record_email_delivery_event: {
        Args: {
          p_company_id: string
          p_event_type: string
          p_occurred_at?: string
          p_payload?: Json
          p_provider_event_id: string
          p_provider_message_id: string
        }
        Returns: Json
      }
      record_gmail_push: {
        Args: { _email: string; _history_id: string; _message_id: string }
        Returns: Json
      }
      record_invoice_payment_failure: {
        Args: { _company_id: string; _invoice_id: string; _reason: string }
        Returns: undefined
      }
      record_journey_needs: {
        Args: {
          _facts: Json
          _journey_id: string
          _offer_id?: string
          _source_ref: string
        }
        Returns: Json
      }
      record_meeting_sync: {
        Args: { _external_event_id?: string; _meeting_id: string; _ok: boolean }
        Returns: undefined
      }
      record_mission_progress: {
        Args: {
          _company_id: string
          _delta: number
          _detail?: Json
          _idempotency_key: string
          _mission_id: string
        }
        Returns: {
          approved_at: string | null
          approved_by: string | null
          budget_amount: number
          budget_currency: string
          company_id: string
          completed_at: string | null
          created_at: string
          created_by: string | null
          deadline: string
          goal_type: string
          id: string
          last_evaluated_at: string | null
          parent_id: string | null
          progress_value: number
          research_state: Json
          spent_amount: number
          status: string
          status_reason: string | null
          stop_criteria: Json
          strategy: string | null
          success_criteria: Json
          target_unit: string
          target_value: number
          title: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "growth_missions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      record_social_message: { Args: { _message: Json }; Returns: Json }
      record_voice_message: {
        Args: {
          _call_id: string
          _callback_number?: string
          _create_task?: boolean
          _description: string
          _summary: string
          _title: string
        }
        Returns: Json
      }
      redact_operational_log_payloads: {
        Args: { _batch?: number; _dry_run?: boolean; _older_than_days: number }
        Returns: Json
      }
      regenerate_activation_code: {
        Args: { _company_id: string }
        Returns: string
      }
      register_invoice_payment: {
        Args: {
          p_amount: number
          p_external_reference?: string
          p_idempotency_key?: string
          p_invoice_id: string
          p_metadata?: Json
          p_paid_at?: string
          p_payment_method: string
        }
        Returns: Json
      }
      register_invoice_payment_service:
        | {
            Args: {
              p_amount: number
              p_company_id: string
              p_external_reference?: string
              p_idempotency_key: string
              p_invoice_id: string
              p_metadata?: Json
              p_payment_method: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_amount: number
              p_company_id: string
              p_external_reference: string
              p_idempotency_key: string
              p_invoice_id: string
              p_metadata?: Json
              p_paid_at: string
              p_payment_method: string
            }
            Returns: Json
          }
      register_merchant_account: {
        Args: {
          _actor: string
          _company_id: string
          _stripe_account_id: string
        }
        Returns: {
          charges_enabled: boolean
          company_id: string
          connected_at: string
          connected_by: string | null
          details_submitted: boolean
          last_event_id: string | null
          provider: string
          status: string
          stripe_account_id: string
          updated_at: string
          verified_at: string | null
        }
        SetofOptions: {
          from: "*"
          to: "payment_merchant_accounts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      reject_business_fact: { Args: { _id: string }; Returns: undefined }
      reject_deactivated_user: { Args: never; Returns: undefined }
      renew_email_delivery_lease: {
        Args: { p_delivery_id: string; p_lock_token: string }
        Returns: boolean
      }
      reschedule_meeting: {
        Args: {
          _by?: string
          _idempotency_key: string
          _meeting_id: string
          _new_starts_at: string
        }
        Returns: Json
      }
      reserve_invoice_checkout: {
        Args: {
          _account: string
          _company_id: string
          _currency?: string
          _invoice_id: string
          _origin: string
        }
        Returns: Json
      }
      reserve_mission_budget: {
        Args: {
          _amount: number
          _company_id: string
          _detail?: Json
          _idempotency_key: string
          _mission_id: string
        }
        Returns: boolean
      }
      reserve_phone_purchase: {
        Args: { _company_id: string; _user_id: string }
        Returns: string
      }
      reserve_platform_call: { Args: { _company_id: string }; Returns: string }
      reserve_workflow_side_effect: {
        Args: { p_provider: string; p_step_id: string; p_worker: string }
        Returns: Json
      }
      resolve_email_customer: {
        Args: { _company_id: string; _email: string }
        Returns: string
      }
      resolve_external_identity: {
        Args: {
          p_company_id: string
          p_entity_id: string
          p_entity_type: string
          p_external_account_id: string
          p_external_entity_id: string
          p_external_entity_type: string
          p_identity_data?: Json
          p_integration_id: string
          p_provider: string
        }
        Returns: {
          company_id: string
          created_at: string
          entity_id: string
          entity_type: string
          external_account_id: string
          external_entity_id: string
          external_entity_type: string
          first_seen_at: string
          id: string
          identity_data: Json
          integration_id: string | null
          last_seen_at: string
          provider: string
        }
        SetofOptions: {
          from: "*"
          to: "external_identities"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      resolve_invoice_payment_reference: {
        Args: { p_session_id: string; p_token_hash: string }
        Returns: {
          amount: number
          company_id: string
          invoice_id: string
          reference_id: string
        }[]
      }
      resolve_mcp_token: {
        Args: { _token: string }
        Returns: {
          company_id: string
          token_id: string
          user_id: string
        }[]
      }
      revoke_ai_action_policy: {
        Args: { _policy_id: string; _reason?: string }
        Returns: {
          action_name: string
          allowed_resources: string[]
          channel: string | null
          company_id: string
          created_at: string
          currency: string | null
          granted_by: string
          id: string
          max_amount: number | null
          max_discount_pct: number | null
          max_per_day: number | null
          purpose: string
          revoke_reason: string | null
          revoked_at: string | null
          revoked_by: string | null
          status: string
          updated_at: string
          valid_from: string
          valid_until: string | null
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "ai_action_policies"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      revoke_invitation: { Args: { invitation_id: string }; Returns: boolean }
      revoke_phone_device: { Args: { p_device_id: string }; Returns: boolean }
      rollback_strategy: { Args: { _key?: string }; Returns: Json }
      route_incoming_email: {
        Args: { p_company_id: string; p_email_id: string }
        Returns: Json
      }
      save_booking_settings: {
        Args: { _settings: Json }
        Returns: {
          buffer_minutes: number
          calendar_id: string | null
          calendar_sync_attempted_at: string | null
          calendar_synced_at: string | null
          company_id: string
          default_location: string | null
          max_days_ahead: number
          min_notice_hours: number
          provider: string
          slot_minutes: number
          timezone: string
          updated_at: string
          updated_by: string | null
          working_hours: Json
        }
        SetofOptions: {
          from: "*"
          to: "booking_settings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      save_calendar_busy: {
        Args: { _busy: Json; _company_id: string; _from: string; _to: string }
        Returns: number
      }
      save_gmail_watch: {
        Args: {
          _account_id: string
          _expires_at: string
          _history_id: string
          _status: string
        }
        Returns: undefined
      }
      save_meta_followup: { Args: { p: Json }; Returns: undefined }
      save_mission_research_state: {
        Args: { _company_id: string; _mission_id: string; _state: Json }
        Returns: undefined
      }
      save_mission_strategy: {
        Args: { _company_id: string; _mission_id: string; _strategy: Json }
        Returns: Json
      }
      save_offer_sales_rules: {
        Args: {
          _objection_answers: Json
          _offer_id: string
          _required_needs: string[]
          _requires_meeting: boolean
        }
        Returns: {
          approved_at: string | null
          approved_by: string | null
          company_id: string
          created_at: string
          created_by: string | null
          currency: string
          description: string
          id: string
          min_unit_price: number | null
          name: string
          not_included: string
          objection_answers: Json
          price_note: string | null
          price_unit: string | null
          public_listed: boolean
          required_needs: string[]
          requires_meeting: boolean
          status: string
          target_customers: string
          unit_price: number | null
          updated_at: string
          vat_rate: number
        }
        SetofOptions: {
          from: "*"
          to: "tenant_offers"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      save_voice_inbound_number: {
        Args: {
          _agent_id: string
          _enabled: boolean
          _greeting?: string
          _phone_number: string
          _transfer_number?: string
        }
        Returns: {
          agent_id: string
          company_id: string
          created_at: string
          enabled: boolean
          greeting: string | null
          id: string
          phone_number: string
          transfer_number: string | null
          updated_at: string
          updated_by: string | null
        }
        SetofOptions: {
          from: "*"
          to: "voice_inbound_numbers"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      scheduler_health: { Args: never; Returns: Json }
      seo_autopilot_cron_secret_matches: {
        Args: { candidate: string }
        Returns: boolean
      }
      set_ai_budget: { Args: { _monthly_limit_dkk: number }; Returns: Json }
      set_company_mode: {
        Args: { _company_id: string; _mode: string }
        Returns: boolean
      }
      set_content_variant: {
        Args: { _id: string; _platform: string; _text: string }
        Returns: undefined
      }
      set_growth_mission_status: {
        Args: { _mission_id: string; _reason?: string; _status: string }
        Returns: {
          approved_at: string | null
          approved_by: string | null
          budget_amount: number
          budget_currency: string
          company_id: string
          completed_at: string | null
          created_at: string
          created_by: string | null
          deadline: string
          goal_type: string
          id: string
          last_evaluated_at: string | null
          parent_id: string | null
          progress_value: number
          research_state: Json
          spent_amount: number
          status: string
          status_reason: string | null
          stop_criteria: Json
          strategy: string | null
          success_criteria: Json
          target_unit: string
          target_value: number
          title: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "growth_missions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_inbound_form_active: {
        Args: { _active: boolean; _form_id: string }
        Returns: {
          active: boolean
          allowed_origins: string[]
          company_id: string
          consent_text: string
          consent_version: string
          created_at: string
          created_by: string | null
          id: string
          marketing_consent_text: string | null
          max_per_hour: number
          name: string
          public_key: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "inbound_forms"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_invoice_cost: {
        Args: { p_amount: number; p_invoice_id: string }
        Returns: undefined
      }
      set_portal_profile: {
        Args: {
          _category: string
          _city: string
          _contact_email: string
          _cvr_number?: string
          _description: string
          _display_name: string
          _origin: string
          _postal_address?: string
          _privacy_approved?: boolean
          _privacy_url: string
          _published: boolean
        }
        Returns: string
      }
      set_sales_autopilot: {
        Args: {
          _disabled_channels?: string[]
          _follow_up_days?: number
          _max_follow_ups?: number
          _paused: boolean
        }
        Returns: {
          company_id: string
          disabled_channels: string[]
          follow_up_days: number
          max_follow_ups: number
          paused: boolean
          updated_at: string
          updated_by: string | null
        }
        SetofOptions: {
          from: "*"
          to: "sales_autopilot_settings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      settle_invoice_checkout: {
        Args: { _session_id: string }
        Returns: undefined
      }
      social_account_company: {
        Args: { _account_id: string; _platform: string }
        Returns: string
      }
      social_claim_post_for_publish: {
        Args: { p_company_id: string; p_post_id: string }
        Returns: Json
      }
      social_reply_window: {
        Args: { _company_id: string; _customer_id: string }
        Returns: Json
      }
      start_inbound_voice_call: {
        Args: { _call_sid: string; _from: string; _to: string }
        Returns: Json
      }
      store_research_candidate: {
        Args: {
          _candidate: Json
          _company_id: string
          _mission_id: string
          _qualified: boolean
          _reasons: string[]
          _score: number
        }
        Returns: Json
      }
      strategy_arm_stats: {
        Args: {
          _company_id: string
          _key: string
          _metric: string
          _scope?: string
          _since: string
          _version: number
        }
        Returns: {
          n: number
          opted_out: number
          successes: number
        }[]
      }
      strategy_params_valid: {
        Args: { _key: string; _params: Json }
        Returns: boolean
      }
      strategy_release_journeys: {
        Args: { _company_id: string; _key: string; _version: number }
        Returns: number
      }
      transition_deal_stage: {
        Args: {
          p_deal_id: string
          p_expected_version?: number
          p_target_stage: string
        }
        Returns: Json
      }
      transition_deal_stage_service: {
        Args: {
          p_actor: string
          p_company_id: string
          p_deal_id: string
          p_target_stage: string
        }
        Returns: Json
      }
      transition_quote: {
        Args: {
          p_expected_version?: number
          p_quote_id: string
          p_target_status: string
        }
        Returns: Json
      }
      two_proportion_z: {
        Args: { _n1: number; _n2: number; _s1: number; _s2: number }
        Returns: number
      }
      update_compliance_item: {
        Args: { _company_id: string; _item: string; _value: boolean }
        Returns: Json
      }
      update_deal_stage: {
        Args: { p_deal_id: string; p_stage: string }
        Returns: {
          changed: boolean
          company_id: string
          customer_id: string
          id: string
          stage: string
          title: string
          value: number
        }[]
      }
      update_lead_status: {
        Args: {
          p_lead_id: string
          p_status: Database["public"]["Enums"]["lead_status"]
        }
        Returns: {
          changed: boolean
          company_id: string
          email: string
          id: string
          name: string
          status: Database["public"]["Enums"]["lead_status"]
        }[]
      }
      update_task_status: {
        Args: {
          p_status: Database["public"]["Enums"]["task_status"]
          p_task_id: string
        }
        Returns: {
          changed: boolean
          company_id: string
          id: string
          status: Database["public"]["Enums"]["task_status"]
          title: string
        }[]
      }
      update_webhook_counters: {
        Args: { _success: boolean; _webhook_id: string }
        Returns: undefined
      }
      user_is_deactivated: { Args: { _user_id: string }; Returns: boolean }
      validate_activation_code: { Args: { _code: string }; Returns: string }
      verify_scheduler_secret: { Args: { candidate: string }; Returns: boolean }
      void_invoice: {
        Args: {
          p_expected_version?: number
          p_invoice_id: string
          p_reason: string
        }
        Returns: Json
      }
      withdraw_contact_basis: {
        Args: { _company_id: string; _email: string; _reason: string }
        Returns: number
      }
    }
    Enums: {
      app_role:
        | "system_admin"
        | "company_admin"
        | "manager"
        | "employee"
        | "readonly"
        | "partner"
        | "owner"
      invoice_status: "draft" | "sent" | "paid" | "overdue" | "cancelled"
      lead_status:
        | "new"
        | "contacted"
        | "qualified"
        | "unqualified"
        | "customer"
      leave_status: "pending" | "approved" | "rejected"
      leave_type: "vacation" | "sick" | "personal" | "other"
      payment_status: "pending" | "completed" | "failed"
      recruitment_status: "open" | "interviewing" | "closed" | "filled"
      task_status: "pending" | "in_progress" | "completed"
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      app_role: [
        "system_admin",
        "company_admin",
        "manager",
        "employee",
        "readonly",
        "partner",
        "owner",
      ],
      invoice_status: ["draft", "sent", "paid", "overdue", "cancelled"],
      lead_status: ["new", "contacted", "qualified", "unqualified", "customer"],
      leave_status: ["pending", "approved", "rejected"],
      leave_type: ["vacation", "sick", "personal", "other"],
      payment_status: ["pending", "completed", "failed"],
      recruitment_status: ["open", "interviewing", "closed", "filled"],
      task_status: ["pending", "in_progress", "completed"],
    },
  },
} as const
