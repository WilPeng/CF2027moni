function literalSearch(keyword, fields) {
  if (typeof keyword !== 'string' || !keyword) return {}
  const pattern = keyword.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
  return { $or: fields.map(field => ({ [field]: { $regex: pattern, $options: 'i' } })) }
}

function readPagination(query, maxPageSize = 200) {
  const page = Number(query.page)
  const pageSize = Number(query.pageSize)
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1) return null
  const limit = Math.min(pageSize, maxPageSize)
  const skip = (page - 1) * limit
  if (!Number.isSafeInteger(skip)) return null
  return { page, limit, skip }
}

module.exports = { literalSearch, readPagination }
