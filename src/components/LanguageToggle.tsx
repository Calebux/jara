'use client'

import { useId, useState } from 'react'
import { readApiResponse, responseMessage } from '@/lib/api-response'
import type { Language } from '@/lib/language'

const OPTIONS: { id: Language; label: string }[] = [{ id: 'en', label: 'English' }, { id: 'pcm', label: 'Pidgin' }]

/** English / Pidgin switch. Saved to the account, so every Jara helper follows it. */
export function LanguageToggle({ value, onChange, dark = false, label = 'Answers in' }: { value: Language; onChange: (language: Language) => void; dark?: boolean; label?: string }) {
  const labelId = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function pick(language: Language) {
    if (busy || language === value) return
    setBusy(true); setError('')
    const previous = value
    onChange(language)
    try {
      await readApiResponse(await fetch('/api/language', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ language }) }))
    } catch (e) { onChange(previous); setError(responseMessage(e)) }
    finally { setBusy(false) }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span id={labelId} className={`text-xs font-bold ${dark ? 'text-cream/60' : 'text-ink/55'}`}>{label}</span>
      <div role="radiogroup" aria-labelledby={labelId} className={`inline-flex rounded-full border p-0.5 ${dark ? 'border-cream/20' : 'border-ink/15 bg-white'}`}>
        {OPTIONS.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={value === o.id} disabled={busy} onClick={() => void pick(o.id)}
            className={`rounded-full px-3 py-1 text-xs font-bold transition ${value === o.id ? (dark ? 'bg-crest text-ink' : 'bg-forest text-cream') : (dark ? 'text-cream/70' : 'text-ink/60')}`}>
            {o.label}
          </button>
        ))}
      </div>
      {error && <span role="alert" className="text-xs font-bold text-red-700">{error}</span>}
    </div>
  )
}
