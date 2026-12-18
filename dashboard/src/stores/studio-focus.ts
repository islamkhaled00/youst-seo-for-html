/**
 * Focus mode is a shell state, not a studio-local one: the layout has to stop rendering the
 * navigation for it to mean anything. A tiny external store is enough — one boolean, read by the
 * authenticated layout and written by the studio screen, which resets it when it unmounts.
 */
import { create } from 'zustand'

type StudioFocusState = {
  active: boolean
  enable: () => void
  disable: () => void
  toggle: () => void
}

export const useStudioFocus = create<StudioFocusState>((set, get) => ({
  active: false,
  enable: () => set({ active: true }),
  disable: () => set({ active: false }),
  toggle: () => set({ active: !get().active }),
}))
