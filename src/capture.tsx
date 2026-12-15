import { useState } from 'react'
import { CheckCircle2, Shield, ShieldOff } from 'lucide-react'
import type { Agent } from './events'
import { saveIntegration, useInventory } from './useInventory'

export function CaptureSettings({ agent, toolName }: { agent: Agent; toolName: string }) {
  const { inventory, setInventory, loading, failed, refresh } = useInventory()
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const provider = inventory?.catalog.find((p) => p.name === toolName)
  const tool = inventory?.tools.find((t) => t.id === provider?.id)
  const hasText = Boolean(agent.instructions)

  if (loading) return hasText ? null : <p role="status">Checking capture settings…</p>
  if (failed || tool?.error || (provider && inventory?.local && !tool))
    return (
      <div className="block capture-note">
        <p role="alert">{tool?.error || 'Relay couldn’t check capture settings.'}</p>
        <button className="secondary" onClick={refresh}>
          Retry
        </button>
      </div>
    )
  if (!provider)
    return hasText ? null : (
      <p className="block">
        No instructions received. The sender can include the <code>instructions</code> field in its
        events.
      </p>
    )
  if (provider.stream && agent.events.some((e) => e.id.startsWith(provider.stream + '-')))
    return hasText ? null : (
      <p className="block">
        This session uses a CLI stream. Add <code>--capture-text</code> to the Relay bridge command
        for future runs. Captured text is stored locally in plain text.
      </p>
    )
  if (!inventory?.local || !tool)
    return hasText ? null : (
      <p className="block">
        No instructions received. Open Relay on the computer running {toolName} to check capture
        settings.
      </p>
    )

  if (tool.configured && tool.capture) {
    if (hasText && !saved) return null
    return (
      <div className="block capture-note" role="status">
        <strong className="green">
          <CheckCircle2 size={16} />
          Capture is on for {toolName}
        </strong>
        {saved ? (
          <p>{provider.next} This won’t recover earlier prompts.</p>
        ) : (
          <p>
            No instructions were recorded for this task. Capture may have been off at the time. Some
            tools send instructions at completion or omit them.
          </p>
        )}
      </div>
    )
  }

  async function enable(id: string) {
    setSaving(true)
    setError('')
    try {
      const next = await saveIntegration(id, 'connect', true)
      const updated = next.tools.find((t) => t.id === id)
      if (!updated?.configured || !updated.capture || updated.error) {
        setError('Relay couldn’t verify the change. Check Integrations before trying again.')
        return
      }
      setInventory(next)
      setSaved(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not enable capture.')
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="block capture-note">
      <strong>
        <ShieldOff size={16} />
        {tool.partial
          ? 'Hooks need repair'
          : tool.configured
            ? 'Instruction capture is off'
            : 'Hooks are not installed'}{' '}
        for {toolName}
      </strong>
      <p>
        Relay will store future {toolName} instructions, command details and replies in plain text
        on this computer. They may contain secrets.
      </p>
      {!tool.configured && (
        <p>
          Relay will update <code>{tool.file}</code> and back up existing settings.
        </p>
      )}
      <button className="primary" disabled={saving} onClick={() => enable(tool.id)}>
        <Shield size={15} />
        {saving
          ? 'Saving…'
          : tool.configured
            ? 'Enable capture'
            : tool.partial
              ? 'Repair hooks and enable capture'
              : 'Install hooks and enable capture'}
      </button>
      {error && (
        <p role="alert" className="red">
          {error}
        </p>
      )}
    </div>
  )
}
