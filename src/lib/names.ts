// Categories and interests have an English name and an Arabic one; show the user's language,
// falling back to whichever name exists.
export function localName(item: { name: string; name_ar?: string | null }, lang: string): string {
  return lang === 'ar' && item.name_ar?.trim() ? item.name_ar : item.name
}
