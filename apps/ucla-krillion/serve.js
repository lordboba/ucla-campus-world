// Local preview of the actual static output. No API or build watcher.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
}
const port = Number(process.env.PORT || 3000)
createServer(async (req, res) => {
  const path = req.url.split('?')[0]
  const file = path === '/' ? '/index.html' : path
  try {
    const type = types[extname(file)]
    if (!type || !/^\/[\w.-]+$/.test(file)) throw new Error()
    const data = await readFile('dist' + file)
    res.writeHead(200, { 'Content-Type': type })
    res.end(data)
  } catch {
    res.writeHead(404).end('Not found')
  }
}).listen(port, () => console.log('UCLA Krillion at http://localhost:' + port))
