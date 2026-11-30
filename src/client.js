// Harness evaluates renderer package entries through its client module loader.
window.__ModuleLoader__.load({
  id: 'dsh-pod',
  factory() {
    return {
      inject: ['commandUi', 'sidebarRight'],
      apply(ctx) {
        const desktop = globalThis.dshDesktop
        if (desktop?.protocolVersion !== 1 || !desktop.browser) return

        ctx.on('command/executed', (sessionId, name, result) => {
          if (name !== 'pod' || result.kind !== 'success' || typeof result.text !== 'string') return
          // Only a host-issued final line opens a tab. The mission and posts are user-controlled.
          const line = result.text.slice(result.text.lastIndexOf('\n') + 1)
          const match = /^War room: (http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/#[-\w]{43})$/.exec(line)
          if (!match || Number(match[2]) > 65535) return
          ctx.sidebarRight.openTabIn(sessionId, 'browser', { params: { url: match[1] } })
        })
      },
    }
  },
})
