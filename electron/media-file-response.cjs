const { pathToFileURL } = require('node:url')
const { net } = require('electron')

function mediaByteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header)
  if (!match || (!match[1] && !match[2]) || size === 0) return null

  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  return start <= end ? { start, end } : null
}

async function streamMediaFile(filePath, size, request) {
  const rangeHeader = request.method === 'GET' ? request.headers.get('Range') : null
  const range = rangeHeader === null ? null : mediaByteRange(rangeHeader, size)
  const headers = new Headers({ 'Accept-Ranges': 'bytes' })
  if (rangeHeader !== null && !range) {
    headers.set('Content-Range', 'bytes */' + size)
    return new Response(null, { status: 416, headers })
  }

  const fileHeaders = range ? { Range: 'bytes=' + range.start + '-' + range.end } : undefined
  const file = await net.fetch(pathToFileURL(filePath).href, { headers: fileHeaders })
  const contentType = file.headers.get('Content-Type')
  if (contentType) headers.set('Content-Type', contentType)
  // Chromium slices file:// responses but does not include HTTP range metadata.
  headers.set('Content-Length', String(range ? range.end - range.start + 1 : size))
  if (range) headers.set('Content-Range', 'bytes ' + range.start + '-' + range.end + '/' + size)
  if (request.method === 'HEAD') await file.body?.cancel()
  return new Response(request.method === 'HEAD' ? null : file.body, {
    status: range ? 206 : 200,
    headers,
  })
}

module.exports = { streamMediaFile }
