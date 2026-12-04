import { useState } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { VmidInput, vmidErrorText } from './VmidInput'

let releaseSuggestion: () => void = () => {}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const vmid = new URL(url, 'http://x').searchParams.get('vmid')
      // The suggestion (no ?vmid) answers late; availability checks at once.
      if (!vmid) await new Promise<void>((r) => (releaseSuggestion = r))
      return new Response(JSON.stringify({ data: vmid ?? '102' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

function Field({ onChange }: { onChange: (v: number | undefined) => void }) {
  const [value, setValue] = useState<number | undefined>()
  return (
    <label>
      VM ID
      <VmidInput
        value={value}
        onChange={(v) => {
          setValue(v)
          onChange(v)
        }}
      />
    </label>
  )
}

it('a late suggestion does not replace an id typed meanwhile', async () => {
  const onChange = vi.fn()
  render(<Field onChange={onChange} />)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '3825' } })
  await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(3825))
  releaseSuggestion()
  await new Promise((r) => setTimeout(r, 20))
  expect(onChange).not.toHaveBeenCalledWith(102)
  expect(screen.getByRole('textbox')).toHaveValue('3825')
})

it('fills the suggestion into an empty field', async () => {
  const onChange = vi.fn()
  render(<Field onChange={onChange} />)
  await waitFor(() => expect(fetch).toHaveBeenCalled())
  releaseSuggestion()
  await waitFor(() => expect(onChange).toHaveBeenCalledWith(102))
})

it('shows the reason /cluster/nextid gives (next-id enforce)', () => {
  expect(vmidErrorText(100, 'guest ID 100 is already in use')).toBe('ID 100 已被使用')
  expect(vmidErrorText(5, 'guest ID 50 is below the lower boundary 200 of the next-id range\n')).toContain('下限 200')
  expect(vmidErrorText(9000, 'guest ID 9000 is not below the upper boundary 3000 of the next-id range')).toContain('上限 3000')
  expect(vmidErrorText(300, 'guest ID 300 was used before')).toContain('以前用过')
  expect(vmidErrorText(300, 'something new')).toBe('something new')
})
