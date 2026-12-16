import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import type { Category } from './types'

// Category list, kept live (the owner may edit it while reps are working).
export function useCategories() {
  const [categories, setCategories] = useState<Category[]>([])
  useEffect(() => {
    const load = () =>
      supabase
        .from('categories')
        .select('*')
        .order('sort_order')
        .then(({ data }) => setCategories((data as Category[]) ?? []))
    load()
    const ch = supabase
      .channel(`categories-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'categories' }, load)
      .subscribe()
    return () => {
      void supabase.removeChannel(ch)
    }
  }, [])
  return categories
}
