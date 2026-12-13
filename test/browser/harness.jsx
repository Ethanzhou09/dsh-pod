// Supply only the UI and localization slots that would come from Harness.
// The plugin code itself is the exact renderer shipped in dist/client.js.
import React, { forwardRef } from 'react'
import { createRoot } from 'react-dom/client'
import * as runtime from 'react/jsx-runtime'

const ui = {
  Button: forwardRef(({ variant, size, ...props }, ref) => <button ref={ref} {...props} />),
  Input: forwardRef((props, ref) => (
    <span>
      <input ref={ref} {...props} />
    </span>
  )),
}

window.__ModuleLoader__ = {
  load(descriptor) {
    const modules = {
      react: React,
      'react/jsx-runtime': runtime,
      '@deepseek-ai/dsh-client-ui-primitives': ui,
    }
    const plugin = descriptor.factory((id) => modules[id])
    let Panel, inject, labels
    const t = (key) => labels[key] ?? key
    plugin.apply({
      effect(run) {
        run()
      },
      on() {},
      locale: {
        register(_, entries) {
          labels = entries.zh
        },
        bind: () => t,
      },
      sidebarRightTabs: { register() {} },
      slots: {
        inject(_, run) {
          run()
        },
        register(info, component) {
          if (info.key === 'dsh-pod') {
            Panel = component
            inject = info.inject
          }
        },
      },
    })
    const sessionId = 'browser-test'
    const useTabInfo = () => ({ tab: { navigation: { params: {} } } })
    createRoot(document.querySelector('main')).render(
      <Panel {...inject(sessionId)} sessionId={sessionId} useTabInfo={useTabInfo} t={t} />,
    )
  },
}
