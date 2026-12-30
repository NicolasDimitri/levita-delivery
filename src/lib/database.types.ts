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
  public: {
    Tables: {
      clientes: {
        Row: {
          created_at: string
          id: string
          ifood_customer_id: string
          motivo_problematico: string | null
          nome: string | null
          problematic: boolean
          ultimo_codigo_confirmacao: string | null
          ultimo_codigo_confirmado_em: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          ifood_customer_id: string
          motivo_problematico?: string | null
          nome?: string | null
          problematic?: boolean
          ultimo_codigo_confirmacao?: string | null
          ultimo_codigo_confirmado_em?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          ifood_customer_id?: string
          motivo_problematico?: string | null
          nome?: string | null
          problematic?: boolean
          ultimo_codigo_confirmacao?: string | null
          ultimo_codigo_confirmado_em?: string | null
        }
        Relationships: []
      }
      delivery_confirmation_progress: {
        Row: {
          confirmed_at: string
          driver_id: string | null
          last_error: string | null
          lease_token: string | null
          lease_until: string | null
          order_id: string
          receipt: string
          state: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          confirmed_at: string
          driver_id?: string | null
          last_error?: string | null
          lease_token?: string | null
          lease_until?: string | null
          order_id: string
          receipt: string
          state?: string
          updated_at?: string
        }
        Update: {
          confirmed_at?: string
          driver_id?: string | null
          last_error?: string | null
          lease_token?: string | null
          lease_until?: string | null
          order_id?: string
          receipt?: string
          state?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "delivery_confirmation_progress_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      delivery_history: {
        Row: {
          concluded_at: string
          driver_id: string
          id: string
          order_id: string
          route_distance_meters: number | null
          route_error: string | null
          valor_entrega: number | null
        }
        ComputedFields: never
        Insert: {
          concluded_at?: string
          driver_id: string
          id?: string
          order_id: string
          route_distance_meters?: number | null
          route_error?: string | null
          valor_entrega?: number | null
        }
        Update: {
          concluded_at?: string
          driver_id?: string
          id?: string
          order_id?: string
          route_distance_meters?: number | null
          route_error?: string | null
          valor_entrega?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "delivery_history_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "delivery_history_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      delivery_support_settings: {
        Row: {
          driver_id: string | null
          id: boolean
          is_open: boolean
        }
        ComputedFields: never
        Insert: {
          driver_id?: string | null
          id?: boolean
          is_open?: boolean
        }
        Update: {
          driver_id?: string | null
          id?: boolean
          is_open?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "delivery_support_settings_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      driver_balance_adjustments: {
        Row: {
          amount: number
          created_at: string
          created_by: string
          driver_id: string
          id: string
          reason: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          created_by?: string
          driver_id: string
          id?: string
          reason: string
        }
        Update: {
          amount?: number
          created_at?: string
          created_by?: string
          driver_id?: string
          id?: string
          reason?: string
        }
        Relationships: [
          {
            foreignKeyName: "driver_balance_adjustments_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "driver_balance_adjustments_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      driver_order_notifications: {
        Row: {
          driver_id: string
          revision: number
        }
        ComputedFields: never
        Insert: {
          driver_id: string
          revision?: number
        }
        Update: {
          driver_id?: string
          revision?: number
        }
        Relationships: [
          {
            foreignKeyName: "driver_order_notifications_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      expenses: {
        Row: {
          amount: number
          boleto_type: string | null
          boleto_weekly_installments: number | null
          card_installments: number | null
          category: string
          created_at: string
          description: string
          id: string
          lender_name: string | null
          loan_installments: number | null
          payment_method: string
          purchase_date: string
          registered_by: string
          registered_by_name: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          boleto_type?: string | null
          boleto_weekly_installments?: number | null
          card_installments?: number | null
          category: string
          created_at?: string
          description: string
          id?: string
          lender_name?: string | null
          loan_installments?: number | null
          payment_method: string
          purchase_date?: string
          registered_by: string
          registered_by_name: string
        }
        Update: {
          amount?: number
          boleto_type?: string | null
          boleto_weekly_installments?: number | null
          card_installments?: number | null
          category?: string
          created_at?: string
          description?: string
          id?: string
          lender_name?: string | null
          loan_installments?: number | null
          payment_method?: string
          purchase_date?: string
          registered_by?: string
          registered_by_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "expenses_registered_by_fkey"
            columns: ["registered_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      fin_cartoes: {
        Row: {
          created_at: string
          created_by: string | null
          deleted_at: string | null
          dia_fechamento: number | null
          dia_vencimento: number | null
          id: string
          limite: number
          nome: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          dia_fechamento?: number | null
          dia_vencimento?: number | null
          id?: string
          limite: number
          nome: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          dia_fechamento?: number | null
          dia_vencimento?: number | null
          id?: string
          limite?: number
          nome?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "fin_cartoes_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      fin_categoria_nome: {
        Row: {
          categoria: string
          created_at: string
          created_by: string
          deleted_at: string | null
          id: string
          nome_norm: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          categoria: string
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          id?: string
          nome_norm: string
          updated_at?: string
        }
        Update: {
          categoria?: string
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          id?: string
          nome_norm?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "fin_categoria_nome_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      fin_compromissos: {
        Row: {
          ativo: boolean
          created_at: string
          created_by: string
          deleted_at: string | null
          descricao: string
          frequencia: string
          id: string
          parcelas_pagas_inicial: number
          primeiro_vencimento: string
          tipo: string
          total_parcelas: number | null
          updated_at: string
          valor: number
        }
        ComputedFields: never
        Insert: {
          ativo?: boolean
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          descricao: string
          frequencia: string
          id?: string
          parcelas_pagas_inicial?: number
          primeiro_vencimento: string
          tipo: string
          total_parcelas?: number | null
          updated_at?: string
          valor: number
        }
        Update: {
          ativo?: boolean
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          descricao?: string
          frequencia?: string
          id?: string
          parcelas_pagas_inicial?: number
          primeiro_vencimento?: string
          tipo?: string
          total_parcelas?: number | null
          updated_at?: string
          valor?: number
        }
        Relationships: [
          {
            foreignKeyName: "fin_compromissos_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      fin_contas: {
        Row: {
          created_at: string
          created_by: string | null
          deleted_at: string | null
          id: string
          nome: string
          saldo_inicial: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          id?: string
          nome: string
          saldo_inicial?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          id?: string
          nome?: string
          saldo_inicial?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "fin_contas_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      fin_contas_pagar: {
        Row: {
          compromisso_id: string | null
          created_at: string
          created_by: string
          deleted_at: string | null
          descricao: string
          id: string
          movimento_id: string | null
          paga: boolean
          parcela: number | null
          updated_at: string
          valor: number
          vencimento: string
        }
        ComputedFields: never
        Insert: {
          compromisso_id?: string | null
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          descricao: string
          id?: string
          movimento_id?: string | null
          paga?: boolean
          parcela?: number | null
          updated_at?: string
          valor: number
          vencimento: string
        }
        Update: {
          compromisso_id?: string | null
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          descricao?: string
          id?: string
          movimento_id?: string | null
          paga?: boolean
          parcela?: number | null
          updated_at?: string
          valor?: number
          vencimento?: string
        }
        Relationships: [
          {
            foreignKeyName: "fin_contas_pagar_compromisso_id_fkey"
            columns: ["compromisso_id"]
            isOneToOne: false
            referencedRelation: "fin_compromissos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fin_contas_pagar_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fin_contas_pagar_movimento_id_fkey"
            columns: ["movimento_id"]
            isOneToOne: true
            referencedRelation: "fin_movimentos"
            referencedColumns: ["id"]
          },
        ]
      }
      fin_movimentos: {
        Row: {
          cartao_id: string | null
          categoria: string | null
          conta_id: string | null
          conta_pagar_id: string | null
          created_at: string
          created_by: string
          data: string
          deleted_at: string | null
          descricao: string | null
          fatura_cartao_id: string | null
          id: string
          local: string
          parcelas: number
          tipo: string
          updated_at: string
          valor: number
        }
        ComputedFields: never
        Insert: {
          cartao_id?: string | null
          categoria?: string | null
          conta_id?: string | null
          conta_pagar_id?: string | null
          created_at?: string
          created_by?: string
          data?: string
          deleted_at?: string | null
          descricao?: string | null
          fatura_cartao_id?: string | null
          id?: string
          local: string
          parcelas?: number
          tipo: string
          updated_at?: string
          valor: number
        }
        Update: {
          cartao_id?: string | null
          categoria?: string | null
          conta_id?: string | null
          conta_pagar_id?: string | null
          created_at?: string
          created_by?: string
          data?: string
          deleted_at?: string | null
          descricao?: string | null
          fatura_cartao_id?: string | null
          id?: string
          local?: string
          parcelas?: number
          tipo?: string
          updated_at?: string
          valor?: number
        }
        Relationships: [
          {
            foreignKeyName: "fin_movimentos_cartao_id_fkey"
            columns: ["cartao_id"]
            isOneToOne: false
            referencedRelation: "fin_cartoes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fin_movimentos_cartao_id_fkey"
            columns: ["cartao_id"]
            isOneToOne: false
            referencedRelation: "fin_cartoes_uso"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fin_movimentos_conta_id_fkey"
            columns: ["conta_id"]
            isOneToOne: false
            referencedRelation: "fin_contas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fin_movimentos_conta_id_fkey"
            columns: ["conta_id"]
            isOneToOne: false
            referencedRelation: "fin_saldos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fin_movimentos_conta_pagar_id_fkey"
            columns: ["conta_pagar_id"]
            isOneToOne: false
            referencedRelation: "fin_contas_pagar"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fin_movimentos_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fin_movimentos_fatura_cartao_id_fkey"
            columns: ["fatura_cartao_id"]
            isOneToOne: false
            referencedRelation: "fin_cartoes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fin_movimentos_fatura_cartao_id_fkey"
            columns: ["fatura_cartao_id"]
            isOneToOne: false
            referencedRelation: "fin_cartoes_uso"
            referencedColumns: ["id"]
          },
        ]
      }
      ifood_webhook_attempts: {
        Row: {
          code: string | null
          error_message: string | null
          event_id: string | null
          id: number
          order_id: string | null
          outcome: string
          received_at: string
        }
        ComputedFields: never
        Insert: {
          code?: string | null
          error_message?: string | null
          event_id?: string | null
          id?: never
          order_id?: string | null
          outcome: string
          received_at?: string
        }
        Update: {
          code?: string | null
          error_message?: string | null
          event_id?: string | null
          id?: never
          order_id?: string | null
          outcome?: string
          received_at?: string
        }
        Relationships: []
      }
      inventory_balances: {
        Row: {
          item_id: string
          location_id: string
          quantity: number
        }
        ComputedFields: never
        Insert: {
          item_id: string
          location_id: string
          quantity?: number
        }
        Update: {
          item_id?: string
          location_id?: string
          quantity?: number
        }
        Relationships: [
          {
            foreignKeyName: "inventory_balances_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_balances_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "inventory_locations"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_items: {
        Row: {
          active: boolean
          created_at: string
          id: string
          kind: string
          name: string
          unit: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          kind: string
          name: string
          unit: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          kind?: string
          name?: string
          unit?: string
        }
        Relationships: []
      }
      inventory_locations: {
        Row: {
          active: boolean
          created_at: string
          id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          name: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          name?: string
        }
        Relationships: []
      }
      inventory_movements: {
        Row: {
          created_at: string
          id: number
          item_id: string
          location_id: string
          operation_id: string
          quantity_change: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: never
          item_id: string
          location_id: string
          operation_id: string
          quantity_change: number
        }
        Update: {
          created_at?: string
          id?: never
          item_id?: string
          location_id?: string
          operation_id?: string
          quantity_change?: number
        }
        Relationships: [
          {
            foreignKeyName: "inventory_movements_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_movements_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "inventory_locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_movements_operation_id_fkey"
            columns: ["operation_id"]
            isOneToOne: false
            referencedRelation: "inventory_operations"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_operations: {
        Row: {
          actor_id: string
          created_at: string
          id: string
          kind: string
          note: string | null
          recipe_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          created_at?: string
          id: string
          kind: string
          note?: string | null
          recipe_id?: string | null
        }
        Update: {
          actor_id?: string
          created_at?: string
          id?: string
          kind?: string
          note?: string | null
          recipe_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_operations_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_operations_recipe_id_fkey"
            columns: ["recipe_id"]
            isOneToOne: false
            referencedRelation: "inventory_recipes"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_recipe_ingredients: {
        Row: {
          item_id: string
          quantity: number
          recipe_id: string
        }
        ComputedFields: never
        Insert: {
          item_id: string
          quantity: number
          recipe_id: string
        }
        Update: {
          item_id?: string
          quantity?: number
          recipe_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_recipe_ingredients_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_recipe_ingredients_recipe_id_fkey"
            columns: ["recipe_id"]
            isOneToOne: false
            referencedRelation: "inventory_recipes"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_recipes: {
        Row: {
          active: boolean
          created_at: string
          expected_output: number
          id: string
          name: string
          output_item_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          expected_output: number
          id?: string
          name: string
          output_item_id: string
        }
        Update: {
          active?: boolean
          created_at?: string
          expected_output?: number
          id?: string
          name?: string
          output_item_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_recipes_output_item_id_fkey"
            columns: ["output_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
        ]
      }
      order_driver_acceptances: {
        Row: {
          accepted_at: string
          assignment_type: string
          driver_id: string
          driver_name: string
          id: number
          order_id: string
        }
        ComputedFields: never
        Insert: {
          accepted_at: string
          assignment_type?: string
          driver_id: string
          driver_name: string
          id?: never
          order_id: string
        }
        Update: {
          accepted_at?: string
          assignment_type?: string
          driver_id?: string
          driver_name?: string
          id?: never
          order_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_driver_acceptances_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      order_item_additions: {
        Row: {
          id: string
          name: string
          order_item_id: string
          quantity: number
          unit_price: number
        }
        ComputedFields: never
        Insert: {
          id?: string
          name: string
          order_item_id: string
          quantity?: number
          unit_price?: number
        }
        Update: {
          id?: string
          name?: string
          order_item_id?: string
          quantity?: number
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_item_additions_order_item_id_fkey"
            columns: ["order_item_id"]
            isOneToOne: false
            referencedRelation: "order_items"
            referencedColumns: ["id"]
          },
        ]
      }
      order_items: {
        Row: {
          id: string
          name: string
          order_id: string
          quantity: number
          unit_price: number
        }
        ComputedFields: never
        Insert: {
          id?: string
          name: string
          order_id: string
          quantity?: number
          unit_price?: number
        }
        Update: {
          id?: string
          name?: string
          order_id?: string
          quantity?: number
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      order_store_route_metric_claims: {
        Row: {
          claim_token: string
          claimed_at: string
          order_id: string
        }
        ComputedFields: never
        Insert: {
          claim_token: string
          claimed_at?: string
          order_id: string
        }
        Update: {
          claim_token?: string
          claimed_at?: string
          order_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_store_route_metric_claims_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      order_store_route_metrics: {
        Row: {
          destination_latitude: number
          destination_longitude: number
          matrix_distance_meters: number
          order_id: string
          origin_latitude: number
          origin_longitude: number
          shortest_distance_meters: number
          shortest_duration_seconds: number
        }
        ComputedFields: never
        Insert: {
          destination_latitude: number
          destination_longitude: number
          matrix_distance_meters: number
          order_id: string
          origin_latitude: number
          origin_longitude: number
          shortest_distance_meters: number
          shortest_duration_seconds: number
        }
        Update: {
          destination_latitude?: number
          destination_longitude?: number
          matrix_distance_meters?: number
          order_id?: string
          origin_latitude?: number
          origin_longitude?: number
          shortest_distance_meters?: number
          shortest_duration_seconds?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_store_route_metrics_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          assigned_at: string | null
          benefits_raw: NonNullable<Json>
          benefits_value: number
          city: string | null
          complement: string | null
          created_at: string
          customer_name: string
          delivered_at: string | null
          delivery_code_confirmado: string | null
          delivery_date_time: string | null
          delivery_fee: number
          display_id: string | null
          driver_id: string | null
          id: string
          ifood_customer_id: string | null
          ifood_dispatched_at: string | null
          ifood_dispatching_at: string | null
          ifood_order_id: string
          latitude: number | null
          longitude: number | null
          manual_navigation_address: string | null
          merchant_id: string
          neighborhood: string | null
          payment_category: string
          payment_raw: Json | null
          postal_code: string | null
          ready_at: string | null
          reference: string | null
          requires_delivery_code: boolean
          route_address: string | null
          route_label: string | null
          route_latitude: number | null
          route_longitude: number | null
          service_fee: number | null
          state: string | null
          status: string
          street: string | null
          street_number: string | null
          subtotal: Json | null
          total_value: number
        }
        ComputedFields: never
        Insert: {
          assigned_at?: string | null
          benefits_raw?: NonNullable<Json>
          benefits_value?: number
          city?: string | null
          complement?: string | null
          created_at?: string
          customer_name: string
          delivered_at?: string | null
          delivery_code_confirmado?: string | null
          delivery_date_time?: string | null
          delivery_fee?: number
          display_id?: string | null
          driver_id?: string | null
          id?: string
          ifood_customer_id?: string | null
          ifood_dispatched_at?: string | null
          ifood_dispatching_at?: string | null
          ifood_order_id: string
          latitude?: number | null
          longitude?: number | null
          manual_navigation_address?: string | null
          merchant_id: string
          neighborhood?: string | null
          payment_category: string
          payment_raw?: Json | null
          postal_code?: string | null
          ready_at?: string | null
          reference?: string | null
          requires_delivery_code?: boolean
          route_address?: string | null
          route_label?: string | null
          route_latitude?: number | null
          route_longitude?: number | null
          service_fee?: number | null
          state?: string | null
          status?: string
          street?: string | null
          street_number?: string | null
          subtotal?: Json | null
          total_value?: number
        }
        Update: {
          assigned_at?: string | null
          benefits_raw?: NonNullable<Json>
          benefits_value?: number
          city?: string | null
          complement?: string | null
          created_at?: string
          customer_name?: string
          delivered_at?: string | null
          delivery_code_confirmado?: string | null
          delivery_date_time?: string | null
          delivery_fee?: number
          display_id?: string | null
          driver_id?: string | null
          id?: string
          ifood_customer_id?: string | null
          ifood_dispatched_at?: string | null
          ifood_dispatching_at?: string | null
          ifood_order_id?: string
          latitude?: number | null
          longitude?: number | null
          manual_navigation_address?: string | null
          merchant_id?: string
          neighborhood?: string | null
          payment_category?: string
          payment_raw?: Json | null
          postal_code?: string | null
          ready_at?: string | null
          reference?: string | null
          requires_delivery_code?: boolean
          route_address?: string | null
          route_label?: string | null
          route_latitude?: number | null
          route_longitude?: number | null
          service_fee?: number | null
          state?: string | null
          status?: string
          street?: string | null
          street_number?: string | null
          subtotal?: Json | null
          total_value?: number
        }
        Relationships: [
          {
            foreignKeyName: "orders_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_ifood_customer_id_fkey"
            columns: ["ifood_customer_id"]
            isOneToOne: false
            referencedRelation: "clientes"
            referencedColumns: ["ifood_customer_id"]
          },
        ]
      }
      payments: {
        Row: {
          amount: number
          category: string
          created_at: string
          id: string
          is_full_payment: boolean
          notes: string | null
          payment_date: string
          payment_type: string
          reference: string
          registered_by: string
          registered_by_name: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          category: string
          created_at?: string
          id?: string
          is_full_payment?: boolean
          notes?: string | null
          payment_date?: string
          payment_type: string
          reference: string
          registered_by: string
          registered_by_name: string
        }
        Update: {
          amount?: number
          category?: string
          created_at?: string
          id?: string
          is_full_payment?: boolean
          notes?: string | null
          payment_date?: string
          payment_type?: string
          reference?: string
          registered_by?: string
          registered_by_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_registered_by_fkey"
            columns: ["registered_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          id: string
          name: string
          phone: string | null
          pix_key: string | null
          role: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id: string
          name: string
          phone?: string | null
          pix_key?: string | null
          role: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          phone?: string | null
          pix_key?: string | null
          role?: string
        }
        Relationships: []
      }
      shopping_list_items: {
        Row: {
          created_at: string
          id: string
          name: string
          place: string
          purchased: boolean
          quantity: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          place: string
          purchased?: boolean
          quantity: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          place?: string
          purchased?: boolean
          quantity?: string
        }
        Relationships: []
      }
      webhook_events: {
        Row: {
          id: string
          received_at: string
        }
        ComputedFields: never
        Insert: {
          id: string
          received_at?: string
        }
        Update: {
          id?: string
          received_at?: string
        }
        Relationships: []
      }
      withdrawals: {
        Row: {
          driver_id: string
          id: string
          paid_at: string
          paid_by: string | null
          valor: number
        }
        ComputedFields: never
        Insert: {
          driver_id: string
          id?: string
          paid_at?: string
          paid_by?: string | null
          valor: number
        }
        Update: {
          driver_id?: string
          id?: string
          paid_at?: string
          paid_by?: string | null
          valor?: number
        }
        Relationships: [
          {
            foreignKeyName: "withdrawals_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "withdrawals_paid_by_fkey"
            columns: ["paid_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      fin_cartoes_uso: {
        Row: {
          dia_fechamento: number | null
          dia_vencimento: number | null
          em_uso: number | null
          id: string | null
          limite: number | null
          nome: string | null
        }
        ComputedFields: never
        Insert: {
          dia_fechamento?: number | null
          dia_vencimento?: number | null
          em_uso?: never
          id?: string | null
          limite?: number | null
          nome?: string | null
        }
        Update: {
          dia_fechamento?: number | null
          dia_vencimento?: number | null
          em_uso?: never
          id?: string | null
          limite?: number | null
          nome?: string | null
        }
        Relationships: []
      }
      fin_faturas: {
        Row: {
          cartao_id: string | null
          em_aberto: number | null
          valor: number | null
          vencimento: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "fin_movimentos_cartao_id_fkey"
            columns: ["cartao_id"]
            isOneToOne: false
            referencedRelation: "fin_cartoes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fin_movimentos_cartao_id_fkey"
            columns: ["cartao_id"]
            isOneToOne: false
            referencedRelation: "fin_cartoes_uso"
            referencedColumns: ["id"]
          },
        ]
      }
      fin_saldos: {
        Row: {
          id: string | null
          nome: string | null
          saldo: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      fin_sugestoes: {
        Row: {
          frequencia: number | null
          nome: string | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: {
      accept_delivery_order: { Args: { p_order_id: string }; Returns: string }
      admin_reassign_delivery_order: {
        Args: { p_driver_id: string; p_order_id: string }
        Returns: string
      }
      begin_driver_order_dispatch: {
        Args: { p_driver_id: string; p_order_id: string }
        Returns: Json
      }
      claim_order_store_route_metrics: {
        Args: { p_claim_token: string; p_order_ids: string[] }
        Returns: {
          order_id: string
        }[]
      }
      fin_data_dia: { Args: { p_dia: number; p_mes: string }; Returns: string }
      fin_desfazer_pagamento: {
        Args: { p_conta_pagar_id: string }
        Returns: undefined
      }
      fin_excluir_movimento: {
        Args: { p_movimento_id: string }
        Returns: undefined
      }
      fin_gerar_ocorrencias: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      fin_inicio_ciclo: { Args: { p_data: string }; Returns: string }
      fin_pagar_conta: {
        Args: {
          p_conta_id: string
          p_conta_pagar_id: string
          p_movimento_id: string
        }
        Returns: undefined
      }
      fin_pagar_fatura: {
        Args: {
          p_cartao_id: string
          p_conta_id: string
          p_movimento_id: string
          p_valor: number
        }
        Returns: undefined
      }
      fin_remover_compromisso: {
        Args: { p_compromisso_id: string }
        Returns: undefined
      }
      fin_vencimento: {
        Args: { p_data: string; p_frequencia: string; p_indice: number }
        Returns: string
      }
      get_available_delivery_orders: {
        Args: Record<PropertyKey, never>
        Returns: {
          customer_name: string
          display_id: string
          id: string
          neighborhood: string
          order_items: Json
          route_address: string
          status: string
          street: string
          street_number: string
        }[]
      }
      get_available_order_directions: {
        Args: Record<PropertyKey, never>
        Returns: {
          id: string
          latitude: number
          longitude: number
        }[]
      }
      get_available_order_metadata: {
        Args: Record<PropertyKey, never>
        Returns: {
          created_at: string
          delivery_date_time: string
          id: string
          latitude: number
          longitude: number
          order_created_at: string
        }[]
      }
      get_delivery_support: { Args: Record<PropertyKey, never>; Returns: Json }
      get_order_settlement_history: {
        Args: Record<PropertyKey, never>
        Returns: {
          benefits_raw: Json
          date_estimated: boolean
          id: string
          merchant_id: string
          order_date: string
          order_total: Json
          payment_pending: Json
        }[]
      }
      get_weekly_order_estimates: {
        Args: { p_end: string; p_start: string }
        Returns: {
          benefits_raw: Json
          date_estimated: boolean
          display_id: string
          id: string
          merchant_id: string
          order_date: string
          order_total: Json
          payment_pending: Json
        }[]
      }
      inventory_apply_movement: {
        Args: {
          p_change: number
          p_item: string
          p_location: string
          p_operation: string
        }
        Returns: undefined
      }
      inventory_lock_balance: {
        Args: { p_item: string; p_location: string }
        Returns: undefined
      }
      inventory_produce: {
        Args: {
          p_inputs: Json
          p_location: string
          p_note?: string
          p_operation: string
          p_output_quantity: number
          p_recipe: string
        }
        Returns: string
      }
      inventory_record_movement: {
        Args: {
          p_item: string
          p_kind: string
          p_location: string
          p_note?: string
          p_operation: string
          p_quantity: number
        }
        Returns: string
      }
      inventory_transfer: {
        Args: {
          p_destination: string
          p_item: string
          p_note?: string
          p_operation: string
          p_quantity: number
          p_source: string
        }
        Returns: string
      }
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      set_delivery_support: {
        Args: { p_driver_id?: string; p_is_open: boolean }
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
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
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
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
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
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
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
