export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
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
      ai_tool_calls: {
        Row: {
          actor: string
          audience: string
          conversation_id: string | null
          created_at: string
          duration_ms: number
          error_code: string | null
          id: string
          input: Json
          ok: boolean
          seller_id: string
          tool_name: string
          workspace_id: string | null
        }
        Insert: {
          actor: string
          audience: string
          conversation_id?: string | null
          created_at?: string
          duration_ms: number
          error_code?: string | null
          id?: string
          input?: Json
          ok: boolean
          seller_id: string
          tool_name: string
          workspace_id?: string | null
        }
        Update: {
          actor?: string
          audience?: string
          conversation_id?: string | null
          created_at?: string
          duration_ms?: number
          error_code?: string | null
          id?: string
          input?: Json
          ok?: boolean
          seller_id?: string
          tool_name?: string
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_tool_calls_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      approval_requests: {
        Row: {
          action: Json
          action_kind: Database["public"]["Enums"]["approval_action_kind"]
          created_at: string
          decided_at: string | null
          entity_id: string
          entity_type: Database["public"]["Enums"]["approval_entity_type"]
          executed_at: string | null
          expires_at: string
          failure_reason: string | null
          id: string
          reasons: Database["public"]["Enums"]["approval_reason"][]
          requested_by: Database["public"]["Enums"]["approval_requester"]
          reviewer_id: string | null
          reviewer_note: string | null
          seller_id: string
          status: Database["public"]["Enums"]["approval_status"]
          workspace_id: string
        }
        Insert: {
          action: Json
          action_kind: Database["public"]["Enums"]["approval_action_kind"]
          created_at?: string
          decided_at?: string | null
          entity_id: string
          entity_type: Database["public"]["Enums"]["approval_entity_type"]
          executed_at?: string | null
          expires_at?: string
          failure_reason?: string | null
          id?: string
          reasons: Database["public"]["Enums"]["approval_reason"][]
          requested_by: Database["public"]["Enums"]["approval_requester"]
          reviewer_id?: string | null
          reviewer_note?: string | null
          seller_id: string
          status?: Database["public"]["Enums"]["approval_status"]
          workspace_id: string
        }
        Update: {
          action?: Json
          action_kind?: Database["public"]["Enums"]["approval_action_kind"]
          created_at?: string
          decided_at?: string | null
          entity_id?: string
          entity_type?: Database["public"]["Enums"]["approval_entity_type"]
          executed_at?: string | null
          expires_at?: string
          failure_reason?: string | null
          id?: string
          reasons?: Database["public"]["Enums"]["approval_reason"][]
          requested_by?: Database["public"]["Enums"]["approval_requester"]
          reviewer_id?: string | null
          reviewer_note?: string | null
          seller_id?: string
          status?: Database["public"]["Enums"]["approval_status"]
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "approval_requests_workspace_seller_fkey"
            columns: ["workspace_id", "seller_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id", "seller_id"]
          },
        ]
      }
      categories: {
        Row: {
          channel_mappings: Json
          created_at: string
          description: string | null
          id: string
          name: string
          parent_id: string | null
          seller_id: string
          slug: string
          updated_at: string
          workspace_id: string
        }
        Insert: {
          channel_mappings?: Json
          created_at?: string
          description?: string | null
          id?: string
          name: string
          parent_id?: string | null
          seller_id: string
          slug: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          channel_mappings?: Json
          created_at?: string
          description?: string | null
          id?: string
          name?: string
          parent_id?: string | null
          seller_id?: string
          slug?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "categories_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "categories_workspace_seller_fkey"
            columns: ["workspace_id", "seller_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id", "seller_id"]
          },
        ]
      }
      conversations: {
        Row: {
          buyer_name: string | null
          buyer_phone: string
          channel: string
          created_at: string
          customer_id: string | null
          handoff_reason: string | null
          id: string
          last_message_at: string | null
          last_message_preview: string | null
          last_message_sender:
            | Database["public"]["Enums"]["message_sender"]
            | null
          seller_id: string
          state: Database["public"]["Enums"]["conversation_state"]
          state_changed_at: string
          unread_count: number
          updated_at: string
          workspace_id: string
        }
        Insert: {
          buyer_name?: string | null
          buyer_phone: string
          channel?: string
          created_at?: string
          customer_id?: string | null
          handoff_reason?: string | null
          id?: string
          last_message_at?: string | null
          last_message_preview?: string | null
          last_message_sender?:
            | Database["public"]["Enums"]["message_sender"]
            | null
          seller_id: string
          state?: Database["public"]["Enums"]["conversation_state"]
          state_changed_at?: string
          unread_count?: number
          updated_at?: string
          workspace_id: string
        }
        Update: {
          buyer_name?: string | null
          buyer_phone?: string
          channel?: string
          created_at?: string
          customer_id?: string | null
          handoff_reason?: string | null
          id?: string
          last_message_at?: string | null
          last_message_preview?: string | null
          last_message_sender?:
            | Database["public"]["Enums"]["message_sender"]
            | null
          seller_id?: string
          state?: Database["public"]["Enums"]["conversation_state"]
          state_changed_at?: string
          unread_count?: number
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversations_customer_workspace_fkey"
            columns: ["customer_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "customer_summary"
            referencedColumns: ["id", "workspace_id"]
          },
          {
            foreignKeyName: "conversations_customer_workspace_fkey"
            columns: ["customer_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id", "workspace_id"]
          },
          {
            foreignKeyName: "conversations_workspace_seller_fkey"
            columns: ["workspace_id", "seller_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id", "seller_id"]
          },
        ]
      }
      copilot_chats: {
        Row: {
          archived_at: string | null
          created_at: string
          id: string
          messages: Json
          seller_id: string
          title: string | null
          updated_at: string
          workspace_id: string
        }
        Insert: {
          archived_at?: string | null
          created_at?: string
          id?: string
          messages?: Json
          seller_id: string
          title?: string | null
          updated_at?: string
          workspace_id: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          id?: string
          messages?: Json
          seller_id?: string
          title?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "copilot_chats_workspace_seller_fkey"
            columns: ["workspace_id", "seller_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id", "seller_id"]
          },
        ]
      }
      customer_notes: {
        Row: {
          body: string
          created_at: string
          created_by: string | null
          customer_id: string
          id: string
          kind: Database["public"]["Enums"]["customer_note_kind"]
          seller_id: string
          updated_at: string
          workspace_id: string
        }
        Insert: {
          body: string
          created_at?: string
          created_by?: string | null
          customer_id: string
          id?: string
          kind?: Database["public"]["Enums"]["customer_note_kind"]
          seller_id: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          body?: string
          created_at?: string
          created_by?: string | null
          customer_id?: string
          id?: string
          kind?: Database["public"]["Enums"]["customer_note_kind"]
          seller_id?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_notes_customer_workspace_fkey"
            columns: ["customer_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "customer_summary"
            referencedColumns: ["id", "workspace_id"]
          },
          {
            foreignKeyName: "customer_notes_customer_workspace_fkey"
            columns: ["customer_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id", "workspace_id"]
          },
          {
            foreignKeyName: "customer_notes_workspace_seller_fkey"
            columns: ["workspace_id", "seller_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id", "seller_id"]
          },
        ]
      }
      customers: {
        Row: {
          address_line: string | null
          city: string
          created_at: string
          email: string | null
          id: string
          name: string
          phone: string
          seller_id: string
          updated_at: string
          workspace_id: string
        }
        Insert: {
          address_line?: string | null
          city: string
          created_at?: string
          email?: string | null
          id?: string
          name: string
          phone: string
          seller_id: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          address_line?: string | null
          city?: string
          created_at?: string
          email?: string | null
          id?: string
          name?: string
          phone?: string
          seller_id?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "customers_workspace_seller_fkey"
            columns: ["workspace_id", "seller_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id", "seller_id"]
          },
        ]
      }
      messages: {
        Row: {
          body: string | null
          conversation_id: string
          created_at: string
          direction: Database["public"]["Enums"]["message_direction"]
          id: string
          media: Json
          provider_message_id: string | null
          seller_id: string
          sender: Database["public"]["Enums"]["message_sender"]
          status: Database["public"]["Enums"]["message_status"]
          workspace_id: string
        }
        Insert: {
          body?: string | null
          conversation_id: string
          created_at?: string
          direction: Database["public"]["Enums"]["message_direction"]
          id?: string
          media?: Json
          provider_message_id?: string | null
          seller_id: string
          sender: Database["public"]["Enums"]["message_sender"]
          status: Database["public"]["Enums"]["message_status"]
          workspace_id: string
        }
        Update: {
          body?: string | null
          conversation_id?: string
          created_at?: string
          direction?: Database["public"]["Enums"]["message_direction"]
          id?: string
          media?: Json
          provider_message_id?: string | null
          seller_id?: string
          sender?: Database["public"]["Enums"]["message_sender"]
          status?: Database["public"]["Enums"]["message_status"]
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_conversation_workspace_fkey"
            columns: ["conversation_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id", "workspace_id"]
          },
          {
            foreignKeyName: "messages_workspace_seller_fkey"
            columns: ["workspace_id", "seller_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id", "seller_id"]
          },
        ]
      }
      order_items: {
        Row: {
          created_at: string
          currency: string
          id: string
          line_total_amount_minor: number
          order_id: string
          product_id: string
          quantity: number
          seller_id: string
          sku: string | null
          title: string
          unit_price_amount_minor: number
          updated_at: string
          variant_id: string
          variant_title: string | null
          workspace_id: string
        }
        Insert: {
          created_at?: string
          currency?: string
          id?: string
          line_total_amount_minor: number
          order_id: string
          product_id: string
          quantity: number
          seller_id: string
          sku?: string | null
          title: string
          unit_price_amount_minor: number
          updated_at?: string
          variant_id: string
          variant_title?: string | null
          workspace_id: string
        }
        Update: {
          created_at?: string
          currency?: string
          id?: string
          line_total_amount_minor?: number
          order_id?: string
          product_id?: string
          quantity?: number
          seller_id?: string
          sku?: string | null
          title?: string
          unit_price_amount_minor?: number
          updated_at?: string
          variant_id?: string
          variant_title?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_workspace_fkey"
            columns: ["order_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id", "workspace_id"]
          },
          {
            foreignKeyName: "order_items_variant_fkey"
            columns: ["variant_id", "product_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "inventory"
            referencedColumns: ["id", "product_id", "workspace_id"]
          },
          {
            foreignKeyName: "order_items_variant_fkey"
            columns: ["variant_id", "product_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "inventory"
            referencedColumns: ["variant_id", "product_id", "workspace_id"]
          },
          {
            foreignKeyName: "order_items_variant_fkey"
            columns: ["variant_id", "product_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id", "product_id", "workspace_id"]
          },
          {
            foreignKeyName: "order_items_workspace_seller_fkey"
            columns: ["workspace_id", "seller_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id", "seller_id"]
          },
        ]
      }
      order_status_history: {
        Row: {
          created_at: string
          from_status: Database["public"]["Enums"]["order_status"] | null
          id: string
          note: string | null
          order_id: string
          performed_by: string | null
          seller_id: string
          to_status: Database["public"]["Enums"]["order_status"]
          workspace_id: string
        }
        Insert: {
          created_at?: string
          from_status?: Database["public"]["Enums"]["order_status"] | null
          id?: string
          note?: string | null
          order_id: string
          performed_by?: string | null
          seller_id: string
          to_status: Database["public"]["Enums"]["order_status"]
          workspace_id: string
        }
        Update: {
          created_at?: string
          from_status?: Database["public"]["Enums"]["order_status"] | null
          id?: string
          note?: string | null
          order_id?: string
          performed_by?: string | null
          seller_id?: string
          to_status?: Database["public"]["Enums"]["order_status"]
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_status_history_order_workspace_fkey"
            columns: ["order_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id", "workspace_id"]
          },
          {
            foreignKeyName: "order_status_history_workspace_seller_fkey"
            columns: ["workspace_id", "seller_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id", "seller_id"]
          },
        ]
      }
      orders: {
        Row: {
          cancelled_at: string | null
          channel: Database["public"]["Enums"]["order_channel"]
          confirmed_at: string | null
          conversation_id: string | null
          created_at: string
          created_by_tool_call_id: string | null
          created_via: string
          currency: string
          customer_address_line: string | null
          customer_city: string
          customer_email: string | null
          customer_id: string
          customer_name: string
          customer_phone: string
          id: string
          note: string | null
          payment_method: Database["public"]["Enums"]["order_payment_method"]
          seller_id: string
          shipping_fee_amount_minor: number
          status: Database["public"]["Enums"]["order_status"]
          subtotal_amount_minor: number
          total_amount_minor: number
          updated_at: string
          workspace_id: string
        }
        Insert: {
          cancelled_at?: string | null
          channel?: Database["public"]["Enums"]["order_channel"]
          confirmed_at?: string | null
          conversation_id?: string | null
          created_at?: string
          created_by_tool_call_id?: string | null
          created_via?: string
          currency?: string
          customer_address_line?: string | null
          customer_city: string
          customer_email?: string | null
          customer_id: string
          customer_name: string
          customer_phone: string
          id?: string
          note?: string | null
          payment_method?: Database["public"]["Enums"]["order_payment_method"]
          seller_id: string
          shipping_fee_amount_minor?: number
          status?: Database["public"]["Enums"]["order_status"]
          subtotal_amount_minor: number
          total_amount_minor: number
          updated_at?: string
          workspace_id: string
        }
        Update: {
          cancelled_at?: string | null
          channel?: Database["public"]["Enums"]["order_channel"]
          confirmed_at?: string | null
          conversation_id?: string | null
          created_at?: string
          created_by_tool_call_id?: string | null
          created_via?: string
          currency?: string
          customer_address_line?: string | null
          customer_city?: string
          customer_email?: string | null
          customer_id?: string
          customer_name?: string
          customer_phone?: string
          id?: string
          note?: string | null
          payment_method?: Database["public"]["Enums"]["order_payment_method"]
          seller_id?: string
          shipping_fee_amount_minor?: number
          status?: Database["public"]["Enums"]["order_status"]
          subtotal_amount_minor?: number
          total_amount_minor?: number
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_conversation_workspace_fkey"
            columns: ["conversation_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id", "workspace_id"]
          },
          {
            foreignKeyName: "orders_customer_workspace_fkey"
            columns: ["customer_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "customer_summary"
            referencedColumns: ["id", "workspace_id"]
          },
          {
            foreignKeyName: "orders_customer_workspace_fkey"
            columns: ["customer_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id", "workspace_id"]
          },
          {
            foreignKeyName: "orders_workspace_seller_fkey"
            columns: ["workspace_id", "seller_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id", "seller_id"]
          },
        ]
      }
      product_images: {
        Row: {
          alt_text: string | null
          created_at: string
          id: string
          is_primary: boolean
          position: number
          product_id: string
          seller_id: string
          source: Json | null
          updated_at: string
          url: string
          workspace_id: string
        }
        Insert: {
          alt_text?: string | null
          created_at?: string
          id?: string
          is_primary?: boolean
          position?: number
          product_id: string
          seller_id: string
          source?: Json | null
          updated_at?: string
          url: string
          workspace_id: string
        }
        Update: {
          alt_text?: string | null
          created_at?: string
          id?: string
          is_primary?: boolean
          position?: number
          product_id?: string
          seller_id?: string
          source?: Json | null
          updated_at?: string
          url?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_images_product_workspace_fkey"
            columns: ["product_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "product_list_view"
            referencedColumns: ["id", "workspace_id"]
          },
          {
            foreignKeyName: "product_images_product_workspace_fkey"
            columns: ["product_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "workspace_id"]
          },
          {
            foreignKeyName: "product_images_workspace_seller_fkey"
            columns: ["workspace_id", "seller_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id", "seller_id"]
          },
        ]
      }
      product_variants: {
        Row: {
          barcode: string | null
          compare_at_price_amount_minor: number | null
          compare_at_price_currency: string | null
          created_at: string
          id: string
          inventory_state: Database["public"]["Enums"]["inventory_state"] | null
          low_stock_threshold: number | null
          option_values: Json
          position: number
          price_amount_minor: number
          price_currency: string
          product_id: string
          quantity_on_hand: number | null
          reserved_quantity: number
          sku: string | null
          status: Database["public"]["Enums"]["product_variant_status"]
          title: string
          track_inventory: boolean
          updated_at: string
          workspace_id: string
        }
        Insert: {
          barcode?: string | null
          compare_at_price_amount_minor?: number | null
          compare_at_price_currency?: string | null
          created_at?: string
          id?: string
          inventory_state?:
            | Database["public"]["Enums"]["inventory_state"]
            | null
          low_stock_threshold?: number | null
          option_values?: Json
          position?: number
          price_amount_minor: number
          price_currency?: string
          product_id: string
          quantity_on_hand?: number | null
          reserved_quantity?: number
          sku?: string | null
          status?: Database["public"]["Enums"]["product_variant_status"]
          title: string
          track_inventory?: boolean
          updated_at?: string
          workspace_id: string
        }
        Update: {
          barcode?: string | null
          compare_at_price_amount_minor?: number | null
          compare_at_price_currency?: string | null
          created_at?: string
          id?: string
          inventory_state?:
            | Database["public"]["Enums"]["inventory_state"]
            | null
          low_stock_threshold?: number | null
          option_values?: Json
          position?: number
          price_amount_minor?: number
          price_currency?: string
          product_id?: string
          quantity_on_hand?: number | null
          reserved_quantity?: number
          sku?: string | null
          status?: Database["public"]["Enums"]["product_variant_status"]
          title?: string
          track_inventory?: boolean
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_variants_product_workspace_fkey"
            columns: ["product_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "product_list_view"
            referencedColumns: ["id", "workspace_id"]
          },
          {
            foreignKeyName: "product_variants_product_workspace_fkey"
            columns: ["product_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "workspace_id"]
          },
        ]
      }
      products: {
        Row: {
          archived_at: string | null
          category_ids: string[]
          created_at: string
          description: string | null
          id: string
          options: Json
          search_text: string
          seller_id: string
          slug: string
          status: Database["public"]["Enums"]["product_status"]
          tags: string[]
          title: string
          updated_at: string
          workspace_id: string
        }
        Insert: {
          archived_at?: string | null
          category_ids?: string[]
          created_at?: string
          description?: string | null
          id?: string
          options?: Json
          search_text?: string
          seller_id: string
          slug: string
          status?: Database["public"]["Enums"]["product_status"]
          tags?: string[]
          title: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          archived_at?: string | null
          category_ids?: string[]
          created_at?: string
          description?: string | null
          id?: string
          options?: Json
          search_text?: string
          seller_id?: string
          slug?: string
          status?: Database["public"]["Enums"]["product_status"]
          tags?: string[]
          title?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_workspace_seller_fkey"
            columns: ["workspace_id", "seller_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id", "seller_id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          full_name: string | null
          id: string
          phone: string | null
          updated_at: string
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          full_name?: string | null
          id: string
          phone?: string | null
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          full_name?: string | null
          id?: string
          phone?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      sales_agent_settings: {
        Row: {
          ai_enabled: boolean
          auto_confirm_orders: boolean
          policy_text: string | null
          seller_id: string
          shipping_fee_minor: number
          updated_at: string
          workspace_id: string
        }
        Insert: {
          ai_enabled?: boolean
          auto_confirm_orders?: boolean
          policy_text?: string | null
          seller_id: string
          shipping_fee_minor?: number
          updated_at?: string
          workspace_id: string
        }
        Update: {
          ai_enabled?: boolean
          auto_confirm_orders?: boolean
          policy_text?: string | null
          seller_id?: string
          shipping_fee_minor?: number
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sales_agent_settings_workspace_seller_fkey"
            columns: ["workspace_id", "seller_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id", "seller_id"]
          },
        ]
      }
      seller_profiles: {
        Row: {
          business_email: string | null
          business_name: string
          business_phone: string | null
          created_at: string
          description: string | null
          id: string
          logo_url: string | null
          slug: string
          updated_at: string
          verification_notes: string | null
          verification_status: Database["public"]["Enums"]["seller_verification_status"]
          verified_at: string | null
        }
        Insert: {
          business_email?: string | null
          business_name: string
          business_phone?: string | null
          created_at?: string
          description?: string | null
          id: string
          logo_url?: string | null
          slug: string
          updated_at?: string
          verification_notes?: string | null
          verification_status?: Database["public"]["Enums"]["seller_verification_status"]
          verified_at?: string | null
        }
        Update: {
          business_email?: string | null
          business_name?: string
          business_phone?: string | null
          created_at?: string
          description?: string | null
          id?: string
          logo_url?: string | null
          slug?: string
          updated_at?: string
          verification_notes?: string | null
          verification_status?: Database["public"]["Enums"]["seller_verification_status"]
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "seller_profiles_id_fkey"
            columns: ["id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_movements: {
        Row: {
          after_quantity_on_hand: number
          before_quantity_on_hand: number
          created_at: string
          id: string
          note: string | null
          performed_by: string
          product_id: string
          quantity_delta: number
          reason: Database["public"]["Enums"]["stock_movement_reason"]
          seller_id: string
          variant_id: string
          workspace_id: string
        }
        Insert: {
          after_quantity_on_hand: number
          before_quantity_on_hand: number
          created_at?: string
          id?: string
          note?: string | null
          performed_by: string
          product_id: string
          quantity_delta: number
          reason: Database["public"]["Enums"]["stock_movement_reason"]
          seller_id: string
          variant_id: string
          workspace_id: string
        }
        Update: {
          after_quantity_on_hand?: number
          before_quantity_on_hand?: number
          created_at?: string
          id?: string
          note?: string | null
          performed_by?: string
          product_id?: string
          quantity_delta?: number
          reason?: Database["public"]["Enums"]["stock_movement_reason"]
          seller_id?: string
          variant_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_movements_variant_fkey"
            columns: ["variant_id", "product_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "inventory"
            referencedColumns: ["id", "product_id", "workspace_id"]
          },
          {
            foreignKeyName: "stock_movements_variant_fkey"
            columns: ["variant_id", "product_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "inventory"
            referencedColumns: ["variant_id", "product_id", "workspace_id"]
          },
          {
            foreignKeyName: "stock_movements_variant_fkey"
            columns: ["variant_id", "product_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id", "product_id", "workspace_id"]
          },
          {
            foreignKeyName: "stock_movements_workspace_seller_fkey"
            columns: ["workspace_id", "seller_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id", "seller_id"]
          },
        ]
      }
      workspaces: {
        Row: {
          archived_at: string | null
          created_at: string
          id: string
          is_default: boolean
          name: string
          seller_id: string
          slug: string
          status: Database["public"]["Enums"]["workspace_status"]
          updated_at: string
        }
        Insert: {
          archived_at?: string | null
          created_at?: string
          id?: string
          is_default?: boolean
          name: string
          seller_id: string
          slug: string
          status?: Database["public"]["Enums"]["workspace_status"]
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          id?: string
          is_default?: boolean
          name?: string
          seller_id?: string
          slug?: string
          status?: Database["public"]["Enums"]["workspace_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspaces_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "seller_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      customer_summary: {
        Row: {
          address_line: string | null
          average_order_amount_minor: number | null
          cancelled_order_count: number | null
          city: string | null
          completed_order_count: number | null
          confirmed_order_count: number | null
          created_at: string | null
          delivered_order_count: number | null
          draft_order_count: number | null
          email: string | null
          first_order_at: string | null
          id: string | null
          last_order_at: string | null
          lifetime_spend_amount_minor: number | null
          name: string | null
          note_count: number | null
          phone: string | null
          returned_order_count: number | null
          risk_note_count: number | null
          seller_id: string | null
          shipped_order_count: number | null
          total_order_count: number | null
          updated_at: string | null
          workspace_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customers_workspace_seller_fkey"
            columns: ["workspace_id", "seller_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id", "seller_id"]
          },
        ]
      }
      inventory: {
        Row: {
          available_quantity: number | null
          created_at: string | null
          id: string | null
          low_stock_threshold: number | null
          product_id: string | null
          quantity_on_hand: number | null
          reserved_quantity: number | null
          seller_id: string | null
          state: Database["public"]["Enums"]["inventory_state"] | null
          track_inventory: boolean | null
          updated_at: string | null
          variant_id: string | null
          workspace_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_variants_product_workspace_fkey"
            columns: ["product_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "product_list_view"
            referencedColumns: ["id", "workspace_id"]
          },
          {
            foreignKeyName: "product_variants_product_workspace_fkey"
            columns: ["product_id", "workspace_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id", "workspace_id"]
          },
        ]
      }
      product_list_view: {
        Row: {
          archived_at: string | null
          category_ids: string[] | null
          created_at: string | null
          description: string | null
          id: string | null
          max_price_amount_minor: number | null
          min_price_amount_minor: number | null
          price_currency: string | null
          search_text: string | null
          seller_id: string | null
          slug: string | null
          status: Database["public"]["Enums"]["product_status"] | null
          tags: string[] | null
          title: string | null
          total_quantity_on_hand: number | null
          updated_at: string | null
          variant_count: number | null
          variant_states: string[] | null
          workspace_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "products_workspace_seller_fkey"
            columns: ["workspace_id", "seller_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id", "seller_id"]
          },
        ]
      }
    }
    Functions: {
      adjust_stock: {
        Args: {
          p_note?: string
          p_reason: Database["public"]["Enums"]["stock_movement_reason"]
          p_target_quantity: number
          p_variant_id: string
          p_workspace_id: string
        }
        Returns: string
      }
      ai_cancel_order_draft: {
        Args: { p_conversation_id: string; p_note: string; p_order_id: string }
        Returns: undefined
      }
      ai_confirm_order: {
        Args: {
          p_auto_confirm: boolean
          p_conversation_id: string
          p_handoff_reason: string
          p_order_id: string
        }
        Returns: string
      }
      create_draft_order: { Args: { payload: Json }; Returns: string }
      create_product: { Args: { payload: Json }; Returns: string }
      ingest_inbound_message: {
        Args: {
          p_ai_enabled: boolean
          p_body: string
          p_buyer_name: string
          p_buyer_phone: string
          p_media: Json
          p_provider_message_id: string
          p_workspace_id: string
        }
        Returns: {
          conversation_id: string
          duplicate: boolean
          message_id: string
          state: Database["public"]["Enums"]["conversation_state"]
        }[]
      }
      is_allowed_approval_status_transition: {
        Args: {
          actor: Database["public"]["Enums"]["approval_actor"]
          from_status: Database["public"]["Enums"]["approval_status"]
          to_status: Database["public"]["Enums"]["approval_status"]
        }
        Returns: boolean
      }
      is_allowed_order_status_transition: {
        Args: {
          from_status: Database["public"]["Enums"]["order_status"]
          to_status: Database["public"]["Enums"]["order_status"]
        }
        Returns: boolean
      }
      normalize_phone: { Args: { raw: string }; Returns: string }
      order_lifecycle_change_allowed: { Args: never; Returns: boolean }
      run_guarded_mutation: { Args: { p_sql: string }; Returns: Json }
      run_readonly_query: { Args: { p_sql: string }; Returns: Json }
      transition_order_status: {
        Args: {
          p_note?: string
          p_order_id: string
          p_to_status: Database["public"]["Enums"]["order_status"]
          p_workspace_id: string
        }
        Returns: string
      }
    }
    Enums: {
      approval_action_kind:
        | "order.confirm_ai_draft"
        | "stock.update"
        | "courier.book_shipment"
        | "courier.cancel_shipment"
        | "product.update_price"
        | "product.update_product"
      approval_actor: "seller" | "system"
      approval_entity_type: "order" | "product" | "product_variant"
      approval_reason:
        | "ai_confirms_order"
        | "ai_changes_stock"
        | "cod_high_value"
        | "customer_flagged"
        | "customer_has_returns"
        | "cancels_booked_shipment"
        | "ai_changes_price"
        | "ai_changes_product"
      approval_requester: "ai_copilot" | "ai_sales_agent" | "system"
      approval_status:
        | "pending"
        | "approved"
        | "rejected"
        | "expired"
        | "executed"
        | "failed"
      conversation_state:
        | "open"
        | "ai_active"
        | "waiting_approval"
        | "human_takeover"
        | "closed"
      customer_note_kind: "note" | "risk"
      inventory_state: "in_stock" | "low_stock" | "out_of_stock" | "untracked"
      message_direction: "inbound" | "outbound"
      message_sender: "buyer" | "ai" | "seller" | "system"
      message_status:
        | "received"
        | "queued"
        | "sent"
        | "delivered"
        | "read"
        | "failed"
      order_channel:
        | "whatsapp"
        | "shopify"
        | "woocommerce"
        | "instagram"
        | "facebook"
        | "manual"
      order_payment_method: "cod" | "prepaid"
      order_status:
        | "draft"
        | "confirmed"
        | "shipped"
        | "delivered"
        | "cancelled"
        | "returned"
      product_status: "draft" | "active" | "archived"
      product_variant_status: "active" | "inactive"
      seller_verification_status:
        | "pending"
        | "verified"
        | "rejected"
        | "suspended"
      stock_movement_reason:
        | "purchase"
        | "sale"
        | "return"
        | "manual_adjustment"
        | "correction"
        | "damage_loss"
      workspace_status: "active" | "archived"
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
      approval_action_kind: [
        "order.confirm_ai_draft",
        "stock.update",
        "courier.book_shipment",
        "courier.cancel_shipment",
        "product.update_price",
        "product.update_product",
      ],
      approval_actor: ["seller", "system"],
      approval_entity_type: ["order", "product", "product_variant"],
      approval_reason: [
        "ai_confirms_order",
        "ai_changes_stock",
        "cod_high_value",
        "customer_flagged",
        "customer_has_returns",
        "cancels_booked_shipment",
        "ai_changes_price",
        "ai_changes_product",
      ],
      approval_requester: ["ai_copilot", "ai_sales_agent", "system"],
      approval_status: [
        "pending",
        "approved",
        "rejected",
        "expired",
        "executed",
        "failed",
      ],
      conversation_state: [
        "open",
        "ai_active",
        "waiting_approval",
        "human_takeover",
        "closed",
      ],
      customer_note_kind: ["note", "risk"],
      inventory_state: ["in_stock", "low_stock", "out_of_stock", "untracked"],
      message_direction: ["inbound", "outbound"],
      message_sender: ["buyer", "ai", "seller", "system"],
      message_status: [
        "received",
        "queued",
        "sent",
        "delivered",
        "read",
        "failed",
      ],
      order_channel: [
        "whatsapp",
        "shopify",
        "woocommerce",
        "instagram",
        "facebook",
        "manual",
      ],
      order_payment_method: ["cod", "prepaid"],
      order_status: [
        "draft",
        "confirmed",
        "shipped",
        "delivered",
        "cancelled",
        "returned",
      ],
      product_status: ["draft", "active", "archived"],
      product_variant_status: ["active", "inactive"],
      seller_verification_status: [
        "pending",
        "verified",
        "rejected",
        "suspended",
      ],
      stock_movement_reason: [
        "purchase",
        "sale",
        "return",
        "manual_adjustment",
        "correction",
        "damage_loss",
      ],
      workspace_status: ["active", "archived"],
    },
  },
} as const

