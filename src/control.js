export function applyCommand(room, action) {
  if (room.state.run.status !== 'active') throw new Error('This mission has ended')
  switch (action.op) {
    case 'post':
      return room.post('user', action.to || ['coordinator'], action.text, {
        private: action.private === true,
      })
    case 'answer':
      return room.answer(action.id, action.choice)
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
