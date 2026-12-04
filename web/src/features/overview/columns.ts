// Optional columns of the guest lists (overview, node guests, pools),
// remembered on this device. Hidden by default, like the official resource
// grid's "Unique ID" column.

import { useCallback, useSyncExternalStore } from 'react'

const UID_KEY = 'tiller.guestList.uidColumn'
const listeners = new Set<() => void>()

function read(): boolean {
  try {
    return window.localStorage.getItem(UID_KEY) === '1'
  } catch {
    return false
  }
}

function subscribe(cb: () => void) {
  listeners.add(cb)
  window.addEventListener('storage', cb)
  return () => {
    listeners.delete(cb)
    window.removeEventListener('storage', cb)
  }
}

/** Whether guest lists show the unique ID (guest identity, PVE 9.2.33+), and its setter. */
export function useUidColumn(): [boolean, (show: boolean) => void] {
  const show = useSyncExternalStore(subscribe, read, () => false)
  const set = useCallback((next: boolean) => {
    try {
      if (next) window.localStorage.setItem(UID_KEY, '1')
      else window.localStorage.removeItem(UID_KEY)
    } catch {
      // private mode: not remembered
    }
    for (const l of listeners) l()
  }, [])
  return [show, set]
}
