import { JsonLineProcess } from './json-lines.js'

// Pi acknowledges prompt admission before the run settles. Only the final
// assistant message and agent_settled belong at the board-turn boundary.
export class PiSession extends JsonLineProcess {
  request(type, data = {}) {
    const id = String(this.nextId++)
    return this.exchange(id, { id, type, ...data })
  }
  receive(event) {
    if (event.type === 'response')
      this.settle(event.id, event.data, event.success ? null : event.error || 'Pi command failed')
    if (event.type === 'tool_execution_start') this.onActivity(event.toolName)
    if (event.type === 'extension_ui_request') {
      if (['confirm', 'select', 'input', 'editor'].includes(event.method)) {
        void this.dialog(event).catch(() =>
          this.write({ type: 'extension_ui_response', id: event.id, cancelled: true }),
        )
      } else if (event.method === 'notify' && event.message) this.onActivity(event.message)
    }
    if (event.type === 'message_end' && event.message.role === 'assistant') {
      this.failure = event.message.errorMessage
      this.output = event.message.content
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('\n')
    }
    if (event.type === 'agent_settled' && this.finished) {
      if (event.aborted || this.failure) this.finished.reject(new Error(this.failure || 'Pi aborted'))
      else this.finished.resolve(this.output)
    }
  }
  async dialog(event) {
    const confirm = event.method === 'confirm',
      freeText = ['input', 'editor'].includes(event.method)
    const options = confirm ? ['Yes', 'No'] : event.options || []
    const choice = await this.onPermission({
      toolCall: { title: event.title, rawInput: event.message || event.placeholder || event.prefill || '' },
      options: options.map((option) => ({ optionId: option, name: option })),
      freeText,
    })
    const answer =
      choice == null ? { cancelled: true } : confirm ? { confirmed: choice === 'Yes' } : { value: choice }
    this.write({ type: 'extension_ui_response', id: event.id, ...answer })
  }
  async turn(prompt, model, signal) {
    signal.throwIfAborted()
    const abort = () => this.close(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    try {
      if (!this.ready) {
        const { model: selected } = await this.request('get_state')
        this.defaultModel = selected ? selected.provider + '/' + selected.id : ''
        this.model = this.defaultModel
        this.ready = true
        this.onModels(this.model, [])
      }
      const requested = model || this.defaultModel
      if (requested && requested !== this.model) {
        const { models } = await this.request('get_available_models')
        const matches = models.filter((m) => m.provider + '/' + m.id === requested || m.id === requested)
        if (matches.length !== 1) throw new Error('Choose an unambiguous provider/model ID')
        const { provider, id } = matches[0]
        await this.request('set_model', { provider, modelId: id })
        this.model = provider + '/' + id
        this.onModels(
          this.model,
          models.map((m) => ({ id: m.provider + '/' + m.id, name: m.name })),
        )
      }
      this.failure = null
      this.output = ''
      this.finished = Promise.withResolvers()
      const done = this.finished.promise
      // Observe settlement even if the child exits before acknowledging prompt admission.
      done.catch(() => {})
      const admission = await this.request('prompt', { message: prompt })
      if (admission?.disposition === 'handled')
        throw new Error('A Pi extension handled the prompt without a model reply')
      return await done
    } finally {
      this.output = ''
      this.finished = null
      signal.removeEventListener('abort', abort)
    }
  }
}
