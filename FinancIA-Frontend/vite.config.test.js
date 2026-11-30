import { afterEach, describe, expect, it, vi } from 'vitest'
import viteConfig from './vite.config.js'

const originalBackendProxyUrl = process.env.BACKEND_PROXY_URL

afterEach(() => {
  if (originalBackendProxyUrl === undefined) {
    delete process.env.BACKEND_PROXY_URL
  } else {
    process.env.BACKEND_PROXY_URL = originalBackendProxyUrl
  }
})

describe('development backend proxy', () => {
  it('uses the local develop backend by default', async () => {
    delete process.env.BACKEND_PROXY_URL
    const config = await viteConfig({ mode: 'test' })

    expect(config.server.proxy['/api'].target).toBe('http://localhost:8080')
    expect(config.server.proxy['/ws'].target).toBe('ws://localhost:8080/')
  })

  it('preserves a configured backend target', async () => {
    process.env.BACKEND_PROXY_URL = 'http://localhost:8081'
    const config = await viteConfig({ mode: 'test' })

    expect(config.server.proxy['/api'].target).toBe('http://localhost:8081')
    expect(config.server.proxy['/ws'].target).toBe('ws://localhost:8081/')
  })

  it('removes the browser origin from proxied websocket handshakes', async () => {
    const config = await viteConfig({ mode: 'test' })
    const proxy = { on: vi.fn() }
    config.server.proxy['/ws'].configure(proxy)

    const [event, onProxyRequest] = proxy.on.mock.calls[0]
    const request = { removeHeader: vi.fn() }
    onProxyRequest(request)

    expect(event).toBe('proxyReqWs')
    expect(request.removeHeader).toHaveBeenCalledWith('origin')
  })
})
