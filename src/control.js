import { createHash } from 'node:crypto'

// A valid 64,000-character message can use six JSON characters per code
// unit (e.g. an escaped control character). Allow room for the envelope,
// including the session ID and the expanded list of recipients.
export const controlBodyLimit = 400_000

// A client can lose the HTTP reply after the post reached the mailbox.
// Keep receipts in the owning live room only. Archives never accept writes.
const deliveries = new WeakMap()
function deliverPost(room, { messageId, text, to = ['coordinator'], private: direct, expectedRecipients }) {
  const post = () => room.post('user', to, text, { private: direct === true, expectedRecipients })
  if (messageId === undefined) return post()
  if (typeof messageId !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(messageId))
    throw new Error('Invalid message ID')
  if (!deliveries.has(room)) deliveries.set(room, new Map())
  const receipts = deliveries.get(room)
  const digest = createHash('sha256')
    .update(JSON.stringify([text, to, direct === true, expectedRecipients]))
    .digest('hex')
  const receipt = receipts.get(messageId)
  if (receipt) {
    if (receipt.digest !== digest)
      throw new Error('This draft was already delivered. Check the original post before sending changes.')
    return receipt.post
  }
  const result = post()
  receipts.set(messageId, { digest, post: result })
  return result
}

export function applyCommand(room, action) {
  if (room.state.run.status !== 'active') throw new Error('This mission has ended')
  if (!action || typeof action !== 'object') throw new Error('Expected a board action')
  switch (action.op) {
    case 'post':
      return deliverPost(room, action)
    case 'answer':
      return room.answer(action.id, action.choice)
    case 'pause':
    case 'resume':
      return room.setDispatchPaused(action.op === 'pause')
    case 'retry':
      return room.retryMember(action.id, action.turn)
    case 'switch':
      return room.switchMember(action.id, action)
    case 'retire':
      return room.retire(action.id)
    case 'stop':
      return room.end('stopped', 'Stopped by operator')
    default:
      throw new Error('Unknown operation')
  }
}
