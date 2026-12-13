import { JsonLineProcess } from './json-lines.js'
import manifest from '../../package.json' with { type: 'json' }
export class AcpSession extends JsonLineProcess {
  send(message) {
    this.write({ jsonrpc: '2.0', ...message })
  }
  request(method, params) {
    const id = this.nextId++
    return this.exchange(id, { jsonrpc: '2.0', id, method, params })
  }
  receive(message) {
    const { id, method, params } = message
    if (!method) {
      this.settle(id, message.result, message.error?.message)
    } else if (method === 'session/update') {
      const u = params.update
      if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') {
        this.output += u.content.text
        if (this.output.length > 1_000_000) this.close(new Error('Oversized ACP response'))
      }
      if (['tool_call', 'tool_call_update'].includes(u.sessionUpdate) && u.title) this.onActivity(u.title)
    } else if (method === 'session/request_permission' && id != null) {
      Promise.resolve()
        .then(() => this.onPermission(params))
        .then(
          (optionId) =>
            this.send({
              id,
              result: { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } },
            }),
          () => this.send({ id, result: { outcome: { outcome: 'cancelled' } } }),
        )
    } else if (id != null)
      this.send({ id, error: { code: -32601, message: 'Unsupported client capability' } })
  }
  async turn(prompt, model, signal) {
    signal.throwIfAborted()
    const abort = () => this.close(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    try {
      if (!this.sessionId) {
        await this.request('initialize', {
          protocolVersion: 1,
          clientCapabilities: {},
          clientInfo: { name: manifest.name, version: manifest.version },
        })
        const session = await this.request('session/new', { cwd: this.cwd, mcpServers: [] })
        this.sessionId = session.sessionId
        const option = session.configOptions?.find((o) => o.category === 'model' || o.id === 'model')
        this.modelOption = option?.id
        this.defaultModel = option?.currentValue || session.models?.currentModelId || ''
        this.choices =
          option?.options?.flatMap((o) => o.options || [o]).map((o) => ({ id: o.value, name: o.name })) ||
          session.models?.availableModels?.map((m) => ({ id: m.modelId, name: m.name })) ||
          []
        this.model = this.defaultModel
        this.onModels(this.model, this.choices)
      }
      model ||= this.defaultModel
      const match = this.choices.find((o) => o.id === model) || this.choices.find((o) => o.name === model)
      model = match?.id || model
      if (model && this.model !== model) {
        const params = { sessionId: this.sessionId }
        if (this.modelOption)
          await this.request('session/set_config_option', {
            ...params,
            configId: this.modelOption,
            value: model,
          })
        else await this.request('session/set_model', { ...params, modelId: model })
        this.model = model
        this.onModels(model, this.choices)
      }
      this.output = ''
      const result = await this.request('session/prompt', {
        sessionId: this.sessionId,
        prompt: [{ type: 'text', text: prompt }],
      })
      if (result.stopReason !== 'end_turn') throw new Error(`Agent stopped: ${result.stopReason}`)
      return this.output.trim()
    } finally {
      this.output = ''
      signal.removeEventListener('abort', abort)
    }
  }
}
