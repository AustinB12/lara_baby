export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export interface Database {
  public: {
    Tables: {
      babies: {
        Row: {
          id: string
          name: string
          birth_date: string
        }
        Insert: {
          id?: string
          name: string
          birth_date: string
        }
        Update: {
          id?: string
          name?: string
          birth_date?: string
        }
        Relationships: []
      }
      family_members: {
        Row: {
          user_id: string
          baby_id: string
          display_name: string
        }
        Insert: {
          user_id: string
          baby_id: string
          display_name: string
        }
        Update: {
          user_id?: string
          baby_id?: string
          display_name?: string
        }
        Relationships: []
      }
      events: {
        Row: {
          id: string
          baby_id: string
          type: 'feeding' | 'diaper' | 'medication'
          occurred_at: string
          logged_by: string
          notes: string | null
          details: Json
          deleted_at: string | null
        }
        Insert: {
          id?: string
          baby_id: string
          type: 'feeding' | 'diaper' | 'medication'
          occurred_at?: string
          logged_by?: string
          notes?: string | null
          details?: Json
          deleted_at?: string | null
        }
        Update: {
          id?: string
          baby_id?: string
          type?: 'feeding' | 'diaper' | 'medication'
          occurred_at?: string
          logged_by?: string
          notes?: string | null
          details?: Json
          deleted_at?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      is_family: {
        Args: { b: string }
        Returns: boolean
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
