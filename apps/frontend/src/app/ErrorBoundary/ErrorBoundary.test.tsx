import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import ErrorBoundary from './index'

vi.mock('./ErrorFallback.js', () => {
  throw new Error('Failed to fetch dynamically imported module')
})

function Thrower(): never {
  throw new Error('boom')
}

describe('the crash screen', () => {
  it('stays up as the plain screen when its own chunk cannot load (offline, or gone after a deploy)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { container } = render(
      <ErrorBoundary>
        <Thrower />
      </ErrorBoundary>
    )
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(screen.getByText('Something went wrong: boom')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
    expect(container.innerHTML).not.toBe('')
  })
})
