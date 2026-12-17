import { onBeforeUnmount, ref } from 'vue'

// Phone breakpoint shared by the app shell and the 3D viewer. Keep in sync with the
// phone `@media` blocks in the component styles (same condition).
export const PHONE_QUERY = '(max-width: 768px), (pointer: coarse) and (max-height: 500px)' // narrow screens + landscape phones

/** Reactive `matchMedia` result; UI layout only, never used for any calculation. */
export function useMedia(query) {
  const mql = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query) : null
  const matches = ref(mql ? mql.matches : false)
  const onChange = (e) => (matches.value = e.matches)
  mql?.addEventListener('change', onChange)
  onBeforeUnmount(() => mql?.removeEventListener('change', onChange))
  return matches
}

export const useIsPhone = () => useMedia(PHONE_QUERY)
