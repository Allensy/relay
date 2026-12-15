import { useEffect, useState } from 'react'
import type { Inventory } from './integrations'

const endpoint = '/api/v1/integrations'

export function useInventory() {
  const [inventory, setInventory] = useState<Inventory>()
  const [loading, load] = useState(true)
  const [failed, fail] = useState(false)

  async function refresh() {
    load(true)
    try {
      const res = await fetch(endpoint)
      if (!res.ok) throw Error()
      setInventory(await res.json())
      fail(false)
    } catch {
      fail(true)
    } finally {
      load(false)
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  return { inventory, setInventory, loading, failed, refresh }
}

export async function saveIntegration(
  tool: string,
  action: 'connect' | 'disconnect',
  capture: boolean,
): Promise<Inventory> {
  const params = new URLSearchParams({ tool, action, capture: String(capture) })
  const unavailable = 'Relay is unavailable. Check the server and scan again.'
  const response = await fetch(endpoint + '?' + params, {
    method: 'POST',
    headers: { 'X-Relay-Setup': 'confirm' },
  }).catch(() => {
    throw Error(unavailable)
  })
  const next = await response.json().catch(() => null)
  if (!response.ok || !next) throw Error(next?.error || unavailable)
  return next
}
