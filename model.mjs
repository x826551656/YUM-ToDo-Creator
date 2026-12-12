export async function runModel(model, prompt, input) {
  const anthropic = model.protocol === 'anthropic'
  const headers = { 'Content-Type': 'application/json' }
  let body
  if (anthropic) {
    headers['anthropic-version'] = '2023-06-01'
    if (model.apiKey) headers['x-api-key'] = model.apiKey
    const content = Array.isArray(input) ? input.map(block => {
      if (block.type === 'text') return block
      const [, mediaType, data] = block.image_url.url.match(/^data:([^;]+);base64,(.+)$/)
      return { type: 'image', source: { type: 'base64', media_type: mediaType, data } }
    }) : input
    body = { model: model.name, system: prompt, max_tokens: 10000, messages: [{ role: 'user', content }] }
  } else {
    if (model.apiKey) headers.Authorization = `Bearer ${model.apiKey}`
    body = {
      model: model.name,
      messages: [{ role: 'system', content: prompt }, { role: 'user', content: input }],
      ...(model.jsonMode ? { response_format: { type: 'json_object' } } : {}),
      ...(model.provider === 'DeepSeek' ? { thinking: { type: 'disabled' }, max_tokens: 10000 } : {})
    }
  }
  const response = await fetch(model.endpoint, {
    method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(90000), redirect: 'error'
  })
  if (!response.ok) return { status: response.status }
  const data = await response.json()
  const choice = data.choices?.[0]
  const content = anthropic
    ? (data.stop_reason === 'end_turn' ? data.content?.filter(block => block.type === 'text').map(block => block.text).join('') : null)
    : (choice?.finish_reason === 'stop' ? choice.message?.content : null)
  if (typeof content !== 'string') throw new Error('Invalid model response')
  return { content: content.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, '$1') }
}
