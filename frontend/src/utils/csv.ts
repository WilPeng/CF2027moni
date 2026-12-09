export function parseCsv(source: string): string[][] {
  const text = source.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false

  for (let i = 0; i < text.length; i++) {
    const character = text[i]
    if (quoted) {
      if (character !== '"') {
        field += character
      } else if (text[i + 1] === '"') {
        field += '"'
        i++
      } else {
        quoted = false
      }
    } else if (character === '"' && field === '') {
      quoted = true
    } else if (character === ',') {
      row.push(field)
      field = ''
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      if (row.some(value => value.trim())) rows.push(row)
      row = []
      field = ''
    } else {
      field += character
    }
  }

  if (quoted) throw new Error('有未闭合的引号')
  row.push(field)
  if (row.some(value => value.trim())) rows.push(row)
  return rows
}

export function csvInteger(value: string | undefined, fallback: number): number {
  const text = value?.trim()
  if (!text || !/^[+-]?\d+$/.test(text)) return fallback
  const number = Number(text)
  return Number.isSafeInteger(number) ? number : fallback
}
