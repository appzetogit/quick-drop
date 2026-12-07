/**
 * Small Excel helpers for the inventory imports (purchases, suppliers), laid
 * out like the store Bulk Upload sheet: one heading row, one row per line.
 * Headings are matched loosely: case, spaces and symbols are ignored.
 */
export const normHeader = (h) => String(h ?? "").toLowerCase().replace(/[^a-z0-9]/g, "")

/** The store Bulk Upload sheet (catalog format) has these two headings. */
export const isBulkCatalogHeader = (headers) => {
  const set = new Set(headers.map(normHeader))
  return set.has("skuname") && set.has("categorytype")
}

async function firstSheetGrid(file) {
  const XLSX = await import("xlsx")
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" })
  const name = wb.SheetNames[0]
  const ws = wb.Sheets[name]
  if (!ws) throw new Error("The file has no sheets")
  return { grid: XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "" }), name }
}

/** True when the file's heading row is the store Bulk Upload format. */
export async function fileIsBulkCatalog(file) {
  const { grid } = await firstSheetGrid(file)
  return grid.slice(0, 10).some((r) => isBulkCatalogHeader(r))
}

/**
 * Rows of the first sheet as { row, key: value } objects.
 * columns: [{ key, headers: ["SKU Name", ...], required? }]
 */
export async function readSheet(file, columns) {
  const { grid, name } = await firstSheetGrid(file)
  const byHeader = new Map()
  for (const c of columns) for (const h of c.headers) byHeader.set(normHeader(h), c.key)
  const required = columns.filter((c) => c.required)
  const headerAt = grid.findIndex((r) => required.every((c) => r.some((h) => byHeader.get(normHeader(h)) === c.key)))
  if (headerAt < 0) {
    throw new Error(`Column ${required.map((c) => `"${c.headers[0]}"`).join(" and ")} not found. Download the sample sheet to see the columns.`)
  }
  const map = {}
  grid[headerAt].forEach((h, i) => {
    const key = byHeader.get(normHeader(h))
    if (key && !Object.values(map).includes(key)) map[i] = key
  })
  const rows = []
  grid.slice(headerAt + 1).forEach((r, i) => {
    if (!r.some((v) => String(v).trim())) return
    const row = { row: headerAt + i + 2 }
    for (const [col, key] of Object.entries(map)) {
      const v = String(r[col] ?? "").trim()
      if (v !== "") row[key] = v
    }
    rows.push(row)
  })
  return { rows, sheet: name }
}

/** A sheet with headings, example rows and a "How to fill" sheet. */
export async function downloadSheet(filename, sheetName, headers, examples, help) {
  const XLSX = await import("xlsx")
  const main = XLSX.utils.aoa_to_sheet([headers, ...examples])
  main["!cols"] = headers.map((h) => ({ wch: Math.max(14, h.length + 4) }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, main, sheetName)
  if (help?.length) {
    const sheet = XLSX.utils.aoa_to_sheet([["Column", "What to put"], ...help])
    sheet["!cols"] = [{ wch: 24 }, { wch: 100 }]
    XLSX.utils.book_append_sheet(wb, sheet, "How to fill")
  }
  XLSX.writeFile(wb, filename)
}

/** A number from a cell ("₹1,250.50" → 1250.5); null when blank or not a number. */
export const cellNumber = (v) => {
  if (v == null || String(v).trim() === "") return null
  const n = Number(String(v).replace(/[₹,\s%]/g, ""))
  return Number.isFinite(n) ? n : null
}

/** Save a blob response as a file. */
export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
