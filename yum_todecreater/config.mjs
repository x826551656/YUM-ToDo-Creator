import { readFile, writeFile, rename, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

export const configPath = resolve(process.env.TODO_CONFIG_PATH || fileURLToPath(new URL('./todo.conf', import.meta.url)))

const providers = [
  { label: 'OpenAI', endpoint: 'https://api.openai.com/v1/chat/completions', model: '', jsonMode: true },
  { label: 'DeepSeek', endpoint: 'https://api.deepseek.com/chat/completions', model: 'deepseek-flash', jsonMode: true },
  { label: 'Gemini', endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', model: '', jsonMode: true },
  { label: 'Anthropic', endpoint: 'https://api.anthropic.com/v1/messages', model: '', protocol: 'anthropic' },
  { label: 'Custom / 自定义 OpenAI-compatible', endpoint: '', model: '', jsonMode: false }
]

function httpUrl(value) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) throw new Error('Invalid HTTP URL')
  return url
}

function validate(config) {
  const { model, server, microsoft } = config
  httpUrl(model.endpoint)
  if (!['openai', 'anthropic'].includes(model.protocol) || !model.name?.trim() || typeof model.apiKey !== 'string' ||
      !/^[\x21-\x7e]*$/.test(model.apiKey)) throw new Error('Invalid model configuration')
  if (!Number.isInteger(server.port) || server.port < 1 || server.port > 65535) throw new Error('Invalid port')
  if (server.webOrigin && httpUrl(server.webOrigin).origin !== server.webOrigin) throw new Error('Invalid web origin')
  if (microsoft.clientId && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(microsoft.clientId)) throw new Error('Invalid Microsoft client ID')
  if (!/^(common|consumers|organizations|[a-f0-9-]{36})$/i.test(microsoft.tenant)) throw new Error('Invalid tenant')
  return config
}

export async function readConfig({ interactive = false, replace = false } = {}) {
  if (!replace) {
    try {
      const raw = await readFile(configPath, 'utf8')
      return validate(JSON.parse(raw.replace(/^\uFEFF/, '')))
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('配置文件无效 / Invalid todo.conf. Run npm run configure.')
      if (!interactive) throw new Error('请先运行 npm run configure / Run npm run configure first.')
    }
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('请先在交互终端运行 npm run configure / Run npm run configure in an interactive terminal.')

  let mute = false
  const output = new Writable({
    write(chunk, encoding, done) {
      if (!mute) process.stdout.write(chunk, encoding)
      done()
    }
  })
  output.columns = process.stdout.columns
  const rl = createInterface({ input: process.stdin, output, terminal: true })
  const ask = async (label, fallback = '') => (await rl.question(`${label}${fallback ? ` [${fallback}]` : ''}: `)).trim() || fallback
  try {
    providers.forEach((provider, i) => console.log(`${i + 1}. ${provider.label}`))
    const provider = providers[Number(await ask('模型厂商 / Provider', '1')) - 1]
    if (!provider) throw new Error('请选择列表中的厂商 / Select a provider from the list.')
    const endpoint = await ask('完整 API 请求地址 / Full API endpoint', provider.endpoint)
    const name = await ask('模型 ID / Vision model ID', provider.model)
    process.stdout.write('API key（隐藏输入；无密钥网关可留空 / hidden; blank for keyless gateway）: ')
    mute = true
    const apiKey = (await rl.question('')).trim()
    mute = false
    process.stdout.write('\n')
    const clientId = await ask('微软应用 Client ID / Microsoft client ID')
    const webOrigin = await ask('对外站点源（本地可留空）/ Public web origin (optional locally)')
    const config = validate({
      model: { provider: provider.label, protocol: provider.protocol || 'openai', endpoint, name, apiKey, jsonMode: !!provider.jsonMode },
      microsoft: { clientId, tenant: 'common' },
      server: { host: '127.0.0.1', port: 8787, webOrigin, requireLogin: !!webOrigin, database: '.data/microsoft-auth.sqlite' }
    })
    const pending = `${configPath}.${randomUUID()}.tmp`
    try {
      await writeFile(pending, JSON.stringify(config, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
      await rename(pending, configPath)
    } finally {
      await rm(pending, { force: true })
    }
    console.log(`已保存 / Saved: ${configPath}`)
    return config
  } finally {
    rl.close()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await readConfig({ interactive: true, replace: true }).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
