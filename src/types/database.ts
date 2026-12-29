export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

type EventType = 'feeding' | 'diaper' | 'medication' | 'sleep' | 'solid'
export type TimerState = 'running' | 'paused' | 'completed'
export type PumpSide = 'left' | 'right'

type PumpingSide = {
  parent_id: string
  session_id: string
  side: PumpSide
  started_at: string
  ended_at: string | null
  amount_ml: number | null
}

export interface Database {
  public: {
    Tables: {
      babies: {
        Row: {
          id: string
          name: string
          birth_date: string
          time_zone: string
          night_sleep_start: number
          night_sleep_end: number
        }
        Insert: {
          id?: string
          name: string
          birth_date: string
          time_zone?: string
          night_sleep_start?: number
          night_sleep_end?: number
        }
        Update: {
          id?: string
          name?: string
          birth_date?: string
          time_zone?: string
          night_sleep_start?: number
          night_sleep_end?: number
        }
        Relationships: []
      }
      profiles: {
        Row: {
          id: string
          display_name: string
          avatar_path: string | null
        }
        Insert: {
          id: string
          display_name: string
          avatar_path?: string | null
        }
        Update: {
          id?: string
          display_name?: string
          avatar_path?: string | null
        }
        Relationships: []
      }
      family_members: {
        Row: {
          user_id: string
          baby_id: string
          /** Replaced by profiles.display_name. Kept only until older app versions are gone. */
          display_name: string | null
        }
        Insert: {
          user_id: string
          baby_id: string
          display_name?: string | null
        }
        Update: {
          user_id?: string
          baby_id?: string
          display_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'family_members_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
        ]
      }
      events: {
        Row: {
          id: string
          baby_id: string
          type: EventType
          occurred_at: string
          ended_at: string | null
          timer_state: TimerState | null
          timer_revision: number
          logged_by: string
          notes: string | null
          details: Json
          deleted_at: string | null
        }
        Insert: {
          id?: string
          baby_id: string
          type: EventType
          occurred_at?: string
          ended_at?: string | null
          timer_state?: TimerState | null
          timer_revision?: number
          logged_by?: string
          notes?: string | null
          details?: Json
          deleted_at?: string | null
        }
        Update: {
          id?: string
          baby_id?: string
          type?: EventType
          occurred_at?: string
          ended_at?: string | null
          timer_state?: TimerState | null
          timer_revision?: number
          logged_by?: string
          notes?: string | null
          details?: Json
          deleted_at?: string | null
        }
        Relationships: []
      }
      pumping_sides: {
        Row: PumpingSide
        Insert: Pick<PumpingSide, 'session_id' | 'side'> & Partial<Omit<PumpingSide, 'session_id' | 'side'>>
        Update: Partial<PumpingSide>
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
      shares_baby_with: {
        Args: { other: string }
        Returns: boolean
      }
      start_event_timer: {
        Args: {
          p_id: string
          p_baby_id: string
          p_type: 'sleep' | 'feeding'
          p_sleep_kind?: 'nap' | 'night'
          p_side?: 'left' | 'right'
        }
        Returns: Database['public']['Tables']['events']['Row']
      }
      change_event_timer: {
        Args: {
          p_id: string
          p_expected_state: Exclude<TimerState, 'completed'>
          p_expected_revision: number
          p_action: 'stop' | 'pause' | 'resume' | 'switch'
          p_side?: 'left' | 'right'
        }
        Returns: Database['public']['Tables']['events']['Row']
      }
      start_pumping: {
        Args: { p_session_id: string; p_side: PumpSide | 'both' }
        Returns: PumpingSide[]
      }
      stop_pumping_side: {
        Args: { p_session_id: string; p_side: PumpSide; p_amount_ml?: number }
        Returns: PumpingSide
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
