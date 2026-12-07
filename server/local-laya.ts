import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { IncomingMessage } from 'node:http'

export function localLaya(python: string | undefined) {
  let running = false
  let cached: { input: string; result: unknown } | undefined
  return async function suggest(request: IncomingMessage) {
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress ?? '')) {
      throw new Error('Laya is available on the local review host.')
    }
    const binary = python || resolve('.framedna-private/venv/bin/python')
    if (!python && !existsSync(binary)) throw new Error('Install Laya in the local Python environment first.')
    let input = ''
    for await (const chunk of request) {
      input += chunk
      if (input.length > 32_000) throw new Error('Too many examples for one decision.')
    }
    if (cached?.input === input) return cached.result
    if (running) throw new Error('Laya is already processing a decision.')
    running = true
    try {
      const result = await new Promise<unknown>((resolveOutput, reject) => {
        const child = execFile(binary, ['laya_review.py'], {
          timeout: 120_000,
          env: { ...process.env, YOUTUBE_API_KEY: undefined, HF_HOME: resolve('.framedna-private/hf'), HF_HUB_OFFLINE: '1' },
        }, (error, stdout) => {
          if (error) {
            reject(new Error('Laya could not finish. Check the local Python environment and model cache.'))
            return
          }
          try { resolveOutput(JSON.parse(stdout)) } catch { reject(new Error('Laya returned an unreadable result.')) }
        })
        child.stdin?.on('error', () => {})
        child.stdin?.end(input)
      })
      cached = { input, result }
      return result
    } finally {
      running = false
    }
  }
}
