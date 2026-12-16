import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { strings, type Lang, type StringKey } from './strings'

interface I18n {
  lang: Lang
  t: (key: StringKey) => string
  toggleLang: () => void
}

const Ctx = createContext<I18n | null>(null)
const STORAGE_KEY = 'egyfox.lang'

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(() =>
    localStorage.getItem(STORAGE_KEY) === 'en' ? 'en' : 'ar',
  )

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, lang)
    document.documentElement.lang = lang
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'
    document.title = strings[lang].appName
  }, [lang])

  const value: I18n = {
    lang,
    t: (key) => strings[lang][key],
    toggleLang: () => setLang((l) => (l === 'ar' ? 'en' : 'ar')),
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useI18n() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useI18n must be used inside I18nProvider')
  return ctx
}
