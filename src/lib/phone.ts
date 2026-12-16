// Phone numbers are saved in international format (+201012345678), so they can be compared
// and dialled from anywhere. Accepts what people really type: 010…, 0020…, +20…, Arabic digits,
// spaces and dashes. Returns null when it can't be a real number.
export function normalizePhone(input: string): string | null {
  let s = input
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\s\-().]/g, '')
  if (s === '') return ''
  if (s.startsWith('00')) s = '+' + s.slice(2)
  if (/^01[0125]\d{8}$/.test(s)) return '+2' + s // Egyptian mobile
  if (/^0[2-9]\d{7,8}$/.test(s)) return '+20' + s.slice(1) // Egyptian landline (02…, 03…)
  if (/^20\d{9,10}$/.test(s)) s = '+' + s
  if (s.startsWith('+20')) return /^\+20(1[0125]\d{8}|[2-9]\d{7,8})$/.test(s) ? s : null
  return /^\+[1-9]\d{7,14}$/.test(s) ? s : null
}
