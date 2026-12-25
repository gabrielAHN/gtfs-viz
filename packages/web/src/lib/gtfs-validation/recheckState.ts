// Whether a save is rechecking the edited rows (validation of the affected parts), so the header
// menu and the selections can say so. The recheck itself updates the stored validation (status.ts).
import { useSyncExternalStore } from "react"

export type RecheckState = {
  // Rechecks running now (saves can overlap).
  running: number
  // Those of them that check edits not saved yet (recheckTrial): the report stays as it is.
  trials: number
  // Why the last recheck could not run, or null when it ran.
  lastError: string | null
}

const IDLE: RecheckState = { running: 0, trials: 0, lastError: null }

let state = IDLE
const listeners = new Set<() => void>()

const emit = () => {
  for (const listener of listeners) listener()
}

export const getRecheckState = (): RecheckState => state

export const recheckStarted = (): void => {
  state = { ...state, running: state.running + 1 }
  emit()
}

export const recheckFinished = (error: string | null = null): void => {
  state = { ...state, running: Math.max(0, state.running - 1), lastError: error }
  emit()
}

export const trialStarted = (): void => {
  state = { ...state, running: state.running + 1, trials: state.trials + 1 }
  emit()
}

export const trialFinished = (): void => {
  state = {
    ...state,
    running: Math.max(0, state.running - 1),
    trials: Math.max(0, state.trials - 1),
  }
  emit()
}

export const resetRecheckState = (): void => {
  state = IDLE
  emit()
}

export const subscribeRecheckState = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useRecheckState = (): RecheckState =>
  useSyncExternalStore(subscribeRecheckState, getRecheckState, getRecheckState)
