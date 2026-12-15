import { useEffect, useState } from 'react'
import type { AgentEvent } from './events.ts'

export function useStream() {
  const [events, setEvents] = useState<AgentEvent[]>([])
  const [connection, setConnection] = useState<'connecting' | 'live' | 'offline'>('connecting')
  useEffect(() => {
    let cursor = 0,
      busy = false,
      pending = false,
      disposed = false
    const stream = new EventSource('/api/v1/stream')
    const sync = async () => {
      if (busy) {
        pending = true
        return
      }
      busy = true
      try {
        do {
          pending = false
          const res = await fetch('/api/v1/events?after=' + cursor)
          if (!res.ok) throw Error()
          const page = await res.json()
          if (disposed) return
          cursor = page.cursor
          if (page.events.length) setEvents((old) => old.concat(page.events))
          pending ||= page.more
        } while (pending)
        setConnection('live')
      } catch {
        setConnection('offline')
      } finally {
        busy = false
      }
    }
    stream.onmessage = sync
    stream.onerror = () => setConnection('offline')
    void sync()
    const poll = setInterval(sync, 10000)
    return () => {
      disposed = true
      stream.close()
      clearInterval(poll)
    }
  }, [])
  return { events, connection }
}
